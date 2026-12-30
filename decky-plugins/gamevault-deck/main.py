# -*- coding: utf-8 -*-
"""
GameVault Deck · Decky Loader 后端入口

薄壳：所有逻辑在 gv_deck_core.py（可离线单测）；这里只做
  · 生命周期（_main / _unload / _uninstall）
  · 把同步 IO 丢进 executor，绝不阻塞 Decky 事件循环
  · 把异常当返回值（{ok: False, error}），与 GameVault 后端同一纪律。
"""

import asyncio
import os
import sys

_PLUGIN_DIR = os.path.dirname(os.path.realpath(__file__))
if _PLUGIN_DIR not in sys.path:
    sys.path.insert(0, _PLUGIN_DIR)

import gv_deck_core as core  # noqa: E402
import decky  # noqa: E402


class Plugin:
    async def get_env(self):
        """前端探测：Steam 根 / home / 平台（诊断用，不含任何凭据）。"""
        try:
            home = os.path.expanduser("~")
            root = await asyncio.get_event_loop().run_in_executor(
                None, core.pick_steam_root)
            return {"ok": True, "home": home, "steam_root": root or "",
                    "platform": sys.platform, "error": ""}
        except Exception as e:
            return {"ok": False, "home": "", "steam_root": "",
                    "platform": sys.platform, "error": str(e)}

    async def fetch_url(self, url):
        """代取白名单内的远程 JSON（价格 / 在线趋势 / 成就 SSR）。"""
        try:
            return await asyncio.get_event_loop().run_in_executor(
                None, core.fetch_url, url)
        except Exception as e:
            return {"ok": False, "status": 0, "body": "", "url": str(url),
                    "error": str(e)}

    async def read_collections(self):
        """Steam 云端分类文件：定位 + 原样回传（解析在前端）。"""
        try:
            return await asyncio.get_event_loop().run_in_executor(
                None, core.read_collections)
        except Exception as e:
            return {"ok": False, "root": "", "files": [], "error": str(e)}

    async def launch_game(self, appid):
        try:
            return core.launch_game(appid)
        except Exception as e:
            return {"ok": False, "error": str(e)}

    async def stop_game(self, appid):
        try:
            return core.stop_game(appid)
        except Exception as e:
            return {"ok": False, "error": str(e)}

    async def _main(self):
        decky.logger.info("GameVault Deck loaded (home=%s)" % decky.DECKY_USER_HOME)

    async def _unload(self):
        decky.logger.info("GameVault Deck unloaded")

    async def _uninstall(self):
        decky.logger.info("GameVault Deck uninstalled")