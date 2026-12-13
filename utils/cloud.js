// 云服务唯一入口：小程序端通过专用子路径初始化，endpoint / publishableKey 全部来自 publicConfig。
const { createMiniProgramWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk/miniprogram');
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics');

// publicConfig 由 WorkBuddy 云服务激活后下发；小程序无需 oauthRelayBaseUrl。
const publicConfig = {
    endpoint: 'https://mp-api.app.workbuddy.host',
    publishableKey: 'YOUR_WEBAPP_PUBLISHABLE_KEY',
    workBuddyOAuthClientId: 'YOUR_WORKBUDDY_OAUTH_CLIENT_ID',
};

const cloud = createMiniProgramWorkBuddyCloud({
    endpoint: publicConfig.endpoint,
    publishableKey: publicConfig.publishableKey,
    wx: createDiagnosticWx(wx),
});

module.exports = { cloud, publicConfig };
