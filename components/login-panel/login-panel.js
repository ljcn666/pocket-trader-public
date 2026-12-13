// 登录组件（两步式）：先选择登录方式，再进入对应界面。
// - 微信一键登录：真机微信内 wx.login 拿 code → signInWithWechat 换会话。
// - 邮箱验证码：预览环境 / 微信登录未开通时的备用方式。
// 依赖 utils/cloud.js 导出的 { cloud }。

const { cloud } = require('../../utils/cloud');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COUNTDOWN_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 16000;

function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('请求超时，请检查网络后重试')), ms);
        Promise.resolve(promise).then(
            (value) => { clearTimeout(timer); resolve(value); },
            (error) => { clearTimeout(timer); reject(error); }
        );
    });
}

// 把底层英文网络错误翻译成用户能看懂的中文引导。
// 微信/邮箱登录都走同一个云请求域名，域名未放行时报 url not in domain list。
function friendlyError(message) {
    const text = String(message || '');
    if (/url not in domain list|not in domain list|request:fail/i.test(text)) {
        return '网络请求被微信拦截：请点右上角「···」→「打开调试」后重试；若为正式版，需在公众平台配置 request 合法域名';
    }
    if (/timeout|超时/i.test(text)) {
        return '请求超时，请检查网络后重试';
    }
    if (/request failed before a response|network/i.test(text)) {
        return '网络连接失败，请检查网络，或打开调试后重试';
    }
    return text || '登录失败，请重试';
}

Component({
    data: {
        step: 'choose', // choose | wechat | email
        email: '',
        code: '',
        sending: false,
        submitting: false,
        wechatLogging: false,
        countdown: 0,
        tip: '',
        error: '',
    },

    lifetimes: {
        attached() {
            this.alive = true;
        },
        detached() {
            this.alive = false;
            this.stopCountdown();
        },
    },

    methods: {
        // 选择页 → 微信登录页
        chooseWechat() {
            this.setData({ step: 'wechat', error: '', tip: '' });
        },

        // 选择页 → 邮箱登录页
        chooseEmail() {
            this.setData({ step: 'email', error: '', tip: '' });
        },

        // 返回选择页
        backToChoose() {
            this.setData({ step: 'choose', error: '', tip: '' });
        },

        // 微信一键登录：wx.login 拿 code → signInWithWechat 换会话。
        // H5 预览拿不到真实 code，会走 fail 分支给出明确提示。
        onWechatLogin() {
            if (this.data.wechatLogging || this.data.submitting) {
                return;
            }
            if (typeof wx.login !== 'function') {
                this.setData({ error: '当前环境不支持微信登录，请返回选择邮箱登录' });
                return;
            }
            this.setData({ wechatLogging: true, error: '', tip: '' });
            wx.login({
                success: (res) => {
                    if (!res || !res.code) {
                        if (this.alive !== false) {
                            this.setData({ wechatLogging: false, error: '微信授权失败，请重试或返回选择邮箱登录' });
                        }
                        return;
                    }
                    this.signInWithCode(res.code);
                },
                fail: () => {
                    if (this.alive !== false) {
                        this.setData({ wechatLogging: false, error: '当前环境无法微信登录（需在微信内打开），请返回选择邮箱登录' });
                    }
                },
            });
        },

        async signInWithCode(code) {
            let appid = '';
            try {
                const info = wx.getAccountInfoSync();
                appid = info && info.miniProgram && info.miniProgram.appId;
            } catch (error) {
                appid = '';
            }
            if (!appid) {
                this.setData({ wechatLogging: false, error: '无法获取小程序 AppID，请返回选择邮箱登录' });
                return;
            }
            let completed;
            try {
                completed = await withTimeout(cloud.auth.signInWithWechat(code, appid), REQUEST_TIMEOUT_MS);
            } catch (error) {
                completed = { data: null, error: { message: (error && error.message) || '' } };
            }
            if (this.alive === false) {
                return;
            }
            this.setData({ wechatLogging: false });
            if (completed.error) {
                this.setData({ error: friendlyError(completed.error.message) });
                return;
            }
            this.setData({ tip: '' });
            this.triggerEvent('signedin');
        },

        onEmailInput(event) {
            this.setData({ email: event.detail.value, error: '' });
        },

        onCodeInput(event) {
            this.setData({ code: event.detail.value, error: '' });
        },

        async sendCode() {
            if (this.data.sending || this.data.countdown > 0) {
                return;
            }
            const email = (this.data.email || '').trim();
            if (!EMAIL_RE.test(email)) {
                this.setData({ error: '请输入正确的邮箱地址' });
                return;
            }
            this.setData({ sending: true, error: '', tip: '' });
            let sent;
            try {
                sent = await withTimeout(cloud.auth.sendOtp({ email: email }), REQUEST_TIMEOUT_MS);
            } catch (error) {
                sent = { data: null, error: { message: (error && error.message) || '' } };
            }
            if (this.alive === false) {
                return;
            }
            this.setData({ sending: false });
            if (sent.error) {
                this.setData({ error: friendlyError(sent.error.message) });
                return;
            }
            this.challenge = {
                email: email,
                verificationId: sent.data.verificationId,
                isExistingUser: sent.data.isExistingUser,
            };
            this.setData({ tip: '验证码已发送，请查收邮件', countdown: COUNTDOWN_SECONDS });
            this.startCountdown();
        },

        async submit() {
            if (this.data.submitting || this.data.wechatLogging) {
                return;
            }
            const email = (this.data.email || '').trim();
            const code = (this.data.code || '').trim();
            if (!EMAIL_RE.test(email)) {
                this.setData({ error: '请输入正确的邮箱地址' });
                return;
            }
            if (code === '') {
                this.setData({ error: '请输入邮箱收到的验证码' });
                return;
            }
            const pending = this.challenge;
            if (!pending || pending.email !== email) {
                this.setData({ error: '请先获取当前邮箱的验证码' });
                return;
            }
            this.setData({ submitting: true, error: '', tip: '' });
            let completed;
            try {
                completed = await withTimeout(cloud.auth.verifyOtp({
                    email: pending.email,
                    verificationId: pending.verificationId,
                    isExistingUser: pending.isExistingUser,
                    token: code,
                }), REQUEST_TIMEOUT_MS);
            } catch (error) {
                completed = { data: null, error: { message: (error && error.message) || '' } };
            }
            if (this.alive === false) {
                return;
            }
            this.setData({ submitting: false });
            if (completed.error) {
                this.setData({ error: friendlyError(completed.error.message) });
                return;
            }
            this.challenge = null;
            this.setData({ code: '', tip: '' });
            this.triggerEvent('signedin');
        },

        startCountdown() {
            this.stopCountdown();
            this.countdownTimer = setInterval(() => {
                const next = this.data.countdown - 1;
                if (next <= 0) {
                    this.stopCountdown();
                    this.setData({ countdown: 0 });
                    return;
                }
                this.setData({ countdown: next });
            }, 1000);
        },

        stopCountdown() {
            if (this.countdownTimer) {
                clearInterval(this.countdownTimer);
                this.countdownTimer = null;
            }
        },
    },
});
