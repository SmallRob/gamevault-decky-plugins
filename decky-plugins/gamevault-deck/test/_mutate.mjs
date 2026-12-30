/**
 * 变异自检公共工具：读纯函数库源码 → 定点注入一处违规 → 写到临时 .mts →
 * 动态 import。测试用「同一判别夹具在变异体上必须得出不同结果」证明夹具能杀死变异。
 * 临时文件在系统 tmpdir，不进工作区。
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * @param {string} relSource 相对本文件的源文件路径（../src/lib/*.ts）
 * @param {Array<[string,string]>} replacements [原文, 替换] 列表；原文不存在 = 立即抛错
 */
export async function loadMutant(relSource, replacements) {
  const srcPath = fileURLToPath(new URL(relSource, import.meta.url));
  let code = readFileSync(srcPath, "utf8");
  for (const [from, to] of replacements) {
    if (!code.includes(from)) throw new Error("变异目标不存在（源码已漂移，先修测试）: " + from);
    code = code.replace(from, to);
  }
  const dir = mkdtempSync(join(tmpdir(), "gvd-mut-"));
  const file = join(dir, "mutant.mts");
  writeFileSync(file, code, "utf8");
  return import(pathToFileURL(file).href);
}