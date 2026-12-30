/**
 * GameVault Deck · Decky 制品构建器（零依赖）
 * ---------------------------------------------------------------------------
 * 产物：GameVault-Decky-v<ver>.zip（带版本发行包）+ 固定名 GameVault-Decky.zip
 *      （用于手动安装 / 分发；输出到插件目录的 dist/ 下）。
 *
 * 门禁（先跑再打包，任一失败即中止）：
 *   ① 前端纯函数回归 node --test（含变异自检）
 *   ② 后端 unittest（含变异自检，零网络）
 *   ③ rollup 构建 + dist 金丝雀：必须含 gvp-steamapi-v1 ——
 *      @decky/rollup 默认 treeshake preset:'smallest' 会把单源 GVP 库静默摇掉，
 *      这条金丝雀就是防那个坑的（rollup.config.js 的 moduleSideEffects 被改回去时必红）。
 *
 * 用法：node tools/build-release.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..');                          // .../decky-plugins/gamevault-deck
const OUT_DIR = path.join(SRC, 'dist');

const FAIL = (msg) => { console.error('\n[decky-build] ' + msg + '\n'); process.exit(1); };
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// ── 0. 版本单源：package.json（Decky 的 plugin.json 无版本字段）─────────────
const pj = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8'));
const version = String(pj.version || '').trim();
if (!/^\d+(\.\d+)+$/.test(version)) FAIL(`package.json 版本号非法：${version}`);

function gate(name, cmd, args) {
    const r = spawnSync(cmd, args, { cwd: SRC, stdio: 'inherit', shell: false });
    if (r.error) FAIL(`门禁「${name}」无法启动：${r.error.message}`);
    if (r.status !== 0) FAIL(`门禁「${name}」失败（exit ${r.status}），发布中止`);
    console.log(`门禁 ✓ ${name}`);
}

// ── 1. 门禁：两套测试 + 构建 ───────────────────────────────────────────────
gate('前端纯函数回归（node --test，含变异自检）', process.execPath, ['--test', 'test/*.test.mjs']);
gate('后端 unittest（含变异自检，零网络）', 'python', ['-m', 'unittest', 'discover', '-s', 'test', '-p', 'test_*.py']);
const rollupBin = path.join(SRC, 'node_modules', 'rollup', 'dist', 'bin', 'rollup');
if (!fs.existsSync(rollupBin)) FAIL('缺 node_modules/rollup（先 npm install）');
gate('rollup 构建', process.execPath, [rollupBin, '-c']);

const distJs = path.join(SRC, 'dist', 'index.js');
if (!fs.existsSync(distJs)) FAIL('构建后仍无 dist/index.js');
const distText = fs.readFileSync(distJs, 'utf8');
// 金丝雀：GVP 单源库必须在包里（treeshake 把它摇掉时这里必红）
if (!distText.includes('gvp-steamapi-v1')) {
    FAIL('dist/index.js 缺少 gvp-steamapi-v1 —— GVP 单源库被 tree-shake 摇掉了。\n' +
        '  检查 rollup.config.js 是否保持 treeshake.moduleSideEffects:true');
}
console.log('金丝雀 ✓ dist 含 GVP 单源库（gvp-steamapi-v1）');

// ── 2. 组装条目（Decky 插件目录布局：解压即 ~/homebrew/plugins/gamevault-deck/）──
const ROOT = 'gamevault-deck';
const FILES = ['plugin.json', 'main.py', 'gv_deck_core.py', 'dist/index.js'];
const entries = [];
for (const rel of FILES) {
    const abs = path.join(SRC, rel);
    if (!fs.existsSync(abs)) FAIL(`缺文件：${rel}`);
    entries.push({ name: `${ROOT}/${rel}`, data: fs.readFileSync(abs) });
}

// ── 3. 写 ZIP（local header + central directory，条目名正斜杠；
//      与 GameVault build-lazy.mjs 同一套零依赖写法 —— Compress-Archive 会跳过
//      隐藏项且条目分隔符不稳，不用）─────────────────────────────────────────
const CRC_TABLE = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c;
    }
    return t;
})();
function crc32(buf) {
    let crc = -1;
    for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
}

const now = new Date();
const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;

const local = [];
const central = [];
let offset = 0;
for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const comp = zlib.deflateRawSync(e.data, { level: 9 });
    const useStore = comp.length >= e.data.length;
    const body = useStore ? e.data : comp;
    const method = useStore ? 0 : 8;
    const crc = crc32(e.data);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);            // UTF-8 文件名
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    local.push(lh, nameBuf, body);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE((0o644 << 16) >>> 0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);

    offset += 30 + nameBuf.length + body.length;
}
const cdBuf = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(0, 4);
end.writeUInt16LE(0, 6);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(cdBuf.length, 12);
end.writeUInt32LE(offset, 16);
end.writeUInt16LE(0, 20);
const zip = Buffer.concat([...local, cdBuf, end]);

// ── 4. 自校验：读回 zip 逐条解压比对 ──────────────────────────────────────
function readZip(buf) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= 0; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) FAIL('自校验失败：找不到 ZIP 中央目录结尾');
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    const out = [];
    for (let i = 0; i < count; i++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) FAIL('自校验失败：中央目录项损坏');
        const method = buf.readUInt16LE(p + 10);
        const csize = buf.readUInt32LE(p + 20);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const cmtLen = buf.readUInt16LE(p + 32);
        const lho = buf.readUInt32LE(p + 42);
        const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
        const dataStart = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
        const raw = buf.subarray(dataStart, dataStart + csize);
        out.push({ name, data: method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw) });
        p += 46 + nameLen + extraLen + cmtLen;
    }
    return out;
}
const back = readZip(zip);
if (back.length !== entries.length) FAIL(`自校验失败：条目数 ${back.length} ≠ ${entries.length}`);
for (let i = 0; i < entries.length; i++) {
    if (back[i].name !== entries[i].name) FAIL(`自校验失败：条目名错位 ${back[i].name}`);
    if (sha256(back[i].data) !== sha256(entries[i].data)) FAIL(`自校验失败：内容不一致 ${back[i].name}`);
}

// ── 5. 落盘 ────────────────────────────────────────────────────────────────
fs.mkdirSync(OUT_DIR, { recursive: true });
const outName = `GameVault-Decky-v${version}.zip`;
fs.writeFileSync(path.join(OUT_DIR, outName), zip);
const FIXED = 'GameVault-Decky.zip';
fs.writeFileSync(path.join(OUT_DIR, FIXED), zip);

console.log(`\nDecky 包: ${outName}`);
console.log(`大小:     ${zip.length} 字节（${(zip.length / 1024).toFixed(1)} KB）`);
console.log(`SHA-256:  ${sha256(zip)}`);
console.log(`条目数:   ${entries.length}（自校验逐条 SHA-256 一致）`);
console.log(`输出:     ${path.join(OUT_DIR, outName)}`);
console.log(`          ${path.join(OUT_DIR, FIXED)}（固定名）`);