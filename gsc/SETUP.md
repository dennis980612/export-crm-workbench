# 外贸跟单台 · Export CRM 搜索数据接入

简体中文 · [English](SETUP.en.md) · [返回项目首页](../README.md) · [部署指南](../DEPLOY.md)

搜索服务按需接入，跳过本指南仍可使用 CRM。**只有在已部署且受 Cloudflare Access 保护的 HTTPS 工作台中才输入真实凭据。** 本机预览禁用外部授权。不要把密钥、令牌、授权截图、私有配置或备份提交到仓库或公开工单。

## 1. 配置站点

1. 在私有构建副本中编辑 [core/brands.json](../core/brands.json)。也可以在「系统设置 → 外观与品牌 → 站点接入」导出配置，放到同一路径。保留 `orbit`、`meadow`、`beacon` 三个内部 ID。历史数据按 ID 归属，避免将旧 ID 分配给其他企业。
2. 为每个站点填写 `name`、`host` 和内容路径。`host` 只填官网的小写主机名，例如 `shop.example.org`，省略协议、端口和路径。未用站点保留以 `.invalid` 结尾的演示域名。
3. 按下表填写 `gsc`。更改站点配置后，按[部署指南](../DEPLOY.md)重新构建并部署。单独保存外观设置不会改变数据源域名。

| Search Console 资源 | `gsc` 示例 | 核对事项 |
|---|---|---|
| 域名资源 | `sc-domain:shop.example.org` | 冒号后的域名须与 `host` 完全一致。该资源涵盖子域，避免与其他站点范围重叠。 |
| URL 前缀 | `https://shop.example.org/` | 主机须为 `host` 或其 `www.` 形式。协议、路径、末尾斜线须与已验证的资源一致。 |
| 暂不启用 | `""` | 仅跳过该站 GSC，其他服务可单独配置。 |

部署工具的 `init` 步骤会在仓库外的 `keys.json` 生成独立主密钥，首装会绑定到 Worker。Google OAuth 使用 `GSC_MASTER_V1`，Bing、SerpApi 和 PageSpeed 使用 `ARCHIVE_MASTER_V1`。请加密离线备份，直接替换已有主密钥可能导致无法解密旧连接。下方表单只填服务商凭据。

## 2. 准备 Google 授权

在自己的 Google Cloud 项目中启用所需 API，配置 OAuth 同意屏幕和受众，创建 Web 应用类型的 OAuth 客户端。每个服务单独授权，服务器只接受该服务对应的单一权限范围。

| 「关键词与 SERP」入口 | API | 唯一授权范围 |
|---|---|---|
| 搜索词 / 热门页 | Search Console API | `https://www.googleapis.com/auth/webmasters.readonly` |
| 历史指标 / 相关词 | Google Ads API | `https://www.googleapis.com/auth/adwords` |
| 流量渠道 | Google Analytics Data API | `https://www.googleapis.com/auth/analytics.readonly` |

已有对应客户端和刷新令牌时可以直接使用。也可以通过 [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/) 获取。

1. 在自己的 Web OAuth 客户端中添加授权重定向 URI `https://developers.google.com/oauthplayground`。
2. 打开 Playground 设置，选择使用自己的 OAuth 客户端凭据和离线访问。每次只选择表格中的一个范围，用有权访问该数据源的账号授权。
3. 交换授权码，复制 **refresh token（刷新令牌）**。在工作台选择对应工具，展开「连接」表单，填写同一客户端的 ID、客户端密钥和刷新令牌。短期 access token 无法用于持续同步。
4. 若缺少刷新令牌或授权失效，请检查离线访问、是否需要重新同意授权，以及项目发布状态。详见 [Google OAuth 离线访问](https://developers.google.com/identity/protocols/oauth2/web-server#offline)。

## 3. 验证并启用

<details>
<summary>查看 Google Search Console 与 Bing 的授权位置</summary>

只在已启用 Access 的自有实例输入凭据。下图未填写任何真实信息。

![网站管理下的关键词与 SERP 页面，展开连接 GSC 授权](../docs/screenshots/search-setup.png)

![SEO 预警中 Bing 的 API 密钥入口](../dashboard/guide-images/bing.png)

</details>

- **Google Search Console（GSC）**。多个站点共用一个只读授权。保存前通过 [Sites.list](https://developers.google.com/webmaster-tools/v1/sites/list) 检查所有启用的资源。若有缺失，核对权限，或清空暂不用站点的 `gsc` 后重新部署。验证失败会保留原连接。成功后等待云端依次同步，或到「SEO 预警 → Google → 立即同步」手动刷新。
- **Google 关键词规划师（GKP）**。填写广告客户 ID。通过经理账号访问时还要填写登录经理 ID。工作台使用 Google Ads API v26 试查一次 `example` 的历史指标，会消耗 API 配额。工作台只查询关键词，Google 的 `adwords` 授权本身范围较宽，请选择权限合适的账号。生产账号访问级别由关联的 Google Cloud 项目管理，参见 [Google Ads 官方说明](https://developers.google.com/google-ads/api/docs/api-policy/developer-token)。
- **Google Analytics 4（GA4）**。选择已配置的站点，输入数字属性 ID。系统会检查近 90 天内该主机及其 `www.` 形式的访问记录。没有记录时暂缓关联。其他站点请逐一在「流量渠道 → 手动关联当前站点的 GA4 属性」设置。每个属性只可用于一个站点。「解除本站关联」只移除本站关联和对应查询缓存。**重新保存共享 GA4 凭据会清除所有站点的旧 GA4 查询缓存，仅保留本次提交的站点关联。** 其他站点须重新关联。
- **PageSpeed**。到「页面测速」填写 PageSpeed Insights API 密钥。验证会对本站首页进行一次移动端测速。
- **SerpApi**。在「搜索前十」填写 API 密钥，验证只查余额。正式搜索另需确认并消耗账户额度。
- **Bing**。在「SEO 预警 → Bing」填写自己的 Bing Webmaster Tools API Key。至少一个已验证的根站点须与配置中的主机名或其 `www.` 形式匹配。未匹配的站点仅保留历史数据。Google 与 Bing 分表保存。
- **IndexNow**。在 Bing 页面下载本站公开验证文件，放到官网根目录，让显示的 HTTPS 地址直接返回文件内容，然后点击「核对网址并启用」。启用后，工作台确认的发布、下架和恢复才会加入通知队列。验证文件只含本站公开令牌，严禁将 Bing API 密钥写入文件。

断开共享连接会移除本实例保存的相应凭据，历史报表可能仍会保留。彻底撤销授权还需在服务商端撤销令牌或重置 API 密钥。断开 Bing 不会停用 IndexNow，须单独操作。

## 4. 离线验证

安装项目依赖后，在源码根目录运行以下命令。测试使用模拟站点和凭据、临时数据库及模拟服务返回值，无法验证真实账号的权限和额度。

~~~sh
npm run test:google
node dashboard/test-search.cjs
node gsc/test-bing.cjs
node gsc/test-indexnow.cjs
~~~
