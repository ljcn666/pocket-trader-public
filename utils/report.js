// 把 AI 输出的 Markdown 文本解析为 WXML 可渲染的结构化块。
// 兼容旧调用：每块均保留 type / text 字段；新增 segments（加粗与涨跌色片段）、表格与元信息块。

// 只清理已知 HTML 标签，避免把「高开 <3%」这类数学符号误判为标签
function stripHtml(text) {
    return String(text || '').replace(/<\/?(?:span|br|b|strong|em|i|font|a|p|div|td|th|tr|table|u|small|sub|sup|ul|li|h[1-6])\b[^>]*>/gi, ' ');
}

// 陈述来源标签：区分「谁说的 / 谁推的 / 是否证实」，避免事实/判断/假设混排。
// 标签由生成端提示词强制输出，解析端负责着色为独立徽章片段。
const SOURCE_TAGS = {
    '事实·一手': { tone: 'src-fact', label: '一手' },
    '转引·二手': { tone: 'src-quote', label: '二手' },
    'AI判断': { tone: 'src-ai', label: 'AI' },
    '假设': { tone: 'src-assume', label: '假设' },
    '待核实': { tone: 'src-verify', label: '待核实' },
};
const SOURCE_TAG_RE = /【\s*(事实[·•]一手|转引[·•]二手|AI\s*判断|假设|待核实)\s*】/g;

// 规范化标签文本（兼容 · 与 •、AI 与空格）→ 标准 key
function normalizeSourceTag(raw) {
    const t = String(raw || '').replace(/\s+/g, '').replace(/[•]/g, '·');
    if (t === '事实·一手') return '事实·一手';
    if (t === '转引·二手') return '转引·二手';
    if (t === 'AI判断') return 'AI判断';
    if (t === '假设') return '假设';
    if (t === '待核实') return '待核实';
    return '';
}

// 将一段文本转为可渲染片段：识别 **加粗**、<span style="color:...">、来源标签。
// A 股习惯：红=涨(up)、绿=跌(down)。
function toSegments(text) {
    const segments = [];
    const pushPlain = (t, bold, color) => {
        if (!t) return;
        const clean = decodeEntities(stripHtml(t));
        if (!clean) return;
        // 把来源标签切成独立片段，使其能单独着色为徽章；其余文本保留原有加粗/颜色
        SOURCE_TAG_RE.lastIndex = 0;
        let lastIdx = 0;
        let tagMatch;
        while ((tagMatch = SOURCE_TAG_RE.exec(clean)) !== null) {
            if (tagMatch.index > lastIdx) {
                segments.push({ k: 's' + segments.length, text: clean.slice(lastIdx, tagMatch.index), bold: !!bold, color: color || '' });
            }
            const key = normalizeSourceTag(tagMatch[1]);
            const meta = SOURCE_TAGS[key];
            segments.push({
                k: 's' + segments.length,
                text: tagMatch[0],
                bold: true,
                color: meta ? meta.tone : '',
                kind: 'source',
                sourceKey: key,
            });
            lastIdx = SOURCE_TAG_RE.lastIndex;
        }
        if (lastIdx < clean.length) {
            segments.push({ k: 's' + segments.length, text: clean.slice(lastIdx), bold: !!bold, color: color || '' });
        }
    };
    const pattern = /<span\b([^>]*)>([\s\S]*?)<\/span>|\*\*([\s\S]*?)\*\*/g;
    let last = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) pushPlain(text.slice(last, match.index));
        if (match[1] !== undefined) {
            const style = match[1] || '';
            const c = style.match(/color\s*:\s*(#[0-9a-fA-F]{3,6}|[a-zA-Z]+)/);
            const css = c ? c[1].toLowerCase() : '';
            let tone = '';
            if (css === '#d32f2f' || css === '#c0392b' || css === 'red') tone = 'up';
            if (css === '#2e7d32' || css === '#1e8449' || css === 'green') tone = 'down';
            const inner = String(match[2] || '').replace(/\*\*/g, '');
            if (inner) pushPlain(inner, true, tone);
        } else {
            const inner = match[3];
            if (inner) pushPlain(inner, true, '');
        }
        last = pattern.lastIndex;
    }
    if (last < String(text).length) pushPlain(String(text).slice(last));
    if (segments.length === 0) pushPlain(text);
    return segments;
}

// 解码 HTML 实体（报告表格中常用 &lt; &gt; 表示小于/大于号）
function decodeEntities(text) {
    return String(text || '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&');
}

// 表格单元格专用：在 toSegments 基础上，自动强调金融策略中的关键要素
// - ①②③ 序号 → 红色加粗（步骤锚点）
// - 逻辑：/ 风险： → 蓝色/橙色加粗（分析标签）
// - 百分比 / 亿 / 成 等数字 → 红色加粗（关键数据）
const TABLE_EMPHASIS = /(①|②|③|④|⑤|⑥|逻辑[：:]|风险[：:]|\d+(?:\.\d+)?%|\d+(?:\.\d+)?亿|\d+(?:\.\d+)?成)/g;

function emphasisColor(part) {
    if (/^[①②③④⑤⑥]$/.test(part)) return 'up';
    if (/^逻辑[：:]$/.test(part)) return 'logic';
    if (/^风险[：:]$/.test(part)) return 'risk';
    if (/^\d/.test(part) && /(%|亿|成)$/.test(part)) return 'up';
    return '';
}

function toTableSegments(text) {
    const base = toSegments(text);
    const enhanced = [];
    base.forEach((seg, si) => {
        // 来源标签片段已着色为徽章，不再参与强调拆分
        if (seg.kind === 'source') { enhanced.push(seg); return; }
        const parts = String(seg.text).split(TABLE_EMPHASIS).filter(Boolean);
        if (parts.length <= 1) {
            // 无关键要素，保留原片段（含原有加粗/颜色）
            enhanced.push({ k: 'e' + si + '_' + enhanced.length, text: seg.text, bold: seg.bold, color: seg.color || '' });
            return;
        }
        parts.forEach((part) => {
            const color = emphasisColor(part);
            enhanced.push({
                k: 'e' + si + '_' + enhanced.length,
                text: part,
                bold: seg.bold || !!color,
                color: color || seg.color || '',
            });
        });
    });
    return enhanced.length ? enhanced : base;
}

// 正文强调：引导标签（如「利好板块：」）与关键数字（¥ / % / 成）
const BODY_LABEL = /^(利好板块|利空板块|盈利状态|持股状态|技术面|资金面|量价|量价关系|操作建议|风险提示|核心结论|关注方向|仓位|仓位建议|触发条件|逻辑|风险|依据|判断|策略)[：:]$/;
const BODY_NUM = /^(¥\s?\d+(?:\.\d+)?|[+\-]?\d+(?:\.\d+)?%|\d+(?:\.\d+)?成)$/;

// 在 toSegments 基础上拆出可高亮的标签与数字，仅用于正文段落/列表
function toBodySegments(text) {
    const base = toSegments(text);
    const combined = new RegExp(BODY_LABEL.source.slice(1, -1) + '|' + BODY_NUM.source.slice(1, -1), 'g');
    const out = [];
    base.forEach((seg, si) => {
        // 来源标签片段已着色为徽章，不再参与强调拆分
        if (seg.kind === 'source') { out.push(seg); return; }
        // 整段就是引导标签（常见于 **利好板块：** 这类加粗写法），转成 label 胶囊
        if (BODY_LABEL.test(String(seg.text).trim())) {
            out.push({ k: 'bl' + si, text: seg.text.trim(), bold: true, color: '', kind: 'label' });
            return;
        }
        const parts = String(seg.text).split(combined).filter(Boolean);
        if (parts.length <= 1) { out.push(seg); return; }
        parts.forEach((part) => {
            let kind = '';
            if (BODY_LABEL.test(part)) kind = 'label';
            else if (BODY_NUM.test(part)) kind = 'num';
            out.push({
                k: 'b' + si + '_' + out.length,
                text: part,
                bold: seg.bold || !!kind,
                color: seg.color || '',
                kind: kind,
            });
        });
    });
    return out.length ? out : base;
}

// 富片段：在加粗/涨跌色基础上，把策略文本里的关键要素拆出来单独着色。
// ①-⑥、¥金额、百分比、成数、亿、点位 → 红；买/卖动作按 A 股习惯红涨绿跌；
// 逻辑→蓝、风险→橙、持有→蓝、观望回避→灰。用于结论卡与操作建议卡，解决整段灰字找不到重点。
const RICH_TOKEN = /(逻辑[：:]|风险[：:]|[①②③④⑤⑥]|¥\s?\d+(?:\.\d+)?|[+\-]?\d+(?:\.\d+)?%|\d+(?:\.\d+)?亿|\d+(?:\.\d+)?成|\d{3,5}\s?点|低吸|逢低|加仓|买入|建仓|布局|减仓|减半|止盈|卖出|兑现|持有|不动|不参与|回避|空仓|观望)/g;

function richTone(part) {
    if (/^[①②③④⑤⑥]$/.test(part)) return 'up';
    if (/^逻辑[：:]$/.test(part)) return 'logic';
    if (/^风险[：:]$/.test(part)) return 'risk';
    if (/^(低吸|逢低|加仓|买入|建仓|布局)$/.test(part)) return 'up';
    if (/^(减仓|减半|止盈|卖出|兑现)$/.test(part)) return 'down';
    if (/^(持有|不动)$/.test(part)) return 'logic';
    if (/^(不参与|回避|空仓|观望)$/.test(part)) return 'neutral';
    if (/^\d|¥|^[+\-]/.test(part)) return 'up';
    return '';
}

function toRichSegments(text) {
    const base = toSegments(text);
    const out = [];
    base.forEach((seg, si) => {
        // 来源标签片段已着色为徽章，不再参与强调拆分
        if (seg.kind === 'source') { out.push(seg); return; }
        const parts = String(seg.text).split(RICH_TOKEN).filter(Boolean);
        if (parts.length <= 1) { out.push(seg); return; }
        parts.forEach((part) => {
            const tone = richTone(part);
            const isNum = !!tone && (/^\d|¥|^[+\-]/.test(part));
            out.push({
                k: 'r' + si + '_' + out.length,
                text: part,
                bold: seg.bold || !!tone,
                color: tone || seg.color || '',
                kind: isNum ? 'num' : '',
            });
        });
    });
    return out.length ? out : base;
}

// 去掉开头的来源标签，供结构化提取的正则匹配使用（显示片段仍保留标签）
function stripLeadingSourceTag(text) {
    return String(text || '').replace(/^\s*【\s*(?:事实[·•]一手|转引[·•]二手|AI\s*判断|假设|待核实)\s*】\s*/, '');
}

// 纯文本：去掉所有标记，用于标题/摘要/条件判断
function plainText(text) {
    // stripHtml 会把 <span>...</span> 整体替换成空格（保留内部文字由调用方另取），
    // 这里改用仅剥离标签、保留内容的写法，避免丢失 span 内的加粗文字。
    const stripped = String(text || '')
        .replace(/<span\b[^>]*>/gi, '')
        .replace(/<\/span>/gi, '')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/?(?:b|strong|em|i|font|a|p|div|td|th|tr|table|u|small|sub|sup|ul|li|h[1-6])\b[^>]*>/gi, '')
        .replace(/\*\*/g, '')
        .replace(/^>\s?/, '');
    return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

// 动作列语义配色（A股习惯：进攻=红、减仓/止盈=绿、持有=蓝、回避=灰）
function actionTone(text) {
    const t = plainText(text);
    if (/不参与|回避|放弃|空仓|观望/.test(t)) return 'neutral';
    if (/减仓|减半|止盈|卖出|了结|兑现/.test(t)) return 'down';
    if (/持有|不动|不加仓|维持/.test(t)) return 'logic';
    if (/低吸|买入|加仓|关注|首选|布局|进攻|建仓/.test(t)) return 'up';
    return 'risk';
}

// 解析 Markdown 表格为按屏宽自适应的百分比列宽（合计 100）
function parseTable(lines) {
    if (!lines || lines.length < 2) return null;
    const split = (line) => line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((s) => s.trim());
    const headerCells = split(lines[0]).map((h, idx) => ({
        k: 'h' + idx,
        raw: h,
        text: plainText(h),
        segments: toSegments(h),
    }));
    const headText = headerCells.map((h) => h.text).join('');
    // 分方向操作建议表：识别「动作」列，单独着色并保障列宽避免竖排
    const isPlanTable = /方向/.test(headText) && /动作/.test(headText);
    const actionIdx = headerCells.findIndex((h) => /动作/.test(h.text));
    const directionIdx = headerCells.findIndex((h) => /方向/.test(h.text));
    const rows = [];
    for (let i = 2; i < lines.length; i++) {
        const cells = split(lines[i]).map((c, idx) => {
            const cell = { k: 'c' + idx, raw: c, text: plainText(c), segments: toTableSegments(c) };
            if (isPlanTable && idx === actionIdx) {
                const tone = actionTone(cell.text);
                cell.isAction = true;
                cell.actionTone = tone;
                cell.segments = [{ k: 'a0', text: cell.text, bold: true, color: tone }];
            }
            if (isPlanTable && idx === directionIdx) {
                // 方向列的 <br> 用于分隔「板块名」与「推荐个股」，拆成两行分别渲染，避免挤成一坨
                const parts = String(c).split(/<br\s*\/?>/i).map((s) => plainText(s)).filter(Boolean);
                cell.isDirection = true;
                cell.dirLines = [];
                if (parts[0]) cell.dirLines.push({ k: 'dn', text: parts[0], kind: 'name' });
                const stocks = parts.slice(1).join('、').trim();
                if (stocks) cell.dirLines.push({ k: 'ds', text: stocks, kind: 'stocks' });
                if (!cell.dirLines.length) cell.dirLines.push({ k: 'dn', text: cell.text, kind: 'name' });
            }
            return cell;
        });
        rows.push({ k: 'r' + (rows.length), cells });
    }
    const colCount = headerCells.length;
    const weights = headerCells.map((h, idx) => {
        let max = h.text.length || 4;
        rows.forEach((r) => {
            const c = r.cells[idx];
            if (c) max = Math.max(max, c.text.length);
        });
        return Math.max(4, max);
    });
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let widths = weights.map((w) => Math.max(8, Math.round((w / total) * 100)));
    // 分方向表列宽：方向列保障宽度让板块名横排，动作列保障宽度让「★低吸首选」等横排。
    // 宽度从最宽的列抽取，同时不让任何列低于 8%。
    const ensureMin = (idx, min) => {
        if (idx < 0 || widths[idx] >= min) return;
        const need = min - widths[idx];
        let donor = -1;
        for (let j = 0; j < widths.length; j++) {
            if (j === idx) continue;
            if (donor < 0 || widths[j] > widths[donor]) donor = j;
        }
        if (donor < 0) return;
        const take = Math.min(need, Math.max(0, widths[donor] - 8));
        widths[idx] += take;
        widths[donor] -= take;
    };
    if (isPlanTable) {
        ensureMin(directionIdx, 22);
        ensureMin(actionIdx, 16);
    }
    const diff = 100 - widths.reduce((a, b) => a + b, 0);
    widths[widths.length - 1] += diff;
    // 表头/行按列数裁剪，避免多余空列
    headerCells.length = colCount;
    rows.forEach((r) => { r.cells.length = colCount; });
    // text 供未升级 table 渲染的旧页面兜底显示，避免空白
    const text = [headerCells.map((c) => c.text).join(' | ')]
        .concat(rows.map((r) => r.cells.map((c) => c.text).join(' | ')))
        .join('\n');
    return { k: 'table', headers: headerCells, rows, widths, text, isPlanTable: !!isPlanTable };
}

// 页面已用「分方向操作建议」卡片展示时，从正文中移除对应的原始表格与标题，避免重复。
// 只有成功解析出卡片（hasPlans）才移除，否则保留原表格兜底。
function stripPlanBlocks(blocks, hasPlans) {
    if (!hasPlans || !Array.isArray(blocks)) return blocks || [];
    const out = [];
    for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (b.type === 'table' && b.isPlanTable) {
            const prev = out[out.length - 1];
            if (prev && prev.type === 'h3' && /分方向操作建议/.test(prev.text || '')) {
                out.pop();
            }
            continue;
        }
        out.push(b);
    }
    return out;
}

function parseReport(content) {
    if (typeof content !== 'string' || content === '') return [];
    const lines = content.split(/\r?\n/);
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
        const raw = lines[i].replace(/\s+$/, '');
        i++;
        if (raw === '') continue;

        // 一级标题由页面卡片标题展示，这里跳过，避免重复
        if (/^#\s+/.test(raw)) continue;

        // 分隔线
        if (/^\s*---+\s*$/.test(raw)) {
            blocks.push({ k: 'b' + blocks.length, type: 'divider', text: '', segments: [] });
            continue;
        }

        // 引用行 -> 元信息（可在页面折叠）
        if (/^>\s?/.test(raw)) {
            const t = raw.replace(/^>\s?/, '');
            blocks.push({ k: 'b' + blocks.length, type: 'meta', text: plainText(t), segments: toSegments(t) });
            continue;
        }

        // 章节标题
        let m = raw.match(/^##\s+([\s\S]+)$/);
        if (m) {
            blocks.push({ k: 'b' + blocks.length, type: 'h2', text: plainText(m[1]), segments: toSegments(m[1]) });
            continue;
        }
        m = raw.match(/^###\s+([\s\S]+)$/);
        if (m) {
            blocks.push({ k: 'b' + blocks.length, type: 'h3', text: plainText(m[1]), segments: toSegments(m[1]) });
            continue;
        }

        // 表格：当前行以 | 开头，收集连续表格行
        if (/^\s*\|/.test(raw)) {
            const tableLines = [raw];
            while (i < lines.length && /^\s*\|/.test(lines[i])) {
                tableLines.push(lines[i].replace(/\s+$/, ''));
                i++;
            }
            const table = parseTable(tableLines);
            if (table) {
                table.k = 'b' + blocks.length;
                table.type = 'table';
                blocks.push(table);
            }
            continue;
        }

        // 列表项
        m = raw.match(/^(?:[-*]|\d+[.、)])\s+([\s\S]+)$/);
        if (m) {
            blocks.push({ k: 'b' + blocks.length, type: 'li', text: plainText(m[1]), segments: toBodySegments(m[1]) });
            continue;
        }

        // 普通段落
        blocks.push({ k: 'b' + blocks.length, type: 'p', text: plainText(raw), segments: toBodySegments(raw) });
    }
    return blocks;
}

// 从「仓位与风控框架」小节提取逐板块仓位分配：名称 / 档位 / 说明。
function extractAllocations(blocks) {
    const result = [];
    if (!Array.isArray(blocks)) return result;
    let inSection = false;
    blocks.forEach((b) => {
        const text = b.text || '';
        if (b.type === 'h3' && /仓位与风控|仓位结构|仓位配置/.test(text)) { inSection = true; return; }
        if (inSection && (b.type === 'h2' || b.type === 'h3')) { inSection = false; return; }
        if (!inSection || b.type !== 'li') return;
        // 形如：**半导体设备/材料**：2.0 成（理由）  或  现金：3.5 成（理由）
        const m = text.match(/^(.+?)[：:]\s*(\d+(?:\.\d+)?)\s*成\s*[（(]([\s\S]*)[）)]?\s*$/);
        if (m) {
            result.push({
                name: m[1].trim(),
                amount: m[2] + '成',
                note: (m[3] || '').replace(/[）)]\s*$/, '').trim(),
            });
        } else {
            // 无括号说明的兜底：名称：X成
            const m2 = text.match(/^(.+?)[：:]\s*(\d+(?:\.\d+)?)\s*成\s*$/);
            if (m2) result.push({ name: m2[1].trim(), amount: m2[2] + '成', note: '' });
        }
    });
    return result;
}

// 从「今日三条纪律」等小节提取纪律条目
function extractDisciplines(blocks) {
    const result = [];
    if (!Array.isArray(blocks)) return result;
    let inSection = false;
    blocks.forEach((b) => {
        const text = b.text || '';
        if (b.type === 'p' && /三条纪律|操作纪律|交易纪律|风控纪律/.test(text)) { inSection = true; return; }
        if (inSection && (b.type === 'h2' || b.type === 'h3')) { inSection = false; return; }
        if (inSection && b.type === 'li' && text.length > 4) {
            result.push({ text, segments: toSegments((b.segments || []).map((s) => s.text).join('')) });
        }
    });
    return result;
}

// 从「分方向操作建议」表格提取结构化方案：方向 / 动作 / 触发条件 / 逻辑与风险
function extractDirectionPlans(blocks) {
    const result = [];
    if (!Array.isArray(blocks)) return result;
    blocks.forEach((b) => {
        if (b.type !== 'table' || !b.headers || !b.rows) return;
        const head = b.headers.map((h) => h.text || '').join('');
        if (!/方向/.test(head) || !/动作/.test(head) || !/触发/.test(head)) return;
        b.rows.forEach((row) => {
            const cells = row.cells || [];
            if (cells.length < 4) return;
            // 方向列 raw 含 <br>：第一行是板块名，后续为个股
            const dirRaw = cells[0].raw || cells[0].text || '';
            const dirParts = String(dirRaw).split(/<br\s*\/?>/i).map((s) => plainText(s)).filter(Boolean);
            const direction = dirParts[0] || plainText(cells[0].text || '');
            const stocks = dirParts.slice(1).join('、').trim();
            const action = plainText(cells[1].text || '');
            const actionClass = /不参与|回避/.test(action) ? 'act-avoid'
                : /减仓|减半|减1|减 1|止盈/.test(action) ? 'act-cut'
                : /持有|不加仓|不动/.test(action) ? 'act-hold'
                : /关注|低吸|逢低/.test(action) ? 'act-buy' : 'act-neutral';
            // 触发条件：按 ①②③④ 拆成步骤
            const triggerRaw = plainText(cells[2].text || '');
            const steps = triggerRaw.split(/(?=[①②③④⑤⑥])/).map((s) => s.trim()).filter(Boolean)
                .map((s, i) => ({ k: 't' + i, text: s, segments: toRichSegments(s) }));
            // 逻辑与风险：拆成两段
            const lr = plainText(cells[3].text || '');
            const logicMatch = lr.match(/逻辑[：:]([\s\S]*?)(?=风险[：:]|$)/);
            const riskMatch = lr.match(/风险[：:]([\s\S]*)$/);
            const logicText = logicMatch ? logicMatch[1].trim() : lr;
            const riskText = riskMatch ? riskMatch[1].trim() : '';
            result.push({
                direction,
                stocks,
                action,
                actionClass,
                steps,
                logic: logicText,
                logicSegments: toRichSegments(logicText),
                risk: riskText,
                riskSegments: toRichSegments(riskText),
            });
        });
    });
    return result;
}

// 从块中提取「核心结论」，用于页面顶部的专业研判速览卡。
// 不再以评分为核心，而是提取：定性、理由、关注方向、仓位档位、进攻端、避险端。
function extractHighlights(blocks) {
    const result = {
        verdict: '', verdictSegments: [],
        reason: '', reasonSegments: [],
        constraint: '', constraintSegments: [],
        position: '', positionSegments: [], positionBrief: '', positionLevel: '',
        attack: '', attackSegments: [],
        defense: '', defenseSegments: [],
        sectors: [],
        stance: '', stanceClass: '',
        score: '', scoreLabel: '', // 保留字段兼容旧调用，但新版 UI 不再展示评分
        thesis: '', thesisSegments: [],   // 「先定性：今天是兑现日，不是启动日」金句
        evidence: '', evidenceSegments: [], // 支撑判断的证据链（①②③）
        tone: '', toneSegments: [],       // 操作基调（结构进攻、总量克制…）
        totalPosition: '',                // 仓位结构建议里的总仓位
    };
    if (!Array.isArray(blocks)) return result;

    let inSectorSection = false;
    blocks.forEach((b) => {
        const text = b.text || '';
        // 结构化提取用去掉开头来源标签的文本，避免新格式标签干扰正则匹配（显示片段仍保留标签）
        const clean = stripLeadingSourceTag(text);

        // 进入/离开「值得关注的方向与板块」小节
        if (b.type === 'h3' && /值得关注的方向|方向与板块|关注方向|关注板块/.test(text)) {
            inSectorSection = true;
            return;
        }
        if (inSectorSection && (b.type === 'h2' || b.type === 'h3')) inSectorSection = false;

        // 定性结论
        if (!result.verdict && (b.type === 'p' || b.type === 'li') && /^定性[:：]/.test(text)) {
            result.verdict = clean.replace(/^定性[:：]\s*/, '');
            result.verdictSegments = toRichSegments(result.verdict);
        }
        // 理由（支撑）
        if (!result.reason && b.type === 'li' && /^理由/.test(text)) {
            result.reason = text.replace(/^理由[^：]*[:：]\s*/, '');
            result.reasonSegments = toRichSegments(result.reason);
        }
        // 约束（风险）
        if (!result.constraint && b.type === 'li' && /^约束|^风险/.test(text)) {
            result.constraint = text.replace(/^(?:约束|风险)[^：]*[:：]\s*/, '');
            result.constraintSegments = toRichSegments(result.constraint);
        }
        // 仓位倾向
        if (!result.position && b.type === 'li' && /^仓位/.test(text)) {
            result.position = text.replace(/^仓位[^：]*[:：]\s*/, '');
            result.positionSegments = toRichSegments(result.position);
        }
        // 结构：拆出「进攻端」与「底仓端/避险端」
        if (!result.structureFound && b.type === 'li' && /^结构/.test(text)) {
            result.structureFound = true;
            const body = text.replace(/^结构[^：]*[:：]\s*/, '');
            const atk = body.match(/进攻端([\s\S]*?)(?:底仓端|避险端|防守端|$)/);
            if (atk) {
                result.attack = atk[1].replace(/^[——\-:：\s]+|[；;。\s]+$/g, '').trim();
                result.attackSegments = toRichSegments(result.attack);
            }
            const def = body.match(/(?:底仓端|避险端|防守端)([\s\S]*?)$/);
            if (def) {
                result.defense = def[1].replace(/^[——\-:：\s]+|[；;。\s]+$/g, '').trim();
                result.defenseSegments = toRichSegments(result.defense);
            }
        }
        // 关注方向/板块：取小节内带（分数）的列表项，分数不展示，只留板块名
        if (inSectorSection && b.type === 'li' && result.sectors.length < 8) {
            const m = text.match(/^([\s\S]+?)（\s*\d+\s*）/);
            if (m) {
                const name = m[1].trim();
                result.sectors.push({ name, short: name.split(/[\/、]/)[0].trim() });
            }
        }
        // 定性金句：先定性 / 「定性：」但排除旧版的操作思路定性
        if (!result.thesis && (b.type === 'p') && /^(先定性|定性)[：:]/.test(clean) && !/进攻|防守|防御/.test(clean.slice(0, 12))) {
            result.thesis = clean.replace(/^(先定性|定性)[：:]\s*/, '');
            // 显示片段保留来源标签，让【AI判断】徽章在结论卡可见
            result.thesisSegments = toRichSegments(text.replace(/^(先定性|定性)[：:]\s*/, ''));
        }
        // 证据链：以「证据」「判断」开头且含 ①②③ 的段落
        if (!result.evidence && b.type === 'p' && /(证据|判断|支持)/.test(text) && /[①②③]/.test(text)) {
            result.evidence = text;
            result.evidenceSegments = toRichSegments(text);
        }
        // 操作基调
        if (!result.tone && b.type === 'p' && /^操作基调[：:]/.test(clean)) {
            result.tone = clean.replace(/^操作基调[：:]\s*/, '');
            if (!result.position) {
                result.position = result.tone;
                result.positionSegments = toRichSegments(text.replace(/^操作基调[：:]\s*/, ''));
            }
            result.toneSegments = toRichSegments(text.replace(/^操作基调[：:]\s*/, ''));
        }
        // 总仓位：仓位结构建议（总 6.5 成）
        if (!result.totalPosition && (b.type === 'p' || b.type === 'h3') && /仓位结构建议|总\s*\d+\s*成/.test(text)) {
            const m = text.match(/总\s*(\d+(?:\.\d+)?)\s*成/);
            if (m) result.totalPosition = m[1] + '成';
        }
        // 兼容旧字段
        if (!result.score && b.type === 'table') {
            const row = b.rows.find((r) => r.cells[0] && /综合消息面强度/.test(r.cells[0].text));
            if (row && row.cells[1]) {
                result.score = row.cells[1].text;
                result.scoreLabel = (row.cells[0].text || '').replace(/\*\*/g, '');
            }
        }
    });

    // 午盘等简短报告可能没有「定性：」行，用第一段正文兜底
    if (!result.verdict) {
        const p = blocks.find((b) => b.type === 'p' && (b.text || '').length > 8);
        if (p) {
            result.verdict = p.text.slice(0, 140);
            result.verdictSegments = toRichSegments(result.verdict);
        }
    }

    // 仓位档位：优先取区间（如 5–7 成），否则取单值
    if (result.position) {
        const range = result.position.match(/(\d+)\s*[–—\-~至]\s*(\d+)\s*成/);
        const single = result.position.match(/(\d+)\s*成/);
        if (range) result.positionLevel = range[1] + '–' + range[2] + '成';
        else if (single) result.positionLevel = single[1] + '成';
        result.positionBrief = result.position.split(/[。；;]/)[0].replace(/\s+/g, '').slice(0, 60);
    }

    // 操作姿态判定：进攻 / 防守 / 空仓 / 均衡
    const judge = result.verdict + result.position;
    if (/空仓/.test(judge) && !/进攻/.test(judge)) {
        result.stance = '空仓观望'; result.stanceClass = 'stance-cash';
    } else if (/进攻/.test(judge)) {
        result.stance = '择机进攻'; result.stanceClass = 'stance-attack';
    } else if (/防守|防御|避险|保守/.test(judge)) {
        result.stance = '稳健防守'; result.stanceClass = 'stance-defend';
    } else {
        result.stance = '均衡配置'; result.stanceClass = 'stance-balance';
    }

    return result;
}

// 页面已用「仓位结构建议」+「今日纪律」卡片展示时，移除正文中对应的整个小节，
// 避免同一份仓位/纪律内容显示两遍。卡片提取失败则保留原文兜底。
function stripCardBackedBlocks(blocks, allocations, disciplines) {
    if (!Array.isArray(blocks) || (!allocations.length && !disciplines.length)) return blocks || [];
    const marks = new Set();
    let i = 0;
    while (i < blocks.length) {
        const b = blocks[i];
        if (!(b.type === 'h3' && /仓位与风控|仓位结构|仓位配置/.test(b.text || ''))) { i++; continue; }
        const sectionStart = i;
        let j = i + 1;
        let mode = '';
        let allocP = -1, discP = -1;
        const allocLi = [], discLi = [];
        while (j < blocks.length && blocks[j].type !== 'h2' && blocks[j].type !== 'h3') {
            const t = blocks[j].text || '';
            if (/仓位结构建议|仓位配置建议/.test(t)) { mode = 'alloc'; allocP = j; }
            else if (/三条纪律|操作纪律|交易纪律|风控纪律/.test(t)) { mode = 'disc'; discP = j; }
            else if (blocks[j].type === 'li') {
                if (mode === 'alloc') allocLi.push(j);
                else if (mode === 'disc') discLi.push(j);
            }
            j++;
        }
        const hasAlloc = allocations.length > 0 && allocLi.length > 0;
        const hasDisc = disciplines.length > 0 && discLi.length > 0;
        if (hasAlloc && hasDisc) {
            for (let k = sectionStart; k < j; k++) marks.add(k);
        } else {
            if (hasAlloc) { marks.add(allocP); allocLi.forEach((k) => marks.add(k)); }
            if (hasDisc) { marks.add(discP); discLi.forEach((k) => marks.add(k)); }
            let remain = false;
            for (let k = sectionStart + 1; k < j; k++) {
                if (!marks.has(k) && (blocks[k].text || '').trim()) remain = true;
            }
            if (!remain) marks.add(sectionStart);
        }
        i = j;
    }
    return blocks.filter((_, idx) => !marks.has(idx));
}

// 页面已用「核心结论卡」展示定性金句/判断依据/操作基调时，移除正文中对应的小节。
// 逐块比对：只有正文块与卡片字段文本一致才移除，小节内还有其他内容则完整保留。
function stripVerdictBlocks(blocks, highlights) {
    if (!Array.isArray(blocks) || !highlights) return blocks || [];
    const norm = (s) => stripLeadingSourceTag(String(s || '')).replace(/^(先定性|定性|操作基调|判断依据|理由|约束|风险)[：:]\s*/, '').replace(/\s+/g, '').trim();
    const values = [
        highlights.verdict, highlights.thesis, highlights.evidence, highlights.reason,
        highlights.tone, highlights.constraint, highlights.attack, highlights.defense,
    ].filter((v) => !!v).map(norm);
    if (!values.length) return blocks;
    const covered = (text) => {
        const t = norm(text);
        if (!t) return false;
        return values.some((v) => v === t || (v.length >= 12 && t.indexOf(v) >= 0));
    };
    const marks = new Set();
    let i = 0;
    while (i < blocks.length) {
        const b = blocks[i];
        if (!(b.type === 'h3' && /定性判断|定性研判/.test(b.text || ''))) { i++; continue; }
        const sectionStart = i;
        let j = i + 1;
        let contentCount = 0, removedCount = 0;
        while (j < blocks.length && blocks[j].type !== 'h2' && blocks[j].type !== 'h3') {
            if ((blocks[j].type === 'p' || blocks[j].type === 'li') && (blocks[j].text || '').trim()) {
                contentCount++;
                if (covered(blocks[j].text)) { marks.add(j); removedCount++; }
            }
            j++;
        }
        // 整节内容都被卡片覆盖时连标题一起移除，保留其它未覆盖内容
        if (contentCount > 0 && removedCount === contentCount) marks.add(sectionStart);
        i = j;
    }
    return blocks.filter((_, idx) => !marks.has(idx));
}

// 复盘正文去重：命中率总览与逐方向复盘已用结构化卡片（reviewCounts/reviewItems）展示，
// 正文只保留「经验总结」章节及其余未覆盖内容，避免同一份内容显示两遍。
function stripReviewCards(blocks) {
    if (!Array.isArray(blocks)) return [];
    const coveredH2 = /命中率总览|逐方向复盘|复盘概览|命中情况/;
    const keepH2 = /经验总结|复盘 conclusion|改进|规律/;
    let skip = false;
    return blocks.filter((b) => {
        if (b.type === 'meta') return false;
        // 正文末尾的免责段与页面固定 disclaimer 重复，去掉
        if (b.type === 'p' && /本内容由\s*AI\s*生成|仅供个人研究参考|不构成投资建议/.test(b.text || '')) return false;
        if (b.type === 'h2') {
            const t = b.text || '';
            if (coveredH2.test(t)) { skip = true; return false; }
            if (keepH2.test(t)) { skip = false; return true; }
            skip = false;
            return true;
        }
        if (b.type === 'h3' && skip) return false;
        return !skip;
    });
}

module.exports = { parseReport, toSegments, toBodySegments, toTableSegments, plainText, extractHighlights, extractAllocations, extractDisciplines, extractDirectionPlans, stripPlanBlocks, stripCardBackedBlocks, stripVerdictBlocks, stripReviewCards, toRichSegments };
