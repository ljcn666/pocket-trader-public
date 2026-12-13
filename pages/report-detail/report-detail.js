const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');
const { reportStore } = require('../../utils/store');
const { parseReport } = require('../../utils/report');

Page(attachPageState({
    ptUiFields: [],
    data: {
        authState: 'checking',
        userName: '',
        report: null,
        blocks: [],
        loading: false,
        error: '',
    },

    onLoad(options) {
        this.reportId = options.id;
        createAuthHandlers(this, this.loadReport);
    },

    onShow() {
        this.restore();
    },

    async loadReport() {
        if (!this.reportId) {
            this.setData({ error: '缺少报告编号' });
            return;
        }
        this.setData({ loading: true, error: '' });
        const { data, error } = await reportStore.list();
        if (error) {
            this.setData({ loading: false, error: error.message || '报告加载失败' });
            return;
        }
        const report = (data || []).find((item) => String(item.id) === String(this.reportId));
        if (!report) {
            this.setData({ loading: false, error: '报告不存在或已被删除' });
            return;
        }
        this.setData({
            report: report,
            blocks: parseReport(report.content),
            loading: false,
        });
    },
}));
