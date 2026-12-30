/**
 * 在线趋势解析 / sparkline 纯函数回归 + 2 项变异自检。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChartData, sparklinePoints, trendSummary } from "../src/lib/trend.ts";
import { loadMutant } from "./_mutate.mjs";

const RAW = [
  [300, 30], [100, 10], [200, 20], [200, 25], // 同 ts 取最后一条
  [0, 5], [-1, 5], [400, -3], ["x", 1], [500], null, "junk",
];

test("parseChartData：升序 / 同 ts 取最后 / 非法行丢弃", () => {
  const out = parseChartData(RAW);
  assert.deepEqual(out, [[100, 10], [200, 25], [300, 30]]);
});

test("parseChartData：字符串输入 / 坏 JSON / 非数组", () => {
  assert.deepEqual(parseChartData("[[100,10],[200,20]]"), [[100, 10], [200, 20]]);
  assert.deepEqual(parseChartData("{broken"), []);
  assert.deepEqual(parseChartData('{"a":1}'), []);
  assert.deepEqual(parseChartData(null), []);
});

test("trendSummary：latest / peak；空数据 = null（未知 ≠ 0）", () => {
  assert.deepEqual(trendSummary(parseChartData(RAW)), { latest: 30, peak: 30, points: 3 });
  assert.deepEqual(trendSummary([]), { latest: null, peak: null, points: 0 });
});

test("sparklinePoints：<2 点返回空；全等值画中线；端点与纵轴方向", () => {
  assert.equal(sparklinePoints([], 100, 40), "");
  assert.equal(sparklinePoints([[1, 5]], 100, 40), "");
  const flat = sparklinePoints([[1, 5], [2, 5], [3, 5]], 100, 40);
  assert.ok(flat.split(" ").every((p) => p.endsWith(",20.0")));
  const pts = sparklinePoints([[1, 0], [2, 10]], 100, 40).split(" ");
  assert.equal(pts[0], "2.0,38.0");   // 最小值贴底
  assert.equal(pts[1], "98.0,2.0");   // 最大值贴顶（SVG y 向下）
});

// ── 变异自检 ─────────────────────────────────────────────────────────────

test("变异自检①：放行负在线数 → 非法行混入，夹具必须能判别", async () => {
  const mut = await loadMutant("../src/lib/trend.ts", [
    ["players < 0", "false"],
  ]);
  const out = mut.parseChartData(RAW);
  assert.notDeepEqual(out, [[100, 10], [200, 25], [300, 30]]);
  assert.ok(out.some((p) => p[1] < 0));
});

test("变异自检②：同 ts 改成首条优先 → 覆盖语义被改坏，夹具必须能判别", async () => {
  const mut = await loadMutant("../src/lib/trend.ts", [
    ["byTs[ts] = players;", "if (!(ts in byTs)) byTs[ts] = players;"],
  ]);
  const out = mut.parseChartData(RAW);
  const at200 = out.find((p) => p[0] === 200);
  assert.notEqual(at200[1], 25); // 原版取最后一条 25，变异体取首条 20
});