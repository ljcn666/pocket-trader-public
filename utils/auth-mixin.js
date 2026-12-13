// 页面认证状态机辅助：checking / signed-out / signed-in。
// 页面 onShow 中调用 restore，成功后加载数据；登录组件触发 signedin 后再次 restore。

const { cloud } = require('./cloud');

function createAuthHandlers(page, onReady) {
    page.setData({ authState: 'checking' });

    page.restore = async function restore() {
        page.setData({ authState: 'checking' });
        const result = await getApp().ensureSession();
        if (result.error || !result.data) {
            getApp().resetSession();
            page.setData({ authState: 'signed-out' });
            return;
        }
        page.setData({ authState: 'signed-in', userName: (result.data.user && result.data.user.name) || '' });
        if (typeof onReady === 'function') {
            await onReady.call(page);
        }
    };

    page.onSignedIn = function onSignedIn() {
        getApp().resetSession();
        page.restore();
    };

    page.onSignOut = async function onSignOut() {
        await cloud.auth.signOut();
        getApp().resetSession();
        page.setData({ authState: 'signed-out' });
    };
}

module.exports = { createAuthHandlers };
