const { cloud } = require('./utils/cloud');
const pageState = require('./utils/page-state');

App({
    globalData: {
        appName: '个人炒股助手',
    },

    // 冷启动时读取上次停留的页面；从分享/扫码等带明确路径进入时不覆盖
    pageRestored: false,
    restoreTarget: null,

    // 会话缓存：登录或退出后重置，所有页面统一走这里。
    // 加超时兜底：网络/环境异常时不能让页面永远停在「正在加载」。
    ensureSession() {
        if (!this.sessionPromise) {
            this.sessionPromise = new Promise((resolve) => {
                let settled = false;
                const finish = (result) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve(result);
                };
                const timer = setTimeout(() => {
                    finish({ data: null, error: { message: '会话检查超时，请检查网络后重试' } });
                }, 15000);
                Promise.resolve(cloud.auth.getSession()).then(finish, (error) => {
                    finish({ data: null, error: { message: (error && error.message) || '会话检查失败' } });
                });
            });
        }
        return this.sessionPromise;
    },

    resetSession() {
        this.sessionPromise = null;
    },

    onLaunch(options) {
        // 会话在页面 onShow 中按需恢复，不在启动时强制登录。
        // 冷启动一律读取上次停留页：若微信已直接打开目标页，页面 onShow 会判断并跳过跳转。
        // 只有明确通过链接/扫码指定了内部页面时才尊重该路径，不做恢复跳转。
        const launchPath = options && options.path ? String(options.path) : '';
        const hasExplicitPath = !!launchPath && launchPath !== 'pages/index/index';
        this.restoreTarget = hasExplicitPath ? null : pageState.load();
    },

    onShow() {
        // 正常切前台：页面栈还在，微信会还原原页面，这里只刷新记忆。
        // 注意不要在这里跳转，否则会打断用户当前的浏览位置。
        if (this.pageRestored) {
            pageState.save();
        }
    },

    onHide() {
        // 切后台时记录当前停留的页面，供被系统回收后重启时恢复
        pageState.save();
    },
});
