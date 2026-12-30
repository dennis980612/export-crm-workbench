# 外贸跟单台 · Export CRM

简体中文 · [English](README.en.md)　｜　[功能图册](docs/tour.md) · [本机试用](#在本机先试用) · [部署到 Cloudflare](DEPLOY.md) · [搜索服务接入](gsc/SETUP.md)

**给外贸业务员用的自托管 CRM。** 从客户的第一封询价邮件开始，跟进打样、报价、订单和回款，算清每笔订单的毛利。部署在自己的 Cloudflare 账号里，核心业务不需要 AI 订阅。

Export CRM is a self-hosted CRM for exporters. [See the product tour in English](docs/tour.en.md) or [deploy on Cloudflare](DEPLOY.en.md).

**v1.0.1 预览版** · [AGPL-3.0-only](LICENSE) · 简体中文界面 · 电脑和手机浏览器可用

[![商机看板按阶段排列 7 家公司的 11 条询盘，标明联系人、下一步和到期日](docs/screenshots/board.png)](docs/tour.md#crm)

*截图使用虚构资料。同一家公司的采购和财务可以参与同一单，下一次新需求仍单独跟进。*

## 一笔礼盒订单，怎样从询盘跟到回款？

客户询价 **300 个礼盒**，你报的单价是 **3 美元**。在邮件里关联询盘，核对报价单后再发给客户。成交后收到 300 美元，剩余 600 美元仍在应收里。

| [从邮件登记询盘](docs/tour.md#mail) | [预览报价 PDF](docs/tour.md#quotes) |
| --- | --- |
| [![来信原文、附件及关联询盘按钮](docs/screenshots/inbox.png)](docs/screenshots/inbox.png) | [![核对买家资料、数量和 900 美元报价总额](docs/screenshots/quote.png)](docs/screenshots/quote.png) |
| [跟踪订单余额](docs/tour.md#finance) | [核算成本与毛利](docs/tour.md#finance) |
| [![订单明细列出收款和应收](docs/screenshots/orders.png)](docs/screenshots/orders.png) | [![收支明细分开列示采购成本和运费](docs/screenshots/finance.png)](docs/screenshots/finance.png) |

按示例汇率 7.20，销售额折合 ¥6,480，扣除 ¥4,200 采购成本和 ¥150 运费，毛利为 **¥2,130**，毛利率为 **32.9%**。收了多少钱和这单赚了多少钱可以分别查看。

[查看 38 张界面截图，含开发信、网站管理、Google 与 Bing、AI 助手和手机操作 →](docs/tour.md)

## 在本机先试用

使用 Node.js 24 和 npm。[下载源码 ZIP](https://github.com/dennis980612/export-crm-workbench/archive/refs/heads/main.zip) 后解压，在含有 `package.json` 的目录中运行以下命令。首次安装依赖需要联网，本机试用无需 Cloudflare 账号。

~~~sh
npm ci
npm run build
npm run preview
~~~

打开 [http://127.0.0.1:4796/](http://127.0.0.1:4796/)。Windows 也可以双击「本机预览.cmd」。先进入「客户管理 → 客户档案」，切到询盘和报价，试改一笔费用，再到「系统设置 → 外观与品牌」更换 Logo、菜单和抬头。按 Ctrl+C 停止。需要一套空库时改用下列命令。

~~~sh
node preview.cjs --empty
~~~

- 预览使用临时 Miniflare、模拟身份和虚构资料。仅监听本机回环地址。连接本机的其他本地进程也可能访问它。请勿放入真实资料、令牌、邮件授权码或公司备份，勿将预览端口暴露到局域网或公网。
- 预览会禁用外部请求、实际发信、授权、正式发布和定时触发器。演示数据只在进程运行期间保留。线上部署使用空库和安装者独立配置的 Cloudflare Access，预览脚本不会部署到云端。
- 数据录入、CRM、报价、经营汇总、费用、附件、设置等可以在预览中操作。云端接入类页面在预览中展示界面，需安装者在正式环境完成授权才能验证。

## 按任务看界面

| 想完成的工作 | 可用功能 |
| --- | --- |
| [今天先跟谁联系](docs/tour.md#today) | 查看到期提醒、待核对来信、月度销售和网站趋势 |
| [同一客户有多笔询盘](docs/tour.md#crm) | 公司与联系人归组、按项目跟进、商机看板、搜索、回收站 |
| [从邮件更新 CRM](docs/tour.md#mail) | 收发邮件、草稿、查阅附件、识别和复核线索、关联已有询盘 |
| [核对报价和供应商成本](docs/tour.md#quotes) | PDF、Excel、图片 OCR、价格库、报价图片压缩、多币种报价和 PI |
| [追踪应收与利润](docs/tour.md#finance) | 收款、费用、手填汇率、核算毛利与毛利率 |
| [批量整理潜在客户](docs/tour.md#outreach) | CSV 列匹配、分组、模板、分批发送、未回复跟进和外链投稿 |
| [维护网站与搜索表现](docs/tour.md#web) | 产品、文章、HTML、页面 CSS、JSON-LD、确认发布、下架恢复、Google 与 Bing 分析 |
| [管理自己的工作台](docs/tour.md#settings) | 品牌、菜单、AI 助手与用量、文件存储、数据库备份、手册 |
| [在手机上处理业务](docs/tour.md#mobile) | 阅读来信、设置提醒、查订单和应收 |

## 自己的品牌

[![在设置页修改品牌名、主色、Logo、卖方抬头和默认币种，并即时预览](docs/screenshots/branding.png)](docs/tour.md#settings)

每套安装有三个稳定编号。orbit 和 meadow 为两个业务品牌，beacon 为内容站。显示名称、域名与编号分开，修改 Logo 不会改变订单归属。当前不提供任意多租户、员工分权或无限站点。

1. 在「系统设置 → 外观与品牌」修改工作台名称、Logo、浏览器图标、主色、品牌名、报价单卖方、默认币种与五个询盘字段。名称在保存后应用，标签改名不转换历史记录。对外导出会采用当时的品牌设置，请自行留存已发出的 PDF。
2. 在「菜单」调整顺序、名称或显示。隐藏入口不会停用服务、清除资料、取消发信计划或更改权限。系统设置和全部功能搜索仍然可用。
3. 「站点接入」导出新配置后，核对并替换私人构建副本中的 [core/brands.json](core/brands.json)。原始模板使用保留的 .invalid 主机名，不会同步真实站点。站点归属和服务商变更要重新构建部署，不通过导入外观文件更改。
4. 使用不同的邮箱域归属。provider 可选 tencent、aliyun、gmail 或空字符串。配置了企业邮箱域的服务商后，接入该域账号须匹配相应服务商。industry 用于辅助识别来信意图。真实授权在各自实例内设置。
5. 运行环境按北京时间处理业务日期，经营汇总以人民币为本位币。不能直接从现有第三方 CMS 后台读写任意类型资源。自动发现要求同主机 HTTPS 站点地图与可解析的静态详情页，详见部署指南。

## 部署与测试

先看 [中文部署教程](DEPLOY.md) 或 [English deployment guide](DEPLOY.en.md)，在新的私人目录准备配置、恢复密钥和独立资源。示例不含可用登录信息。部署工具不会替你购买套餐或绑定正式域名。使用真实外部接口可能产生第三方费用。

~~~sh
node deploy/setup.mjs check
node deploy/setup.mjs plan
npm test
npm run test:setup
npm run test:crm
npm run test:settings
~~~

浏览器测试需要可用的 Chromium。可运行 npx playwright install chromium，或把 BROWSER_PATH 与 CHROME_BIN 都设成本机浏览器程序的绝对路径。备份兼容测试还需要支持 sqlite3 序列化的 Python 3。完整测试命令见 [package.json](package.json)，测试不需要自有账号。建议使用未替换的示例配置运行回归。

## 配置与数据保护

公开仓库只保留示例配置和空库初始化脚本。请勿提交私人构建副本、实例设置导出、云端备份、密钥、令牌、构建文件或包含真实业务资料的截图。

## 开源许可 · License

除另有说明外，本项目的自有代码采用 [GNU Affero 通用公共许可证第 3 版，仅此版本](LICENSE)（`AGPL-3.0-only`）。允许商业使用、修改和再分发。你可以收取部署、托管和技术支持费用，并须遵守许可证的适用条款。

- 如果你修改了程序并让用户通过网络与修改版交互，请在显眼位置向所有这类用户提供免费获取该版本相应源码的方式。详见许可证第 13 条。
- 分发程序时，请按第 4 至 6 条保留适用的版权和许可声明，标明修改，并按要求提供相应源码。请勿把客户资料、真实凭据或备份打进源码包。
- 如需采用其他授权条款，请另行联系维护者。摘要仅供说明，完整条款见 [LICENSE](LICENSE)。

Commercial use and modification are permitted under AGPL-3.0-only. See the [English licensing summary](README.en.md#license) and the [full license](LICENSE).

第三方组件沿用各自的许可证。详见 [第三方声明](core/licenses.txt)、[Tabler Icons](navigation/TABLER-LICENSE.txt)、[jose](jose-LICENSE.md)、[parse5](presentation/parse5.mjs) 和 [PDF、OCR 组件](reader-assets/)。
