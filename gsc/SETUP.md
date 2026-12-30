# 外贸跟单台 · Export CRM 搜索数据接入

每个安装者在自己的私有工作台配置。本模块支持按需接入，未配置搜索服务也可使用 CRM。仅在通过访问控制的 HTTPS 页面输入凭据，请关闭浏览器的密码保存提示。不要把密钥、授权截图或数据库备份放在仓库、日志或公开工单中。

## 1. 部署前

- 在 `core/brands.json` 为各站设置 `host`、`name`、`gsc` 和内容路径。`host` 只填小写主机名，例如 `shop.example.org`。使用自己的实际域名。`.invalid` 结尾的演示站点不参与真实查询。部署后请保持各站内部 ID 与业务归属稳定。旧站的 ID 不应复用给其他企业。
- `gsc` 可填匹配主机的域名资源 `sc-domain:shop.example.org`，也可填 Search Console 中完整的 URL 前缀，如 `https://shop.example.org/`。URL 前缀的协议、主机、路径和结尾斜线须与已验证资源一致。可留空来跳过该站 GSC。域名资源会覆盖该域的子域，请避免在不同工作台站点中使用范围重叠的资源。
- 先按主安装文档初始化 D1 和 Worker Secrets。Google OAuth 使用 `GSC_MASTER_V1`，Bing、SerpApi 和 PageSpeed 使用 `ARCHIVE_MASTER_V1`。两把主密钥分别生成，各为 32 个随机字节的 Base64 编码。请私下备份，已有数据时直接替换主密钥会导致旧连接无法解密。
- 配置变更后重新构建并部署私有 Worker。密钥仅在自己的受保护工作台录入。首页、公开内容页和浏览器代码都不需要持有第三方授权。

## 2. 获取自己的 Google 授权

本版由安装者手动录入 OAuth 客户端 ID、客户端密钥和刷新令牌。三个数据源分别申请单一权限。请按需要在自己的 Google Cloud 项目启用相应的 API，设置 OAuth 同意屏幕和受众，并创建 Web 应用类型的 OAuth 客户端。

| 工作台入口 | API | 唯一授权范围 |
|---|---|---|
| 关键词与 SERP → 搜索词或热门页 | Search Console API | `https://www.googleapis.com/auth/webmasters.readonly` |
| 关键词与 SERP → 历史指标或相关词 | Google Ads API | `https://www.googleapis.com/auth/adwords` |
| 关键词与 SERP → 流量渠道 | Google Analytics Data API | `https://www.googleapis.com/auth/analytics.readonly` |

已有对应客户端与刷新令牌时可直接使用。也可以按下列步骤通过 [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/) 获取。

1. 在自己的 Web OAuth 客户端添加授权重定向 URI `https://developers.google.com/oauthplayground`。
2. 打开 Playground 设置，使用自己的 OAuth 客户端凭据并选择离线访问。每次仅选表格中一项范围。使用有权访问该数据源的账号授权。
3. 交换授权码，在可信设备上复制 refresh token，勿误用短期 access token。把它和同一个客户端的 ID、密钥填入工作台对应工具的「连接」表单。不同服务分开授权。服务器会拒绝授权范围不一致的凭据。
4. 如果缺少刷新令牌，请检查离线访问、重新同意授权和项目发布状态。测试状态或已撤销的授权可能失效。详见 [Google OAuth 离线访问](https://developers.google.com/identity/protocols/oauth2/web-server#offline)。

## 3. 验证和更换

- **GSC**。连接共用一个只读授权，保存前通过 [Sites.list](https://developers.google.com/webmaster-tools/v1/sites/list) 核对全部已启用资源。未匹配时会提示站点，原连接保持不变。请确认权限，或将暂不用的站点 `gsc` 留空后重新部署。成功后等待云端按站点轮流读取。也可以进入「SEO 预警 → Google」手动刷新。
- **GKP**。填写广告客户 ID。通过经理账号访问时同时填写登录经理 ID。使用 Google Ads API v26 试查一次 `example` 的历史指标，验证会使用 API 配额。工作台只调用关键词查询。Google Ads 的 OAuth 权限较宽，请用具有合适访问级别的账号。生产账号的 API 访问级别由关联的 Google Cloud 项目管理，参见 [Google Ads 官方说明](https://developers.google.com/google-ads/api/docs/api-policy/developer-token)。
- **GA4**。选择已配置的站点，输入其数字属性 ID。验证读取近 90 天的当前主机及 www 主机记录。新站暂无数据时会暂缓关联。连接后，到其他站点的「流量渠道 → 手动关联当前站点的 GA4 属性」逐一设置。每个属性限一个站点。「解除本站关联」只清除本站的属性与相应查询缓存。更换共享 GA4 凭据会清空旧 GA4 查询缓存和各站关联，需要重新关联其他站点。
- **PageSpeed**。在「页面测速」中录入自己的 PageSpeed Insights API 密钥。验证会对本站首页执行一次移动端测速。
- **SerpApi**。在「搜索前十」中输入 API 密钥，验证只查余额。正式搜索会消耗服务商额度，提交前另需确认。
- **Bing**。在「SEO 预警 → Bing」输入自己的 Bing Webmaster Tools API Key。服务端只匹配账户中已验证、域名与配置一致的根站点。Google 与 Bing 分表保存。
- **IndexNow**。在 Bing 页面下载对应站点的公开验证文件，按页面提示放到自己官网根目录并验证。仅在开启后，工作台确认的发布、下架和恢复才会加入通知队列。验证文件和 Bing API 密钥分别管理，严禁将 API 密钥写入该文件。

连接校验失败时请先检查服务商权限和配额。断开连接会移除本实例保存的相应凭据，已保存的历史数据仍可能保留。需要彻底撤销时，还应在服务商端撤销令牌或重置 API 密钥。断开 Bing 不会停用 IndexNow，须单独操作。

## 4. 离线验证

在源码根目录安装依赖后运行 `npm run test:google`、`node dashboard/test-search.cjs`、`node gsc/test-bing.cjs` 和 `node gsc/test-indexnow.cjs`。测试有自己的模拟站点、假凭据、数据库和服务端响应，不代表你的真实 Google、微软或其他账号已获授权。
