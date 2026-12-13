const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');
const { reportStore } = require('../../utils/store');

const TYPE_LABELS = {
    strategy_morning: '早盘策略',
    strategy_breaking: '盘中策略',
    global: '外围分析',
    portfolio: '持仓分析',
    shortline: '短线博弈',
};

function formatTime(value) {
    if (!value) return '';
    const d = new Date(value);
    if (isNaN(d.getTime())) return String(value).slice(0, 16);
    const pad = (n) => (n < 10 ? '0' + n : String(n));
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
        ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

Page(attachPageState({
    ptUiFields: [],
    data: {
        authState: 'checking',
        userName: '',
        reports: [],
        loading: false,
        error: '',
    },

    onLoad() {
        createAuthHandlers(this, this.loadReports);
    },

    onShow() {
        this.restore();
    },

    async loadReports() {
        this.setData({ loading: true, error: '' });
        const { data, error } = await reportStore.list();
        const list = (error ? [] : (data || [])).map((item) => {
            item.typeLabel = TYPE_LABELS[item.report_type] || '研判报告';
            item.timeText = formatTime(item.created_at);
            return item;
        });
        this.setData({
            reports: list,
            loading: false,
            error: error ? (error.message || '报告加载失败') : '',
        });
    },

    openReport(event) {
        const id = event.currentTarget.dataset.id;
        wx.navigateTo({ url: '/pages/report-detail/report-detail?id=' + id });
    },

    async removeReport(event) {
        const id = event.currentTarget.dataset.id;
        const result = await reportStore.remove(id);
        if (!result.error) await this.loadReports();
    },
}));
