/**
 * GameVault Deck · Decky 前端入口
 * QAM 侧边栏 = 海报墙；详情页走 Steam 路由 /gamevault-deck/app/:appid。
 */
import { definePlugin, routerHook } from "@decky/api";
import { staticClasses } from "@decky/ui";
import { FaGamepad } from "react-icons/fa";
import GameDetail from "./components/GameDetail";
import PosterWall from "./components/PosterWall";

const DETAIL_ROUTE = "/gamevault-deck/app/:appid";

export default definePlugin(() => {
  routerHook.addRoute(DETAIL_ROUTE, GameDetail, { exact: true });

  return {
    name: "GameVault Deck",
    titleView: <div className={staticClasses.Title}>游戏珍藏馆</div>,
    content: <PosterWall />,
    icon: <FaGamepad />,
    onDismount() {
      routerHook.removeRoute(DETAIL_ROUTE);
    },
  };
});