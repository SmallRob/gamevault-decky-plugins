/* =====================================================================
 * GVP.steamapi —— Steam 官方公开接口的**纯解析层**（gvp-steamapi.lib.js · v1）
 * =====================================================================
 * 用途：把「游戏动态（ISteamNews）」与「商店价格（store appdetails）」两张
 *      公开 JSON 收敛成**零网络、零 DOM** 的纯函数，便于单测与复用。
 *
 * ★ 回归来源（老项目 steam-game-hub-2.0/apps/web/src）：
 *   · services/steamNewsService.ts  → 新闻分类（sale / update / event / news）
 *   · services/delisted-service.ts  → 下架判定（appdetails success=false）
 *   · services/steamSpecials.ts     → 折扣口径（discount_percent / final / initial）
 *   本文件只移植**口径**，数据通路换成本仓的后端 FetchUrl（无 CORS / 无凭据）。
 *
 * ★ 实测钉死的接口行为（2026-11-28，curl 逐条验过，别凭记忆改）：
 *   ① `ISteamNews/GetNewsForApp/v2/?appid=&count=&maxlength=&format=json` —— 零凭据，
 *      回 `{appnews:{newsitems:[{gid,title,url,date,author,contents,feedname,feedlabel}]}}`；
 *   ② `store.steampowered.com/api/appdetails` **只有 `filters=price_overview` 支持多 appid**
 *      （逗号分隔）；不带 filters 或 `filters=basic` 传多个 appid → 直接回 `null`；
 *      `filters` 里塞两个值（`price_overview,basic`）→ 也回 `null`；
 *   ③ 批量 price_overview 的三种返回必须分开判：
 *      · 有 `data.price_overview` → 有价（`initial_formatted` 在**无折扣时是空串**，
 *        所以金额一律用 cents + currency 自己拼，不读 formatted）；
 *      · `success:true` 但 `data: []` → **没有价格信息**（免费 / 即将推出 / 本区不可购，
 *        三者仅凭这一路分不出 → UI 只能说「暂无价格」，不许猜成免费）；
 *      · `success:false` → 商店不可见（下架 / 非法 appid / 本区完全不可见）。
 *   ④ `cc=cn&l=schinese` 生效（回 CNY / 中文名），不带 cc 会按出口 IP 回港币。
 *
 * ★ 口径诚实铁律（沿用本仓纪律）：
 *   · 取不到 / 没请求到 → null 或 'unknown'，**不折成 0 / 免费**；
 *   · 「没有价格信息」≠「免费」——UI 文案必须写「暂无价格」。
 *
 * API（挂在 window.GVP.steamapi）：
 *   version / NEWS_TTL_MS / PRICE_TTL_MS / PRICE_BATCH
 *   buildNewsUrl(appid, opts)        游戏动态 URL
 *   parseNews(raw)                   → { ok, items[], error }
 *   classifyNews(feedname, title)    sale / update / event / news
 *   NEWS_TYPE                        四类的中文名 + 语义色
 *   stripMarkup(text, max)           去 BBCode / HTML / 占位符 + 截断
 *   newsAgo(ts, now)                 相对时间
 *   buildAppdetailsUrl(appids, opts) 商店价格 URL（只收纯数字，自动去重 / 截断 20）
 *   parseAppdetails(raw)             → { ok, map, error }
 *   buildAppIntroUrl(appid)          单款商店简介 URL（不带 filters，避开多 filters 回 null）
 *   parseAppIntro(raw, appid)        → { ok, intro, error }
 *   priceKind(row)                   unavailable / no-price / paid
 *   formatPrice(cents, currency)     ¥ 79.60 / $9.99
 *   priceLabel(row)                  '-60%' / '¥ 79.60' / '暂无价格' / '商店不可见'
 * ===================================================================== */
(function (root) {
    'use strict';

    const VERSION = 'gvp-steamapi-v1';

    /** 游戏动态缓存：30 分钟（公告一天几条，30 分钟足够新）。 */
    const NEWS_TTL_MS = 30 * 60 * 1000;
    /** 商店价格缓存：6 小时（折扣一天最多变几次，别把 store 打成筛子）。 */
    const PRICE_TTL_MS = 6 * 60 * 60 * 1000;
    /** appdetails 单次批量上限：实测 20 条稳定（再多响应体变大且更容易被限流）。 */
    const PRICE_BATCH = 20;

    /** 新闻四类（对齐老项目 NEWS_TYPE_CONFIG 的语义，色值换成本仓色板）。 */
    const NEWS_TYPE = {
        sale:   { label: '促销', color: '#34d399' },
        update: { label: '更新', color: '#67c1f5' },
        event:  { label: '活动', color: '#f0a35e' },
        news:   { label: '动态', color: '#c084fc' },
    };

    function text(v) { return typeof v === 'string' ? v : (v == null ? '' : String(v)); }

    /** 纯数字 appid（1~10 位）；非法回 ''。 */
    function normAppid(v) {
        const s = text(v).trim();
        if (!/^\d{1,10}$/.test(s)) return '';
        if (Number(s) <= 0) return '';          // '0' / '000' 不是合法 appid
        return s;
    }

    // ── 游戏动态 ────────────────────────────────────────────────────────
    /**
     * 游戏动态 URL。
     * @param appid 纯数字 appid
     * @param opts { count:number, maxlength:number }
     */
    function buildNewsUrl(appid, opts) {
        const id = normAppid(appid);
        if (!id) return '';
        const o = opts || {};
        const count = (typeof o.count === 'number' && o.count > 0) ? Math.min(20, Math.floor(o.count)) : 6;
        const maxlength = (typeof o.maxlength === 'number' && o.maxlength > 0)
            ? Math.min(2000, Math.floor(o.maxlength)) : 300;
        return 'https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=' + id
            + '&count=' + count + '&maxlength=' + maxlength + '&format=json';
    }

    /**
     * 新闻分类（移植老项目 classifyNews，关键词按中文公告补全）。
     * ★ 判定顺序 sale → update → event → news，与老项目一致（先判促销，避免
     *   「Summer Sale 更新」这类标题被归到 update）。
     */
    function classifyNews(feedname, title) {
        const f = text(feedname).toLowerCase();
        const t = text(title).toLowerCase();
        if (f.indexOf('store_sale') >= 0 || /sale|discount|促销|折扣|特惠|free weekend|免费周末|降价/.test(t)) return 'sale';
        if (/update|patch|hotfix|changelog|更新|补丁|修复|版本/.test(t)) return 'update';
        if (/event|festival|season|活动|赛事|锦标赛|赛季|节日|限时/.test(t)) return 'event';
        return 'news';
    }

    /**
     * 去标记：BBCode（[b] [url=..] [img]..[/img] [list] [*]）、
     * 社区图片占位符（{STEAM_CLAN_IMAGE}）、HTML 标签、HTML 实体、多余空白。
     * @param max 截断长度（默认 160；<=0 表示不截断）
     */
    function stripMarkup(s, max) {
        let out = text(s);
        out = out.replace(/\{STEAM_CLAN(_LOCAL)?_IMAGE\}/gi, ' ');
        out = out.replace(/\[img\][\s\S]*?\[\/img\]/gi, ' ');
        out = out.replace(/\[url=[^\]]*\]/gi, '').replace(/\[\/url\]/gi, '');
        out = out.replace(/\[\*\]/g, ' · ');
        out = out.replace(/\[\/?(b|i|u|h1|h2|h3|p|list|ol|ul|quote|code|spoiler|strike)\]/gi, '');
        out = out.replace(/<[^>]*>/g, ' ');
        out = out.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
            .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"');
        out = out.replace(/\s+/g, ' ').trim();
        // [*] 换来的项目符会落在首尾（例：'· 甲 · 乙'）→ 只清首尾，正文里的分隔符保留
        out = out.replace(/^·\s*/, '').replace(/\s*·$/, '').trim();
        const cap = (typeof max === 'number' && isFinite(max)) ? Math.floor(max) : 160;
        if (cap > 0 && out.length > cap) out = out.slice(0, cap).replace(/[\s,，。.;；:：]+$/, '') + '…';
        return out;
    }

    /**
     * 游戏动态 JSON → 规范化条目（按时间倒序、按 gid 去重）。
     * @returns {{ok:boolean, items:Array, error:string}}
     *   items[] = { gid, title, url, date, author, feed, contents, type }
     */
    function parseNews(raw) {
        let doc = raw;
        if (typeof raw === 'string') {
            try { doc = JSON.parse(raw); } catch (e) { return { ok: false, items: [], error: '动态 JSON 解析失败' }; }
        }
        const list = doc && doc.appnews && Array.isArray(doc.appnews.newsitems) ? doc.appnews.newsitems : null;
        if (!list) return { ok: false, items: [], error: '不是 GetNewsForApp 响应' };
        const seen = {};
        const items = [];
        for (let i = 0; i < list.length; i++) {
            const n = list[i] || {};
            const gid = text(n.gid);
            if (gid && seen[gid]) continue;
            if (gid) seen[gid] = true;
            const title = stripMarkup(n.title, 0);
            if (!title) continue;
            const date = Number(n.date);
            items.push({
                gid: gid,
                title: title,
                url: text(n.url),
                date: isFinite(date) ? date : 0,
                author: text(n.author),
                feed: text(n.feedlabel) || text(n.feedname),
                contents: stripMarkup(n.contents, 160),
                type: classifyNews(n.feedname, title),
            });
        }
        items.sort(function (a, b) { return (b.date || 0) - (a.date || 0); });
        return { ok: true, items: items, error: '' };
    }

    /** 相对时间（秒级时间戳）：刚刚 / N 分钟前 / N 小时前 / N 天前 / YYYY-MM-DD。 */
    function newsAgo(ts, now) {
        const t = Number(ts) || 0;
        if (!t) return '';
        const cur = (typeof now === 'number' && isFinite(now)) ? now : Date.now();
        const diff = Math.max(0, cur - t * 1000);
        const min = Math.floor(diff / 60000);
        if (min < 1) return '刚刚';
        if (min < 60) return min + ' 分钟前';
        const hr = Math.floor(min / 60);
        if (hr < 24) return hr + ' 小时前';
        const day = Math.floor(hr / 24);
        if (day < 30) return day + ' 天前';
        const d = new Date(t * 1000);
        const mm = d.getMonth() + 1;
        return d.getFullYear() + '-' + (mm < 10 ? '0' + mm : mm) + '-' + (d.getDate() < 10 ? '0' + d.getDate() : d.getDate());
    }

    // ── 商店价格 ────────────────────────────────────────────────────────
    /**
     * 商店价格 URL（只认 filters=price_overview —— 实测唯一支持多 appid 的形态）。
     * @param appids 数组（可含字符串 / 数字），非法项丢弃、去重、按数值升序、截断 PRICE_BATCH
     * @param opts { cc:'cn', lang:'schinese' }
     */
    function buildAppdetailsUrl(appids, opts) {
        const o = opts || {};
        const cc = text(o.cc) || 'cn';
        const lang = text(o.lang) || 'schinese';
        const seen = {};
        const ids = [];
        (Array.isArray(appids) ? appids : []).forEach(function (v) {
            const id = normAppid(v);
            if (!id || seen[id]) return;
            seen[id] = true;
            ids.push(id);
        });
        if (!ids.length) return '';
        ids.sort(function (a, b) { return Number(a) - Number(b); });
        const batch = ids.slice(0, PRICE_BATCH);
        return 'https://store.steampowered.com/api/appdetails?appids=' + batch.join(',')
            + '&filters=price_overview&cc=' + encodeURIComponent(cc) + '&l=' + encodeURIComponent(lang);
    }

    /**
     * appdetails JSON → 按 appid 的规范化结果。
     * @returns {{ok:boolean, map:Object, error:string}}
     *   map[appid] = {
     *     success:boolean,
     *     price:{ currency, initial, final, discountPct }|null,
     *     hasPriceInfo:boolean      // false = success 但 data 为空（免费/即将推出/本区不可购）
     *   }
     */
    function parseAppdetails(raw) {
        let doc = raw;
        if (typeof raw === 'string') {
            try { doc = JSON.parse(raw); } catch (e) { return { ok: false, map: {}, error: '价格 JSON 解析失败' }; }
        }
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
            return { ok: false, map: {}, error: '不是 appdetails 响应' };
        }
        const map = {};
        let hit = 0;
        Object.keys(doc).forEach(function (key) {
            const id = normAppid(key);
            if (!id) return;
            const row = doc[key] || {};
            const success = row.success === true;
            const data = row.data;
            const po = (success && data && !Array.isArray(data) && data.price_overview) ? data.price_overview : null;
            let price = null;
            if (po) {
                const initial = Number(po.initial);
                const final = Number(po.final);
                const pct = Number(po.discount_percent);
                price = {
                    currency: text(po.currency) || 'CNY',
                    initial: isFinite(initial) ? initial : null,
                    final: isFinite(final) ? final : null,
                    discountPct: isFinite(pct) ? Math.max(0, Math.min(100, Math.floor(pct))) : 0,
                };
            }
            map[id] = { success: success, price: price, hasPriceInfo: !!price };
            hit += 1;
        });
        if (!hit) return { ok: false, map: {}, error: '响应里没有可识别的 appid' };
        return { ok: true, map: map, error: '' };
    }

    /** 价格行的三态：unavailable（商店不可见）/ no-price（无价格信息）/ paid（有价）。 */
    function priceKind(row) {
        const r = row || {};
        if (r.success === false) return 'unavailable';
        if (!r.price) return 'no-price';
        return 'paid';
    }

    const CURRENCY_SIGN = {
        CNY: '¥', USD: '$', EUR: '€', GBP: '£', JPY: '¥', HKD: 'HK$',
        TWD: 'NT$', KRW: '₩', RUB: '₽', BRL: 'R$', AUD: 'A$', CAD: 'C$',
    };

    /** 分 → 金额文案（两位小数；整数也保留 .00，与 Steam 商店一致）。 */
    function formatPrice(cents, currency) {
        if (cents === null || cents === undefined || cents === '') return '';
        const n = Number(cents);
        if (!isFinite(n) || n < 0) return '';
        const cur = text(currency) || 'CNY';
        const sign = CURRENCY_SIGN[cur];
        // 单字符符号（¥ $ € £）紧贴金额；多字符（HK$ NT$ R$ / 币种代码）后加空格
        const head = sign ? (sign.length > 1 ? sign + ' ' : sign) : (cur + ' ');
        return head + (n / 100).toFixed(2);
    }

    /**
     * 价格标签（UI 直接用）：
     *   商店不可见 / 暂无价格 / '-60% ¥79.60' / '¥79.60'
     * ★ 「暂无价格」不写成「免费」—— 免费与即将推出仅凭这一路分不出。
     */
    function priceLabel(row) {
        const kind = priceKind(row);
        if (kind === 'unavailable') return '商店不可见';
        if (kind === 'no-price') return '暂无价格';
        const p = row.price;
        const money = formatPrice(p.final, p.currency);
        if (p.discountPct > 0) return '-' + p.discountPct + '% ' + money;
        return money;
    }

    /**
     * 单款游戏商店简介 URL（详情浮窗 / 随机挑选弹窗按需拉取）。
     * ★ 不带 filters：实测 filters 塞两个值（price_overview,basic）会回 null；
     *   单 appid 全量 payload 有限，按需单拉 + 前端内存缓存即可。
     */
    function buildAppIntroUrl(appid) {
        const id = normAppid(appid);
        if (!id) return '';
        return 'https://store.steampowered.com/api/appdetails?appids=' + id + '&cc=cn&l=schinese';
    }

    /**
     * 单款 appdetails → 详情浮窗简介模型。
     * ★ 诚实口径：success:false / 响应缺该 appid / 坏 JSON 一律 ok:false，不拿空对象冒充成功；
     *   临时网络失败由调用方决定不写缓存（本函数无状态）。
     */
    function parseAppIntro(raw, appid) {
        const id = normAppid(appid);
        if (!id) return { ok: false, intro: null, error: 'appid 非法' };
        let doc = raw;
        if (typeof raw === 'string') {
            try { doc = JSON.parse(raw); } catch (e) { return { ok: false, intro: null, error: '简介 JSON 解析失败' }; }
        }
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
            return { ok: false, intro: null, error: '不是 appdetails 响应' };
        }
        const row = doc[id];
        if (!row || typeof row !== 'object') return { ok: false, intro: null, error: '响应里没有该游戏' };
        if (row.success !== true) return { ok: false, intro: null, error: '商店未收录或本区不可见' };
        const d = (row.data && typeof row.data === 'object' && !Array.isArray(row.data)) ? row.data : {};
        const devs = Array.isArray(d.developers) ? d.developers.map(function (x) { return text(x).trim(); }).filter(Boolean).slice(0, 4) : [];
        const pubs = Array.isArray(d.publishers) ? d.publishers.map(function (x) { return text(x).trim(); }).filter(Boolean).slice(0, 4) : [];
        const genres = Array.isArray(d.genres) ? d.genres.map(function (g) {
            return text(g && g.description).trim();
        }).filter(Boolean).slice(0, 12) : [];
        const rd = (d.release_date && typeof d.release_date === 'object') ? text(d.release_date.date).trim() : '';
        return {
            ok: true,
            intro: {
                appid: id,
                name: text(d.name).trim(),
                shortDescription: stripMarkup(d.short_description, 900),
                developers: devs,
                publishers: pubs,
                releaseDate: rd,
                genres: genres,
                headerImage: text(d.header_image),
            },
            error: '',
        };
    }

    const steamapi = {
        version: VERSION,
        NEWS_TTL_MS: NEWS_TTL_MS,
        PRICE_TTL_MS: PRICE_TTL_MS,
        PRICE_BATCH: PRICE_BATCH,
        NEWS_TYPE: Object.freeze(NEWS_TYPE),
        buildNewsUrl: buildNewsUrl,
        parseNews: parseNews,
        classifyNews: classifyNews,
        stripMarkup: stripMarkup,
        newsAgo: newsAgo,
        buildAppdetailsUrl: buildAppdetailsUrl,
        parseAppdetails: parseAppdetails,
        buildAppIntroUrl: buildAppIntroUrl,
        parseAppIntro: parseAppIntro,
        priceKind: priceKind,
        formatPrice: formatPrice,
        priceLabel: priceLabel,
    };

    const prev = root.GVP || {};
    const next = {};
    Object.keys(prev).forEach(function (k) { next[k] = prev[k]; });
    next.steamapi = steamapi;
    if (typeof next.version === 'undefined') next.version = VERSION;
    root.GVP = Object.freeze(next);

    if (typeof module !== 'undefined' && module.exports) module.exports = root.GVP;
})(typeof window !== 'undefined' ? window
    : (typeof globalThis !== 'undefined' ? globalThis : this));
