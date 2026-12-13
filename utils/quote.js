// 行情抓取与技术指标计算模块（供持仓分析实时取数使用）
// 设计原则：
// 1. 全部使用 UTF-8 接口（腾讯日K / 东财 JSON），避免 GBK 中文乱码；
// 2. 每个接口独立 try/catch，单个失败自动降级，不影响整体分析；
// 3. 数据不入库，每次分析现抓，永远是最新交易日数据。

const TIMEOUT = 8000;

function request(url, timeout) {
    return new Promise((resolve, reject) => {
        wx.request({
            url: url,
            method: 'GET',
            timeout: timeout || TIMEOUT,
            header: { 'User-Agent': 'Mozilla/5.0' },
            success: (res) => resolve(res.data),
            fail: (err) => reject(err),
        });
    });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseJSON(data) {
    if (data == null) return null;
    if (typeof data === 'object') return data;
    try {
        return JSON.parse(String(data));
    } catch (e) {
        return null;
    }
}

// 股票代码规范化：600519 -> sh600519；000001 -> sz000001；8/4 开头 -> bj
function normalizeCode(input) {
    let s = String(input || '').trim().toLowerCase();
    if (/^(sh|sz|bj)\d{6}$/.test(s)) return s;
    const digits = s.replace(/\D/g, '');
    if (digits.length !== 6) return '';
    if (/^(6|9|5)/.test(digits)) return 'sh' + digits;
    if (/^(0|3|2)/.test(digits)) return 'sz' + digits;
    if (/^(4|8)/.test(digits)) return 'bj' + digits;
    return 'sh' + digits;
}

// 名称转代码（腾讯智能提示，UTF-8）。只取代码部分，中文转义不影响。
async function resolveCode(codeOrName) {
    const direct = normalizeCode(codeOrName);
    if (direct) return { code: direct, label: String(codeOrName).trim() };
    try {
        const text = await request('https://smartbox.gtimg.cn/s3/?q=' + encodeURIComponent(codeOrName) + '&t=all');
        const m = String(text || '').match(/v_hint="([a-z]{2})~(\d{6})~/);
        if (m) return { code: m[1] + m[2], label: String(codeOrName).trim() };
    } catch (e) {
        // 名称查询失败：静默降级
    }
    return null;
}

// 腾讯前复权日K（UTF-8 JSON），返回最近 days 根
async function fetchKline(code, days) {
    days = days || 70;
    const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' +
        code + ',day,,,' + days + ',qfq';
    const json = parseJSON(await request(url));
    const node = json && json.data && json.data[code];
    const rows = node && (node.qfqday || node.day);
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const list = rows.map((r) => ({
        date: r[0],
        open: Number(r[1]), close: Number(r[2]),
        high: Number(r[3]), low: Number(r[4]), volume: Number(r[5]),
    })).filter((r) => Number.isFinite(r.close) && r.close > 0);
    return list.length ? list : null;
}

// 腾讯实时快照（GBK 文本，只取数字字段规避中文乱码）；东财限流时的备用源
async function fetchTencentQuote(code) {
    const url = 'https://qt.gtimg.cn/q=' + code;
    const text = await request(url, 6000);
    const m = String(text || '').match(/="([^"]*)"/);
    if (!m) return null;
    const f = m[1].split('~');
    const n = (i) => {
        const x = Number(f[i]);
        return Number.isFinite(x) && x > 0 ? x : null;
    };
    const price = n(3);
    if (price == null) return null;
    return {
        name: '', // 中文为 GBK，不取；名称用持仓里的
        price: price,
        prevClose: n(4),
        open: n(5),
        volume: n(6),
        amount: n(37) != null ? n(37) * 10000 : null,
        high: n(33), low: n(34),
        turnover: n(38),
        pe: n(39),
        changePct: (() => {
            const x = Number(f[32]);
            return Number.isFinite(x) ? x : null;
        })(),
        volRatio: n(49),
    };
}

// 实时行情主入口：东财重试 2 次 → 腾讯备用重试 2 次
async function fetchQuote(code) {
    for (let i = 0; i < 2; i++) {
        try {
            const v = await fetchEastmoneyQuote(code);
            if (v) return v;
        } catch (e) { /* 限流或断连，进入下次重试 */ }
        if (i === 0) await sleep(400);
    }
    for (let i = 0; i < 2; i++) {
        try {
            const v = await fetchTencentQuote(code);
            if (v) return v;
        } catch (e) { /* 备用失败，继续重试 */ }
        if (i === 0) await sleep(400);
    }
    return null;
}

// 东财实时快照（UTF-8 JSON），含换手率/市盈率/市净率/量比等；限流时返回 null
async function fetchEastmoneyQuote(code) {
    const market = code.indexOf('sh') === 0 ? '1' : '0';
    const secid = market + '.' + code.slice(2);
    const fields = 'f43,f44,f45,f46,f47,f48,f50,f57,f58,f60,f116,f117,f162,f167,f168,f170';
    const url = 'https://push2.eastmoney.com/api/qt/stock/get?secid=' + secid + '&fields=' + fields;
    const json = parseJSON(await request(url));
    const d = json && json.data;
    if (!d || d.f43 == null) return null;
    const n = (v, scale) => {
        const x = Number(v);
        return Number.isFinite(x) ? x / (scale || 1) : null;
    };
    return {
        name: d.f58 || '',
        price: n(d.f43, 100),
        high: n(d.f44, 100), low: n(d.f45, 100), open: n(d.f46, 100),
        volume: n(d.f47), amount: n(d.f48),
        volRatio: n(d.f50, 100),
        prevClose: n(d.f60, 100),
        totalMv: n(d.f116), floatMv: n(d.f117),
        pe: n(d.f162, 100), pb: n(d.f167, 100),
        turnover: n(d.f168, 100), changePct: n(d.f170, 100),
    };
}

// 东财主力资金流（UTF-8 JSON），近5日；限流时返回 null
async function fetchEastmoneyFlow(code) {
    const market = code.indexOf('sh') === 0 ? '1' : '0';
    const secid = market + '.' + code.slice(2);
    const url = 'https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=5&klt=101&secid=' +
        secid + '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56';
    const json = parseJSON(await request(url, 6000));
    const rows = json && json.data && json.data.klines;
    if (!Array.isArray(rows) || !rows.length) return null;
    const last = String(rows[rows.length - 1]).split(',');
    const mainNet = Number(last[1]);
    if (!Number.isFinite(mainNet)) return null;
    return { date: last[0], mainNet: mainNet, source: '东方财富' };
}

// 新浪主力资金流备用（UTF-8 JSON）：超大单(r0)+大单(r1)净额，单位元
async function fetchSinaFlow(code) {
    const symbol = /^(sh|sz)\d{6}$/.test(code) ? code : 'sh' + code.slice(2);
    const url = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssi_ssfx_flzjtj?daima=' + symbol;
    const json = parseJSON(await request(url, 6000));
    if (!json || json.r0_in == null || json.r1_in == null) return null;
    const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
    const mainNet = (n(json.r0_in) - n(json.r0_out)) + (n(json.r1_in) - n(json.r1_out));
    if (!Number.isFinite(mainNet)) return null;
    // 日期在 fetchSnapshot 中对齐到最近交易日（tech.date）
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    return { date: d.toISOString().slice(0, 10), mainNet: mainNet, source: '新浪财经' };
}

// 资金流主入口：东财重试 2 次 → 新浪备用重试 2 次，任一成功即返回
async function fetchFundFlow(code) {
    for (let i = 0; i < 2; i++) {
        try {
            const v = await fetchEastmoneyFlow(code);
            if (v) return v;
        } catch (e) { /* 限流或断连，进入下次重试 */ }
        if (i === 0) await sleep(400);
    }
    for (let i = 0; i < 2; i++) {
        try {
            const v = await fetchSinaFlow(code);
            if (v) return v;
        } catch (e) { /* 备用失败，继续重试 */ }
        if (i === 0) await sleep(400);
    }
    return null;
}

// ---- 技术指标计算（全部基于日K收盘价/成交量） ----

function movingAverage(values, n) {
    if (!values || values.length < n) return null;
    let sum = 0;
    for (let i = values.length - n; i < values.length; i++) sum += values[i];
    return sum / n;
}

function ema(values, n) {
    if (!values.length) return [];
    const k = 2 / (n + 1);
    const out = [values[0]];
    for (let i = 1; i < values.length; i++) {
        out.push(values[i] * k + out[i - 1] * (1 - k));
    }
    return out;
}

function calcMACD(closes) {
    if (closes.length < 35) return null;
    const e12 = ema(closes, 12);
    const e26 = ema(closes, 26);
    const dif = closes.map((_, i) => e12[i] - e26[i]);
    const dea = ema(dif, 9);
    const hist = dif.map((v, i) => 2 * (v - dea[i]));
    const len = hist.length;
    let cross = '无';
    if (dif[len - 2] <= dea[len - 2] && dif[len - 1] > dea[len - 1]) cross = '金叉';
    if (dif[len - 2] >= dea[len - 2] && dif[len - 1] < dea[len - 1]) cross = '死叉';
    return {
        dif: dif[len - 1], dea: dea[len - 1], hist: hist[len - 1],
        prevHist: hist[len - 2], cross: cross,
        bar: hist[len - 1] >= 0 ? '红柱' : '绿柱',
        strengthening: Math.abs(hist[len - 1]) > Math.abs(hist[len - 2]),
    };
}

function calcRSI(closes, n) {
    if (closes.length <= n) return null;
    let gains = 0, losses = 0;
    for (let i = closes.length - n; i < closes.length; i++) {
        const d = closes[i] - closes[i - 1];
        if (d >= 0) gains += d; else losses -= d;
    }
    if (losses === 0) return 100;
    if (gains === 0) return 0;
    return 100 - 100 / (1 + gains / losses);
}

function calcBOLL(closes) {
    const mid = movingAverage(closes, 20);
    if (mid == null) return null;
    let sq = 0;
    for (let i = closes.length - 20; i < closes.length; i++) {
        sq += (closes[i] - mid) * (closes[i] - mid);
    }
    const sd = Math.sqrt(sq / 20);
    return { mid: mid, upper: mid + 2 * sd, lower: mid - 2 * sd };
}

function calcVolRatio(rows) {
    if (!rows || rows.length < 6) return null;
    const todayVol = rows[rows.length - 1].volume;
    let sum = 0;
    for (let i = rows.length - 6; i < rows.length - 1; i++) sum += rows[i].volume;
    const avg = sum / 5;
    return avg > 0 ? todayVol / avg : null;
}

function calcLevels(rows, mas, price) {
    const recent = rows.slice(-20);
    const highs = recent.map((r) => r.high).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    const lows = recent.map((r) => r.low).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    const maVals = Object.keys(mas).map((k) => mas[k]).filter((v) => v != null && Number.isFinite(v));
    const aboveMa = maVals.filter((v) => v > price);
    const belowMa = maVals.filter((v) => v < price);
    return {
        resistance: highs.find((v) => v > price) || null,
        support: lows.filter((v) => v < price).pop() || null,
        resistanceMa: aboveMa.length ? Math.min.apply(null, aboveMa) : null,
        supportMa: belowMa.length ? Math.max.apply(null, belowMa) : null,
    };
}

function buildTech(rows) {
    if (!rows || rows.length < 30) return null;
    const closes = rows.map((r) => r.close);
    const mas = {
        ma5: movingAverage(closes, 5),
        ma10: movingAverage(closes, 10),
        ma20: movingAverage(closes, 20),
        ma30: movingAverage(closes, 30),
        ma60: movingAverage(closes, 60),
    };
    const price = closes[closes.length - 1];
    const prevClose = closes.length > 1 ? closes[closes.length - 2] : null;
    return {
        price: price,
        date: rows[rows.length - 1].date,
        prevClose: prevClose,
        changePct: prevClose ? ((price - prevClose) / prevClose) * 100 : null,
        ma: mas,
        macd: calcMACD(closes),
        rsi6: calcRSI(closes, 6),
        rsi12: calcRSI(closes, 12),
        boll: calcBOLL(closes),
        volRatio: calcVolRatio(rows),
        levels: calcLevels(rows, mas, price),
    };
}

// 主入口：抓一只股票的三层数据，任一接口失败自动降级
async function fetchSnapshot(codeOrName) {
    const resolved = await resolveCode(codeOrName);
    if (!resolved) return { ok: false, reason: '无法识别股票代码或名称' };
    const code = resolved.code;
    const snap = {
        ok: true, code: code, label: resolved.label,
        tech: null, quote: null, flow: null, errors: [],
    };
    const jobs = [
        fetchKline(code).then((rows) => { snap.tech = buildTech(rows); })
            .catch((e) => snap.errors.push('日K抓取失败')),
        fetchQuote(code).then((v) => { snap.quote = v; })
            .catch((e) => snap.errors.push('实时行情抓取失败')),
        fetchFundFlow(code).then((v) => { snap.flow = v; })
            .catch((e) => snap.errors.push('资金流抓取失败')),
    ];
    await Promise.all(jobs);
    // 新浪资金流是当日快照，日期对齐到最近交易日，避免非交易日显示成当天
    if (snap.flow && snap.tech && snap.tech.date) {
        snap.flow.date = snap.tech.date;
    }
    if (!snap.tech && !snap.quote) {
        snap.ok = false;
        snap.reason = '行情数据抓取失败（合法域名未放行或网络异常）';
    }
    return snap;
}

const f2 = (v) => (v == null || !Number.isFinite(Number(v))) ? null : Number(v).toFixed(2);
const pct = (v) => (v == null || !Number.isFinite(Number(v))) ? null :
    ((Number(v) >= 0 ? '+' : '') + Number(v).toFixed(2) + '%');

// 把快照拼成给 AI 的文本（简洁但信息完整）
function formatSnapshot(snap) {
    if (!snap || !snap.ok) return null;
    const parts = [];
    const t = snap.tech;
    const q = snap.quote;
    const price = (q && q.price) || (t && t.price);
    const date = t && t.date;

    // 第一层：量价
    const vol = [];
    if (price) vol.push('现价 ¥' + f2(price));
    if (q && q.changePct != null) vol.push('涨跌幅 ' + pct(q.changePct));
    else if (t && t.changePct != null) vol.push('涨跌幅 ' + pct(t.changePct));
    const vr = (q && q.volRatio) || (t && t.volRatio);
    if (vr != null) vol.push('量比 ' + f2(vr));
    if (q && q.turnover != null) vol.push('换手率 ' + f2(q.turnover) + '%');
    if (q && q.high != null && q.low != null) vol.push('最高 ¥' + f2(q.high) + '/最低 ¥' + f2(q.low));
    if (q && q.pe != null) vol.push('市盈率 ' + f2(q.pe));
    if (vol.length) parts.push('【量价' + (date ? '（' + date + '）' : '') + '】' + vol.join('，') + '。');

    // 第二层：动能指标
    if (t) {
        const tech = [];
        const ma = t.ma;
        const maStr = ['ma5', 'ma10', 'ma20', 'ma30', 'ma60']
            .map((k) => ({ k: k, v: ma[k] })).filter((x) => x.v != null)
            .map((x) => x.k.toUpperCase() + ' ¥' + f2(x.v));
        if (maStr.length) tech.push('均线 ' + maStr.join('、'));
        if (t.macd) {
            tech.push('MACD DIF ' + f2(t.macd.dif) + '/DEA ' + f2(t.macd.dea) +
                '，' + t.macd.bar + (t.macd.strengthening ? '放大' : '收敛') +
                (t.macd.cross !== '无' ? '，' + t.macd.cross : ''));
        }
        if (t.rsi6 != null) tech.push('RSI6 ' + f2(t.rsi6) + (t.rsi6 > 80 ? '（超买）' : (t.rsi6 < 20 ? '（超卖）' : '')));
        if (t.boll) {
            tech.push('布林带 上' + f2(t.boll.upper) + '/中' + f2(t.boll.mid) + '/下' + f2(t.boll.lower));
        }
        const lv = t.levels;
        if (lv && price) {
            const sup = lv.supportMa || lv.support;
            const res = lv.resistanceMa || lv.resistance;
            if (sup) tech.push('下方支撑 ¥' + f2(sup));
            if (res) tech.push('上方压力 ¥' + f2(res));
        }
        if (tech.length) parts.push('【技术指标（前复权日K计算）】' + tech.join('，') + '。');
    }

    // 第三层：资金流
    if (snap.flow) {
        const v = snap.flow.mainNet;
        const dir = v >= 0 ? '净流入' : '净流出';
        const source = snap.flow.source || '东方财富';
        parts.push('【主力资金（' + snap.flow.date + '，' + source + '）】主力' + dir +
            ' ¥' + f2(Math.abs(v) / 10000) + ' 万元。');
    }
    if (!parts.length) return null;
    if (snap.errors.length) parts.push('（部分数据缺失：' + snap.errors.join('、') + '）');
    return parts.join('\n');
}

module.exports = {
    normalizeCode,
    resolveCode,
    fetchSnapshot,
    formatSnapshot,
};
