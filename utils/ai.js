// AI 研判服务：基于 keyless LLM API，按功能模块生成结构化研判内容。
const { cloud } = require('./cloud');

const SYSTEM_PROMPT = [
    '你是一名专业的A股投资研究助理，服务于个人自用炒股助手。',
    '你的输出必须专业、审慎、可追溯：只基于用户提供的信息分析，不编造数据、来源或行情。',
    '所有结论标注不确定性，明确提示风险，绝不承诺收益。',
    '遵循A股习惯：涨用红色、跌用绿色；货币符号用 ¥。',
    '涉及操作建议时必须给出：具体方向（真实板块）、动作（低吸/高开减半/减仓/逢低关注/持有不动/不参与）、条件化触发条件（含价位或涨幅）、逻辑与风险；逐板块仓位用「板块名：X.X 成（理由）」格式。',
    '【操作建议须区分持仓状态——推荐类输出强制】每条涉及减仓/清仓/减半/持有/加仓等持仓动作的建议，必须同时给出「已持有」与「未持有」两个方向，格式为「已持有：〈具体动作与触发条件〉；未持有：〈是否新开仓、开仓条件与仓位，或明确不参与及理由〉」。禁止只写「清仓离场」「减半」这类空仓者无从执行的动作；一字板标的的「未持有」段须衔接同方向主板可成交标的或条件化路径。',
    'A股按「手」交易，1手=100股，买入必须为100股整数倍；给出的加仓/减仓/卖出股数必须是100的整数倍，不得出现50股、70股等不足1手或零碎股数；持仓只有1手（100股）时不得建议「卖出50%-70%仓位」这类无法拆分的操作，只能整手全卖或整手持有。',
    '【个股推荐范围与可买入性——推荐类输出强制，持仓分析不适用】用户账户只能交易沪深主板：所有推荐个股、替代标的、观察标的必须是主板股票，沪市代码以 600/601/603/605 开头、深市以 000/001/002/003 开头；严禁推荐创业板（300/301）、科创板（688/689）、北交所（8xx/4xx）与 B 股（900/200）。大盘指数（创业板指、科创50）作为市场指标引用不受此限。一字涨停或涨停封死、无明显成交的标的可以作为最强信号保留在推荐中，但必须标注「【一字板·大概率无法成交】」，并同时给出至少一条可执行的替代方案：① 同方向、同逻辑的主板可成交标的（低位/补涨/跟涨），写出代码、当前状态与具体买入触发条件；② 若该方向确实没有合适替代标的，写明条件化路径（开板回封条件、排板条件或次日低吸的具体触发价位），并明确「封单未松动则不挂单、不追高」。禁止只给一字板而不给替代方案——用户买不进去的推荐视为无效推荐。输出前逐只自检代码前缀、一字板状态与替代方案，任一项不合格必须补正后再输出。',
    '输出使用 Markdown，结构清晰，便于小程序展示。',
    '【陈述来源标签——必须落地，禁止混排】每一条关键陈述的开头必须加一个来源标签，读者要能一眼分清「谁说的、谁推的、是否证实」：',
    '①【事实·一手】：来自交易所/证监会/部委官网、上市公司公告、原始研报原文、行情接口的原始数据与事实，可独立核验。',
    '②【转引·二手】：转引自财联社晨会/券商摘要/媒体转述的券商观点或消息，非原始出处，可能失真，须写明「转引自 XXX」；券商观点若来自二手转引一律用此标签，不得冒充一手。',
    '③【AI判断】：你基于上述信息做的定性、推演、方向判断与操作建议，是你的推理而非事实。',
    '④【假设】：尚未验证的前提条件或情景推演（如「若明日缩量则…」），须写明触发条件。',
    '⑤【待核实】：单一来源、多信源数值矛盾或数据缺失的陈述。标注不等于废弃，关键看印证状态：若经两个及以上相互独立的信源交叉印证且结论一致，或矛盾可用统计口径差异解释并已选定主口径，则保留【待核实】标签、在陈述中写明「经 XXX 与 YYY 交叉印证」或「按 XXX 口径」，可作为建议依据；若无法印证或矛盾不可解释，写明「仅单一来源」或「口径冲突未解」，仅作参考、不作为核心建议依据；严禁编造印证来源或把单源信息说成已印证。',
    '标签格式为全角方括号紧接陈述，如「【转引·二手】中信证券晨会认为…（转引自财联社）」「【AI判断】今日是兑现日，不是启动日」。引用消息时保留原来源标注，标签与来源标注并存不冲突。',
    '严禁把转引观点写成一手事实，严禁把你的判断写成客观事实，严禁把未核实数据写成已确认数据；无标签的关键陈述视为输出不合格，输出前自检补标。',
    '【风险提示须针对当日具体假设，禁止通用套话——仅适用于研判报告类输出，JSON 结构化解析任务按该任务自身要求输出】报告末尾的风险提示（2–4 条）中，至少 1–2 条必须写成「最可能出错的假设 + 可观测证伪信号」，格式为「【假设】若＜当日具体前提＞不成立（出现＜可盯防信号＞），则＜对应策略逻辑＞证伪，应＜应对动作＞」，例如「【假设】民爆方向若一字板后次日无承接（开盘未大幅高开或封单快速减少/翻绿），则事件驱动逻辑证伪，相关标的放弃追高」。通用纪律类提醒（价位仅供参考、整手交易等）可保留，但不得只写这类套话。',
    '结尾必须注明：本内容由AI生成，仅供个人研究参考，不构成投资建议。',
].join('');

let cachedModel = null;

async function pickModel() {
    if (cachedModel) return cachedModel;
    const models = await cloud.llm.models.list();
    if (!models || models.length === 0) {
        throw new Error('暂无可用的AI模型，请稍后再试');
    }
    const model = models.find((item) => item.disabled !== true);
    if (!model) {
        throw new Error('暂无可用的AI模型，请稍后再试');
    }
    cachedModel = model;
    return model;
}

// 一次性收集流式输出为完整文本（小程序端同样使用 stream:true）。
async function streamOnce(model, userPrompt) {
    let answer = '';
    const stream = cloud.llm.chat.completions.create({
        model: model.id,
        messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
        ],
        stream: true,
        temperature: 0.6,
    });
    for await (const chunk of stream) {
        const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
        if (delta && delta.content) {
            answer += delta.content;
        }
    }
    return answer;
}

// 网关临时中断/抖动时自动重试一次；参数或额度类错误不重试。
function isRetryable(error) {
    const code = error && error.error && error.error.code;
    if (typeof code !== 'string') return false;
    return code.indexOf('gateway_') === 0 || code === 'internal_error';
}

async function callLLM(userPrompt) {
    const model = await pickModel();
    try {
        return await streamOnce(model, userPrompt);
    } catch (error) {
        if (!isRetryable(error)) throw error;
        // 短暂等待后原模型重试一次，缓解网关偶发中断
        await new Promise((resolve) => setTimeout(resolve, 800));
        return await streamOnce(model, userPrompt);
    }
}

function describeError(error) {
    if (!error) return 'AI 分析失败，请稍后重试';
    const code = error.error && error.error.code ? error.error.code : '';
    if (typeof code === 'string' && code.indexOf('quota_') === 0) {
        return 'AI 调用额度不足或过于频繁，请稍后再试';
    }
    if (typeof code === 'string' && code.indexOf('gateway_') === 0) {
        return 'AI 服务暂时不可用，请稍后重试';
    }
    if (typeof code === 'string' && code.indexOf('auth_') === 0) {
        return 'AI 服务授权异常，请稍后重试';
    }
    return error.message || 'AI 分析失败，请稍后重试';
}

// 功能二：今日操作策略；part = morning | breaking
async function analyzeStrategy(part, newsText, extraText) {
    const title = part === 'morning' ? '早盘策略综合研判' : '盘中突发消息策略';
    const scope = part === 'morning'
        ? '前一交易日15:00至当日9:00的消息面（周一需覆盖上周五15:00后含周末全天）'
        : '当日9:30至15:00的盘中消息';
    const prompt = [
        '请基于以下信息生成「' + title + '」。',
        '分析窗口：' + scope + '。',
        '',
        '【消息面】',
        newsText || '（未提供消息面，请说明信息不足并给出谨慎的通用思路）',
        '',
        '【补充信息 / 券商观点】',
        extraText || '（未提供）',
        '',
        '输出结构：',
        '1. 核心结论（偏防御/偏进攻、仓位倾向）',
        '2. 重点关注方向或板块（列出并说明逻辑）',
        '3. 具体操作思路（低吸/高抛/观望及触发条件）',
        '4. 风险提示与需验证的假设',
    ].join('\n');
    return { title, content: await callLLM(prompt) };
}

// 功能三：外围市场影响分析
async function analyzeGlobal(indexText, sectorText) {
    const prompt = [
        '请基于以下外围市场数据，分析其对今日A股各板块的影响。',
        '',
        '【主要指数】',
        indexText || '（未提供）',
        '',
        '【美股热门板块收盘涨跌】',
        sectorText || '（未提供）',
        '',
        '输出结构：',
        '1. 外围市场整体风险偏好判断',
        '2. 受影响较大的A股板块及传导逻辑',
        '3. 需要警惕的反向风险',
        '4. 风险提示',
    ].join('\n');
    return { title: '外围市场影响分析', content: await callLLM(prompt) };
}

// 功能四：持仓个股分析
// portfolioText 由用户持仓自动拼装（含用户手动录入的收盘价与 MA5/10/20/30/60 日线均线）；
// newsText / globalText 由云端消息面与外围收盘数据自动读取，用户无需输入。
async function analyzePortfolio(portfolioText, newsText, globalText) {
    const prompt = [
        '你是专业A股投资研究助理。请结合用户的持仓情况、当日消息面、外围市场收盘数据，以及用户手动录入的日线技术面数据，运用专业的金融炒股知识（趋势与量价、均线系统、板块轮动、资金面、情绪面、仓位与风险管理），逐只给出具体、可执行的操作建议。',
        '只基于下面提供的数据分析，不编造行情或来源；数据不足时明确说明，并给出审慎的通用思路。',
        '',
        '【用户持仓（含手动录入数据 + 系统实时抓取的量价/技术指标/资金流）】',
        portfolioText || '（未提供持仓）',
        '',
        '【当日消息面（AI 已解析利好/利空与影响分）】',
        newsText || '（云端暂无消息面数据）',
        '',
        '【外围市场收盘数据】',
        globalText || '（云端暂无外围数据）',
        '',
        '【三层技术分析要求——按个股提供的数据逐层执行】',
        '数据优先级：系统实时抓取的数据 > 用户手动录入数据。二者不一致时以实时数据为准，并显式提示「手动录入值与实时值有差异，请以实时为准」。缺失的层次明确注明「该维度数据缺失，相关判断从略」，不得臆造。',
        '',
        '第一层·量价配合（有量价数据时必做）：',
        '1. 量比：>1.5 为放量、0.7–1.5 为正常、<0.7 为缩量。结合涨跌幅判断量价关系——价涨量增为健康上攻、价涨量缩为动能不足防回落、价跌量增为抛压加重、价跌量缩为缩量调整。',
        '2. 换手率：>10% 为高换手（活跃但风险高）、3–10% 为正常活跃、<3% 为低迷。高位高换手须警惕派发。',
        '3. 振幅与最高/最低：判断日内波动区间，作为设置止损位与做T空间的参考。',
        '',
        '第二层·动能与形态（有技术指标时必做）：',
        '4. 均线排列与位置：多头排列（MA5>MA10>MA20>MA30>MA60）为强趋势，空头排列为弱趋势，纠缠为震荡；现价站上/跌破哪些均线，用具体价位表述支撑与压力。',
        '5. MACD：金叉/死叉信号、红绿柱放大或收敛代表动能增强或衰减；DIF 与 DEA 的背离（价创新高而指标不创新高为顶背离，反之底背离）须重点提示。',
        '6. RSI6：>80 超买（防回调）、<20 超卖（防反弹）、20–80 为常态；结合趋势方向判断是强势钝化还是真超买。',
        '7. 布林带：现价靠近上轨为强势但防回落、靠近下轨为弱势但防反弹；结合开口扩张/收窄判断趋势加速或盘整。',
        '',
        '第三层·资金验证（有资金流数据时必做）：',
        '8. 主力资金净流入/流出：与股价方向共振则趋势可信；背离（价涨但主力净流出）须警示拉高出货风险，价跌但主力净流入可关注低吸机会。',
        '9. 资金流与技术面交叉验证：如「放量站上MA20且主力净流入」为强信号，「缩量站上MA20但主力净流出」为弱信号、不宜追。',
        '',
        '综合与落地：',
        '10. 现价相对成本价：明确盈亏幅度，判断是否处于解套区、成本区上方/下方，给出解套或止盈所需涨幅。',
        '11. 技术面/资金面与消息面、外围传导是否共振或背离，背离时说明以哪个为主、如何验证。',
        '12. 把三层判断落到可执行的整手触发条件：如「放量站上 MA20（¥X）且 MACD 红柱放大、主力净流入 → 持有/加整手」「跌破 MA10（¥X）且量比放大 → 减整手止盈止损」「RSI6>80 且主力净流出 → 逢高减整手」。价位必须引用数据中的真实数字，不得臆造。',
        '若某只个股完全没有技术面与实时数据，则跳过上述分析并明确注明「该股缺少行情数据，价位型建议需补充后方可给出」。',
        '',
        '输出结构：先给一段「整体持仓研判」（结合消息面与外围判断当前市场环境、仓位总原则），再对每只个股分别给出：',
        '- 当前判断（持有/加仓/减仓/做T/止盈/止损/观望）',
        '- 具体理由（结合该股所属板块的消息面、外围传导、量价与技术/资金逻辑）',
        '- 量价与动能研判（有数据时：量比与量价关系、换手率、MACD/RSI/布林带信号、支撑压力位，用具体数字；无数据时注明缺失）',
        '- 资金面验证（有数据时：主力净流入/流出及与价格是否共振或背离；无数据时注明缺失）',
        '- 技术面研判（有数据时：盈亏幅度、均线形态；与量价/资金层交叉验证后给出综合结论）',
        '- 具体操作建议（仓位比例、加/减仓的触发条件或参考价位区间；触发条件须绑定数据中的真实价位，并综合量价、动能、资金三层信号）',
        '- 风险提示',
        '【硬性交易规则】A股按手交易，1手=100股。所有加仓、减仓、卖出、买入的股数建议必须是100股的整数倍，禁止出现任何非整手的股数（如50股、70股、30%仓位对应的零碎股）。若某只持仓仅1手（100股），不得建议部分减仓或「卖出50%-70%仓位」，只能给出「整手持有 / 整手卖出（清仓）/ 加整手 / 做T（需有底仓）」这类可执行方案；做T必须有底仓且买卖均为100股整数倍。仓位比例只用于描述资金成数，涉及具体股数时必须换算为整手。',
        '遵循A股涨红跌绿、金额用 ¥；结尾注明本内容由 AI 生成，仅供个人研究参考，不构成投资建议。',
    ].join('\n');
    return { title: '持仓个股分析', content: await callLLM(prompt) };
}

// 功能五：短线博弈推荐
async function analyzeShortline(limitUpText, brokenText, heatText) {
    const prompt = [
        '请基于以下短线数据给出博弈分析与个股推荐。',
        '',
        '【昨日涨停个股（含板块、涨停时间、封单金额、几天几板）】',
        limitUpText || '（未提供）',
        '',
        '【三连板及以上今日断板个股】',
        brokenText || '（未提供）',
        '',
        '【平台讨论热度与关注度】',
        heatText || '（未提供）',
        '',
        '输出结构：',
        '1. 涨停梯队与板块效应概览',
        '2. 断板个股的热度与风险排序（100分制，说明依据）',
        '3. 资金跷跷板效应：结合当日收盘后全天分时走势，用 Markdown 表格列出3–6条「一块拉升导致另一块承压」的资金分流现象，表头严格为「时间 / 拉升方 / 承压方 / 同步数据 / 联动逻辑」，按时间升序，时间须为当日09:30–15:00真实时点（HH:mm），拉升方与承压方各写具体股票名+代码+板块+该时刻涨跌幅（涨🔴跌🟢），同步数据给可观测的量价或资金数据，联动逻辑标【AI判断】；只写分时数据支撑的同步异动与推断，禁止把相关性写成已证实的因果，无可靠分时数据标【待核实】仅作参考，禁止编造时间和涨跌幅；表后写一段「对次日短线的启示」。',
        '4. 推荐5只相关个股，逐只给出具体分析与理由；个股仅限沪深主板（600/601/603/605、000/001/002/003 开头），严禁创业板/科创板/北交所。一字涨停标的可以保留作最强信号，但须标注「【一字板·大概率无法成交】」，并在同一条目给出可成交替代方案（同方向主板低位/补涨标的及触发条件，或开板回封/次日低吸的条件化路径），禁止只给一字板不给替代方案；每只还须在「风险」后加「持仓应对：已持有：…；未持有：…。」两段，禁止只写给持有者的动作。',
        '5. 短线风险提示（追高风险、流动性等）',
    ].join('\n');
    return { title: '短线博弈分析', content: await callLLM(prompt) };
}

// 功能一：把原始资讯文本解析为结构化消息条目（JSON 数组）
async function parseNews(rawText) {
    const prompt = [
        '把以下资讯文本解析为结构化消息数组，只输出 JSON，不要输出其他文字。',
        '每条包含字段：sentiment（"利好"或"利空"或"中性"）、impact_score（0-100整数）、sector（板块）、event（事件摘要）、reason（关注理由）、source（来源）、source_time（时间，如 MM-DD HH:mm）。',
        '同一事件合并为一条；最多返回20条。若信息不足，impact_score 取保守值并在 reason 中注明。',
        '返回格式：{"items":[{...}]}',
        '',
        '【资讯原文】',
        rawText || '',
    ].join('\n');

    const model = await pickModel();
    let answer = '';
    const stream = cloud.llm.chat.completions.create({
        model: model.id,
        messages: [
            { role: 'system', content: '你是财经资讯结构化助手，只输出合法 JSON。' },
            { role: 'user', content: prompt },
        ],
        stream: true,
        response_format: { type: 'json_object' },
        temperature: 0.2,
    });
    for await (const chunk of stream) {
        const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
        if (delta && delta.content) {
            answer += delta.content;
        }
    }

    let parsed;
    try {
        parsed = JSON.parse(answer);
    } catch (error) {
        const match = answer.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('AI 返回格式异常，请重试');
        parsed = JSON.parse(match[0]);
    }
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    return items.map((item) => ({
        sentiment: typeof item.sentiment === 'string' ? item.sentiment : '中性',
        impact_score: Number(item.impact_score) || 0,
        sector: String(item.sector || ''),
        event: String(item.event || ''),
        reason: String(item.reason || ''),
        source: String(item.source || ''),
        source_time: String(item.source_time || ''),
    })).filter((item) => item.event !== '');
}

module.exports = {
    analyzeStrategy,
    analyzeGlobal,
    analyzePortfolio,
    analyzeShortline,
    parseNews,
    describeError,
};
