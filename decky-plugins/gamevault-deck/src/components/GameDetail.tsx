/**
 * 游戏详情页（路由 /gamevault-deck/app/:appid）：
 * 时长 / 成就进度 / 商店价格（GVP.steamapi 单源）/ 在线趋势（steamcharts）/ 启动·停止。
 * 口径诚实铁律：取不到 = 「未知」/「暂无价格」，绝不折 0 / 折免费。
 */
import { toaster } from "@decky/api";
import { ButtonItem, Navigation } from "@decky/ui";
import { useEffect, useState } from "react";
import { fetchUrl, launchGame, stopGame } from "../backend";
import { steamapi } from "../lib/gvp";
import {
  AchProgress, collectApps, countAchievementsResp, headerUrl, LibApp,
  playtimeLabel, readAchCache,
} from "../lib/steam";
import { parseChartData, sparklinePoints, TrendPoint, trendSummary } from "../lib/trend";

const PAGE: Record<string, any> = {
  height: "100vh", overflow: "auto", boxSizing: "border-box",
  background: "#0e141b", color: "#dfe3e8", padding: "24px 40px",
};
const CARD: Record<string, any> = {
  background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.08)",
  borderRadius: "8px", padding: "12px 16px", marginBottom: "12px",
};
const LABEL: Record<string, any> = { fontSize: "12px", color: "#8f98a0", marginBottom: "6px" };
const BTN_ROW: Record<string, any> = { display: "flex", gap: "10px", flexWrap: "wrap", maxWidth: "560px" };

interface RouteProps {
  match?: { params?: { appid?: string } };
}

async function loadAchievements(appid: number): Promise<AchProgress | null> {
  const cached = readAchCache(appid);
  if (cached) return cached;
  try {
    const sc = (globalThis as any).SteamClient;
    if (sc && sc.Apps && typeof sc.Apps.GetMyAchievementsForApp === "function") {
      const resp = await sc.Apps.GetMyAchievementsForApp(appid);
      return countAchievementsResp(resp);
    }
  } catch (e) { /* 拿不到 = 未知 */ }
  return null;
}

export default function GameDetail(props: RouteProps) {
  const appidStr = (props.match && props.match.params && props.match.params.appid) || "";
  const valid = /^\d{1,10}$/.test(appidStr) && Number(appidStr) > 0;
  const appid = valid ? Number(appidStr) : 0;

  const [app, setApp] = useState<LibApp | null>(null);
  const [ach, setAch] = useState<AchProgress | null>(null);
  const [achDone, setAchDone] = useState(false);
  const [price, setPrice] = useState("加载中…");
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [trendDone, setTrendDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(function () {
    if (!appid) return;
    let alive = true;

    const list = collectApps((globalThis as any).appStore, 0);
    const found = list.find(function (a) { return a.appid === appid; }) || null;
    setApp(found);

    loadAchievements(appid).then(function (r) {
      if (alive) { setAch(r); setAchDone(true); }
    });

    // 价格：GVP.steamapi（单源复用 GameVault 纯解析库）+ 后端代取
    const api = steamapi();
    if (api) {
      const url = api.buildAppdetailsUrl([appid]);
      fetchUrl(url).then(function (r) {
        if (!alive) return;
        if (!r || !r.ok) { setPrice("暂无价格"); return; }
        const parsed = api.parseAppdetails(r.body);
        const row = parsed.ok ? parsed.map[String(appid)] : null;
        setPrice(row ? api.priceLabel(row) : "暂无价格");
      }).catch(function () { if (alive) setPrice("暂无价格"); });
    } else {
      setPrice("暂无价格");
    }

    // 在线趋势：steamcharts chart-data（后端代取，绕 CORS）
    fetchUrl("https://steamcharts.com/app/" + appid + "/chart-data").then(function (r) {
      if (!alive) return;
      setTrend(r && r.ok ? parseChartData(r.body) : []);
      setTrendDone(true);
    }).catch(function () { if (alive) { setTrend([]); setTrendDone(true); } });

    return function () { alive = false; };
  }, [appid]);

  if (!valid) {
    return (
      <div style={PAGE}>
        <div style={CARD}>非法 appid</div>
        <ButtonItem layout="below" onClick={function () { Navigation.NavigateBack(); }}>返回</ButtonItem>
      </div>
    );
  }

  const name = app ? app.name : "App " + appid;
  const installed = !!(app && app.installed);
  const sum = trendSummary(trend);
  const points = sparklinePoints(trend, 520, 90);

  async function doLaunch(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const r = await launchGame(appidStr);
      if (r && r.ok) {
        toaster.toast({ title: "游戏珍藏馆", body: "已请求启动 " + name });
      } else {
        toaster.toast({ title: "启动失败", body: (r && r.error) || "未知错误" });
      }
    } finally { setBusy(false); }
  }

  async function doStop(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const r = await stopGame(appidStr);
      if (!r || !r.ok) {
        toaster.toast({ title: "停止失败", body: (r && r.error) || "未知错误" });
      }
    } finally { setBusy(false); }
  }

  return (
    <div style={PAGE}>
      <div style={{ maxWidth: "560px", marginBottom: "16px" }}>
        <img
          src={headerUrl(appid)}
          alt={name}
          style={{ width: "100%", borderRadius: "8px", display: "block" }}
        />
      </div>
      <div style={{ fontSize: "22px", fontWeight: 700, marginBottom: "4px" }}>{name}</div>
      <div style={{ fontSize: "12px", color: "#8f98a0", marginBottom: "16px" }}>
        {installed ? "已安装" : "未安装"}
        {app && app.borrowed ? " · 家庭共享借用" : ""}
        {" · App " + appid}
      </div>

      <div style={{ maxWidth: "560px" }}>
        <div style={CARD}>
          <div style={LABEL}>游戏时长</div>
          <div style={{ fontSize: "16px" }}>
            {app ? playtimeLabel(app.playtime) : "未知"}
            {app && app.playtime2w > 0 ? (
              <span style={{ fontSize: "12px", color: "#8f98a0" }}>{"（近两周 " + playtimeLabel(app.playtime2w) + "）"}</span>
            ) : null}
          </div>
        </div>

        <div style={CARD}>
          <div style={LABEL}>成就进度</div>
          {!achDone ? (
            <div style={{ fontSize: "14px" }}>加载中…</div>
          ) : !ach ? (
            <div style={{ fontSize: "14px", color: "#8f98a0" }}>未知</div>
          ) : ach.total === 0 ? (
            <div style={{ fontSize: "14px", color: "#8f98a0" }}>无成就</div>
          ) : (
            <div>
              <div style={{ fontSize: "16px", marginBottom: "6px" }}>
                {ach.unlocked + " / " + ach.total}
                <span style={{ fontSize: "12px", color: "#8f98a0" }}>
                  {"（" + Math.round((ach.unlocked / ach.total) * 100) + "%）"}
                </span>
              </div>
              <div style={{ height: "6px", borderRadius: "3px", background: "rgba(255,255,255,.1)" }}>
                <div style={{
                  height: "100%", borderRadius: "3px", background: "#1a9fff",
                  width: Math.min(100, Math.round((ach.unlocked / ach.total) * 100)) + "%",
                }} />
              </div>
            </div>
          )}
        </div>

        <div style={CARD}>
          <div style={LABEL}>商店价格（国区）</div>
          <div style={{ fontSize: "16px" }}>{price}</div>
        </div>

        <div style={CARD}>
          <div style={LABEL}>在线趋势（SteamCharts）</div>
          {!trendDone ? (
            <div style={{ fontSize: "14px" }}>加载中…</div>
          ) : !points ? (
            <div style={{ fontSize: "14px", color: "#8f98a0" }}>暂无数据</div>
          ) : (
            <div>
              <div style={{ fontSize: "14px", marginBottom: "6px" }}>
                {"当前 " + (sum.latest == null ? "未知" : sum.latest.toLocaleString())}
                {" · 峰值 " + (sum.peak == null ? "未知" : sum.peak.toLocaleString())}
              </div>
              <svg viewBox="0 0 520 90" style={{ width: "100%", height: "90px", display: "block" }}>
                <polyline points={points} fill="none" stroke="#1a9fff" strokeWidth="2" />
              </svg>
            </div>
          )}
        </div>

        <div style={BTN_ROW}>
          <ButtonItem layout="below" onClick={doLaunch}>
            {busy ? "请求中…" : installed ? "启动游戏" : "安装 / 启动"}
          </ButtonItem>
          {installed ? (
            <ButtonItem layout="below" onClick={doStop}>停止游戏</ButtonItem>
          ) : null}
          <ButtonItem layout="below" onClick={function () { Navigation.NavigateBack(); }}>返回</ButtonItem>
        </div>
      </div>
    </div>
  );
}