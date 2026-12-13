// 消息格式化公共工具：列表卡片与详情页共用，保证加粗/配色渲染一致。

// 把 Markdown **加粗** 拆成片段数组，用普通 <text> 循环渲染（不依赖 rich-text）。
// 每段带唯一 k，避免嵌套 wx:for 复用外层 index 作 key 时只渲染最后一个。
function toSegments(text) {
    const source = String(text == null ? '' : text);
    const segments = [];
    const pattern = /\*\*([^*]+)\*\*/g;
    let last = 0;
    let match;
    const pushText = (value, bold) => {
        const parts = String(value).split('\n');
        parts.forEach((part, index) => {
            if (index > 0) segments.push({ k: 'n' + segments.length, text: '\n', bold: false, newline: true });
            if (part !== '') segments.push({ k: 's' + segments.length, text: part, bold: bold, newline: false });
        });
    };
    while ((match = pattern.exec(source)) !== null) {
        if (match.index > last) pushText(source.slice(last, match.index), false);
        pushText(match[1], true);
        last = pattern.lastIndex;
    }
    if (last < source.length) pushText(source.slice(last), false);
    return segments;
}

function sentimentClass(value) {
    if (value === '利好') return 'badge-good';
    if (value === '利空') return 'badge-bad';
    return 'badge-neutral';
}

// 板块标签配色：按类型映射到不同色系，未命中的按名称哈希轮换。
const SECTOR_THEMES = [
    { bg: '#eef2ff', color: '#4f46e5' },
    { bg: '#ecfdf5', color: '#059669' },
    { bg: '#fff7ed', color: '#c2410c' },
    { bg: '#fdf2f8', color: '#be185d' },
    { bg: '#f0f9ff', color: '#0369a1' },
    { bg: '#fefce8', color: '#a16207' },
    { bg: '#f5f3ff', color: '#7c3aed' },
    { bg: '#f0fdfa', color: '#0f766e' },
];

const SECTOR_RULES = [
    [/半导体|芯片|存储|算力|AI|人工智能|CPO|光模块|PCB|软件|电子|数据中心|机器人/, 0],
    [/医药|医疗|生物|创新药|CXO|光伏|锂电|新能源|电池/, 1],
    [/石油|原油|油运|油服|煤|化工|石化|天然气/, 2],
    [/消费|白酒|食品|家电|零售|旅游|餐饮/, 3],
    [/通信|光通信|航运|物流|航空|卫星/, 4],
    [/黄金|有色|铜|稀土|资源|地产|建材|建筑|钢铁/, 5],
    [/银行|券商|保险|金融|证券/, 6],
    [/电力|电网|军工|航天|设备|机械|环保/, 7],
];

function sectorTheme(name) {
    for (let i = 0; i < SECTOR_RULES.length; i++) {
        if (SECTOR_RULES[i][0].test(name)) return SECTOR_THEMES[SECTOR_RULES[i][1]];
    }
    let hash = 0;
    for (let j = 0; j < name.length; j++) hash = (hash * 31 + name.charCodeAt(j)) >>> 0;
    return SECTOR_THEMES[hash % SECTOR_THEMES.length];
}

function splitSectors(value) {
    if (!value) return [];
    return String(value).split(/[\/、,，;；]/)
        .map((x) => x.trim())
        .filter((x) => x !== '')
        .map((name, index) => {
            const theme = sectorTheme(name);
            return { k: 'sec' + index, name: name, bg: theme.bg, color: theme.color };
        });
}

// 装饰单条消息。full=true 用于详情页：正文始终完整显示，不做省略。
function decorate(item, full) {
    const title = item.title || '';
    const event = item.event || '';
    let displayTitle;
    let displayEvent;
    if (full) {
        // 详情页：有 title 用 title；无 title 用「消息详情」当标题，正文完整保留。
        displayTitle = title || '消息详情';
        displayEvent = event;
    } else {
        // 列表页：无 title 时截取正文首句作标题，正文区不重复展示。
        displayTitle = title || (event.length > 42 ? event.slice(0, 42) + '…' : event);
        displayEvent = title ? event : '';
    }
    return Object.assign({}, item, {
        sentimentClass: sentimentClass(item.sentiment),
        sectorList: splitSectors(item.sector),
        displayTitle: displayTitle,
        titleSegments: toSegments(displayTitle),
        eventSegments: displayEvent ? toSegments(displayEvent) : [],
        reasonSegments: item.reason ? toSegments(item.reason) : [],
    });
}

module.exports = { toSegments, sentimentClass, splitSectors, decorate };
