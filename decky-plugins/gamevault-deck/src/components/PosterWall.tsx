/**
 * QAM 侧边栏内容：海报墙 + 分类筛选。
 * 数据全部来自游戏模式 CEF 同上下文的 appStore（容错采集）+ 后端分类只读。
 */
import { ButtonItem, Dropdown, Focusable, Navigation, PanelSection, PanelSectionRow } from "@decky/ui";
import { useEffect, useState } from "react";
import { readCollections } from "../backend";
import { Collection, parseCollections, pickCollectionFile } from "../lib/collections";
import { collectApps, headerUrl, LibApp, playtimeLabel, posterUrl } from "../lib/steam";

const GRID: Record<string, any> = {
  display: "grid",
  gridTemplateColumns: "repeat(3, 1fr)",
  gap: "6px",
};

const CELL: Record<string, any> = {
  position: "relative",
  borderRadius: "4px",
  overflow: "hidden",
  cursor: "pointer",
  background: "#1b2838",
  aspectRatio: "2 / 3",
};

const IMG: Record<string, any> = {
  width: "100%",
  height: "100%",
  objectFit: "cover",
  display: "block",
};

function openDetail(appid: number): void {
  Navigation.Navigate("/gamevault-deck/app/" + appid);
  Navigation.CloseSideMenus();
}

export default function PosterWall() {
  const [apps, setApps] = useState<LibApp[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [tick, setTick] = useState(0);
  const [collErr, setCollErr] = useState("");

  useEffect(function () {
    // 库采集：同步、容错（collectApps 内部逐条 try/catch + 扫描上限）
    const store = (globalThis as any).appStore;
    const list = collectApps(store, 0);
    list.sort(function (a, b) { return b.playtime - a.playtime; });
    setApps(list);

    // 分类：后端定位 + 原样回传，前端解析（口径对齐 data-hub §⑦）
    let alive = true;
    readCollections().then(function (r) {
      if (!alive) return;
      if (!r || !r.ok) {
        setCollErr(r && r.error ? r.error : "分类读取失败");
        setCollections([]);
        return;
      }
      const file = pickCollectionFile(r.files, 0);
      setCollErr("");
      setCollections(file ? parseCollections(file.content) : []);
    }).catch(function () {
      if (alive) { setCollErr("分类读取失败"); setCollections([]); }
    });
    return function () { alive = false; };
  }, [tick]);

  let shown = apps;
  if (filter === "installed") {
    shown = apps.filter(function (a) { return a.installed; });
  } else if (filter !== "all") {
    const coll = collections.find(function (c) { return c.id === filter; });
    if (coll) {
      const byId: Record<number, LibApp> = {};
      apps.forEach(function (a) { byId[a.appid] = a; });
      shown = coll.appids.map(function (id) { return byId[id]; }).filter(Boolean);
    }
  }

  const options = [
    { data: "all", label: "全部游戏（" + apps.length + "）" },
    { data: "installed", label: "已安装（" + apps.filter(function (a) { return a.installed; }).length + "）" },
  ].concat(collections.map(function (c) {
    return { data: c.id, label: c.name + "（" + c.appids.length + "）" };
  }));

  return (
    <PanelSection title="游戏珍藏馆">
      <PanelSectionRow>
        <Dropdown
          rgOptions={options}
          selectedOption={filter}
          onChange={function (opt: any) { setFilter(String(opt.data)); }}
        />
      </PanelSectionRow>
      {collErr ? (
        <PanelSectionRow>
          <div style={{ fontSize: "11px", color: "#8f98a0" }}>分类不可用：{collErr}</div>
        </PanelSectionRow>
      ) : null}
      {shown.length ? (
        <PanelSectionRow>
          <div style={GRID}>
            {shown.map(function (a) {
              return (
                <Focusable
                  key={a.appid}
                  style={CELL}
                  onActivate={function () { openDetail(a.appid); }}
                  onClick={function () { openDetail(a.appid); }}
                >
                  <img
                    src={posterUrl(a.appid)}
                    alt={a.name}
                    style={IMG}
                    loading="lazy"
                    onError={function (e: any) {
                      const el = e.currentTarget;
                      if (el && el.dataset.fallback !== "1") {
                        el.dataset.fallback = "1";
                        el.src = headerUrl(a.appid);
                      }
                    }}
                  />
                  {a.installed ? (
                    <div style={{
                      position: "absolute", left: 0, bottom: 0, right: 0,
                      padding: "2px 4px", fontSize: "9px", color: "#dfe3e8",
                      background: "rgba(14,20,27,.78)", whiteSpace: "nowrap",
                      overflow: "hidden", textOverflow: "ellipsis",
                    }}>
                      {playtimeLabel(a.playtime)}
                    </div>
                  ) : null}
                </Focusable>
              );
            })}
          </div>
        </PanelSectionRow>
      ) : (
        <PanelSectionRow>
          <div style={{ fontSize: "12px", color: "#8f98a0" }}>
            {apps.length ? "该分类下没有本机可见的游戏" : "未读到游戏库（appStore 不可用或为空），请点下方刷新重试"}
          </div>
        </PanelSectionRow>
      )}
      <PanelSectionRow>
        <ButtonItem layout="below" onClick={function () { setTick(tick + 1); }}>
          刷新（{shown.length} 款）
        </ButtonItem>
      </PanelSectionRow>
    </PanelSection>
  );
}