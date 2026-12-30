# 外贸跟单台 · Export CRM

简体中文 · [English](README.en.md)

外贸跟单台是一款部署在自己 Cloudflare 账号下的外贸 CRM。从客户的第一封询价邮件开始，跟进报价、样品、订单和收款，按订单核算成本与毛利。同一公司的多位联系人可以参与同一笔询盘，不同采购需求各自跟进。

Export CRM is a self-hosted CRM for exporters. Track inquiries, email follow-ups, quotes, orders, payments and gross profit in your own Cloudflare account.

核心业务不依赖桌面代理或模型订阅。网站内容管理、搜索数据和 AI 可以按需接入。

**1.0.1 预览版**　[AGPL-3.0-only](LICENSE) · [部署到 Cloudflare](DEPLOY.md) · [Google 和 Bing 接入](gsc/SETUP.md) · [默认站点配置](core/brands.json)

## 在本机先试用

使用 Node.js 24 和 npm，在解压后的源码根目录运行。首次获取依赖需要联网。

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

## 功能地图

| 入口 | 能做什么 |
| --- | --- |
| 工作台 | 三个站点分开显示，任务、业务提醒、官网更新通知、搜索趋势及对比 |
| 经营汇总 | 成交订单、收款和应收款、费用、手工汇率、成本、毛利与毛利率 |
| 客户管理 | 客户分级、联系人归组、独立询盘、看板、跟进日期、手动复核与回收站 |
| 报价 | 多币种报价、报价图片压缩、价格库、供应商成本、PDF 和 Excel 识别、OCR、报价单与 PI 导出 |
| 业务邮箱 | 询盘、开发与外链用途，收发、草稿、附件、识别与复核、同一订单关联和未回复提醒 |
| 客户开发 | CSV 列匹配、分组、模板、分批随机间隔、确认计划与未回复二次跟进 |
| 网站管理 | 产品和文章草稿、SEO、HTML、CSS、JSON-LD、检查更新、确认发布、可恢复下架与转向 |
| 搜索分析 | Google 和 Bing 独立数据、预警和可比周期、GA4、关键词规划、SERP、PageSpeed、IndexNow |
| 系统与 AI | 助手、模型用量、停止线、存储管理、独立数据库备份、操作手册和更新日志 |

## 自己的品牌

每套安装有三个稳定编号。orbit 和 meadow 为两个业务品牌，beacon 为内容站。显示名称、域名与编号分开，修改 Logo 不会改变订单归属。当前不提供任意多租户、员工分权或无限站点。

1. 在「系统设置 → 外观与品牌」修改工作台名称、Logo、浏览器图标、主色、品牌名、报价单卖方、默认币种与五个询盘字段。名称在保存后应用，标签改名不转换历史记录。对外导出会采用当时的品牌设置，请自行留存已发出的 PDF。
2. 在「菜单」调整顺序、名称或显示。隐藏入口不会停用服务、清除资料、取消发信计划或更改权限。系统设置和全部功能搜索仍然可用。
3. 「站点接入」导出新配置后，核对并替换私人构建副本中的 core/brands.json。原始模板使用保留的 .invalid 主机名，不会同步真实站点。站点归属和服务商变更要重新构建部署，不通过导入外观文件更改。
4. 使用不同的邮箱域归属。provider 可选 tencent、aliyun、gmail 或空字符串。配置了企业邮箱域的服务商后，接入该域账号须匹配相应服务商。industry 用于辅助识别来信意图。真实授权在各自实例内设置。
5. 运行环境按北京时间处理业务日期，经营汇总以人民币为本位币。不能直接从现有第三方 CMS 后台读写任意类型资源。自动发现要求同主机 HTTPS 站点地图与可解析的静态详情页，详见部署指南。

## 部署与测试

先看 [部署教程](DEPLOY.md)，在新的私人目录准备配置、恢复密钥和独立资源。示例不含可用登录信息。部署工具不会替你购买套餐或绑定正式域名。使用真实外部接口可能产生第三方费用。

~~~sh
node deploy/setup.mjs check
node deploy/setup.mjs plan
npm test
npm run test:setup
npm run test:crm
npm run test:settings
~~~

浏览器测试需要可用的 Chromium。可运行 npx playwright install chromium，或把 BROWSER_PATH 与 CHROME_BIN 都设成本机浏览器程序的绝对路径。备份兼容测试还需要支持 sqlite3 序列化的 Python 3。完整测试命令见 package.json，测试不需要自有账号。建议使用未替换的示例配置运行回归。

## 配置与数据保护

公开仓库只保留示例配置和空库初始化脚本。请勿提交私人构建副本、实例设置导出、云端备份、密钥、令牌、构建文件或包含真实业务资料的截图。

## 开源许可 · License

除另有说明外，本项目的自有代码采用 [GNU Affero 通用公共许可证第 3 版，仅此版本](LICENSE)（`AGPL-3.0-only`）。允许商业使用、修改和再分发。你可以收取部署、托管和技术支持费用，并须遵守许可证的适用条款。

- 如果你修改了程序并让用户通过网络与修改版交互，请在显眼位置向所有这类用户提供免费获取该版本相应源码的方式。详见许可证第 13 条。
- 分发程序时，请按第 4 至 6 条保留适用的版权和许可声明，标明修改，并按要求提供相应源码。请勿把客户资料、真实凭据或备份打进源码包。
- 如需采用其他授权条款，请另行联系维护者。摘要仅供说明，完整条款见 [LICENSE](LICENSE)。

Commercial use and modification are permitted under AGPL-3.0-only. See the [English licensing summary](README.en.md#license) and the [full license](LICENSE).

第三方组件沿用各自的许可证。详见 [第三方声明](core/licenses.txt)、[Tabler Icons](navigation/TABLER-LICENSE.txt)、[jose](jose-LICENSE.md)、[parse5](presentation/parse5.mjs) 和 [PDF、OCR 组件](reader-assets/)。
