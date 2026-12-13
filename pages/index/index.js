const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');

Page(attachPageState({
    ptUiFields: [],
    data: {
        authState: 'checking',
        userName: '',
        tipsOpen: false,
        modules: [
            { key: 'news', title: '消息推送', desc: '7×24 财经快讯 · 利好利空量化 · 板块影响', path: '/pages/news/news', icon: '◆', theme: 'news', tab: true },
            { key: 'strategy', title: '操作策略', desc: '早盘研判 · 盘中突发 · 具体操作思路', path: '/pages/strategy/strategy', icon: '▣', theme: 'strategy', tab: true },
            { key: 'global', title: '外围涨跌', desc: '美股收盘 · 三大指数 · 24热门板块影响', path: '/pages/global/global', icon: '◈', theme: 'global' },
            { key: 'portfolio', title: '持仓分析', desc: '仓位录入 · 加减仓建议 · 止盈止损', path: '/pages/portfolio/portfolio', icon: '▤', theme: 'portfolio', tab: true },
            { key: 'shortline', title: '短线博弈', desc: '涨停梯队 · 断板热度 · 个股推荐', path: '/pages/shortline/shortline', icon: '▲', theme: 'shortline' },
        ],
        tips: [
            { n: '01', t: '消息推送', d: '云端自动抓取财经快讯并解析，研报式卡片、重点加粗，打开即看。' },
            { n: '02', t: '操作策略', d: '早盘策略交易日 09:00 自动生成；盘中突发由 AI 抓取 09:30–12:50 快讯，12:55 生成午盘策略。' },
            { n: '03', t: '外围涨跌', d: '美股收盘后自动抓取三大指数与 24 个热门板块涨跌及影响分析，打开即看。' },
            { n: '04', t: '持仓分析', d: '录入持仓代码或名称，AI 结合消息面与大盘环境给出具体加减仓建议。' },
            { n: '05', t: '短线博弈', d: '交易日 15:30 自动抓取涨停梯队与热度并生成研判，打开即看。' },
        ],
    },

    onLoad() {
        createAuthHandlers(this);
    },

    onShow() {
        this.restore();
    },

    toggleTips() {
        this.setData({ tipsOpen: !this.data.tipsOpen });
    },

    goModule(event) {
        const dataset = event.currentTarget.dataset;
        const path = dataset.path;
        if (!path) return;
        // tabBar 页面必须用 switchTab，否则 navigateTo 会报「tabBar 页面请使用 switchTab」
        if (dataset.tab === true || dataset.tab === 'true') {
            wx.switchTab({ url: path });
        } else {
            wx.navigateTo({ url: path });
        }
    },
}));
