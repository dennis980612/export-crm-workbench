# 外贸跟单台 · Export CRM 自托管指南

这一版面向**一个拥有者、一个独立 Cloudflare 账号下的一套实例**。请先用空库与虚构数据完成验收，再接入工作邮箱。所有指令在项目根目录执行，示例使用 PowerShell。macOS 和 Linux 可将 `$HOME/export-crm-private` 替换为自己的绝对路径。

## 1. 先离线演练

使用 Node.js 24 和 npm。前三条命令不访问 Cloudflare。

```sh
node deploy/setup.mjs check
node deploy/setup.mjs plan
node deploy/test.mjs
```

- `check` 在内存中把四个数据库各初始化两次，核对外键与阅读器文件摘要。
- `plan` 打印演示配置下的资源清单，不创建文件或云资源。
- `test.mjs` 用模拟 API 复核绑定、建库、备份密钥解封和同名拒绝。测试输出中的上传、建库均为模拟。实际账号的权限、配额和域名仍须上线验收。

## 2. 准备自己的配置

在私人设备上运行一次。目标目录必须尚不存在，且位于仓库外，父目录需要已存在。

```powershell
$private = "$HOME/export-crm-private"
node deploy/setup.mjs init $private
node deploy/setup.mjs plan $private
```

生成的 `config.json` 带有随机项目名。建议保留原名。新建的 `keys.json` 包含明文高敏感密钥，只应保存在受限权限的加密目录中。另存一份加密离线副本。不要上传到 Git、网盘共享目录、聊天或工单。同目录重复初始化会被拒绝。

用 Cloudflare 控制台找到账号 ID。在 Zero Trust 创建自托管 Access 应用，覆盖**工作台独立域名的全部路径**，仅允许拥有者的单一邮箱登录。按需开启一次性验证码，不添加 Bypass 规则。把应用的 Audience 标签和团队域名抄到仓库外的配置中。[Access 保护入口](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [验证 Access 签名](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)

| 配置项 | 填写方法 |
|---|---|
| project | 项目名前缀，决定 Worker、数据库、队列和桶名。安装后不能改 |
| accountId | 目标 Cloudflare 账号 ID，32 位十六进制 |
| host | 工作台的独立主机名，不带协议和路径，不得与业务官网共用主机名 |
| issuer | Access 团队完整 HTTPS 地址，末尾不带斜杠 |
| audience | 上述 Access 应用的 AUD，64 位十六进制 |
| owner | 与 Access 规则一致的唯一邮箱 |
| analytics、ai | 默认关闭。建议先完成基础验收，确认账号支持后再通过更新命令启用 |
| content | 首装时选择是否创建独立官网内容 Worker。希望后续直接发布的用户可设为 true 并保持 enabled 为空 |
| enabled | 初始保留空数组。官网接入完成后，按站点逐个授权，例如 `["orbit"]` |

**品牌设置**放在私有构建副本的 `core/brands.json` 中。保留三个内部槽位 `orbit`、`meadow`、`beacon`。前两项支持业务与网站，第三项仅管理网站内容和搜索。配置实际站名、域名、企业邮箱域名、卖方信息、文章与产品路径、站点地图路径和 GSC 资源名。未用站点保留虚构域名。不要把现有槽位直接换给无关企业，历史记录按槽位归属。更改后重新构建。私人配置和生成的 Worker 文件都不应回传公共仓库。

在公版预览的「系统设置 → 外观与品牌 → 站点接入」可导出上述文件。请只将其保留在私人的安装副本里。provider 为空时在接入邮箱时手动指定服务商。Google 首次授权步骤见 [搜索服务说明](gsc/SETUP.md)。新实例不会继承其他人的登录或授权。

## 3. 创建私有空桶和临时授权

先查看 `plan` 给出的桶名。自行在目标账号开通 R2 并创建名为「项目名-files」的**全新空桶**，使用默认管辖区。关闭 R2 开发域名，不绑定任何自定义域。核对账号的服务计划和费用。安装工具不会代购套餐。

1. 为该桶创建临时 S3 兼容凭证，限制为此桶的对象读写权限，部署工具会检查空桶并上传阅读器。[R2 凭证](https://developers.cloudflare.com/r2/api/tokens/) · [R2 JavaScript 客户端](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)
2. 创建仅限目标账号的短期 Cloudflare API Token。需要 Workers Scripts 编辑、D1 编辑、Queues 编辑和 R2 桶设置读取权限。启用 AI 时还需要账号允许相应绑定。无需授予脚本 DNS 修改、Access 策略编辑或计费权限。
3. 在信任的终端用密钥管理器将下表变量注入当前进程。不要在命令行参数、配置模板或历史记录中明文写入令牌。令牌和 S3 凭证均不写入 Worker。

| 环境变量 | 用途 |
|---|---|
| CLOUDFLARE_API_TOKEN | 创建资源、上传 Worker、配置触发器和读取桶的公开状态 |
| R2_ACCESS_KEY_ID | 仅首装需要，限定桶的 S3 Access Key ID |
| R2_SECRET_ACCESS_KEY | 仅首装需要，对应的 Secret Access Key |

安装依赖和构建时请先不要注入凭证，完成后再为安装进程临时提供。项目依赖包含浏览器测试与构建工具，S3 模块只在首装时动态加载。

```powershell
npm ci
npm install --no-save --package-lock=false @aws-sdk/client-s3@3
npm run build
node deploy/setup.mjs plan $private
```

## 4. 执行首次安装

从 `config.json` 复制完整项目名，替换下方的占位文字。确认目标账号和项目名后再执行。该命令将创建云资源，启用定时处理，可能消耗账号额度。

```powershell
node deploy/setup.mjs install $private "替换为实际项目名"
```

首装过程会检查 Worker 名称和私有桶状态。只创建新 Worker，并用创建时返回的不可变 ID 上传版本。已有同名 Worker、非空桶、公开桶或本地重复安装会停止。工具不接管其他实例，不会自动删除资源。部署后请结束临时会话，撤销首装凭证。

| 资源 | 初始化内容 |
|---|---|
| DB | core/cloud-schema.sql、gsc/schema.sql、gsc/bing.sql、business/schema.sql、development/schema.sql |
| CRM | crm/schema.sql |
| MAIL_DB | cloudmail/schema.sql、register/schema.sql |
| CMS | core/schema.sql、gsc/indexnow.sql |
| BACKUPS | 私有 R2 桶。按 reader/manifest.json 上传 reader/ 下的文件，保留并检查自定义元数据 sha256 |
| MAIL_ANALYSIS | 名为「项目名-mail-analysis」的队列，私有 Worker 同时作为生产者和消费者。单条消费，最多重试三次 |
| 定时触发器 | 私有 Worker 的 `* * * * *`。每分钟调度，任务内部按各自周期判断是否需要执行 |
| 身份与站点 | HOST、ISSUER、OWNER_AUD、OWNER、MAIL_QUEUE、BUCKET_NAME、ENABLED |
| 密钥 | 独立的 ARCHIVE_MASTER_V1、MAIL_MASTER_V1 和 GSC_MASTER_V1。另有一份独立 32 字节备份恢复密钥，由归档主密钥封存至 DB |

建库脚本只包含结构、内置配置和必要的初始化记录。不要再执行旧库升级脚本。参见 [D1 查询接口](https://developers.cloudflare.com/api/d1/methods/query/)、[Queues 配置](https://developers.cloudflare.com/queues/configuration/configure-queues/) 和 [定时触发器](https://developers.cloudflare.com/workers/configuration/cron-triggers/)。

## 5. 登录与验收

1. 确认 Access 已保护 host，再到私有 Worker 的「设置 → 域名和路由」中添加该主机名为自定义域。核对默认 workers.dev 入口和预览入口都已关闭。安装工具不会替你更改域名。
2. 用未登录的无痕窗口访问首页、`/api/state` 和 `/crm`。三处都应要求登录或拒绝访问。其他邮箱不得登录。若返回工作台数据，先撤下工作台域名并检查保护策略。
3. 使用配置的拥有者登录。新建虚构客户与询盘，切换品牌核对隔离，再试用报价、成本、PDF、附件和回收站。使用合成样例验证 OCR。
4. 在「云端备份」发起备份，等待四库依次完成。导出恢复密钥和恢复工具到私人设备，在断网环境验证测试备份能解密。数据库快照不包含 R2 附件原件，重要附件应另行备份。恢复密钥和归档分开保管。
5. 按需配置邮箱、Google、Bing 和其他服务。每项使用自己的新凭据。未核实收件人、发件人、内容与时间前，不启用发送计划。
6. 需要模型功能时，同时开启 `analytics` 和 `ai`，通过下节更新命令发布。绑定名称分别为 `ANALYTICS_SQL` 与 `AI`。前者是 [Analytics SQL](https://developers.cloudflare.com/workers/runtime-apis/bindings/analytics-sql/)，不要选成 Analytics Engine。若账号、API 或数据集不支持，请保持两项关闭，使用人工复核。缺少用量信息时模型调用会暂停。应用内阈值不保证整个账号零费用。
7. 查看队列消费、触发器运行日志及首次备份结果。确认备份和隔离后再录入正式资料。请保留整个私有目录，特别是 `complete.json` 安装凭据和资源映射。

## 6. 选接官网与更新

若首装时开启 content，另一个名为「项目名-content」的 Worker 只绑定 CMS。先在测试域使用自己网站的文章、产品路径和站点地图规则验证。核对原站透传、链接、草稿、预览、发布、下架 404 与恢复。不要把登录域、全站通配符、邮箱、管理路径或原站 404 模板交给内容 Worker。其他 CMS 的页面结构、渲染和路由需要单独适配。确认无误后，在 Cloudflare 控制台手动绑定必要的官网路由，再把对应槽位加入 enabled。IndexNow 需要另行在各自官网托管公开验证文件，不要将 Bing API 密钥设为验证文件。

以虚构主机 shop.example.org 为例，若 article 是 /articles/、product 是 /products/，可在测试区域将以下路径交给独立的官网内容 Worker。根据实际配置精确设置，不能给内容站添加产品路由。

~~~text
shop.example.org/articles
shop.example.org/articles/*
shop.example.org/products
shop.example.org/products/*
shop.example.org/sitemap.xml
~~~

原站需提供同源的 urlset，包含绝对 HTTPS 地址。直接导入文章要求能获取静态 HTML、正文、canonical 和 H1。产品还需 Product 结构化标记。站点地图索引、纯客户端渲染、特殊模板、第三方 CMS 可能需要适配。发布前核对栏目路径和测试网址，空白新页面需明确返回 404。在测试站先完成手动检查、预览、确认、恢复和站点地图验证。内容 Worker 对外公开时也应仅绑定 CMS 数据库。

已有实例更新前先备份。只需临时提供 Cloudflare API Token，使用原私有目录和项目名。

```powershell
npm run build
node deploy/setup.mjs plan $private
node deploy/setup.mjs update $private "替换为实际项目名"
```

更新只发布脚本和配置，核对原账号、Worker ID 与资源绑定。原有者邮箱和主密钥沿用云端版本，改动本地 owner 字段不会更换登录者。该命令不增加或移除官网 Worker，不迁移表结构、不替换 R2 资源、不改触发器。若有新数据库迁移或阅读器组件变化，请先核对版本说明，不能只替换脚本。域名和 Access 策略必须另行维护。

## 常见失败

- **首次安装中断**。多个服务之间没有全局事务。保留私有目录中的安装记录、各资源回执和原密钥。对照控制台核对已创建资源，必要时暂停 Cron 和队列消费者。没有 complete.json 时不可直接运行 update。不要删除安装记录强行重试。未录入数据时可另选全新目录、随机项目名和空桶重试。
- **登录后 403**。逐一核对 host、Access 团队来源、应用 AUD、拥有者邮箱及实际登录邮箱。不要为了排错关闭鉴权。
- **报价文件无法识别**。检查 BACKUPS 的桶名、reader/ 前缀和对象的 sha256 自定义元数据。只在控制台拖入同名文件可能缺少元数据。
- **邮件或官网更新长时间不动**。检查 Cron、MAIL_ANALYSIS 生产者和消费者，以及 MAIL_QUEUE 与实际队列名是否一致。核对第三方授权与站点设置。
- **备份失败**。核对各库绑定、R2 权限及原始主密钥。不要重新生成主密钥覆盖线上值。若仅升级脚本后异常，可先从 Cloudflare 回滚脚本版本，再单独核对数据库及授权状态。
