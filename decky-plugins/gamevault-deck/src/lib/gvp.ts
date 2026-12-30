/**
 * GVP.steamapi 复用桥：side-effect import GameVault 的纯解析库（**单源，不复制**，
 * 仓库纪律 §3.5）。库是 IIFE，挂 globalThis.GVP.steamapi；这里只给 TS 一个类型面。
 */
import "../../../../millennium-plugins/GameVault/frontend/gvp-steamapi.lib.js";

export interface PriceRow {
  success: boolean;
  price: { currency: string; initial: number | null; final: number | null; discountPct: number } | null;
  hasPriceInfo: boolean;
}

export interface GvpSteamApi {
  version: string;
  PRICE_BATCH: number;
  buildAppdetailsUrl(appids: Array<string | number>, opts?: { cc?: string; lang?: string }): string;
  parseAppdetails(raw: unknown): { ok: boolean; map: Record<string, PriceRow>; error: string };
  priceKind(row: PriceRow | null | undefined): "unavailable" | "no-price" | "paid";
  priceLabel(row: PriceRow | null | undefined): string;
}

export function steamapi(): GvpSteamApi | null {
  const g = (globalThis as any).GVP;
  return g && g.steamapi ? (g.steamapi as GvpSteamApi) : null;
}