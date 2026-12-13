// 数据访问层：基于 workbuddy-data-access 资产，对三张用户私有表做统一封装。
const { cloud } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');

const PORTFOLIO_COLUMNS = ['id', 'stock_code', 'stock_name', 'shares', 'cost_price', 'current_price', 'ma5', 'ma10', 'ma20', 'ma30', 'ma60', 'note', 'created_at'];
const NEWS_COLUMNS = ['id', 'sentiment', 'impact_score', 'sector', 'event', 'reason', 'source', 'source_time', 'is_read', 'created_at'];
const REPORT_COLUMNS = ['id', 'report_type', 'title', 'content', 'summary', 'created_at'];
// 系统自动采集表：由云端定时任务写入，小程序端只读。
const AUTO_NEWS_COLUMNS = ['id', 'title', 'sentiment', 'impact_score', 'sector', 'event', 'reason', 'source', 'source_time', 'captured_at'];
const AUTO_SHORTLINE_COLUMNS = ['id', 'trade_date', 'title', 'content', 'raw_data', 'source', 'captured_at'];
const AUTO_STRATEGY_COLUMNS = ['id', 'trade_date', 'title', 'content', 'source', 'captured_at'];
const AUTO_GLOBAL_COLUMNS = ['id', 'snapshot_at', 'kind', 'name', 'value', 'pct', 'source', 'captured_at'];
// 午盘突发：kind=news 为单条突发消息，kind=strategy 为午盘策略正文
const AUTO_MIDDAY_COLUMNS = ['id', 'trade_date', 'kind', 'sentiment', 'impact_score', 'sector', 'event', 'reason', 'content', 'source', 'source_time', 'captured_at'];
// 策略复盘：收盘后回看当日早盘策略的方向建议，逐方向判定命中，raw_data 存结构化命中数据
const AUTO_REVIEW_COLUMNS = ['id', 'trade_date', 'title', 'content', 'raw_data', 'source', 'captured_at'];

function toPortfolioRow(input) {
    const row = {};
    if (typeof input.stock_code === 'string') row.stock_code = input.stock_code.trim().toUpperCase();
    if (typeof input.stock_name === 'string') row.stock_name = input.stock_name.trim();
    if (input.shares !== undefined) row.shares = Number(input.shares);
    if (input.cost_price !== undefined) row.cost_price = Number(input.cost_price);
    // 技术面参数：空字符串转为 null（numeric 列不接受空串）
    ['current_price', 'ma5', 'ma10', 'ma20', 'ma30', 'ma60'].forEach((key) => {
        if (input[key] !== undefined && input[key] !== null && input[key] !== '') {
            const n = Number(input[key]);
            if (Number.isFinite(n) && n > 0) row[key] = n;
        } else if (input[key] === null) {
            row[key] = null; // 允许清空已填字段
        }
    });
    if (typeof input.note === 'string') row.note = input.note;
    return row;
}

function toNewsRow(input) {
    const row = {};
    if (typeof input.sentiment === 'string') row.sentiment = input.sentiment;
    if (input.impact_score !== undefined) row.impact_score = Number(input.impact_score);
    if (typeof input.sector === 'string') row.sector = input.sector;
    if (typeof input.event === 'string') row.event = input.event;
    if (typeof input.reason === 'string') row.reason = input.reason;
    if (typeof input.source === 'string') row.source = input.source;
    if (typeof input.source_time === 'string') row.source_time = input.source_time;
    if (input.is_read !== undefined) row.is_read = !!input.is_read;
    return row;
}

function toReportRow(input) {
    const row = {};
    if (typeof input.report_type === 'string') row.report_type = input.report_type;
    if (typeof input.title === 'string') row.title = input.title;
    if (typeof input.content === 'string') row.content = input.content;
    if (typeof input.summary === 'string') row.summary = input.summary;
    return row;
}

const portfolioStore = createTableAccess(cloud, {
    table: 'portfolio',
    columns: PORTFOLIO_COLUMNS,
    toRow: toPortfolioRow,
    orderBy: { column: 'created_at', ascending: false },
});

const newsStore = createTableAccess(cloud, {
    table: 'news_items',
    columns: NEWS_COLUMNS,
    toRow: toNewsRow,
    orderBy: { column: 'created_at', ascending: false },
});

const reportStore = createTableAccess(cloud, {
    table: 'ai_reports',
    columns: REPORT_COLUMNS,
    toRow: toReportRow,
    orderBy: { column: 'created_at', ascending: false },
});

const autoNewsStore = createTableAccess(cloud, {
    table: 'auto_news',
    columns: AUTO_NEWS_COLUMNS,
    // 按消息首次发布时间倒序（最新在前），而不是入库时间——
    // 云端任务每小时批量入库，一批消息发布时间有早有晚，按 captured_at 排会导致 08:00 排在 20:00 前。
    orderBy: { column: 'source_time', ascending: false },
});

const autoShortlineStore = createTableAccess(cloud, {
    table: 'auto_shortline',
    columns: AUTO_SHORTLINE_COLUMNS,
    orderBy: { column: 'captured_at', ascending: false },
});

const autoStrategyStore = createTableAccess(cloud, {
    table: 'auto_strategy',
    columns: AUTO_STRATEGY_COLUMNS,
    orderBy: { column: 'captured_at', ascending: false },
});

const autoGlobalStore = createTableAccess(cloud, {
    table: 'auto_global',
    columns: AUTO_GLOBAL_COLUMNS,
    orderBy: { column: 'captured_at', ascending: false },
});

const autoMiddayStore = createTableAccess(cloud, {
    table: 'auto_midday',
    columns: AUTO_MIDDAY_COLUMNS,
    orderBy: { column: 'captured_at', ascending: false },
});

const autoReviewStore = createTableAccess(cloud, {
    table: 'auto_review',
    columns: AUTO_REVIEW_COLUMNS,
    orderBy: { column: 'captured_at', ascending: false },
});

module.exports = { portfolioStore, newsStore, reportStore, autoNewsStore, autoShortlineStore, autoStrategyStore, autoGlobalStore, autoMiddayStore, autoReviewStore };
