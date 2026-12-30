/**
 * 在线趋势纯函数（数据源 https://steamcharts.com/app/<appid>/chart-data，
 * 经后端 fetch_url 代取；解析零网络零 DOM，口径与 GameVault 在线趋势浮窗一致）。
 */

export type TrendPoint = [number, number];

/** chart-data JSON → [[ts, players], ...]（ts 升序、同 ts 取最后一条、非法行丢弃）。 */
export function parseChartData(raw: unknown): TrendPoint[] {
  let doc: unknown = raw;
  if (typeof raw === "string") {
    try { doc = JSON.parse(raw); } catch (e) { return []; }
  }
  if (!Array.isArray(doc)) return [];
  const byTs: Record<number, number> = {};
  for (let i = 0; i < doc.length; i++) {
    const row = doc[i];
    if (!Array.isArray(row) || row.length < 2) continue;
    const ts = Number(row[0]);
    const players = Number(row[1]);
    if (!isFinite(ts) || !isFinite(players) || ts <= 0 || players < 0) continue;
    byTs[ts] = players;
  }
  const keys = Object.keys(byTs).map(Number).sort(function (a, b) { return a - b; });
  const out: TrendPoint[] = [];
  for (let i = 0; i < keys.length; i++) out.push([keys[i], byTs[keys[i]]]);
  return out;
}

export interface TrendSummary {
  /** 最新在线人数；无数据 = null（未知 ≠ 0） */
  latest: number | null;
  /** 区间峰值；无数据 = null */
  peak: number | null;
  points: number;
}

export function trendSummary(data: TrendPoint[]): TrendSummary {
  if (!Array.isArray(data) || !data.length) return { latest: null, peak: null, points: 0 };
  let peak = data[0][1];
  for (let i = 1; i < data.length; i++) if (data[i][1] > peak) peak = data[i][1];
  return { latest: data[data.length - 1][1], peak: peak, points: data.length };
}

/**
 * SVG polyline points 字符串（viewBox 0 0 w h）。
 * <2 个点返回 ''；全等值画中线（不除零）。
 */
export function sparklinePoints(data: TrendPoint[], w: number, h: number): string {
  if (!Array.isArray(data) || data.length < 2 || !(w > 0) || !(h > 0)) return "";
  let min = data[0][1];
  let max = data[0][1];
  for (let i = 1; i < data.length; i++) {
    if (data[i][1] < min) min = data[i][1];
    if (data[i][1] > max) max = data[i][1];
  }
  const pad = 2;
  const span = max - min;
  const n = data.length;
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * (w - pad * 2) + pad;
    const y = span > 0
      ? h - pad - ((data[i][1] - min) / span) * (h - pad * 2)
      : h / 2;
    parts.push(x.toFixed(1) + "," + y.toFixed(1));
  }
  return parts.join(" ");
}