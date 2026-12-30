/**
 * 分类解析口径回归（对齐 data-hub §⑦ / GameVault parseCollections）+ 2 项变异自检。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCollections, pickCollectionFile } from "../src/lib/collections.ts";
import { loadMutant } from "./_mutate.mjs";

const RAW = JSON.stringify([
  ["user-collections.uc-1", { timestamp: 200, value: JSON.stringify({ id: "uc-1", name: "精选", added: [10, 20, "20", 0, "x", 30], removed: [20] }) }],
  ["user-collections.favorite", { timestamp: 300, value: JSON.stringify({ id: "favorite", name: "最爱", added: [10] }) }],
  ["user-collections.from-tag-1", { timestamp: 100, value: JSON.stringify({ id: "from-tag-1", name: "标签夹", added: [42], filterSpec: { nTags: 1 } }) }],
  ["user-collections.uc-dead", { timestamp: 999, is_deleted: true, value: JSON.stringify({ id: "uc-dead", name: "已删", added: [1] }) }],
  ["user-collections.uc-empty", { timestamp: 50, value: JSON.stringify({ id: "uc-empty", name: "空夹", added: [], removed: [] }) }],
  ["user-collections.uc-bad", { timestamp: 60, value: "{not json" }],
  ["other-key", { timestamp: 1, value: "{}" }],
  ["user-collections.uc-noid", { timestamp: 10, value: JSON.stringify({ name: "无 id", added: [7] }) }],
]);

test("口径：前缀过滤 / is_deleted / added-removed / 去重去0 / 空夹跳过 / 坏 value 跳过", () => {
  const out = parseCollections(RAW);
  assert.equal(out.length, 4);
  // updatedAt 降序
  assert.deepEqual(out.map((c) => c.id), ["favorite", "uc-1", "from-tag-1", "uc-noid"]);
  const uc1 = out.find((c) => c.id === "uc-1");
  assert.deepEqual(uc1.appids, [10, 30]); // 20 被 removed 减掉；"20" 去重；0/"x" 丢弃
  assert.equal(uc1.removed, 1);
  assert.equal(uc1.native, false);
  assert.equal(uc1.dynamic, false);
});

test("native / dynamic 徽标口径", () => {
  const out = parseCollections(RAW);
  const fav = out.find((c) => c.id === "favorite");
  const tag = out.find((c) => c.id === "from-tag-1");
  assert.equal(fav.native, true);
  assert.equal(tag.native, true);
  assert.equal(tag.dynamic, true);
  assert.deepEqual(tag.appids, [42]);
});

test("id 缺失回退 key 后缀；name 缺失回退 id", () => {
  const out = parseCollections(RAW);
  const noid = out.find((c) => c.id === "uc-noid");
  assert.ok(noid);
  assert.equal(noid.name, "无 id");
  const out2 = parseCollections(JSON.stringify([
    ["user-collections.uc-x", { timestamp: 1, value: JSON.stringify({ added: [5] }) }],
  ]));
  assert.equal(out2[0].id, "uc-x");
  assert.equal(out2[0].name, "uc-x");
});

test("非法输入：坏 JSON / 非数组 root → []", () => {
  assert.deepEqual(parseCollections("{broken"), []);
  assert.deepEqual(parseCollections('{"a":1}'), []);
  assert.deepEqual(parseCollections("null"), []);
});

test("pickCollectionFile：账号目录优先，否则 mtime 最新", () => {
  const files = [
    { dir: "111", mtime: 100, content: "a" },
    { dir: "222", mtime: 300, content: "b" },
    { dir: "333", mtime: 200, content: "c" },
  ];
  assert.equal(pickCollectionFile(files, 111).dir, "111");
  assert.equal(pickCollectionFile(files, 999).dir, "222");
  assert.equal(pickCollectionFile(files, 0).dir, "222");
  assert.equal(pickCollectionFile([], 0), null);
});

// ── 变异自检：证明上面的夹具能杀死「口径被改坏」的变异体 ──────────────────

test("变异自检①：去掉 is_deleted 跳过 → 已删夹复活，夹具必须能判别", async () => {
  const mut = await loadMutant("../src/lib/collections.ts", [
    ["|| entry.is_deleted === true) continue;", "|| false) continue;"],
  ]);
  const out = mut.parseCollections(RAW);
  assert.notEqual(out.length, 4); // 原版 4，变异体 5（uc-dead 复活）
  assert.ok(out.some((c) => c.id === "uc-dead"));
});

test("变异自检②：去掉 removed 减法 → 被移出的 appid 复活，夹具必须能判别", async () => {
  const mut = await loadMutant("../src/lib/collections.ts", [
    ["removedSet[String(added[a])]", "false"],
  ]);
  const out = mut.parseCollections(RAW);
  const uc1 = out.find((c) => c.id === "uc-1");
  assert.notDeepEqual(uc1.appids, [10, 30]);
  assert.ok(uc1.appids.includes(20));
});