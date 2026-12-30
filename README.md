# gamevault-decky-plugins

GameVault Deck —— 游戏珍藏馆的 Decky Loader 轻量移植（Steam Deck 游戏模式海报墙与游戏详情）。

## 目录

- `decky-plugins/gamevault-deck/` — Decky 插件：Python 后端 `main.py` + 可离线单测的 `gv_deck_core.py`，TypeScript/React 前端 `src/`
- `millennium-plugins/GameVault/frontend/gvp-steamapi.lib.js` — 与 GameVault Millennium 插件共用的价格解析库（`src/lib/gvp.ts` 以 side-effect import 引用；`rollup.config.js` 必须保持 `treeshake.moduleSideEffects: true`，否则会被摇掉导致价格功能静默失效）
- `core/contracts/collections-cases.json` — 分类夹解析的跨端契约向量（TypeScript 侧契约测试消费）
- `LICENSE` — MIT

## 开发与验证

在 `decky-plugins/gamevault-deck/` 下执行：

```powershell
npm install
npm test                 # node --test test/*.test.mjs（含变异自检）
npm run test:backend     # python -m unittest discover -s test -p "test_*.py"（零网络）
npm run build            # rollup -c → dist/index.js
node tools/build-release.mjs   # 跑门禁并打包到 dist/GameVault-Decky-v<ver>.zip 与固定名 GameVault-Decky.zip
```

## 安装

把构建出的 `GameVault-Decky.zip` 解压到 Decky Loader 的插件目录（压缩包内顶层目录为
`gamevault-deck/`，对应 `~/homebrew/plugins/gamevault-deck/`），重启 Decky Loader 即可。
数据只读本机 Steam 目录，不登录、不上传。
