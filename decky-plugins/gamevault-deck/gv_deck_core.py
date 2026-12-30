# -*- coding: utf-8 -*-
"""
GameVault Deck · 后端纯逻辑库（可离线单测，不 import decky）

职责与 GameVault Millennium 后端同一纪律，但只做 Decky 轻量子集：
  1. fetch_url   —— 代取远程数据（域名白名单 / https-only / 443 / 12MB 上限 /
                    手动跟跳 ≤5 且逐跳复核白名单）。urllib 禁自动重定向。
  2. read_collections —— 定位 Steam 云端分类文件并**原样回传**（解析在前端，
                    口径对齐 data-hub §⑦ / GameVault parseCollections）。
  3. launch_game / stop_game —— xdg-open steam://run|stop/<appid>，
                    appid 纯数字校验，零 shell 拼接。
  4. Steam 根探测 —— 候选打分（标志文件权重对齐 GameVault main.lua
                    steam_root_score：loginusers.vdf(3) > userdata/(2) ==
                    libraryfolders.vdf(2) > appinfo.vdf(1) > config/(1)）。

所有对外函数把错误当返回值（{ok: False, error: ...}），绝不向上抛异常。
"""

import os
import re
import shutil
import subprocess
import urllib.error
import urllib.parse
import urllib.request

# fetch 白名单子集（GameVault main.lua ALLOWED_HOSTS 的轻量版：
# 价格/新闻走官方接口，趋势走 steamcharts，成就 SSR 走 steamcommunity）。
ALLOWED_HOSTS = {
    "steamcharts.com",
    "api.steampowered.com",
    "store.steampowered.com",
    "steamcommunity.com",
}

MAX_BODY_BYTES = 12 * 1024 * 1024   # 12MB 上限（对齐 GameVault FetchUrl）
MAX_REDIRECTS = 5                   # 手动跟跳 ≤5，逐跳复核白名单
FETCH_TIMEOUT = 15                  # 秒
MAX_COLLECTION_BYTES = 8 * 1024 * 1024  # 分类文件单文件读取上限

_APPID_RE = re.compile(r"^\d{1,10}$")


def valid_appid(value):
    """纯数字 appid（1~10 位且 >0）。接受 str/int，其余一律 False。"""
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        value = str(value)
    if not isinstance(value, str):
        return False
    if not _APPID_RE.match(value):
        return False
    return int(value) > 0


def is_allowed_url(url):
    """https + 白名单域名精确匹配 + 端口只允许默认/443 + 禁 userinfo。

    拒绝形态（逐条有单测）：http、非白名单域、伪装子域（evilsteamcharts.com）、
    userinfo 伪装（https://steamcharts.com@evil.com/）、非 443 端口。
    """
    if not isinstance(url, str) or not url:
        return False
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    if parts.scheme != "https":
        return False
    if parts.username is not None or parts.password is not None:
        return False
    host = (parts.hostname or "").lower()
    if host not in ALLOWED_HOSTS:
        return False
    try:
        port = parts.port
    except ValueError:
        return False
    if port is not None and port != 443:
        return False
    return True


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """禁自动重定向：30x 会变成 HTTPError 抛回来，由 fetch_url 手动复核跟跳。"""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _default_opener():
    return urllib.request.build_opener(_NoRedirect)


def fetch_url(url, opener=None):
    """代取远程 JSON 文本。返回 {ok, status, body, url, error}。

    opener 可注入（单测用假 opener 验证跟跳/上限逻辑，不打真网络）。
    """
    if not is_allowed_url(url):
        return {"ok": False, "status": 0, "body": "", "url": url,
                "error": "URL 不在白名单（https + 指定域名 + 443）"}
    op = opener if opener is not None else _default_opener()
    current = url
    for _hop in range(MAX_REDIRECTS + 1):
        req = urllib.request.Request(
            current, headers={"User-Agent": "GameVaultDeck/0.1"})
        try:
            resp = op.open(req, timeout=FETCH_TIMEOUT)
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308):
                loc = e.headers.get("Location") if e.headers else None
                if not loc:
                    return {"ok": False, "status": e.code, "body": "",
                            "url": current, "error": "重定向缺 Location"}
                nxt = urllib.parse.urljoin(current, loc)
                # 逐跳复核：跳到白名单外 = 立即拒绝，绝不跟出去
                if not is_allowed_url(nxt):
                    return {"ok": False, "status": e.code, "body": "",
                            "url": current, "error": "重定向目标不在白名单"}
                current = nxt
                continue
            return {"ok": False, "status": e.code, "body": "",
                    "url": current, "error": "HTTP %d" % e.code}
        except Exception as e:  # 网络层错误一律当返回值
            return {"ok": False, "status": 0, "body": "",
                    "url": current, "error": str(e)}
        try:
            data = resp.read(MAX_BODY_BYTES + 1)
        except Exception as e:
            return {"ok": False, "status": 0, "body": "",
                    "url": current, "error": str(e)}
        finally:
            try:
                resp.close()
            except Exception:
                pass
        if len(data) > MAX_BODY_BYTES:
            return {"ok": False, "status": 200, "body": "",
                    "url": current, "error": "响应超过 12MB 上限"}
        status = getattr(resp, "status", None) or getattr(resp, "code", 200)
        return {"ok": True, "status": status,
                "body": data.decode("utf-8", "replace"),
                "url": current, "error": ""}
    return {"ok": False, "status": 0, "body": "", "url": current,
            "error": "重定向超过 %d 跳" % MAX_REDIRECTS}


# ── Steam 根探测（Deck 优先） ─────────────────────────────────────────────

def steam_root_candidates(home, env=None):
    """候选根：STEAM_ROOT / STEAM_PATH 环境变量 > Deck/Linux 平台默认位置。"""
    env = env if env is not None else os.environ
    out = []
    seen = set()

    def add(path):
        if not path:
            return
        norm = os.path.normpath(path)
        if norm in seen:
            return
        seen.add(norm)
        out.append(norm)

    add(env.get("STEAM_ROOT"))
    add(env.get("STEAM_PATH"))
    if home:
        add(os.path.join(home, ".local", "share", "Steam"))
        add(os.path.join(home, ".steam", "steam"))
        add(os.path.join(home, ".steam", "root"))
    return out


def score_steam_root(root):
    """标志文件打分（权重对齐 GameVault main.lua steam_root_score）。

    loginusers.vdf(3)；libraryfolders.vdf(2)（config/ 或 steamapps/ 任一，
    不叠加）；appinfo.vdf(1)；userdata/(2)；config/(1)（仅当 loginusers
    未命中，即 score<3 时）。返回 (score, markers)。
    """
    score = 0
    markers = []
    if os.path.isfile(os.path.join(root, "config", "loginusers.vdf")):
        score += 3
        markers.append("loginusers.vdf")
    if (os.path.isfile(os.path.join(root, "config", "libraryfolders.vdf"))
            or os.path.isfile(os.path.join(root, "steamapps", "libraryfolders.vdf"))):
        score += 2
        markers.append("libraryfolders.vdf")
    if os.path.isfile(os.path.join(root, "appcache", "appinfo.vdf")):
        score += 1
        markers.append("appinfo.vdf")
    if os.path.isdir(os.path.join(root, "userdata")):
        score += 2
        markers.append("userdata/")
    if score < 3 and os.path.isdir(os.path.join(root, "config")):
        score += 1
        markers.append("config/")
    return score, markers


def pick_steam_root(home=None, env=None):
    """得分最高且 >0 的候选根；同分取候选顺序靠前者。找不到返回 None。"""
    home = home if home is not None else os.path.expanduser("~")
    best = None
    best_score = 0
    for cand in steam_root_candidates(home, env):
        score, _markers = score_steam_root(cand)
        if score > best_score:
            best = cand
            best_score = score
    return best


# ── 分类只读 ─────────────────────────────────────────────────────────────

_COLL_RELPATH = os.path.join("config", "cloudstorage",
                             "cloud-storage-namespace-1.json")


def find_collection_files(root):
    """枚举 <root>/userdata/<目录名>/config/cloudstorage/cloud-storage-namespace-1.json。

    目录名不保证等于账号 id（GameVault 同一结论）→ 全部返回，由前端挑选。
    返回 [{dir, path, mtime, size}]，按 mtime 降序。只读，绝不写入。
    """
    out = []
    ud = os.path.join(root, "userdata")
    try:
        entries = sorted(os.listdir(ud))
    except OSError:
        return out
    for name in entries:
        path = os.path.join(ud, name, _COLL_RELPATH)
        try:
            st = os.stat(path)
        except OSError:
            continue
        if not os.path.isfile(path):
            continue
        out.append({"dir": name, "path": path,
                    "mtime": int(st.st_mtime), "size": st.st_size})
    out.sort(key=lambda x: x["mtime"], reverse=True)
    return out


def read_collections(home=None, env=None):
    """定位 Steam 根 + 原样回传分类文件内容（解析在前端，对齐 GameVault 纪律）。"""
    root = pick_steam_root(home, env)
    if not root:
        return {"ok": False, "root": "", "files": [],
                "error": "未找到 Steam 根目录"}
    files = []
    for meta in find_collection_files(root):
        if meta["size"] > MAX_COLLECTION_BYTES:
            continue
        try:
            with open(meta["path"], "r", encoding="utf-8", errors="replace") as f:
                content = f.read(MAX_COLLECTION_BYTES + 1)
        except OSError:
            continue
        if len(content.encode("utf-8", "replace")) > MAX_COLLECTION_BYTES:
            continue
        files.append({"dir": meta["dir"], "mtime": meta["mtime"],
                      "content": content})
    if not files:
        return {"ok": False, "root": root, "files": [],
                "error": "userdata 下没有分类文件"}
    return {"ok": True, "root": root, "files": files, "error": ""}


# ── 启动 / 停止 ──────────────────────────────────────────────────────────

def _steam_open(action, appid):
    if not valid_appid(appid):
        return {"ok": False, "error": "appid 非法（须为 1~10 位纯数字）"}
    xdg = shutil.which("xdg-open")
    if not xdg:
        return {"ok": False,
                "error": "xdg-open 不可用（仅 Linux / Steam Deck 环境支持）"}
    url = "steam://%s/%s" % (action, str(appid))
    try:
        subprocess.Popen([xdg, url], stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)
    except Exception as e:
        return {"ok": False, "error": str(e)}
    return {"ok": True, "error": ""}


def launch_game(appid):
    return _steam_open("run", appid)


def stop_game(appid):
    return _steam_open("stop", appid)