# -*- coding: utf-8 -*-
"""
后端纯逻辑回归（unittest，零网络零 Decky 依赖）+ 3 项变异自检。
跑法：python -m unittest discover -s test -p "test_*.py"
"""

import os
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gv_deck_core as core  # noqa: E402


class FakeResp:
    def __init__(self, body, status=200):
        self._body = body
        self.status = status

    def read(self, n):
        return self._body[:n]

    def close(self):
        pass


class FakeOpener:
    """按脚本依次返回响应 / 抛异常；记录每一跳的 URL。"""

    def __init__(self, script):
        self.script = list(script)
        self.calls = []

    def open(self, req, timeout=None):
        self.calls.append(req.full_url)
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def redirect(location, code=302):
    return urllib.error.HTTPError("https://steamcharts.com/x", code, "Found",
                                  {"Location": location}, None)


class TestAllowedUrl(unittest.TestCase):
    def test_accept(self):
        for u in [
            "https://steamcharts.com/app/440/chart-data",
            "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=440",
            "https://store.steampowered.com/api/appdetails?appids=440",
            "https://steamcommunity.com/profiles/1/achievements/440",
            "https://STEAMCHARTS.COM/app/440",           # 大小写不敏感
            "https://steamcharts.com:443/app/440",       # 显式 443 允许
        ]:
            self.assertTrue(core.is_allowed_url(u), u)

    def test_reject(self):
        for u in [
            "http://steamcharts.com/app/440",            # http 拒绝
            "https://evil.com/x",
            "https://evilsteamcharts.com/x",             # 伪装子串
            "https://sub.steamcharts.com/x",             # 子域不精确匹配
            "https://steamcharts.com@evil.com/x",        # userinfo 伪装
            "https://user:pw@steamcharts.com/x",         # 带凭据一律拒绝
            "https://steamcharts.com:8443/x",            # 非 443
            "ftp://steamcharts.com/x",
            "", None, 42,
        ]:
            self.assertFalse(core.is_allowed_url(u), repr(u))


class TestAppid(unittest.TestCase):
    def test_valid(self):
        for v in ["440", 440, "1", "1234567890"]:
            self.assertTrue(core.valid_appid(v), repr(v))

    def test_invalid(self):
        for v in ["0", "000", 0, "-1", "12345678901", "440;rm", "440/../../",
                  "", None, True, False, 1.5, "1e3"]:
            self.assertFalse(core.valid_appid(v), repr(v))


class TestFetch(unittest.TestCase):
    def test_plain_200(self):
        op = FakeOpener([FakeResp(b'{"a":1}')])
        r = core.fetch_url("https://steamcharts.com/app/440/chart-data", opener=op)
        self.assertTrue(r["ok"])
        self.assertEqual(r["body"], '{"a":1}')
        self.assertEqual(len(op.calls), 1)

    def test_reject_before_network(self):
        op = FakeOpener([])  # 任何 open 调用都会 IndexError
        r = core.fetch_url("https://evil.com/x", opener=op)
        self.assertFalse(r["ok"])
        self.assertEqual(op.calls, [])

    def test_size_cap(self):
        op = FakeOpener([FakeResp(b"x" * (core.MAX_BODY_BYTES + 1))])
        r = core.fetch_url("https://steamcharts.com/x", opener=op)
        self.assertFalse(r["ok"])
        self.assertIn("12MB", r["error"])

    def test_redirect_to_evil_rejected(self):
        op = FakeOpener([redirect("https://evil.com/x")])
        r = core.fetch_url("https://steamcharts.com/x", opener=op)
        self.assertFalse(r["ok"])
        self.assertIn("白名单", r["error"])
        self.assertEqual(len(op.calls), 1)  # 绝不跟出去

    def test_redirect_within_whitelist_followed(self):
        op = FakeOpener([
            redirect("https://api.steampowered.com/y"),
            FakeResp(b"ok"),
        ])
        r = core.fetch_url("https://steamcharts.com/x", opener=op)
        self.assertTrue(r["ok"])
        self.assertEqual(r["url"], "https://api.steampowered.com/y")
        self.assertEqual(len(op.calls), 2)

    def test_redirect_hop_limit(self):
        op = FakeOpener([redirect("https://steamcharts.com/h%d" % i) for i in range(6)])
        r = core.fetch_url("https://steamcharts.com/x", opener=op)
        self.assertFalse(r["ok"])
        self.assertIn("重定向", r["error"])
        self.assertEqual(len(op.calls), core.MAX_REDIRECTS + 1)

    def test_http_error_as_value(self):
        op = FakeOpener([urllib.error.HTTPError("u", 404, "Not Found", {}, None)])
        r = core.fetch_url("https://steamcharts.com/x", opener=op)
        self.assertFalse(r["ok"])
        self.assertEqual(r["status"], 404)


class TestSteamRoot(unittest.TestCase):
    def test_candidates_order_and_dedupe(self):
        env = {"STEAM_ROOT": "/custom/steam", "STEAM_PATH": "/custom/steam"}
        c = core.steam_root_candidates("/home/deck", env)
        self.assertEqual(c[0], os.path.normpath("/custom/steam"))
        self.assertEqual(len(c), len(set(c)))
        self.assertIn(os.path.normpath("/home/deck/.local/share/Steam"), c)

    def test_score_weights(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(core.score_steam_root(root)[0], 0)
            os.makedirs(os.path.join(root, "config"))
            self.assertEqual(core.score_steam_root(root)[0], 1)  # 仅 config/
            with open(os.path.join(root, "config", "loginusers.vdf"), "w") as f:
                f.write('"users"{}')
            # loginusers(3) + config 目录分不再叠加
            self.assertEqual(core.score_steam_root(root)[0], 3)
            with open(os.path.join(root, "config", "libraryfolders.vdf"), "w") as f:
                f.write('"libraryfolders"{}')
            os.makedirs(os.path.join(root, "userdata"))
            os.makedirs(os.path.join(root, "appcache"))
            with open(os.path.join(root, "appcache", "appinfo.vdf"), "w") as f:
                f.write("x")
            # 3 + 2(libraryfolders) + 2(userdata) + 1(appinfo) = 8
            self.assertEqual(core.score_steam_root(root)[0], 8)

    def test_libraryfolders_not_double_counted(self):
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "config"))
            os.makedirs(os.path.join(root, "steamapps"))
            for rel in ("config", "steamapps"):
                with open(os.path.join(root, rel, "libraryfolders.vdf"), "w") as f:
                    f.write("x")
            score, markers = core.score_steam_root(root)
            self.assertEqual(markers.count("libraryfolders.vdf"), 1)
            self.assertEqual(score, 3)  # 2 + config 目录分 1

    def test_pick_prefers_score_over_order(self):
        with tempfile.TemporaryDirectory() as home:
            weak = os.path.join(home, "weak")
            strong = os.path.join(home, ".local", "share", "Steam")
            os.makedirs(os.path.join(weak, "config"))
            os.makedirs(os.path.join(strong, "config"))
            with open(os.path.join(strong, "config", "loginusers.vdf"), "w") as f:
                f.write("x")
            got = core.pick_steam_root(home, {"STEAM_ROOT": weak})
            self.assertEqual(got, os.path.normpath(strong))


class TestCollections(unittest.TestCase):
    def _make_root(self, home):
        root = os.path.join(home, ".local", "share", "Steam")
        os.makedirs(os.path.join(root, "config"))
        with open(os.path.join(root, "config", "loginusers.vdf"), "w") as f:
            f.write("x")
        return root

    def test_find_and_read(self):
        with tempfile.TemporaryDirectory() as home:
            root = self._make_root(home)
            for acct, body in (("111", "[old]"), ("222", "[new]")):
                d = os.path.join(root, "userdata", acct, "config", "cloudstorage")
                os.makedirs(d)
                p = os.path.join(d, "cloud-storage-namespace-1.json")
                with open(p, "w", encoding="utf-8") as f:
                    f.write(body)
                os.utime(p, (1000 if acct == "111" else 2000,) * 2)
            os.makedirs(os.path.join(root, "userdata", "333"))  # 无文件的目录
            files = core.find_collection_files(root)
            self.assertEqual([f["dir"] for f in files], ["222", "111"])  # mtime 降序
            r = core.read_collections(home, {})
            self.assertTrue(r["ok"])
            self.assertEqual(r["files"][0]["content"], "[new]")  # 原样回传
            self.assertEqual(len(r["files"]), 2)

    def test_no_root(self):
        with tempfile.TemporaryDirectory() as home:
            r = core.read_collections(home, {})
            self.assertFalse(r["ok"])
            self.assertIn("Steam 根", r["error"])


class TestLaunch(unittest.TestCase):
    def test_invalid_appid_never_touches_shell(self):
        with mock.patch.object(core.shutil, "which",
                               side_effect=AssertionError("不应触碰 shell")):
            for bad in ("440;rm -rf /", "0", "", "../x"):
                r = core.launch_game(bad)
                self.assertFalse(r["ok"])

    def test_no_xdg_open(self):
        with mock.patch.object(core.shutil, "which", return_value=None):
            r = core.launch_game("440")
            self.assertFalse(r["ok"])
            self.assertIn("xdg-open", r["error"])

    def test_argv_no_shell(self):
        with mock.patch.object(core.shutil, "which", return_value="/usr/bin/xdg-open"), \
                mock.patch.object(core.subprocess, "Popen") as popen:
            self.assertTrue(core.launch_game("440")["ok"])
            args, kwargs = popen.call_args
            self.assertEqual(args[0], ["/usr/bin/xdg-open", "steam://run/440"])
            self.assertNotIn("shell", kwargs)
            self.assertTrue(core.stop_game(440)["ok"])
            args, _ = popen.call_args
            self.assertEqual(args[0], ["/usr/bin/xdg-open", "steam://stop/440"])


class TestMutationSelfCheck(unittest.TestCase):
    """变异自检：把守卫改坏 → 上面的判别夹具必须给出不同结论（证明测试不是恒绿）。"""

    def _mutant(self, replacements):
        src_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                "gv_deck_core.py")
        with open(src_path, "r", encoding="utf-8") as f:
            code = f.read()
        for old, new in replacements:
            if old not in code:
                raise AssertionError("变异目标不存在（源码已漂移，先修测试）: " + old)
            code = code.replace(old, new, 1)
        ns = {"__name__": "gv_deck_core_mutant"}
        exec(compile(code, "<mutant>", "exec"), ns)
        return ns

    def test_mutant_whitelist_removed(self):
        ns = self._mutant([("if host not in ALLOWED_HOSTS:", "if False:")])
        evil = "https://evil.com/x"
        self.assertFalse(core.is_allowed_url(evil))   # 原版拒绝
        self.assertTrue(ns["is_allowed_url"](evil))   # 变异体放行 → 夹具可判别

    def test_mutant_appid_length_unbounded(self):
        ns = self._mutant([(r'^\d{1,10}$', r'^\d+$')])
        long_id = "12345678901"
        self.assertFalse(core.valid_appid(long_id))
        self.assertTrue(ns["valid_appid"](long_id))

    def test_mutant_redirect_recheck_removed(self):
        ns = self._mutant([("if not is_allowed_url(nxt):", "if False:")])
        script = [redirect("https://evil.com/x"), FakeResp(b"pwned")]
        r_orig = core.fetch_url("https://steamcharts.com/x", opener=FakeOpener(script))
        self.assertFalse(r_orig["ok"])
        r_mut = ns["fetch_url"]("https://steamcharts.com/x", opener=FakeOpener(script))
        self.assertTrue(r_mut["ok"])  # 变异体跟出去了 → 夹具可判别


if __name__ == "__main__":
    unittest.main()