// 短线博弈：涨停梯队、断板热度与研判由云端定时任务收盘后自动生成，页面打开即展示。
const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');
const { autoShortlineStore } = require('../../utils/store');
const { parseShortline } = require('../../utils/shortline-format');

Page(attachPageState({
    ptUiFields: [],
    data: {
        authState: 'checking',
        userName: '',
        title: '',
        tradeDate: '',
        meta: [],
        metrics: [],
        blocks: [],
        reportSource: '',
        updatedAt: '',
        listLoading: false,
        error: '',
    },

    onLoad() {
        createAuthHandlers(this, this.loadReport);
    },

    onShow() {
        this.restore();
    },

    async loadReport() {
        this.setData({ listLoading: true, error: '', blocks: [], metrics: [], meta: [] });
        const { data, error } = await autoShortlineStore.list();
        if (error) {
            this.setData({ listLoading: false, error: error.message || '报告加载失败' });
            return;
        }
        const rows = data || [];
        if (rows.length === 0) {
            this.setData({ listLoading: false, title: '', tradeDate: '', updatedAt: '' });
            return;
        }
        const report = rows[0];
        const parsed = parseShortline(report.content || '');
        const blocks = parsed.blocks.map((block, index) => Object.assign({}, block, { k: 'b' + index }));
        this.setData({
            listLoading: false,
            title: parsed.title || report.title || '短线博弈分析',
            tradeDate: parsed.tradeDate,
            meta: parsed.meta,
            metrics: parsed.metrics,
            blocks: blocks,
            reportSource: report.source || '',
            updatedAt: report.captured_at ? String(report.captured_at).replace('T', ' ').slice(0, 16) : '',
        });
    },
}));
