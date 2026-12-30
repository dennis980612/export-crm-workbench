# 外贸跟单台 · 功能图册

简体中文 · [English](tour.en.md)　｜　[返回首页](../README.md) · [部署教程](../DEPLOY.md) · [搜索接入](../gsc/SETUP.md)

截图来自简体中文公版，全部使用虚构数据，部分场景模拟已连接的服务。点图片看原图，展开每节下方的操作图可查看细节。

[工作台与提醒](#today) · [一家公司，多位联系人，多条询盘](#crm) · [在邮件里登记或关联询盘](#mail) · [核对单价，导出报价单或 PI](#quotes) · [订单、应收和毛利](#finance) · [开发名单、定时邮件和外链投稿](#outreach) · [网站内容与搜索数据](#web) · [品牌、助手、存储和备份](#settings) · [手机浏览器](#mobile)

<a name="today"></a>

## 1. 工作台与提醒

打开工作台，先看今天到期的 CRM 任务和待核对来信，再看本月订单。图中下半部分按同一站点、同一日期对比 Google 与 Bing，两个来源分别统计。

[![工作台 · 今日业务、本月销售、搜索表现](screenshots/dashboard.png)](screenshots/dashboard.png)

<details>
<summary>再看 2 张操作图</summary>

**跟进提醒 · 区分 CRM 到期项目和未回复邮件**

[![跟进提醒 · 区分 CRM 到期项目和未回复邮件](screenshots/followups.png)](screenshots/followups.png)

**全局搜索 · 按 Ctrl+K 查找客户、询盘、报价或订单**

[![全局搜索 · 按 Ctrl+K 查找客户、询盘、报价或订单](screenshots/search.png)](screenshots/search.png)

</details>

<a name="crm"></a>

## 2. 一家公司，多位联系人，多条询盘

示例文具有两笔需求。300 个礼盒已经成交，采购 Alex 和财务 Lee 都关联到这笔订单。150 个手提袋仍在报价阶段，明天需要确认色样和寄送地址。看板保留两个项目，公司总数只计一次。

[![筛选一家公司，同时查看礼盒订单、联系人和另一笔手提袋报价](screenshots/inquiry-detail.png)](screenshots/inquiry-detail.png)

<details>
<summary>再看 2 张操作图</summary>

**客户档案 · 查看同事、在办项目、订单与客户跟进**

[![客户档案 · 查看同事、在办项目、订单与客户跟进](screenshots/contacts.png)](screenshots/contacts.png)

**商机看板 · 按阶段排布 7 家公司的 11 条询盘**

[![商机看板 · 按阶段排布 7 家公司的 11 条询盘](screenshots/board.png)](screenshots/board.png)

</details>

<a name="mail"></a>

## 3. 在邮件里登记或关联询盘

从邮件详情直接登记客户、新建询盘或关联已有询盘。附件可以先阅读，再决定是否保存。遇到同一公司有多个项目、来信归属不清的情况，先查看原文和识别依据，再决定归到哪一单。

[![云端邮箱 · 询价原文、PDF 附件和三种 CRM 操作](screenshots/inbox.png)](screenshots/inbox.png)

<details>
<summary>再看 2 张操作图</summary>

**客户登记表 · 对照邮件证据复核新线索**

[![客户登记表 · 对照邮件证据复核新线索](screenshots/triage.png)](screenshots/triage.png)

**接入邮箱 · 选择品牌、服务商和用途，真实凭据只填在自己的受保护实例**

[![接入邮箱 · 选择品牌、服务商和用途，真实凭据只填在自己的受保护实例](../dashboard/guide-images/mail.png)](../dashboard/guide-images/mail.png)

</details>

<a name="quotes"></a>

## 4. 核对单价，导出报价单或 PI

读取 PDF、表格或截图，或直接粘贴报价。先核对数量、单价和币种，再带入草稿。图中的 300 个礼盒单价 3 美元，合计 900 美元。导出前可修改买方资料，内部采购成本和原始报价图片留在工作台。

[![报价导出 · 编辑买方资料，检查 A4 预览和 900 美元合计](screenshots/quote.png)](screenshots/quote.png)

<details>
<summary>再看 4 张操作图</summary>

**读取报价单 · 从粘贴的文本提取候选项，等待人工核对**

[![读取报价单 · 从粘贴的文本提取候选项，等待人工核对](screenshots/read.png)](screenshots/read.png)

**压缩和保存原始报价图片，按报价版本归档**

[![压缩和保存原始报价图片，按报价版本归档](../dashboard/guide-images/quote-images.png)](../dashboard/guide-images/quote-images.png)

**价格库 · 按客户、规格、币种和数量筛选历史报价**

[![价格库 · 按客户、规格、币种和数量筛选历史报价](../dashboard/guide-images/prices.png)](../dashboard/guide-images/prices.png)

**供应商名单 · 独立维护本品牌的采购联系人**

[![供应商名单 · 独立维护本品牌的采购联系人](../dashboard/guide-images/suppliers.png)](../dashboard/guide-images/suppliers.png)

</details>

<a name="finance"></a>

## 5. 订单、应收和毛利

订单 `DEMO-PO-16` 成交 900 美元，已收 300 美元，待收 600 美元。按 7.20 折算，销售额 ¥6,480，采购 ¥4,200，运费 ¥150。核算后毛利 ¥2,130，毛利率 32.9%。收支差额按本期收款和费用计算，与订单毛利分开显示。

[![经营概览 · 从待收款任务进入订单，查看当月销售阶段分布](screenshots/overview.png)](screenshots/overview.png)

<details>
<summary>再看 2 张操作图</summary>

**订单管理 · 原币收款、应收、汇率与已录成本**

[![订单管理 · 原币收款、应收、汇率与已录成本](screenshots/orders.png)](screenshots/orders.png)

**收支与利润 · 逐笔核对采购、预付款和运费**

[![收支与利润 · 逐笔核对采购、预付款和运费](screenshots/finance.png)](screenshots/finance.png)

</details>

<a name="outreach"></a>

## 6. 开发名单、定时邮件和外链投稿

CSV 不必预先排成固定顺序。先预览列匹配和重复项，再确认新增联系人。导入不会发信。使用自己的开发邮箱时，核对收件人、内容与计划后才启用发送。客户开发和外链投稿各有一个看板。

[![CSV 导入预览 · 从「联系方式」识别邮箱，检查新增、重复与无效行](screenshots/csv.png)](screenshots/csv.png)

<details>
<summary>再看 4 张操作图</summary>

**定时开发信 · 核对收件人、模板变量和首封正文**

[![定时开发信 · 核对收件人、模板变量和首封正文](screenshots/campaigns.png)](screenshots/campaigns.png)

**设置批次上限、每日上限、随机间隔和发送时间窗**

[![设置批次上限、每日上限、随机间隔和发送时间窗](../dashboard/guide-images/campaigns.png)](../dashboard/guide-images/campaigns.png)

**客户开发看板 · 查看已发出但尚未收到回复的往来**

[![客户开发看板 · 查看已发出但尚未收到回复的往来](screenshots/prospecting.png)](screenshots/prospecting.png)

**外链投稿 · 跟进编辑、稿件审批与上线进度**

[![外链投稿 · 跟进编辑、稿件审批与上线进度](screenshots/editorial.png)](screenshots/editorial.png)

</details>

<a name="web"></a>

## 7. 网站内容与搜索数据

产品与文章分别管理。文章可编辑正文、SEO 标签、页面 CSS 与 JSON-LD。官网更新先列出差异，再由你确认导入。查询和预警按来源查看。截图中的网站、搜索数据和来信均为模拟，实际接入需要独立授权并适配官网结构。

[![SEO 预警 · 定位曝光下降、排名变化和增长机会](screenshots/alerts.png)](screenshots/alerts.png)

<details>
<summary>再看 4 张操作图</summary>

**关键词与 SERP · 查看搜索词的点击、曝光、点击率和平均位置**

[![关键词与 SERP · 查看搜索词的点击、曝光、点击率和平均位置](screenshots/seo.png)](screenshots/seo.png)

**产品管理 · 查看已发布、草稿和可用操作**

[![产品管理 · 查看已发布、草稿和可用操作](screenshots/product.png)](screenshots/product.png)

**文章编辑 · 核对搜索标题、描述、规范网址和页面样式**

[![文章编辑 · 核对搜索标题、描述、规范网址和页面样式](screenshots/article.png)](screenshots/article.png)

**检查官网更新 · 先核对差异，再决定是否同步**

[![检查官网更新 · 先核对差异，再决定是否同步](../dashboard/guide-images/content.png)](../dashboard/guide-images/content.png)

</details>

<a name="settings"></a>

## 8. 品牌、助手、存储和备份

每个业务品牌能独立设置卖方信息、报价默认币种和五个询盘字段。菜单可以隐藏、改名或排序。助手的业务查询直接读取当前品牌记录，不调用模型。翻译、写作和云端识别另需配置。数据库备份不含 R2 附件原件，重要文件请另存。

[![品牌设置 · 修改 Logo、主色、卖方抬头，查看报价预览](screenshots/branding.png)](screenshots/branding.png)

<details>
<summary>再看 6 张操作图</summary>

**菜单管理 · 重命名、移动或隐藏导航分组**

[![菜单管理 · 重命名、移动或隐藏导航分组](screenshots/menus.png)](screenshots/menus.png)

**助手 · 按业务记录查询已成交订单的成本与利润**

[![助手 · 按业务记录查询已成交订单的成本与利润](screenshots/assistant.png)](screenshots/assistant.png)

**模型管理 · 查看工作台用量估计与保护线，实际配额以服务商为准**

[![模型管理 · 查看工作台用量估计与保护线，实际配额以服务商为准](../dashboard/guide-images/models.png)](../dashboard/guide-images/models.png)

**存储管理 · 分开查看 D1、R2 和品牌附件**

[![存储管理 · 分开查看 D1、R2 和品牌附件](screenshots/storage.png)](screenshots/storage.png)

**云端备份 · 核对四个数据库各自的备份时间**

[![云端备份 · 核对四个数据库各自的备份时间](../dashboard/guide-images/backup.png)](../dashboard/guide-images/backup.png)

**操作手册 · 搜索步骤或按章节查找功能**

[![操作手册 · 搜索步骤或按章节查找功能](screenshots/handbook.png)](screenshots/handbook.png)

</details>

<a name="mobile"></a>

## 9. 手机浏览器

在手机上读来信、安排下次跟进、核对询盘和订单余额。正式实例需要登录，本机试用地址只在运行服务的电脑上可用。

| 读邮件 | 安排跟进 |
| --- | --- |
| [![读邮件](screenshots/mobile-inbox.png)](screenshots/mobile-inbox.png) | [![安排跟进](screenshots/mobile-reminder.png)](screenshots/mobile-reminder.png) |

| 看询盘 | 核对回款 |
| --- | --- |
| [![看询盘](screenshots/mobile-inquiry.png)](screenshots/mobile-inquiry.png) | [![核对回款](screenshots/mobile-order.png)](screenshots/mobile-order.png) |

[返回项目首页](../README.md) · [部署到自己的 Cloudflare 账号](../DEPLOY.md)
