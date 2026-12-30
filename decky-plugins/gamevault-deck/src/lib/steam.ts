/**
 * 库采集纯函数（口径对齐 GameVault .millennium/Dist/index.js normalize/collectLibrary）。
 * 零依赖、零网络；跨进程读属性一律 try/catch（GameVault 探针曾卡渲染线程）。
 * 轻量子集：不做私密标记 / per_client_data 兜底 / kind 细分（见 README 能力边界）。
 */

export interface LibApp {
  appid: number;
  name: string;
  /** 分钟（minutes_playtime_forever） */
  playtime: number;
  /** 分钟（近两周） */
  playtime2w: number;
  /** unix 秒（rt_last_time_played；rtime_last_played 是另一个 proto 的字段，只作末位兜底） */
  lastPlayed: number;
  installed: boolean;
  /** Steam 官方归属：visible_in_game_list && subscribed_to */
  owned: boolean;
  /** owner_account_id > 0 = 家庭借用 */
  borrowed: boolean;
  ownerId: number;
}

const APP_KEYS = ["appid", "m_unAppID"];
const NAME_KEYS = ["display_name", "strDisplayName", "m_strName", "strName", "name"];
const SYSTEM_NAME_RE = /^(Steam Linux Runtime|Steamworks Common Redistributables|Proton\b|SteamVR\b|Steam Client\b)/i;

/** 跨进程对象属性可能抛异常 → 逐键容错读数字。 */
function num(o: any, keys: string[], dflt: number): number {
  for (let i = 0; i < keys.length; i++) {
    try {
      const v = o[keys[i]];
      const n = typeof v === "number" ? v : (typeof v === "string" && v !== "" ? Number(v) : NaN);
      if (isFinite(n)) return n;
    } catch (e) { /* 属性 getter 抛异常：换下一个键 */ }
  }
  return dflt;
}

function bool(o: any, keys: string[]): boolean | null {
  for (let i = 0; i < keys.length; i++) {
    try {
      const v = o[keys[i]];
      if (typeof v === "boolean") return v;
    } catch (e) { /* 同上 */ }
  }
  return null;
}

function text(o: any, keys: string[]): string {
  for (let i = 0; i < keys.length; i++) {
    try {
      const v = o[keys[i]];
      if (typeof v === "string" && v) return v;
    } catch (e) { /* 同上 */ }
  }
  return "";
}

/**
 * 单条 AppOverview → LibApp；null = 丢弃。
 * 入库判定（GameVault keepInLibrary 的轻量子集）：
 *   owned || borrowed || installed || playtime > 0
 */
export function normalizeApp(o: any, mine: number): LibApp | null {
  if (!o || typeof o !== "object") return null;
  const appid = num(o, APP_KEYS, 0);
  if (!appid) return null;

  let name = text(o, NAME_KEYS);
  if (!name) name = "App " + appid;
  if (SYSTEM_NAME_RE.test(name)) return null;

  let installed = bool(o, ["installed", "m_bInstalled"]) === true;
  if (!installed) {
    // 诊断实证（GameVault）：可启动 display_status=11，运行中=4。
    // 布尔位有时晚于状态位合流，只做并集，绝不把已安装清掉。
    const ds = num(o, ["display_status"], NaN);
    if (ds === 4 || ds === 11) installed = true;
  }

  const playtime = Math.max(0, num(o, ["minutes_playtime_forever"], 0));
  const playtime2w = Math.max(0, num(o, ["minutes_playtime_last_two_weeks"], 0));
  const lastPlayed = Math.max(0, num(o, ["rt_last_time_played", "rt_last_time_locally_played", "rtime_last_played", "last_played"], 0));

  const ownerId = num(o, ["owner_account_id"], 0);
  const borrowed = ownerId > 0 && (mine <= 0 || ownerId !== mine);
  const owned = bool(o, ["visible_in_game_list"]) === true && bool(o, ["subscribed_to"]) === true;

  if (!owned && !borrowed && !installed && !(playtime > 0)) return null;

  return {
    appid: appid, name: name,
    playtime: playtime, playtime2w: playtime2w, lastPlayed: lastPlayed,
    installed: installed, owned: owned, borrowed: borrowed,
    ownerId: borrowed ? ownerId : 0,
  };
}

/**
 * appStore → LibApp[]。池 = store.allApps（数组）否则 m_mapApps.forEach 取值。
 * 每条独立 try/catch + 扫描上限（防跨进程 getter 卡渲染线程）。
 */
export function collectApps(store: any, mine: number, cap?: number): LibApp[] {
  const limit = typeof cap === "number" && cap > 0 ? Math.floor(cap) : 20000;
  const out: LibApp[] = [];
  const seen: Record<number, boolean> = {};
  let scanned = 0;

  function push(o: any): void {
    if (scanned >= limit) return;
    scanned++;
    try {
      const row = normalizeApp(o, mine);
      if (!row || seen[row.appid]) return;
      seen[row.appid] = true;
      out.push(row);
    } catch (e) { /* 单条坏数据不拖垮整墙 */ }
  }

  if (!store || typeof store !== "object") return out;
  try {
    if (Array.isArray(store.allApps)) {
      for (let i = 0; i < store.allApps.length && scanned < limit; i++) push(store.allApps[i]);
      return out;
    }
  } catch (e) { /* allApps getter 抛异常 → 走 m_mapApps */ }
  try {
    const m = store.m_mapApps;
    if (m && typeof m.forEach === "function") {
      m.forEach(function (v: any) { if (scanned < limit) push(v); });
    }
  } catch (e) { /* 池整体不可读 → 返回已收集部分 */ }
  return out;
}

// ── 成就进度 ─────────────────────────────────────────────────────────────

export interface AchProgress {
  total: number;
  unlocked: number;
  allUnlocked: boolean;
}

/** 客户端缓存条目 {total, unlocked, all_unlocked} → AchProgress；非法 = null（未知 ≠ 0）。 */
export function normalizeAchEntry(e: any): AchProgress | null {
  if (!e || typeof e !== "object") return null;
  const total = Number(e.total);
  const unlocked = Number(e.unlocked);
  if (!isFinite(total) || !isFinite(unlocked) || total < 0 || unlocked < 0) return null;
  return {
    total: Math.floor(total),
    unlocked: Math.floor(unlocked),
    allUnlocked: e.all_unlocked === true || (total > 0 && unlocked >= total),
  };
}

/** appAchievementProgressCache.m_achievementProgress.mapCache 单款读取（既有通路）。 */
export function readAchCache(appid: number): AchProgress | null {
  try {
    const g = globalThis as any;
    const st = g.appAchievementProgressCache;
    const p = st && st.m_achievementProgress;
    if (!p || !p.mapCache) return null;
    const entry = typeof p.mapCache.get === "function" ? p.mapCache.get(appid) : p.mapCache[appid];
    return normalizeAchEntry(entry);
  } catch (e) { return null; }
}

/**
 * SteamClient.Apps.GetMyAchievementsForApp 响应 → AchProgress。
 * {result:1, data:{rgAchievements:[{unlocked:boolean,...}]}}；unlocked===true 计数。
 * 取不到 = null → UI「未知」，不许折 0。
 */
export function countAchievementsResp(resp: any): AchProgress | null {
  try {
    if (!resp || resp.result !== 1) return null;
    const list = resp.data && resp.data.rgAchievements;
    if (!Array.isArray(list)) return null;
    let unlocked = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].unlocked === true) unlocked++;
    }
    return { total: list.length, unlocked: unlocked, allUnlocked: list.length > 0 && unlocked === list.length };
  } catch (e) { return null; }
}

// ── 封面 CDN ─────────────────────────────────────────────────────────────

/** 竖版海报（600x900）。 */
export function posterUrl(appid: number): string {
  return "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + appid + "/library_600x900.jpg";
}

/** 横版头图（海报 404 时的兜底）。 */
export function headerUrl(appid: number): string {
  return "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + appid + "/header.jpg";
}

/** 分钟 → 「12.3 小时」/「45 分钟」/「未玩过」。 */
export function playtimeLabel(minutes: number): string {
  const m = Number(minutes);
  if (!isFinite(m) || m <= 0) return "未玩过";
  if (m < 60) return Math.floor(m) + " 分钟";
  return (m / 60).toFixed(1) + " 小时";
}