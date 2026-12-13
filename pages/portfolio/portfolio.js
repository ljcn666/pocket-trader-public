const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');
const { portfolioStore, autoNewsStore, autoGlobalStore, reportStore } = require('../../utils/store');
const { analyzePortfolio, describeError } = require('../../utils/ai');
const { parseReport, extractHighlights } = require('../../utils/report');
const { fetchSnapshot, formatSnapshot } = require('../../utils/quote');

// 千分位金额格式化（避免依赖 toLocaleString 在小程序环境的差异）
function fmtMoney(n) {
    const v = Number(n) || 0;
    const s = v.toFixed(2);
    const parts = s.split('.');
    return parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + parts[1];
}

Page(attachPageState({
    ptUiFields: ['reportMetaOpen'],
    data: {
        authState: 'checking',
        userName: '',
        holdings: [],
        totalCost: 0,
        totalShares: 0,
        loading: false,
        listLoading: false,
        listError: '',
        showForm: false,
        editingId: null,
        form: { stock_code: '', stock_name: '', shares: '', cost_price: '', note: '' },
        contextReady: false,
        newsCount: 0,
        globalCount: 0,
        contextLoading: false,
        generating: false,
        error: '',
        tip: '',
        reportBlocks: [],
        reportMeta: [],
        reportHighlights: { verdict: '', verdictSegments: [], position: '', positionSegments: [], score: '', scoreLabel: '' },
        reportTitle: '',
        reportUpdatedAt: '',
        reportMetaOpen: false,
    },

    onLoad() {
        createAuthHandlers(this, async () => {
            await this.loadHoldings();
            this.buildContext();
            // 有持仓才读报告，避免清仓后把云端旧报告重新载入当前页
            if (this.data.holdings.length > 0) await this.loadReport();
        });
    },

    // 读取云端最新的持仓操作策略报告（由 AI 收盘后生成，用户只读）
    async loadReport() {
        // 双保险：即便被调用，只要当前无持仓就不载入旧报告
        if (this.data.holdings.length === 0) return;
        const { data, error } = await reportStore.list();
        if (error) return;
        const rows = (data || []).filter((r) => r.report_type === 'portfolio');
        if (rows.length === 0) return;
        const latest = rows[0];
        const allBlocks = parseReport(latest.content || '');
        this.setData({
            reportTitle: latest.title || '持仓操作策略',
            reportBlocks: allBlocks.filter((b) => b.type !== 'meta'),
            reportMeta: allBlocks.filter((b) => b.type === 'meta'),
            reportHighlights: extractHighlights(allBlocks),
            reportUpdatedAt: String(latest.created_at || '').replace('T', ' ').slice(0, 16),
        });
    },

    onShow() {
        this.restore();
    },

    // 自动抓取持仓快照（不入库，10 分钟内复用缓存，避免频繁请求）
    async loadSnapshots(list, force) {
        const cache = this._snapCache || (this._snapCache = {});
        const now = Date.now();
        const ttl = 10 * 60 * 1000;
        return Promise.all(list.map(async (item) => {
            const key = String(item.stock_code || item.stock_name || '').trim();
            if (!key) return null;
            const hit = cache[key];
            if (!force && hit && now - hit.at < ttl) return hit.snap;
            const snap = await fetchSnapshot(key).catch(() => null);
            cache[key] = { at: Date.now(), snap };
            return snap;
        }));
    },

    // 把实时快照映射到展示字段（现价 + 均线），供卡片技术面展示与 AI 分析共用
    applySnapshot(item, snap) {
        if (!snap || !snap.ok) return;
        const t = snap.tech;
        const q = snap.quote;
        const price = (q && q.price) || (t && t.price);
        if (price != null && Number.isFinite(Number(price)) && Number(price) > 0) {
            item.current_price = price;
        }
        if (t && t.ma) {
            ['ma5', 'ma10', 'ma20', 'ma30', 'ma60'].forEach((k) => {
                const v = t.ma[k];
                if (v != null && Number.isFinite(Number(v))) item[k] = v;
            });
        }
        item.techDate = t && t.date ? t.date : '';
    },

    async loadHoldings() {
        this.setData({ listLoading: true, listError: '' });
        const { data, error } = await portfolioStore.list();
        const list = error ? [] : (data || []);
        // 自动抓取现价与均线，替代手动录入；失败时降级为不展示技术面
        const snaps = await this.loadSnapshots(list, false);
        let total = 0;
        let totalShares = 0;
        // 技术面辅助计算：现价相对成本的盈亏、均线多空排列、现价站上/跌破的均线
        const maKeys = ['ma5', 'ma10', 'ma20', 'ma30', 'ma60'];
        const maLabels = { ma5: '5日', ma10: '10日', ma20: '20日', ma30: '30日', ma60: '60日' };
        list.forEach((item, idx) => {
            this.applySnapshot(item, snaps[idx]);
            const shares = Number(item.shares) || 0;
            const costPrice = Number(item.cost_price) || 0;
            const cost = shares * costPrice;
            item.cost_total = fmtMoney(cost);
            item.initial = (item.stock_name || item.stock_code || '股').charAt(0);
            total += cost;
            totalShares += shares;

            const price = item.current_price == null ? null : Number(item.current_price);
            item.hasTech = price != null && Number.isFinite(price) && price > 0;
            if (item.hasTech) {
                // 盈亏率与盈亏额（相对成本价）
                const pnlPct = costPrice > 0 ? ((price - costPrice) / costPrice) * 100 : 0;
                item.pnlPct = (pnlPct >= 0 ? '+' : '') + pnlPct.toFixed(2) + '%';
                item.pnlUp = pnlPct >= 0;
                item.pnlAmount = fmtMoney((price - costPrice) * shares);
                item.marketValue = fmtMoney(price * shares);

                // 均线位置：现价与每条均线比较，高于=站上（红），低于=跌破（绿）
                item.maStates = [];
                const available = [];
                maKeys.forEach((key) => {
                    const ma = item[key] == null ? null : Number(item[key]);
                    if (ma != null && Number.isFinite(ma) && ma > 0) {
                        available.push({ key, ma });
                        item.maStates.push({
                            label: maLabels[key],
                            relation: price >= ma ? '站上' : '跌破',
                            up: price >= ma,
                        });
                    }
                });
                // 多头排列：均线由短到长依次抬高（MA5>MA10>MA20>MA30>MA60）
                item.maBullish = null;
                if (available.length >= 3) {
                    let bullish = true;
                    for (let i = 1; i < available.length; i++) {
                        if (available[i - 1].ma <= available[i].ma) { bullish = false; break; }
                    }
                    let bearish = true;
                    for (let i = 1; i < available.length; i++) {
                        if (available[i - 1].ma >= available[i].ma) { bearish = false; break; }
                    }
                    item.maBullish = bullish ? '多头排列' : (bearish ? '空头排列' : '均线纠缠');
                }
            } else {
                item.pnlPct = '';
                item.pnlAmount = '';
                item.marketValue = '';
                item.maStates = [];
                item.maBullish = null;
            }
        });
        const patch = {
            holdings: list,
            totalCost: fmtMoney(total),
            totalShares: totalShares,
            listLoading: false,
            listError: error ? (error.message || '持仓加载失败') : '',
        };
        // 持仓清空时同步清掉内存中的旧报告，避免再次录入持仓后立刻看到上一批持仓的过期结论。
        // 云端报告本身不删除（历史报告仍可在「报告」页查看），只清当前页展示数据。
        if (list.length === 0) {
            patch.reportBlocks = [];
            patch.reportMeta = [];
            patch.reportHighlights = { verdict: '', verdictSegments: [], position: '', positionSegments: [], score: '', scoreLabel: '' };
            patch.reportTitle = '';
            patch.reportUpdatedAt = '';
            patch.tip = '';
        }
        this.setData(patch);
    },

    openForm(event) {
        const item = event ? event.currentTarget.dataset.item : null;
        if (item) {
            this.setData({
                showForm: true,
                editingId: item.id,
                form: {
                    stock_code: item.stock_code || '',
                    stock_name: item.stock_name || '',
                    shares: String(item.shares || ''),
                    cost_price: String(item.cost_price || ''),
                    note: item.note || '',
                },
            });
        } else {
            this.setData({
                showForm: true,
                editingId: null,
                form: { stock_code: '', stock_name: '', shares: '', cost_price: '', note: '' },
            });
        }
    },

    closeForm() {
        this.setData({ showForm: false });
    },

    toggleReportMeta() {
        this.setData({ reportMetaOpen: !this.data.reportMetaOpen });
    },

    onFieldInput(event) {
        const field = event.currentTarget.dataset.field;
        const form = Object.assign({}, this.data.form);
        form[field] = event.detail.value;
        this.setData({ form: form });
    },

    async saveHolding() {
        const form = this.data.form;
        // 股票代码与名称二选一即可，二者至少填写一项
        if (!form.stock_code && !form.stock_name) {
            this.setData({ error: '请填写股票代码或股票名称（至少一项）' });
            return;
        }
        if (form.shares === '' || form.cost_price === '') {
            this.setData({ error: '请填写持有份额与成本价' });
            return;
        }
        if (Number(form.shares) <= 0 || Number(form.cost_price) <= 0) {
            this.setData({ error: '份额与成本价须大于 0' });
            return;
        }
        this.setData({ loading: true, error: '' });
        const payload = {
            stock_code: form.stock_code,
            stock_name: form.stock_name,
            shares: Number(form.shares),
            cost_price: Number(form.cost_price),
            note: form.note || '',
        };
        const result = this.data.editingId
            ? await portfolioStore.update(this.data.editingId, payload)
            : await portfolioStore.create(payload);
        this.setData({ loading: false });
        if (result.error) {
            this.setData({ error: result.error.message || '保存失败' });
            return;
        }
        this.setData({ showForm: false, tip: '持仓已保存' });
        await this.loadHoldings();
    },

    async removeHolding(event) {
        const id = event.currentTarget.dataset.id;
        const result = await portfolioStore.remove(id);
        if (!result.error) await this.loadHoldings();
    },

    // 自动读取云端消息面与外围收盘数据，拼成 AI 分析背景，用户无需手动导入。
    async buildContext() {
        this.setData({ contextLoading: true });
        const [newsResult, globalResult] = await Promise.all([
            autoNewsStore.list(),
            autoGlobalStore.list(),
        ]);
        const news = newsResult.error ? [] : (newsResult.data || []);
        const globalRows = globalResult.error ? [] : (globalResult.data || []);

        // 消息面：按利好/利空/影响分整理，最多 20 条。
        const newsText = news.slice(0, 20).map((item) => {
            return '[' + (item.sentiment || '中性') + ' · 影响分' + (item.impact_score || 0) + '] ' +
                (item.event || '') + (item.sector ? '（受影响板块：' + item.sector + '）' : '') +
                (item.reason ? '｜理由：' + item.reason : '');
        }).join('\n');

        // 外围：交易日 + 三大指数 + 24 板块收盘涨跌 + 影响分析。
        const dateRow = globalRows.find((row) => row.kind === 'date');
        const tradeDate = dateRow ? dateRow.value : '';
        const indices = globalRows.filter((row) => row.kind === 'index');
        const sectors = globalRows.filter((row) => row.kind === 'sector');
        const analysis = globalRows.find((row) => row.kind === 'analysis');
        const fmtPct = (v) => {
            const n = Number(v) || 0;
            return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
        };
        const globalLines = [];
        if (tradeDate) globalLines.push('数据对应美股 ' + tradeDate + ' 收盘');
        indices.forEach((row) => {
            globalLines.push(row.name + '：' + (row.value || '') + '，' + fmtPct(row.pct));
        });
        sectors.forEach((row) => {
            globalLines.push(row.name + '：' + fmtPct(row.pct));
        });
        if (analysis && analysis.value) {
            globalLines.push('外围影响分析摘要：' + String(analysis.value).replace(/[#*]/g, '').slice(0, 600));
        }
        const globalText = globalLines.join('\n');

        this.setData({
            newsCount: news.length,
            globalCount: indices.length + sectors.length,
            contextReady: true,
            contextLoading: false,
        });
        return { newsText, globalText };
    },

    async generate() {
        if (this.data.holdings.length === 0) {
            this.setData({ error: '请先录入至少一只持仓个股' });
            return;
        }
        // 强制刷新实时行情：量价 / 技术指标 / 资金流三层数据，每只独立降级。
        this.setData({ tip: '正在抓取实时行情与技术指标…' });
        const snapshots = await this.loadSnapshots(this.data.holdings, true);
        const portfolioText = this.data.holdings.map((item, index) => {
            const name = item.stock_name || '';
            const code = item.stock_code || '';
            const label = name && code
                ? name + '（' + code + '）'
                : (name || code);
            let line = (index + 1) + '. ' + label + '持有 ' +
                item.shares + ' 股，成本价 ¥' + item.cost_price +
                (item.note ? '，备注：' + item.note : '');
            const snapText = snapshots[index] ? formatSnapshot(snapshots[index]) : null;
            if (snapText) {
                line += '\n  【实时行情数据（系统自动抓取）】\n' +
                    snapText.split('\n').map((s) => '    ' + s).join('\n');
            } else {
                line += '\n  【实时行情抓取失败】该股无可用行情数据，涉及价位的建议请注明数据时效限制。';
            }
            return line;
        }).join('\n');
        // 不清空已有报告：AI 生成失败时仍保留云端预生成的策略，避免界面空白
        this.setData({ generating: true, error: '', tip: '' });
        let result;
        try {
            const { newsText, globalText } = await this.buildContext();
            result = await analyzePortfolio(portfolioText, newsText, globalText);
        } catch (e) {
            this.setData({ generating: false, error: describeError(e) });
            return;
        }
        const saved = await reportStore.create({
            report_type: 'portfolio',
            title: result.title,
            content: result.content,
            summary: result.content.slice(0, 80),
        });
        const genBlocks = parseReport(result.content);
        this.setData({
            generating: false,
            reportTitle: result.title,
            reportBlocks: genBlocks.filter((b) => b.type !== 'meta'),
            reportMeta: genBlocks.filter((b) => b.type === 'meta'),
            reportHighlights: extractHighlights(genBlocks),
            reportUpdatedAt: '',
            tip: saved.error ? '分析完成，但云端保存失败：' + saved.error.message : '分析完成并已保存到「报告」',
        });
    },
}));
