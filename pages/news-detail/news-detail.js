// 消息详情：完整展示单条快讯，标题/内容/关注原因不截断。
const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');
const { autoNewsStore } = require('../../utils/store');
const { decorate } = require('../../utils/news-format');

Page(attachPageState({
    ptUiFields: [],
    data: {
        authState: 'checking',
        userName: '',
        news: null,
        loading: false,
        error: '',
    },

    onLoad(options) {
        this.newsId = options.id;
        createAuthHandlers(this, this.loadNews);
    },

    onShow() {
        this.restore();
    },

    async loadNews() {
        if (!this.newsId) {
            this.setData({ error: '缺少消息编号' });
            return;
        }
        this.setData({ loading: true, error: '' });
        const { data, error } = await autoNewsStore.list();
        if (error) {
            this.setData({ loading: false, error: error.message || '消息加载失败' });
            return;
        }
        const raw = (data || []).find((item) => String(item.id) === String(this.newsId));
        if (!raw) {
            this.setData({ loading: false, error: '消息不存在或已被更新' });
            return;
        }
        this.setData({ news: decorate(raw, true), loading: false });
    },

    goBack() {
        wx.navigateBack({
            fail: () => wx.switchTab({ url: '/pages/news/news' }),
        });
    },
}));
