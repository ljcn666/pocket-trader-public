// 外围涨跌：数据由云端定时任务自动抓取，页面打开即读取，无需用户录入。
const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');
const { autoGlobalStore } = require('../../utils/store');
const { parseReport } = require('../../utils/report');

// 仅保留美股三大指数：外围行情统一采用美股收盘数据
const INDEX_META = {
    '道琼斯': { icon: '🇺🇸', short: '道指' },
    '纳斯达克': { icon: '🇺🇸', short: '纳指' },
    '标普500': { icon: '🇺🇸', short: '标普' },
};

const SECTOR_ICONS = {
    'AI算力': '🧠', '算力': '🧠', 'CPO': '💡', '半导体': '🤖', '存储': '💾',
    '数据中心': '🗄️', '云计算': '☁️', '商业航天': '🚀', '卫星': '🛰️',
    '机器人': '🦾', '自动驾驶': '🚗', '核电': '⚛️', '电网': '⚡', '电力': '⚡',
    '军工': '🛡️', '新能源': '🔋', '光伏': '☀️', '锂电池': '🔋',
    '石油': '🛢️', '天然气': '🔥', '铜/有色': '🟠', '有色金属': '🟠', '黄金': '🥇',
    '银行金融': '🏦', '银行': '🏦', '生物医药': '💊', '消费': '🛒', '稀土': '🧲',
};

// WXML 不支持方法调用，所有展示样式值在 JS 侧预计算
function decorate(item, meta) {
    const pct = Number(item.pct) || 0;
    const abs = Math.abs(pct);
    return Object.assign({}, item, meta || {}, {
        pct,
        isUp: pct >= 0,
        arrow: pct >= 0 ? '▲' : '▼',
        changeText: (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%',
        barWidth: Math.max(4, Math.min(100, (abs / 4) * 100)),
        rankWidth: Math.max(2, Math.min(50, (abs / 4) * 50)),
        columnHeight: Math.max(10, Math.min(120, (abs / 4) * 120)),
    });
}

function formatTime(value) {
    if (!value) return '';
    return String(value).replace('T', ' ').slice(0, 16);
}

// 从批次采集时间推算对应的美股交易日：抓取在次日凌晨，先回退一天，再跳过周末
function inferUsTradingDate(snapshotAt) {
    const m = String(snapshotAt || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    d.setDate(d.getDate() - 1);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return mm + '-' + dd;
}

Page(attachPageState({
    ptUiFields: ['rankMode'],
    data: {
        authState: 'checking',
        userName: '',
        indices: [],
        sectors: [],
        rankMode: 'up',
        topGainers: [],
        topLosers: [],
        rankedSectors: [],
        reportBlocks: [],
        reportTitle: '',
        reportSource: '',
        gainReport: { blocks: [], title: '', source: '' },
        lossReport: { blocks: [], title: '', source: '' },
        listLoading: false,
        error: '',
        updatedAt: '',
        tradingDate: '',
    },

    onLoad() {
        createAuthHandlers(this, this.loadGlobal);
    },

    onShow() {
        this.restore();
    },

    onPullDownRefresh() {
        this.loadGlobal().then(() => wx.stopPullDownRefresh());
    },

    async loadGlobal() {
        this.setData({ listLoading: true, error: '' });
        const { data, error } = await autoGlobalStore.list();
        if (error) {
            this.setData({ listLoading: false, error: error.message || '外围行情加载失败' });
            return;
        }
        const rows = data || [];
        const indices = rows
            .filter((row) => row.kind === 'index')
            .map((row) => decorate(row, INDEX_META[row.name] || { icon: '📈', short: String(row.name).slice(0, 5) }));
        const sectors = rows
            .filter((row) => row.kind === 'sector')
            .map((row) => decorate(row, { icon: SECTOR_ICONS[row.name] || '📊' }));
        const sorted = sectors.slice().sort((a, b) => b.pct - a.pct);
        // 涨幅榜与跌幅榜分开预计算，WXML 中只做切换展示
        const topGainers = sorted.filter((item) => item.pct > 0).slice(0, 10);
        const topLosers = sorted.filter((item) => item.pct < 0).reverse().slice(0, 10);
        const rankMode = this.data.rankMode === 'down' ? 'down' : 'up';

        // 云端存两份分析（利好对应涨幅榜 / 利空对应跌幅榜）；只有一份时两榜共用，保持兼容
        const analysisRows = rows.filter((row) => row.kind === 'analysis');
        const gainRow = analysisRows.find((row) => /利好/.test(row.name)) || analysisRows[0];
        const lossRow = analysisRows.find((row) => /利空/.test(row.name)) || gainRow;
        const buildReport = (row) => ({
            blocks: row ? parseReport(row.value || '') : [],
            title: row ? row.name : '外围市场影响分析',
            source: row ? (row.source || '') : '',
        });
        const gainReport = buildReport(gainRow);
        const lossReport = buildReport(lossRow);
        const activeReport = rankMode === 'down' ? lossReport : gainReport;
        const top = rows[0];
        const updatedAt = top && top.snapshot_at ? formatTime(top.snapshot_at) : (top ? formatTime(top.captured_at) : '');
        // 交易日以云端明确写入的 date 行为准；旧数据没有时由采集时间回推
        const dateRow = rows.find((row) => row.kind === 'date' || row.name === '美股交易日');
        const tradingDate = dateRow ? String(dateRow.value || '').slice(0, 10) : inferUsTradingDate(top && top.snapshot_at);

        this.setData({
            indices,
            sectors,
            rankMode,
            topGainers,
            topLosers,
            rankedSectors: rankMode === 'down' ? topLosers : topGainers,
            reportBlocks: activeReport.blocks,
            reportTitle: activeReport.title,
            reportSource: activeReport.source,
            gainReport,
            lossReport,
            updatedAt,
            tradingDate,
            listLoading: false,
            error: rows.length === 0 ? '云端暂无外围行情，等待自动采集任务写入' : '',
        });
    },

    // 排行切换：涨幅榜 / 跌幅榜
    onRankModeChange(event) {
        const mode = event.currentTarget.dataset.mode === 'down' ? 'down' : 'up';
        if (mode === this.data.rankMode) return;
        const report = mode === 'down' ? this.data.lossReport : this.data.gainReport;
        this.setData({
            rankMode: mode,
            rankedSectors: mode === 'down' ? this.data.topLosers : this.data.topGainers,
            reportBlocks: report.blocks,
            reportTitle: report.title,
            reportSource: report.source,
        });
        // 切换后回到排行卡片顶部，避免停在上一次浏览位置造成「内容不一致」错觉
        wx.pageScrollTo({ selector: '#rankCard', duration: 200 });
    },
}));
