/**
 * Steam 云端分类解析（口径对齐 data-hub §⑦ / GameVault parseCollections，
 * 见 millennium-plugins/GameVault/.millennium/Dist/index.js parseCollections）：
 *   · 文件是 [key, entry] 数组；只取 key 前缀 user-collections. 的条目
 *   · entry.is_deleted === true 跳过
 *   · entry.value 是 JSON 字符串：{ id, name, added[], removed[], filterSpec? }
 *   · 有效条目 = added 减 removed（Number 化、去重、去 0）
 *   · 空夹跳过；native = id 非 uc- 前缀；dynamic = !!filterSpec
 *   · 按 updatedAt（entry.timestamp）降序
 * 与 GameVault 唯一差异：JSON 解析失败返回 []（GameVault 由调用方 catch），硬化不扩权。
 */

export interface Collection {
  id: string;
  name: string;
  native: boolean;
  dynamic: boolean;
  appids: number[];
  removed: number;
  updatedAt: number;
  filterSpec: unknown;
}

export function parseCollections(rawText: string): Collection[] {
  let root: unknown;
  try { root = JSON.parse(rawText); } catch (e) { return []; }
  if (!Array.isArray(root)) return [];
  const out: Collection[] = [];
  for (let i = 0; i < root.length; i++) {
    const pair = root[i];
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const key = String(pair[0] || "");
    if (key.indexOf("user-collections.") !== 0) continue;
    const entry = pair[1];
    if (!entry || typeof entry !== "object" || entry.is_deleted === true) continue;
    let v: any = null;
    try { v = JSON.parse(entry.value); } catch (e) { continue; }
    if (!v || typeof v !== "object") continue;
    const id = String(v.id != null ? v.id : key.slice("user-collections.".length));
    const added: unknown[] = Array.isArray(v.added) ? v.added : [];
    const removed: unknown[] = Array.isArray(v.removed) ? v.removed : [];
    const removedSet: Record<string, boolean> = {};
    for (let r = 0; r < removed.length; r++) removedSet[String(removed[r])] = true;
    const appids: number[] = [];
    const seen: Record<number, boolean> = {};
    for (let a = 0; a < added.length; a++) {
      const idn = Number(added[a]);
      if (!isFinite(idn) || !idn || seen[idn] || removedSet[String(added[a])]) continue;
      seen[idn] = true;
      appids.push(idn);
    }
    if (!appids.length) continue; // 空夹不进画廊（Steam 侧也不显示）
    out.push({
      id: id,
      name: String(v.name || id),
      native: id.indexOf("uc-") !== 0,
      dynamic: !!v.filterSpec,
      appids: appids,
      removed: removed.length,
      updatedAt: Number(entry.timestamp) || 0,
      filterSpec: v.filterSpec || null,
    });
  }
  out.sort(function (x, y) { return y.updatedAt - x.updatedAt; });
  return out;
}

/**
 * 后端 read_collections 返回的多用户文件里挑一份：
 * 目录名若能匹配当前账号 id（steamid3）优先；否则取 mtime 最新（单用户 Deck 常态）。
 */
export function pickCollectionFile(
  files: Array<{ dir: string; mtime: number; content: string }>,
  accountId: number
): { dir: string; mtime: number; content: string } | null {
  if (!Array.isArray(files) || !files.length) return null;
  if (accountId > 0) {
    for (let i = 0; i < files.length; i++) {
      if (String(files[i].dir) === String(accountId)) return files[i];
    }
  }
  let best = files[0];
  for (let i = 1; i < files.length; i++) {
    if ((files[i].mtime || 0) > (best.mtime || 0)) best = files[i];
  }
  return best;
}