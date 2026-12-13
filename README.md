# 个人炒股助手

一个原生微信小程序示例项目，用于展示早盘策略、午盘策略、财经快讯、外围行情、短线复盘、持仓分析与策略复盘等模块的实现方式。

> 本项目仅用于技术学习和代码参考，不构成任何投资建议。股市有风险，决策需谨慎。

## 功能

- 早盘策略与盘中突发
- 午盘策略
- 财经快讯与外部行情
- 短线博弈分析
- 持仓录入与操作建议展示
- 策略复盘卡片
- 策略教训库提示词示例

## 截图

截图位于 `docs/screenshots/`：

```text
docs/screenshots/_preview_part1.png
docs/screenshots/_preview_part2.png
docs/screenshots/_preview_part3.png
docs/screenshots/_preview_part4.png
```

## 目录结构

```text
pocket-trader-public/
├─ app.js
├─ app.json
├─ app.wxss
├─ pages/
├─ components/
├─ utils/
├─ docs/
│  ├─ 使用说明.md
│  ├─ prompts/
│  └─ screenshots/
├─ config.example.js
├─ project.config.json
├─ sitemap.json
├─ package.json
├─ package-lock.json
├─ LICENSE
└─ .gitignore
```

## 快速开始

### 1. 安装工具

安装微信开发者工具，并准备一个自己的微信小程序 AppID。

### 2. 安装依赖

```bash
npm install
```

### 3. 导入项目

在微信开发者工具中导入本目录，而不是只导入 `pages` 或 `utils`。

### 4. 替换 AppID

打开 `project.config.json`，把：

```json
"appid": "YOUR_APPID"
```

替换成你自己的微信小程序 AppID。

### 5. 替换云端配置

打开 `utils/cloud.js`，把以下占位符替换成你自己的配置：

```text
YOUR_WEBAPP_PUBLISHABLE_KEY
YOUR_WORKBUDDY_OAUTH_CLIENT_ID
```

配置字段说明可以参考 `config.example.js`。

### 6. 配置合法域名

在微信小程序后台把云服务接口域名加入 request 合法域名。开发环境也可以临时使用「不校验合法域名」。

### 7. 配置自己的云端任务和数据

本仓库不包含真实云端任务、真实数据库、真实密钥或用户数据。

如果你要让小程序完整运行，需要自己配置：

- 数据库表；
- 云端定时任务；
- AI 提示词；
- 消息抓取任务；
- 访问权限。

可参考 `docs/prompts/` 中的脱敏提示词示例。

## 文档

- 使用说明：`docs/使用说明.md`
- 提示词示例：`docs/prompts/`
- 配置示例：`config.example.js`

## 许可证

MIT License，详见 `LICENSE`。
