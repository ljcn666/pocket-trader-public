// 页面停留状态记忆：切屏 / 切后台 / 小程序被系统回收后重新打开，回到上次停留的页面与位置。
// 分两层：
//  1) active page（route + options）：冷启动时跳回上次停留的页面；
//  2) 每个页面自己的 UI 状态（筛选 / 排序 / 子页签 / 展开 / 滚动位置）：再次进入时还原。
// 通过 attachPageState() 包装 Page 配置，统一注入生命周期，所有页面都接入。

const STORAGE_KEY = 'pt_last_page_state_v1';
const UI_KEY = 'pt_page_ui_state_v1';
const MAX_AGE = 24 * 60 * 60 * 1000; // 超过 24 小时的旧记录不再恢复

const TAB_ROUTES = [
    'pages/index/index',
    'pages/news/news',
    'pages/strategy/strategy',
    'pages/portfolio/portfolio',
    'pages/reports/reports',
];

function isTab(route) {
    return TAB_ROUTES.indexOf(route) >= 0;
}

function safeGet(key, fallback) {
    try {
        const v = wx.getStorageSync(key);
        return (v === '' || v == null) ? fallback : v;
    } catch (e) {
        return fallback;
    }
}

function safeSet(key, val) {
    try { wx.setStorageSync(key, val); } catch (e) { /* 存储异常不影响页面使用 */ }
}

function currentTop() {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    if (!pages || !pages.length) return null;
    const top = pages[pages.length - 1];
    if (!top || !top.route) return null;
    return { route: top.route, options: top.options || {} };
}

// ---- active page（供冷启动恢复） ----

function save() {
    const top = currentTop();
    if (!top) return;
    safeSet(STORAGE_KEY, { route: top.route, options: top.options, ts: Date.now() });
}

function markActive(page) {
    if (!page || !page.route) return;
    safeSet(STORAGE_KEY, { route: page.route, options: page.options || {}, ts: Date.now() });
}

function load() {
    const state = safeGet(STORAGE_KEY, null);
    if (!state || !state.route || typeof state.route !== 'string') return null;
    if (state.ts && Date.now() - Number(state.ts) > MAX_AGE) return null;
    return state;
}

function buildUrl(state) {
    let url = '/' + state.route;
    const opts = state.options || {};
    const keys = Object.keys(opts).filter((k) => {
        const v = opts[k];
        return typeof v === 'string' || typeof v === 'number';
    });
    if (keys.length) {
        url += '?' + keys.map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(opts[k])).join('&');
    }
    return url;
}

function go(state) {
    if (!state || !state.route) return;
    try {
        if (isTab(state.route)) {
            wx.switchTab({ url: '/' + state.route });
        } else {
            wx.navigateTo({ url: buildUrl(state) });
        }
    } catch (e) {
        // 跳转失败就留在当前页，不阻断使用
    }
}

// ---- 每个页面自己的 UI 状态 ----

function loadUiMap() {
    const m = safeGet(UI_KEY, {});
    return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
}

function getUi(route, fields) {
    const rec = loadUiMap()[route];
    const out = { ui: {}, scrollTop: 0 };
    if (!rec || !rec.ui) return out;
    (fields || []).forEach((k) => {
        if (typeof rec.ui[k] !== 'undefined') out.ui[k] = rec.ui[k];
    });
    out.scrollTop = Number(rec.scrollTop) || 0;
    return out;
}

function saveUi(route, ui, scrollTop) {
    if (!route) return;
    const map = loadUiMap();
    map[route] = { ui: ui || {}, scrollTop: Number(scrollTop) || 0, ts: Date.now() };
    safeSet(UI_KEY, map);
}

// ---- 冷启动恢复：所有页面 onShow 都会调用，只执行一次 ----

function restoreLastPage() {
    const app = typeof getApp === 'function' ? getApp() : null;
    if (!app || app.pageRestored) return;
    app.pageRestored = true;
    const target = app.restoreTarget || null;
    app.restoreTarget = null;
    if (!target || !target.route) return;
    const top = currentTop();
    // 微信已经直接打开了目标页，不再重复跳转
    if (top && top.route === target.route) return;
    setTimeout(() => go(target), 80);
}

// ---- 统一页面包装：注入状态记忆生命周期 ----
// 用法：Page(attachPageState({ ptUiFields: ['filter', 'sortBy'], data: {...}, ... }))
// ptUiFields 声明本页需要记忆的 UI 字段；滚动位置自动记忆，无需声明。

function attachPageState(config) {
    const fields = Array.isArray(config.ptUiFields) ? config.ptUiFields : [];
    const origLoad = config.onLoad;
    const origShow = config.onShow;
    const origHide = config.onHide;
    const origScroll = config.onPageScroll;
    const ref = { top: 0 };

    if (origLoad) {
        config.onLoad = function (options) {
            origLoad.call(this, options);
        };
    }

    config.onShow = function () {
        // 先还原本页 UI 状态，再执行页面原有的 onShow（其中的数据加载会用到这些状态）
        const saved = getUi(this.route, fields);
        if (Object.keys(saved.ui).length) {
            try { this.setData(saved.ui); } catch (e) { /* 忽略 */ }
        }
        ref.top = saved.scrollTop;
        if (origShow) origShow.call(this);
        markActive(this);
        // 冷启动恢复（内部有一次性标记，重复调用安全）
        restoreLastPage();
        // 滚动位置还原：数据异步加载，分几次尝试，确保内容渲染后能滚到位
        if (ref.top > 0) {
            const top = ref.top;
            [120, 400, 900].forEach((delay) => {
                setTimeout(() => {
                    try { wx.pageScrollTo({ scrollTop: top, duration: 0 }); } catch (e) { /* 忽略 */ }
                }, delay);
            });
        }
    };

    config.onHide = function () {
        const ui = {};
        fields.forEach((k) => {
            if (typeof this.data[k] !== 'undefined') ui[k] = this.data[k];
        });
        saveUi(this.route, ui, ref.top);
        markActive(this);
        if (origHide) origHide.call(this);
    };

    config.onPageScroll = function (e) {
        if (e && typeof e.scrollTop === 'number') ref.top = e.scrollTop;
        if (origScroll) origScroll.call(this, e);
    };

    return config;
}

module.exports = {
    save, load, go, restoreLastPage, attachPageState, isTab, currentTop, markActive, getUi, saveUi,
};
