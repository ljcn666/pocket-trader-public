// 消息推送：数据由云端定时任务自动采集，页面打开即读取，无需用户录入。
const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');
const { autoNewsStore } = require('../../utils/store');
const { decorate } = require('../../utils/news-format');
const { diagnoseCloud } = require('../../utils/diagnose');

function applyFilter(list, filter) {
    if (filter === 'good') return list.filter((x) => x.sentiment === '利好');
    if (filter === 'bad') return list.filter((x) => x.sentiment === '利空');
    return list;
}

// source_time 为「MM-DD HH:mm」，按它做本地精确倒序，确保最新消息排在最前。
// 云端已按 source_time 倒序返回，这里再排一次可兜底跨月/同日时分的边界情况。
function compareByTimeDesc(a, b) {
    const sa = String(a.source_time || '');
    const sb = String(b.source_time || '');
    if (!sa && !sb) return 0;
    if (!sa) return 1;
    if (!sb) return -1;
    return sb.localeCompare(sa);
}

// 排序：time = 消息时间新→旧；score = 影响分高→低（同分再按时间新→旧）。
function applySort(list, sortBy) {
    const copy = list.slice();
    if (sortBy === 'score') {
        return copy.sort((a, b) => {
            const diff = (Number(b.impact_score) || 0) - (Number(a.impact_score) || 0);
            return diff !== 0 ? diff : compareByTimeDesc(a, b);
        });
    }
    return copy.sort(compareByTimeDesc);
}

Page(attachPageState({
    ptUiFields: ['filter', 'sortBy'],
    data: {
        authState: 'checking',
        userName: '',
        newsList: [],
        visibleList: [],
        listLoading: false,
        filter: 'all',
        sortBy: 'time',
        showSortSheet: false,
        error: '',
        updatedAt: '',
        diagnosing: false,
        diagnoseLines: [],
    },

    onLoad() {
        createAuthHandlers(this, this.loadNews);
    },

    onShow() {
        this.restore();
    },

    async loadNews() {
        this.setData({ listLoading: true, error: '' });
        const { data, error } = await autoNewsStore.list();
        const list = error ? [] : (data || []).map((item) => decorate(item, false));
        // 顶部「更新于」始终取时间最新的一条，不受当前排序方式影响。
        const byTime = applySort(list, 'time');
        const top = byTime[0];
        this.setData({
            newsList: list,
            visibleList: applySort(applyFilter(list, this.data.filter), this.data.sortBy),
            listLoading: false,
            error: error ? (error.message || '消息加载失败') : '',
            updatedAt: top && top.source_time ? String(top.source_time) : '',
        });
    },

    // 真机一键诊断：把云服务的真实错误显示到页面上，便于截图定位
    async runDiagnose() {
        if (this.data.diagnosing) return;
        this.setData({ diagnosing: true, diagnoseLines: ['正在检测…'] });
        const lines = await diagnoseCloud();
        this.setData({ diagnosing: false, diagnoseLines: lines });
    },

    setFilter(event) {
        const filter = event.currentTarget.dataset.filter;
        this.setData({
            filter: filter,
            visibleList: applySort(applyFilter(this.data.newsList, filter), this.data.sortBy),
        });
    },

    // 排序切换：页面内自定义选择层（不依赖 wx.showActionSheet，避免部分环境不支持）。
    openSort() {
        this.setData({ showSortSheet: true });
    },

    closeSort() {
        this.setData({ showSortSheet: false });
    },

    // 阻止点击选项面板时冒泡到遮罩导致误关闭
    noop() {},

    // 选择排序方式：与筛选独立，不改变已选的利好/利空条件。
    chooseSort(event) {
        const sortBy = event.currentTarget.dataset.sort;
        if (sortBy !== 'time' && sortBy !== 'score') return;
        this.setData({
            sortBy: sortBy,
            showSortSheet: false,
            visibleList: applySort(applyFilter(this.data.newsList, this.data.filter), sortBy),
        });
    },

    openDetail(event) {
        const id = event.currentTarget.dataset.id;
        if (id === undefined || id === null || id === '') return;
        wx.navigateTo({ url: '/pages/news-detail/news-detail?id=' + encodeURIComponent(id) });
    },
}));
