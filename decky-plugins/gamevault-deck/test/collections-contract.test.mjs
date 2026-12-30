/**
 * 分类夹解析的**跨端契约测试**（TypeScript 侧）。
 *
 * 向量文件：core/contracts/collections-cases.json —— 与 Rust core 共用同一份。
 * 同一组用例，TypeScript（Decky 插件）与 Rust（共享核心）必须给出相同结果。
 * 这才是「口径单一」的可执行证据，而不是口头纪律。
 *
 * ★ 改动解析口径时，必须同时改：向量文件 + TS 实现 + Rust 实现。
 *   只改一处 → 本测试或 Rust 侧 `collections_contract.rs` 变红。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseCollections } from "../src/lib/collections.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
// repo/decky-plugins/gamevault-deck/test → repo/core/contracts/collections-cases.json（退三级）
const VECTORS = resolve(HERE, "..", "..", "..", "core", "contracts", "collections-cases.json");

/**
 * @typedef {Object} Case
 * @property {string} name
 * @property {string} raw
 * @property {Array<{id: string, name: string, native: boolean, dynamic: boolean,
 *                  appids: number[], removed: number, updatedAt: number}>} expect
 */

/** @returns {Case[]} */
function loadCases() {
  if (!existsSync(VECTORS)) return [];
  const doc = JSON.parse(readFileSync(VECTORS, "utf8"));
  return doc.cases || [];
}

const CASES = loadCases();

test("跨端契约向量：解析结果与 Rust core 口径一致", () => {
  // ★ 向量文件是本仓的一部分，缺失 = 门禁被悄悄摘掉（假绿）→ 直接失败，不跳过。
  assert.ok(
    existsSync(VECTORS),
    `契约向量文件不存在：${VECTORS}（跨端口径就没有守卫了）`,
  );
  assert.ok(CASES.length > 0, "契约向量文件为空 —— 门禁失去意义");
  for (const c of CASES) {
    const got = parseCollections(c.raw).map((x) => ({
      id: x.id,
      name: x.name,
      native: x.native,
      dynamic: x.dynamic,
      appids: x.appids,
      removed: x.removed,
      updatedAt: x.updatedAt,
    }));
    assert.deepEqual(got, c.expect, `用例「${c.name}」与契约向量不一致`);
  }
});
