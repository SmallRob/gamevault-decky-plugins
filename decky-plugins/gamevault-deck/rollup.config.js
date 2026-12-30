import deckyPlugin from "@decky/rollup";

// ★ 必须覆盖 treeshake.moduleSideEffects：@decky/rollup 默认 preset:'smallest'
//   （moduleSideEffects:false）会把 gvp-steamapi.lib.js 的 side-effect import 整个摇掉
//   —— 那个库是 IIFE 挂 globalThis.GVP，没有 ESM 导出，摇掉后价格功能静默失效。
export default deckyPlugin({
  treeshake: {
    moduleSideEffects: true,
  },
});