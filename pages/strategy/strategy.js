// 今日操作策略：早盘策略、午盘突发消息与策略均由云端任务自动生成，打开即看，无需用户录入。
const { createAuthHandlers } = require('../../utils/auth-mixin');
const { attachPageState } = require('../../utils/page-state');
const { autoStrategyStore, autoMiddayStore, autoReviewStore } = require('../../utils/store');
const { parseReport, extractHighlights, extractAllocations, extractDisciplines, extractDirectionPlans, stripPlanBlocks, stripCardBackedBlocks, stripVerdictBlocks, stripReviewCards } = require('../../utils/report');

function formatTime(value) {
    return value ? String(value).replace('T', ' ').slice(0, 16) : '';
}

// 周末为非交易日（法定节假日由云端任务判断不写库），前端据此隐藏盘中突发
function isTradingDayNow() {
    const day = new Date().getDay();
    return day !== 0 && day !== 6;
}

Page(attachPageState({
    ptUiFields: ['part', 'morningMetaOpen', 'middayMetaOpen'],
    data: {
        authState: 'checking',
        userName: '',
        part: 'morning',
        isTradingDay: true,
        morningMetaOpen: false,
        middayMetaOpen: false,
        // 早盘（自动）
        morningBlocks: [],
        morningMeta: [],
        morningHighlights: { verdict: '', verdictSegments: [], reason: '', reasonSegments: [], constraint: '', position: '', positionSegments: [], positionBrief: '', positionLevel: '', attack: '', attackSegments: [], defense: '', defenseSegments: [], sectors: [], stance: '', stanceClass: '', score: '', scoreLabel: '' },
        morningAllocations: [],
        morningDisciplines: [],
        morningPlans: [],
        morningTitle: '',
        morningSource: '',
        morningUpdatedAt: '',
        morningLoading: false,
        morningError: '',
        // 午盘突发（自动，9:30–12:50 消息 + 12:55 策略）
        middayNews: [],
        middayBlocks: [],
        middayMeta: [],
        middayHighlights: { verdict: '', verdictSegments: [], reason: '', reasonSegments: [], constraint: '', position: '', positionSegments: [], positionBrief: '', positionLevel: '', attack: '', attackSegments: [], defense: '', defenseSegments: [], sectors: [], stance: '', stanceClass: '', score: '', scoreLabel: '' },
        middayAllocations: [],
        middayDisciplines: [],
        middayPlans: [],
        middayTitle: '午盘操作策略',
        middaySource: '',
        middayTradeDate: '',
        middayUpdatedAt: '',
        middayLoading: false,
        middayError: '',
        // 策略复盘（收盘后自动生成，只读）
        reviewLoading: false,
        reviewError: '',
        reviewTitle: '',
        reviewDate: '',
        reviewUpdatedAt: '',
        reviewHitRate: '',
        reviewHitRateLabel: '命中率',
        reviewStrictRate: '',
        reviewInclusiveRate: '',
        reviewHasProxy: false,
        reviewParseLevel: '',
        reviewDegradeNote: '',
        reviewFailReasons: [],
        reviewStance: '',
        reviewStanceClass: '',
        reviewMarket: '',
        reviewCounts: { hit: 0, partial: 0, miss: 0, proxy: 0, unverified: 0, total: 0 },
        reviewItems: [],
        reviewBlocks: [],
    },

    onLoad() {
        this.setData({ isTradingDay: isTradingDayNow() });
        createAuthHandlers(this, this.loadAll);
    },

    onShow() {
        this.restore();
        // 跨日停留时若已非交易日，自动切回早盘策略，避免出现盘中突发空状态
        if (!isTradingDayNow() && this.data.part === 'breaking') {
            this.setData({ part: 'morning' });
        }
    },

    onPullDownRefresh() {
        this.loadAll().then(() => wx.stopPullDownRefresh());
    },

    async loadAll() {
        await Promise.all([this.loadMorning(), this.loadMidday(), this.loadReview()]);
    },

    async loadMorning() {
        this.setData({ morningLoading: true, morningError: '', morningBlocks: [] });
        const { data, error } = await autoStrategyStore.list();
        if (error) {
            this.setData({ morningLoading: false, morningError: error.message || '早盘策略加载失败' });
            return;
        }
        const rows = data || [];
        if (rows.length === 0) {
            this.setData({ morningLoading: false, morningTitle: '', morningUpdatedAt: '' });
            return;
        }
        const report = rows[0];
        const allBlocks = parseReport(report.content || '');
        // 元信息（分析窗口/交易日/生成说明/标注约定）单独折叠，避免正文开头堆一大段说明
        const morningMeta = allBlocks.filter((b) => b.type === 'meta');
        const morningPlans = extractDirectionPlans(allBlocks);
        const morningAllocations = extractAllocations(allBlocks);
        const morningDisciplines = extractDisciplines(allBlocks);
        const morningHighlights = extractHighlights(allBlocks);
        // 定性结论、分方向表格、仓位/纪律小节均已用卡片展示，正文不再重复渲染
        const morningBlocks = stripVerdictBlocks(
            stripCardBackedBlocks(
                stripPlanBlocks(allBlocks.filter((b) => b.type !== 'meta'), morningPlans.length > 0),
                morningAllocations,
                morningDisciplines
            ),
            morningHighlights
        );
        this.setData({
            morningLoading: false,
            morningTitle: report.title || '早盘策略',
            morningBlocks,
            morningMeta,
            morningHighlights,
            morningAllocations,
            morningDisciplines,
            morningPlans,
            morningSource: report.source || '',
            morningUpdatedAt: formatTime(report.captured_at),
        });
    },

    async loadMidday() {
        this.setData({ middayLoading: true, middayError: '' });
        const { data, error } = await autoMiddayStore.list();
        if (error) {
            this.setData({ middayLoading: false, middayError: error.message || '午盘数据加载失败' });
            return;
        }
        const rows = data || [];
        const newsRows = rows.filter((row) => row.kind === 'news');
        const strategyRow = rows.find((row) => row.kind === 'strategy');
        // 消息按影响强度降序展示，其次按发生时间
        const middayNews = newsRows.slice().sort((a, b) => {
            const scoreDiff = (Number(b.impact_score) || 0) - (Number(a.impact_score) || 0);
            if (scoreDiff !== 0) return scoreDiff;
            return String(a.source_time || '').localeCompare(String(b.source_time || ''));
        }).map((row) => ({
            sentiment: row.sentiment || '中性',
            sentimentClass: row.sentiment === '利好' ? 'up' : (row.sentiment === '利空' ? 'down' : 'neutral'),
            impactStars: '★'.repeat(Math.max(1, Math.min(5, Number(row.impact_score) || 1))),
            sector: row.sector || '',
            event: row.event || '',
            reason: row.reason || '',
            source: row.source || '',
            sourceTime: row.source_time || '',
        }));
        const strategyAll = strategyRow ? parseReport(strategyRow.content || '') : [];
        const middayPlans = extractDirectionPlans(strategyAll);
        const middayAllocations = extractAllocations(strategyAll);
        const middayDisciplines = extractDisciplines(strategyAll);
        const middayHighlights = extractHighlights(strategyAll);
        const top = rows[0];
        this.setData({
            middayLoading: false,
            middayNews,
            middayBlocks: stripVerdictBlocks(
                stripCardBackedBlocks(
                    stripPlanBlocks(strategyAll.filter((b) => b.type !== 'meta'), middayPlans.length > 0),
                    middayAllocations,
                    middayDisciplines
                ),
                middayHighlights
            ),
            middayMeta: strategyAll.filter((b) => b.type === 'meta'),
            middayHighlights,
            middayAllocations,
            middayDisciplines,
            middayPlans,
            middayTitle: strategyRow && strategyRow.event ? strategyRow.event : '午盘操作策略',
            middaySource: strategyRow ? (strategyRow.source || '') : '',
            middayTradeDate: top ? String(top.trade_date || '') : '',
            middayUpdatedAt: top ? formatTime(top.captured_at) : '',
            middayError: rows.length === 0 ? '云端暂无午盘数据，每个交易日 12:55 自动采集并生成' : '',
        });
    },

    async loadReview() {
        this.setData({ reviewLoading: true, reviewError: '' });
        const { data, error } = await autoReviewStore.list();
        if (error) {
            this.setData({ reviewLoading: false, reviewError: error.message || '复盘数据加载失败' });
            return;
        }
        const rows = data || [];
        if (rows.length === 0) {
            this.setData({ reviewLoading: false, reviewTitle: '', reviewItems: [], reviewBlocks: [] });
            return;
        }
        const row = rows[0];
        // raw_data 是结构化 JSON 文本，解析命中率/逐方向判定；解析失败则退化为纯正文展示
        let meta = {};
        try {
            meta = row.raw_data ? JSON.parse(row.raw_data) : {};
        } catch (e) {
            meta = {};
        }
        const counts = {
            hit: Number(meta.hit) || 0,
            partial: Number(meta.partial) || 0,
            miss: Number(meta.miss) || 0,
            proxy: Number(meta.proxy != null ? meta.proxy : meta.proxy_total) || 0,
            unverified: Number(meta.unverified) || 0,
            total: Number(meta.total) || 0,
        };
        const VERDICT_CLASSES = ['hit', 'partial', 'miss', 'proxy', 'unverified'];
        const items = Array.isArray(meta.items) ? meta.items.map((it) => {
            const verdictClass = VERDICT_CLASSES.indexOf(it.verdict_class) >= 0 ? it.verdict_class : 'unverified';
            return {
                direction: it.direction || '',
                action: it.action || '',
                verdict: it.verdict || (verdictClass === 'unverified' ? '无法验证' : ''),
                verdictClass,
                evidence: it.evidence || (verdictClass === 'unverified' ? 'D' : 'A'),
                proxyType: it.proxy_type || '',
                failReason: it.fail_reason || '',
                stocks: it.stocks || '',
                basis: it.basis || '',
                comment: it.comment || '',
            };
        }) : [];
        const strictRate = meta.strict_hit_rate != null ? meta.strict_hit_rate : meta.hit_rate;
        const inclusiveRate = meta.inclusive_hit_rate != null ? meta.inclusive_hit_rate : strictRate;
        const proxyCount = counts.proxy;
        // 主口径：有 A 级判定显示严格命中率；全为代理时显示含代理命中率，避免把 0/0 误示为 0%
        const hasStrictBase = counts.hit + counts.partial + counts.miss > 0;
        const mainRate = hasStrictBase ? strictRate : (proxyCount > 0 ? inclusiveRate : strictRate);
        const mainLabel = hasStrictBase ? '严格命中率' : (proxyCount > 0 ? '含代理命中率' : '命中率');
        const stanceMap = { '偏准': 'good', '中性': 'neutral', '偏差': 'bad' };
        const reviewAll = parseReport(row.content || '');
        this.setData({
            reviewLoading: false,
            reviewTitle: row.title || '策略复盘',
            reviewDate: meta.trade_date || String(row.trade_date || ''),
            reviewUpdatedAt: formatTime(row.captured_at),
            reviewHitRate: mainRate != null ? String(mainRate) + '%' : '',
            reviewHitRateLabel: mainLabel,
            reviewStrictRate: hasStrictBase && strictRate != null ? String(strictRate) + '%' : '—',
            reviewInclusiveRate: inclusiveRate != null ? String(inclusiveRate) + '%' : '',
            reviewHasProxy: proxyCount > 0,
            reviewParseLevel: meta.parse_level || '',
            reviewDegradeNote: meta.degrade_note || '',
            reviewFailReasons: Array.isArray(meta.fail_reasons) ? meta.fail_reasons.filter(Boolean) : [],
            reviewStance: meta.stance || '',
            reviewStanceClass: stanceMap[meta.stance] || 'neutral',
            reviewMarket: meta.market || '',
            reviewCounts: counts,
            reviewItems: items,
            // 总览与逐方向卡已用结构化字段展示，正文只留经验总结等未覆盖内容
            reviewBlocks: stripReviewCards(reviewAll),
        });
    },

    toggleMeta(event) {
        const key = event.currentTarget.dataset.key === 'midday' ? 'middayMetaOpen' : 'morningMetaOpen';
        this.setData({ [key]: !this.data[key] });
    },

    setPart(event) {
        const part = event.currentTarget.dataset.part;
        if (part === 'breaking' && !this.data.isTradingDay) return;
        this.setData({ part });
    },

    goReports() {
        wx.switchTab({ url: '/pages/reports/reports' });
    },
}));
