// 手机端一键诊断：把云服务的真实请求结果（AppID / 会话 / 读库）以文本返回，
// 便于在真机上直接看到失败原因，避免"加载中/暂无数据"这种模糊表象。
const { cloud, publicConfig } = require('./cloud');

function errText(error) {
    if (!error) return '';
    const parts = [];
    if (error.kind) parts.push('kind=' + error.kind);
    if (error.status !== undefined && error.status !== null) parts.push('status=' + error.status);
    if (error.code) parts.push('code=' + error.code);
    const msg = error.message || (typeof error === 'string' ? error : '');
    if (msg) parts.push('msg=' + String(msg).slice(0, 160));
    return parts.join(' | ') || JSON.stringify(error).slice(0, 200);
}

async function diagnoseCloud() {
    const lines = [];

    lines.push('endpoint: ' + publicConfig.endpoint);

    // 1. 当前小程序 AppID（微信登录必须用真机运行时的真实 appid）
    try {
        const info = wx.getAccountInfoSync();
        const appid = info && info.miniProgram && info.miniProgram.appId;
        lines.push('AppID: ' + (appid || '(空)'));
    } catch (error) {
        lines.push('AppID: 获取失败 ' + (error && error.message));
    }

    // 2. 会话状态
    try {
        const session = await cloud.auth.getSession();
        if (session.error) {
            lines.push('会话: 失败 → ' + errText(session.error));
        } else if (!session.data) {
            lines.push('会话: 未登录（无本地会话）');
        } else {
            const user = session.data.user || {};
            lines.push('会话: 正常 uid=' + (user.id || '(空)'));
        }
    } catch (error) {
        lines.push('会话: 异常 → ' + (error && error.message));
    }

    // 3. 直接读一条 auto_news，验证数据库链路
    try {
        const result = await cloud.database.from('auto_news').select('id,title').limit(1);
        if (result && result.error) {
            lines.push('读库 auto_news: 失败 → ' + errText(result.error));
        } else {
            const rows = (result && result.data) || [];
            lines.push('读库 auto_news: 正常 rows=' + rows.length + (rows[0] ? ' 最新id=' + rows[0].id : ''));
        }
    } catch (error) {
        lines.push('读库 auto_news: 异常 → ' + (error && error.message));
    }

    return lines;
}

module.exports = { diagnoseCloud };
