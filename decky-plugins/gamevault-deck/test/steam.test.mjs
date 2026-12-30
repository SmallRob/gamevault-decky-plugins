/**
 * 库采集 / 成就口径回归（对齐 GameVault normalize/collectLibrary 轻量子集）+ 变异自检。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collectApps, countAchievementsResp, normalizeAchEntry, normalizeApp,
  playtimeLabel, readAchCache,
} from "../src/lib/steam.ts";
import { loadMutant } from "./_mutate.mjs";

const OWNED = {
  appid: 440, display_name: "Team Fortress 2",
  visible_in_game_list: true, subscribed_to: true,
  minutes_playtime_forever: 738, installed: true,
};

test("normalizeApp：自有判定 = visible && subscribed", () => {
  const a = normalizeApp(OWNED, 0);
  assert.equal(a.appid, 440);
  assert.equal(a.name, "Team Fortress 2");
  assert.equal(a.owned, true);
  assert.equal(a.borrowed, false);
  assert.equal(a.playtime, 738);
  assert.equal(a.installed, true);
  const notMine = normalizeApp({ appid: 1, display_name: "X", visible_in_game_list: true, subscribed_to: false }, 0);
  assert.equal(notMine, null); // 非自有 / 未安装 / 0 时长 → 丢弃
});

test("normalizeApp：owner_account_id > 0 = 家庭借用；mine 相同则不算借", () => {
  const o = { appid: 7, m_unAppID: 7, strName: "Borrowed", owner_account_id: 123 };
  assert.equal(normalizeApp(o, 0).borrowed, true);
  assert.equal(normalizeApp(o, 456).borrowed, true);
  const mine = normalizeApp(o, 123);
  assert.equal(mine, null); // owner 是自己但无自有位/安装/时长 → 丢弃
});

test("normalizeApp：display_status 4/11 并集补安装位", () => {
  const a = normalizeApp({ appid: 9, name: "Ready", display_status: 11 }, 0);
  assert.equal(a.installed, true);
  const b = normalizeApp({ appid: 9, name: "Running", display_status: 4 }, 0);
  assert.equal(b.installed, true);
});

test("normalizeApp：系统组件过滤 / 名称兜底 / 非法 appid", () => {
  assert.equal(normalizeApp({ appid: 1, display_name: "Proton 9.0", installed: true }, 0), null);
  assert.equal(normalizeApp({ appid: 2, display_name: "Steam Linux Runtime 3.0", installed: true }, 0), null);
  assert.equal(normalizeApp({ display_name: "无 id" }, 0), null);
  assert.equal(normalizeApp(null, 0), null);
  const a = normalizeApp({ appid: 5, installed: true }, 0);
  assert.equal(a.name, "App 5");
});

test("collectApps：allApps 池 + 去重 + m_mapApps 兜底 + 扫描上限", () => {
  const store = { allApps: [OWNED, OWNED, { appid: 10, name: "A", installed: true }] };
  assert.deepEqual(collectApps(store, 0).map((a) => a.appid), [440, 10]);

  const mapStore = { m_mapApps: new Map([[20, { appid: 20, name: "B", installed: true }]]) };
  assert.deepEqual(collectApps(mapStore, 0).map((a) => a.appid), [20]);

  const many = { allApps: [1, 2, 3, 4, 5].map((i) => ({ appid: i, name: "G" + i, installed: true })) };
  assert.equal(collectApps(many, 0, 2).length, 2);
  assert.deepEqual(collectApps(null, 0), []);
});

test("collectApps：抛异常的 getter 不拖垮整墙", () => {
  const evil = {};
  Object.defineProperty(evil, "appid", { get() { throw new Error("cross-process"); } });
  const store = { allApps: [evil, OWNED] };
  assert.deepEqual(collectApps(store, 0).map((a) => a.appid), [440]);
});

test("成就：缓存条目规范化（未知 ≠ 0）", () => {
  assert.deepEqual(normalizeAchEntry({ total: 10, unlocked: 10, all_unlocked: true }),
    { total: 10, unlocked: 10, allUnlocked: true });
  assert.deepEqual(normalizeAchEntry({ total: 10, unlocked: 3 }),
    { total: 10, unlocked: 3, allUnlocked: false });
  assert.equal(normalizeAchEntry(null), null);
  assert.equal(normalizeAchEntry({ total: "x", unlocked: 1 }), null);
});

test("成就：GetMyAchievementsForApp 响应计数（unlocked===true）", () => {
  const resp = { result: 1, data: { rgAchievements: [{ unlocked: true }, { unlocked: false }, {}] } };
  assert.deepEqual(countAchievementsResp(resp), { total: 3, unlocked: 1, allUnlocked: false });
  assert.deepEqual(countAchievementsResp({ result: 1, data: { rgAchievements: [] } }),
    { total: 0, unlocked: 0, allUnlocked: false });
  assert.equal(countAchievementsResp({ result: 0 }), null);
  assert.equal(countAchievementsResp(null), null);
  assert.equal(countAchievementsResp({ result: 1, data: {} }), null);
});

test("成就：readAchCache 走 mapCache.get（读后清理全局）", () => {
  globalThis.appAchievementProgressCache = {
    m_achievementProgress: { mapCache: new Map([[42, { total: 5, unlocked: 2 }]]) },
  };
  try {
    assert.deepEqual(readAchCache(42), { total: 5, unlocked: 2, allUnlocked: false });
    assert.equal(readAchCache(43), null);
  } finally {
    delete globalThis.appAchievementProgressCache;
  }
  assert.equal(readAchCache(42), null);
});

test("时长文案", () => {
  assert.equal(playtimeLabel(0), "未玩过");
  assert.equal(playtimeLabel(45), "45 分钟");
  assert.equal(playtimeLabel(738), "12.3 小时");
});

// ── 变异自检 ─────────────────────────────────────────────────────────────

test("变异自检①：去掉 display_status 并集 → 已装游戏被判未装，夹具必须能判别", async () => {
  const mut = await loadMutant("../src/lib/steam.ts", [
    ["if (ds === 4 || ds === 11) installed = true;", "if (false) installed = true;"],
  ]);
  const a = mut.normalizeApp({ appid: 9, name: "Ready", display_status: 11 }, 0);
  assert.notEqual(a && a.installed, true);
});

test("变异自检②：自有判定改成或 → 非自有游戏混进库，夹具必须能判别", async () => {
  const mut = await loadMutant("../src/lib/steam.ts", [
    ['bool(o, ["visible_in_game_list"]) === true && bool(o, ["subscribed_to"]) === true',
     'bool(o, ["visible_in_game_list"]) === true || bool(o, ["subscribed_to"]) === true'],
  ]);
  const a = mut.normalizeApp({ appid: 1, display_name: "X", visible_in_game_list: true, subscribed_to: false }, 0);
  assert.notEqual(a, null); // 原版丢弃，变异体收留
});