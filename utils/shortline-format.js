// 短线博弈报告解析器：把 AI 输出的 Markdown 转成 WXML 可直接渲染的结构化块。
// 支持：标题 / 引用元信息 / 章节 / 小节 / 表格 / 有序列表 / 加粗 / 分隔线 / 市场温度计指标。

let segSeq = 0;
function nextKey(prefix) {
    segSeq += 1;
    return prefix + segSeq;
}

// 把 **加粗** 拆成片段数组，换行单独成段；每段带唯一 key，避免嵌套 wx:for 的 key 冲突。
function toSegments(text) {
    const source = String(text == null ? '' : text);
    const segments = [];
    const pattern = /\*\*([^*]+)\*\*/g;
    let last = 0;
    let match;
    const push = (value, bold) => {
        String(value).split('\n').forEach((part, index) => {
            if (index > 0) segments.push({ text: '\n', bold: false, k: nextKey('n') });
            if (part !== '') segments.push({ text: part, bold: bold, k: nextKey('s') });
        });
    };
    while ((match = pattern.exec(source)) !== null) {
        if (match.index > last) push(source.slice(last, match.index), false);
        push(match[1], true);
        last = pattern.lastIndex;
    }
    if (last < source.length) push(source.slice(last), false);
    return segments;
}

function plain(text) {
    return String(text == null ? '' : text).replace(/\*\*/g, '').trim();
}

// 富片段：在加粗基础上，把正文里的百分比涨跌、¥金额、成数、亿、点位等关键数字单独着色。
// A 股习惯：红=涨(up)、绿=跌(down)。带 +/- 的百分比按符号判定；无符号时看紧邻的 🔴/🟢。
// 不把 emoji 本身作为 token（自带颜色）；用 exec 循环只给精确匹配的 token 着色，避免误伤普通文字。
const RICH_TOKEN = /(逻辑[：:]|风险[：:]|[+\-]?\d+(?:\.\d+)?%|¥\s?\d+(?:\.\d+)?(?:万亿|亿)?|\d+(?:\.\d+)?(?:成|亿|只|家|板)|\d{3,6}\s?点)/g;

function richTone(token, prev) {
    if (/^逻辑[：:]$/.test(token)) return 'logic';
    if (/^风险[：:]$/.test(token)) return 'risk';
    if (/^[+]/.test(token)) return 'up';
    if (/^-/.test(token)) return 'down';
    // 无符号百分比/数字：按紧邻 emoji 判涨跌，否则中性强调红
    if (/%/.test(token)) {
        if (/🔴/.test(prev)) return 'up';
        if (/🟢/.test(prev)) return 'down';
    }
    return 'num';
}

function toRichSegments(text) {
    const base = toSegments(text);
    const out = [];
    base.forEach((seg, si) => {
        if (seg.text === '\n') { out.push(seg); return; }
        const source = String(seg.text);
        const re = new RegExp(RICH_TOKEN.source, 'g');
        let last = 0;
        let match;
        const local = [];
        const pushPlain = (v) => {
            if (v) local.push({ k: 'r' + si + '_' + local.length, text: v, bold: !!seg.bold, color: seg.color || '', kind: '' });
        };
        while ((match = re.exec(source)) !== null) {
            if (match.index > last) pushPlain(source.slice(last, match.index));
            const token = match[0];
            const prev = source.slice(Math.max(0, match.index - 2), match.index);
            const tone = richTone(token, prev);
            const isMagnitude = /^\d|¥|^[+\-]/.test(token);
            local.push({
                k: 'r' + si + '_' + local.length,
                text: token,
                bold: true,
                color: tone || seg.color || '',
                kind: isMagnitude ? 'num' : '',
            });
            last = re.lastIndex;
        }
        if (last < source.length) pushPlain(source.slice(last));
        if (local.length) out.push.apply(out, local); else out.push(seg);
    });
    return out.length ? out : base;
}

// 解码 AI 为规避 Markdown 表格冲突而写的 HTML 实体，避免证伪条件里露出 &gt; 这类字符。
function decodeEntities(text) {
    return String(text == null ? '' : text)
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

function isTableLine(line) {
    return /^\s*\|/.test(line) && /\|\s*$/.test(line);
}

function isTableDivider(line) {
    return /^\s*\|[\s:\-|]+\|\s*$/.test(line);
}

function splitTableRow(line) {
    return String(line)
        .replace(/^\s*\|/, '')
        .replace(/\|\s*$/, '')
        .split('|')
        .map((cell) => plain(cell));
}

// 解析引用块里的「标签：值｜标签：值」为元信息 chip。
function parseMeta(lines) {
    const meta = [];
    lines.forEach((line) => {
        plain(line)
            .split(/[｜|]/)
            .forEach((part) => {
                const idx = part.indexOf('：');
                if (idx > 0) {
                    meta.push({ label: part.slice(0, idx).trim(), value: part.slice(idx + 1).trim() });
                } else if (part.trim() !== '') {
                    meta.push({ label: '', value: part.trim() });
                }
            });
    });
    return meta;
}

// 从正文中提取可量化的市场温度计指标。
function extractMetrics(content) {
    const text = String(content || '');
    const metrics = [];
    const pushMetric = (label, value, note, tone) => {
        if (value) metrics.push({ label: label, value: value, note: note || '', tone: tone || 'flat' });
    };
    const indexRe = /(沪指|深成指|创业板指|科创50)[^+\-\d]{0,6}([+\-]?\d+(?:\.\d+)?)%/g;
    let match;
    while ((match = indexRe.exec(text)) !== null) {
        const pct = parseFloat(match[2]);
        const value = (pct > 0 ? '+' : '') + match[2].replace(/^\+/, '') + '%';
        pushMetric(match[1], value, '指数', pct > 0 ? 'up' : (pct < 0 ? 'down' : 'flat'));
    }
    const amount = text.match(/两市成交约\s*(¥[\d.]+(?:万亿|亿))/);
    if (amount) pushMetric('两市成交', amount[1], '较上日放量', 'flat');
    const limitUp = text.match(/涨停\s*(\d+)\s*只/);
    if (limitUp) pushMetric('涨停家数', limitUp[1] + ' 只', '非ST主口径', 'up');
    const sealRate = text.match(/封板率\s*(\d+(?:\.\d+)?)%/);
    if (sealRate) pushMetric('封板率', sealRate[1] + '%', '封板质量', 'flat');
    const broken = text.match(/炸板\s*(\d+)\s*只/);
    if (broken) pushMetric('炸板', broken[1] + ' 只', '封板未遂', 'down');
    const upDown = text.match(/上涨\s*(\d+)\s*家[、,，]\s*下跌\s*(\d+)\s*家/);
    if (upDown) pushMetric('涨跌家数', upDown[1] + ' / ' + upDown[2], '上涨 / 下跌', 'flat');
    return metrics.slice(0, 9);
}

// 把「市场温度计」长段落拆成可视化所需的结构化数据。
function parseTemperature(text) {
    const raw = plain(text);
    const indices = [];
    const indexRe = /(沪指|深成指|创业板指|科创50)[^+\-\d]{0,6}([+\-]?\d+(?:\.\d+)?)%(?:\s*报\s*([\d.]+))?/g;
    let match;
    while ((match = indexRe.exec(raw)) !== null) {
        const pct = parseFloat(match[2]);
        indices.push({
            name: match[1],
            value: (pct > 0 ? '+' : '') + match[2].replace(/^\+/, '') + '%',
            point: match[3] ? match[3] + ' 点' : '',
            tone: pct > 0 ? 'up' : (pct < 0 ? 'down' : 'flat'),
        });
    }
    const amount = raw.match(/两市成交约\s*(¥[\d.]+(?:万亿|亿))/);
    const delta = raw.match(/较上日[^\d]*(¥[\d.]+(?:万亿|亿))/);
    const upDown = raw.match(/上涨\s*(\d+)\s*家[、,，]\s*下跌\s*(\d+)\s*家/);
    const limitDown = raw.match(/跌停\s*(\d+)\s*家/);
    const limitUp = raw.match(/涨停\s*(\d+)\s*只/);
    const broken = raw.match(/炸板\s*(\d+)\s*只/);
    const sealRate = raw.match(/封板率\s*(\d+(?:\.\d+)?)%/);
    const alt = raw.match(/数据宝口径[^。]*/);
    const up = upDown ? parseInt(upDown[1], 10) : 0;
    const down = upDown ? parseInt(upDown[2], 10) : 0;
    const total = up + down;
    return {
        type: 'temperature',
        indices: indices,
        amount: amount ? amount[1] : '',
        delta: delta ? delta[1] : '',
        upCount: upDown ? upDown[1] : '',
        downCount: upDown ? upDown[2] : '',
        limitDown: limitDown ? limitDown[1] : '',
        limitUp: limitUp ? limitUp[1] : '',
        broken: broken ? broken[1] : '',
        sealRate: sealRate ? sealRate[1] : '',
        altNote: alt ? alt[0] : '',
        upWidth: total > 0 ? Math.round((up / total) * 100) : 50,
        downWidth: total > 0 ? 100 - Math.round((up / total) * 100) : 50,
    };
}

// 把「梯队结构」长段落拆成连板梯队条形图数据。
function parseLadder(text) {
    const raw = plain(text);
    const tiers = [];
    const tierRe = /(\d+板|首板)\s*(\d+)\s*只/g;
    let match;
    while ((match = tierRe.exec(raw)) !== null) {
        tiers.push({ label: match[1], count: parseInt(match[2], 10) });
    }
    const max = tiers.reduce((acc, tier) => Math.max(acc, tier.count), 0) || 1;
    tiers.forEach((tier) => {
        tier.width = Math.max(6, Math.round((tier.count / max) * 100));
        tier.hot = tier.count === max;
    });
    const ratio = raw.match(/连板占比\s*(\d+(?:\.\d+)?)%/);
    const seal = raw.match(/封单仅\s*(¥[\d.]+亿)/);
    const sealPct = raw.match(/占全池\s*(\d+(?:\.\d+)?)%/);
    const quote = raw.match(/「([^」]{2,24})」/);
    return {
        type: 'ladder',
        tiers: tiers,
        ratio: ratio ? ratio[1] + '%' : '',
        seal: seal ? seal[1] : '',
        sealPct: sealPct ? sealPct[1] + '%' : '',
        conclusion: quote ? quote[1] : '',
    };
}

// 从推荐项文本中拆出证伪三件套：证伪信号 / 止损位 / 持有周期。
// 只识别出现在有序列表推荐项中的三段，缺任一段则 exitPlan 为 null，保持旧格式纯文本渲染。
const EXIT_LABELS = [
    { key: 'falsify', re: /证伪信号[：:]/ },
    { key: 'stop', re: /止损位[：:]/ },
    { key: 'period', re: /持有周期[：:]/ },
];

function extractExitPlan(text) {
    const raw = String(text == null ? '' : text);
    const found = [];
    EXIT_LABELS.forEach((item, idx) => {
        const m = raw.match(item.re);
        if (m && typeof m.index === 'number') found.push({ key: item.key, start: m.index, valueStart: m.index + m[0].length, order: idx });
    });
    if (found.length !== EXIT_LABELS.length) return null;
    found.sort((a, b) => a.start - b.start);
    // 顺序必须递增，避免把其他段落里的标签误拼成一套
    for (let i = 1; i < found.length; i += 1) {
        if (found[i].start <= found[i - 1].valueStart) return null;
    }
    const plan = { falsify: '', stop: '', period: '', alternative: '' };
    found.forEach((item, i) => {
        const end = i < found.length - 1 ? found[i + 1].start : raw.length;
        let value = raw.slice(item.valueStart, end);
        // 一字板标的会在持有周期后追加「替代方案：…」，单独拆出，避免污染持有周期卡片
        if (item.key === 'period') {
            const altMatch = value.match(/替代方案[：:]/);
            if (altMatch && typeof altMatch.index === 'number') {
                plan.alternative = decodeEntities(value.slice(altMatch.index + altMatch[0].length)).replace(/^\s*[。.]?\s*/, '').replace(/[。.]?\s*$/, '').trim();
                value = value.slice(0, altMatch.index);
            }
        }
        plan[item.key] = decodeEntities(value).replace(/^\s*[。.]?\s*/, '').replace(/[。.]?\s*$/, '').trim();
    });
    if (!plan.falsify || !plan.stop || !plan.period) return null;
    // 剥离三段后的正文：保留理由/风险，去掉证伪三件套（已单独成卡）
    const cut = found[0].start;
    const body = raw.slice(0, cut).replace(/\s*[。.]?\s*$/, '');
    return { body: body, plan: plan };
}

// 主解析：返回 { title, tradeDate, meta, metrics, blocks }。
function parseShortline(content) {
    if (typeof content !== 'string' || content === '') {
        return { title: '', tradeDate: '', meta: [], metrics: [], blocks: [] };
    }
    const lines = content.split(/\r?\n/);
    const titleMatch = String(content).match(/^#\s+(.+)$/m);
    const title = titleMatch ? plain(titleMatch[1]) : '';
    const dateMatch = title.match(/(\d{4}-\d{2}-\d{2})/);
    const tradeDate = dateMatch ? dateMatch[1] : '';

    const metaLines = [];
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
        const raw = lines[i];
        const line = String(raw).replace(/\s+$/, '');
        const trimmed = line.trim();

        if (trimmed === '') { i += 1; continue; }

        if (/^#\s+/.test(trimmed)) { i += 1; continue; }

        if (/^>\s?/.test(trimmed)) {
            metaLines.push(trimmed.replace(/^>\s?/, ''));
            i += 1;
            continue;
        }

        if (/^---+$/.test(trimmed)) {
            blocks.push({ type: 'divider' });
            i += 1;
            continue;
        }

        if (/^##\s+/.test(trimmed)) {
            const text = plain(trimmed.replace(/^##\s+/, ''));
            const sectionMatch = text.match(/^([一二三四五六七八九十]+)[、.]\s*(.+)$/);
            blocks.push({
                type: 'h2',
                text: sectionMatch ? sectionMatch[2] : text,
                no: sectionMatch ? sectionMatch[1] : '',
            });
            i += 1;
            continue;
        }

        if (/^###\s+/.test(trimmed)) {
            blocks.push({ type: 'h3', text: plain(trimmed.replace(/^###\s+/, '')) });
            i += 1;
            continue;
        }

        if (isTableLine(trimmed)) {
            const header = splitTableRow(trimmed);
            i += 1;
            if (i < lines.length && isTableDivider(lines[i].trim())) i += 1;
            const rawRows = [];
            while (i < lines.length && isTableLine(lines[i].trim())) {
                const row = splitTableRow(lines[i].trim());
                if (row.some((cell) => cell !== '')) rawRows.push(row);
                i += 1;
            }
            // 按每列内容长度分配百分比宽度：长文本列更宽，整体始终限制在屏幕内，避免横向滚动撑出空白。
            const rawWeights = header.map((_, colIndex) => {
                let maxLen = String(header[colIndex] || '').length;
                rawRows.forEach((row) => {
                    maxLen = Math.max(maxLen, String(row[colIndex] || '').length);
                });
                return Math.min(48, 8 + maxLen * 0.85);
            });
            const weightSum = rawWeights.reduce((sum, w) => sum + w, 0) || 1;
            const widths = rawWeights.map((w) => Math.max(7, Math.round((w / weightSum) * 100)));
            const used = widths.slice(0, -1).reduce((sum, w) => sum + w, 0);
            widths[widths.length - 1] = Math.max(7, 100 - used);
            const headers = header.map((text, colIndex) => ({ text: text, k: nextKey('th') }));
            const rows = rawRows.map((row, rowIndex) => ({
                cells: row.map((text, colIndex) => ({ text: text, k: nextKey('tc') })),
                k: nextKey('tr'),
            }));
            // 资金跷跷板表：按表头识别，交给前端渲染为时间轴卡片（手机屏上5列表格过窄）
            const headText = header.join('|');
            const isSeesaw = /时间/.test(headText) && /拉升方/.test(headText) && /承压方/.test(headText);
            const seesawRows = isSeesaw ? rawRows.map((row) => ({
                time: row[0] || '', up: row[1] || '', down: row[2] || '',
                sync: row[3] || '', logic: row[4] || '', k: nextKey('sr'),
            })) : [];
            blocks.push({
                type: 'table',
                variant: isSeesaw ? 'seesaw' : '',
                headers: headers,
                rows: rows,
                seesawRows: seesawRows,
                colCount: header.length,
                widths: widths,
            });
            continue;
        }

        if (/^\d+[.、)]\s*/.test(trimmed)) {
            const items = [];
            while (i < lines.length) {
                const current = lines[i].trim();
                const itemMatch = current.match(/^(\d+)[.、)]\s*(.+)$/);
                if (!itemMatch) break;
                const exit = extractExitPlan(itemMatch[2]);
                items.push({
                    no: itemMatch[1],
                    segments: toRichSegments(exit ? exit.body : itemMatch[2]),
                    exitPlan: exit ? exit.plan : null,
                });
                i += 1;
                // 允许列表项独占多行：后续非结构化行并入上一项。
                while (i < lines.length) {
                    const next = lines[i].trim();
                    if (next === '' || /^(\d+)[.、)]\s*/.test(next) || /^(#{1,3})\s/.test(next) || isTableLine(next) || /^[-*]\s/.test(next) || /^---+$/.test(next)) break;
                    items[items.length - 1].segments = items[items.length - 1].segments.concat(toRichSegments('\n' + next));
                    i += 1;
                }
                while (i < lines.length && lines[i].trim() === '') i += 1;
            }
            blocks.push({ type: 'list', items: items });
            continue;
        }

        if (/^[-*]\s+/.test(trimmed)) {
            blocks.push({ type: 'p', segments: toRichSegments(trimmed.replace(/^[-*]\s+/, '')) });
            i += 1;
            continue;
        }

        // 两类特殊段落改成可视化块，避免长文字直接铺开。
        const clean = plain(trimmed);
        if (/^市场温度计[：:]/.test(clean)) {
            blocks.push(parseTemperature(trimmed));
            i += 1;
            continue;
        }
        if (/^梯队结构[：:]/.test(clean)) {
            blocks.push(parseLadder(trimmed));
            i += 1;
            continue;
        }

        // 普通段落：把紧随其后的非结构化行合并，避免一句话被拆成多块。
        const paraLines = [trimmed];
        i += 1;
        while (i < lines.length) {
            const next = lines[i].trim();
            if (next === '' || /^(#{1,3})\s/.test(next) || /^>\s?/.test(next) || isTableLine(next) || /^\d+[.、)]\s*/.test(next) || /^[-*]\s/.test(next) || /^---+$/.test(next)) break;
            paraLines.push(next);
            i += 1;
        }
        blocks.push({ type: 'p', segments: toRichSegments(paraLines.join('\n')) });
    }

    return {
        title: title,
        tradeDate: tradeDate,
        meta: parseMeta(metaLines),
        metrics: extractMetrics(content),
        blocks: blocks,
    };
}

module.exports = { parseShortline, toSegments, extractExitPlan };
