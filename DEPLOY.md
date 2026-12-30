# 外贸跟单台 · Cloudflare 自托管指南

简体中文 · [English](DEPLOY.en.md) · [功能与本机试用](README.md) · [Google、Bing 和其他搜索服务](gsc/SETUP.md)

目标是让一名拥有者在自己的 Cloudflare 账号内运行一套独立工作台。**本指南对应的公版通过了离线演练，尚未在全新 Cloudflare 账号上完成真实部署验收。** 先用虚构数据验证登录、品牌隔离与备份恢复，再接入业务邮箱。

| 你想做什么 | 从哪里开始 | 会发生什么 |
|---|---|---|
| 只试用 | 第 1 步 | 仅本机临时预览，不需要 Cloudflare 账号 |
| 第一次安装 | 第 2 至 6 步 | 本机生成密钥，由你开通 R2、配置 Access 并执行首装 |
| 连接邮箱、搜索、AI 或官网 | 第 7 步 | 按需授权，每个实例使用自己的账号 |
| 升级、回滚或恢复 | 第 8 至 9 步 | 使用原安装回执与密钥，保留原数据库 |

**费用边界**　安装工具不会购买套餐或自动开通付费服务。你需要自行启用 R2 并确认账单条件。实际使用会产生请求、存储、队列和第三方接口用量。R2 免费额度适用于标准存储。请先查看 [R2 计价](https://developers.cloudflare.com/r2/pricing/) 和 [Workers 计价](https://developers.cloudflare.com/workers/platform/pricing/)。

安装前可先看[功能图册](docs/tour.md)，了解各模块的操作界面。

## 1. 在本机看效果

使用 Node.js 24、npm 和现代浏览器，在包含 `package.json` 的项目根目录运行。首次安装依赖需要联网。请先在没有部署凭据的终端里完成构建。

~~~sh
node --version
npm ci
npm run build
npm run preview
~~~

看到启动提示后打开 [本机预览](http://127.0.0.1:4796/)。Windows 也可以双击 `本机预览.cmd`。试着在「客户管理 → 客户档案」查看联系人，在「经营汇总 → 订单管理」修改费用并核对毛利。按 Ctrl+C 停止。重新运行 `node preview.cjs --empty` 可查看空库。

预览只监听本机回环地址，使用模拟身份和临时数据库。停止后数据会清空。其他本机进程可能访问此端口，请保持端口仅本机可用。真实授权、发送、正式发布与定时任务在这里停用。不要填真实密钥、邮箱密码或客户数据。

以下三条命令不连接 Cloudflare。出现模拟“上传成功”只表示测试通过。

~~~sh
node deploy/setup.mjs check
node deploy/setup.mjs plan
node deploy/test.mjs
~~~

`check` 在内存中将四个数据库各初始化两次，检查外键和阅读器摘要。`plan` 展示模板资源清单。`test.mjs` 用模拟 API 检查同名拒绝、密钥解封和资源绑定。真实账号权限、DNS、服务可用性与费用需要另行核对。

## 2. 创建独立安装目录

以下示例使用 PowerShell 7.1 或更新版本。在私人设备上选择**仓库之外、父目录已存在、目标目录尚不存在**的路径，并限制为本人可读写。只在首次安装时运行 `init`。

~~~powershell
$privateDir = Join-Path $HOME 'export-crm-private'
node deploy/setup.mjs init $privateDir
node deploy/setup.mjs plan $privateDir
~~~

- `config.json` 用于填写实例信息。保留随机生成的 `project`，它决定 Worker、数据库、队列和桶的名称。
- `keys.json` 包含四份独立的 32 字节随机值。三份主密钥用于归档、邮件和 Google 授权，第四份用于恢复备份。**文件本身是明文**。保存在受保护的加密目录中，另存一份加密离线副本。不要上传 Git、共享盘或工单。
- 安装后，同一目录还会保存资源 ID 和 `complete.json`。换电脑更新时需要整份目录。请勿对已有实例重新生成密钥。

在 macOS 或 Linux 的 Bash 中可用 `privateDir="$HOME/export-crm-private"`，后续使用 `"$privateDir"` 引用目录。各平台运行相同的 Node 命令。

## 3. 准备工作台域名和 Access

1. 准备一个由目标 Cloudflare 账号管理的域名，预留未使用的工作台子域。确认它没有承载现有网站或邮件服务。
2. 在 Zero Trust 的 Access 应用中新增 **Self-hosted** 应用，覆盖该子域全部路径，尤其是 `/api/*`。添加 Allow 策略，只匹配拥有者的完整邮箱。不要配置 Bypass。可选择 [一次性验证码](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) 登录。
3. 从应用详情复制 Application Audience 标签，从团队设置读取团队域名。编辑私人目录中的 `config.json`。字段须与[配置模板](deploy/config.example.json)一致，不添加令牌字段。工作台会验证签名、来源、受众和邮箱。参见 [Access 保护 Worker](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) 和 [JWT 验证](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)。

| 字段 | 应填写的内容 |
|---|---|
| `project` | 保留随机项目名。自定义时用 5 至 36 位小写字母、数字和连字符，以字母开头，以字母或数字结尾。安装后保持不变 |
| `accountId` | 目标账号 ID，32 位十六进制字符。不要填区域 ID |
| `host` | 独立工作台主机名，例如 `desk.example.invalid`。替换为真实小写主机名，不带协议、端口和路径 |
| `issuer` | `https://<团队名>.cloudflareaccess.com`，替换团队名，结尾不带斜杠 |
| `audience` | 工作台 Access 应用的 AUD，64 位十六进制字符 |
| `owner` | 与 Allow 策略完全一致的唯一登录邮箱 |
| `analytics`、`ai` | 默认均为 `false`。启用 AI 须同时启用用量查询 |
| `content` | 默认 `false`。如计划后续发布官网内容，**首装时**设为 `true` 以创建独立内容 Worker。常规更新无法增删这个 Worker |
| `enabled` | 首装保留 `[]`。核对官网路由后，才按站点开放发布 |

### 业务品牌与官网

在私人构建副本中编辑 [core/brands.json](core/brands.json)，或在「系统设置 → 外观与品牌 → 站点接入」导出三站配置后替换该文件。真实配置和构建产物仅保留在私有副本。请勿提交至公开仓库。

| 固定编号 | 用途 |
|---|---|
| `orbit`、`meadow` | 两个独立业务品牌，支持客户、邮箱、订单、文章与产品 |
| `beacon` | 内容与搜索站，`product` 必须留空字符串 |

保留三个编号，未接入站点保持 `.invalid` 占位。已有数据时不要把旧编号改派给另一家企业。各站的 `host` 与 `emailDomains` 使用小写域名，不同站点间不能重叠或形成父子域。`provider` 可选 `tencent`、`aliyun`、`gmail`，空字符串表示添加邮箱时手选。文章和产品目录均以斜杠开头和结尾，彼此不得嵌套。`sitemap` 应指向同主机的独立站点地图路径。`gsc` 可留空。

修改站点归属需要重新构建和部署。工作台名称、Logo、卖方抬头、菜单和默认报价币种可在「外观与品牌」直接保存。隐藏菜单不会停止自动任务。

<details>
<summary>查看「站点接入」页面与导出 brands.json 按钮</summary>

![站点接入中的固定编号、网站和邮箱域名、GSC 资源名、文章及产品目录和站点地图](docs/screenshots/sites.png)

</details>

## 4. 准备私有空桶和安装凭据

先完成依赖安装和最终构建。S3 客户端只在首装时使用，不随 Worker 发布。

~~~powershell
npm ci
npm install --no-save --package-lock=false @aws-sdk/client-s3@3
npm run build
node deploy/setup.mjs plan $privateDir
~~~

检查输出的项目名、四个数据库、桶名、队列和是否创建官网 Worker。`plan` 不会验证账号 ID、AUD、权限或云端资源冲突，正式安装还会进行额外检查。

1. 在目标账号的 R2 控制台创建 `<project>-files` **全新空桶**，名称以演练输出为准。使用默认管辖区和标准存储，关闭公开开发域名，不关联自定义域名。不要手工预先上传文件。
2. 创建临时的 [R2 S3 凭据](https://developers.cloudflare.com/r2/api/tokens/)，仅授予此桶 Object Read & Write 权限。记录 Access Key ID 和 Secret Access Key。
3. 创建限于目标账号的短期 [Cloudflare API Token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)。需允许 Workers Scripts、D1、Queues 的读写与 R2 桶域名设置读取。脚本不需要 DNS 修改、Access 策略修改或计费管理权限。请勿使用全局 API Key。

| 环境变量 | 使用阶段 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | 首装和更新时操作 Cloudflare API |
| `R2_ACCESS_KEY_ID` | 首装时列出空桶并上传阅读器组件 |
| `R2_SECRET_ACCESS_KEY` | 与上面的 S3 访问标识配对，仅首装 |

## 5. 在自己的账号安装

下列命令**会写入云端**。核对 `config.json` 后，按提示手工输入完整项目名确认目标。可用密钥管理器注入环境变量，或在私人 PowerShell 终端使用下方掩码输入。结束后撤销临时凭据。

~~~powershell
$project = Read-Host '输入 config.json 中的 project'
try {
  $env:CLOUDFLARE_API_TOKEN = Read-Host 'Cloudflare API Token' -MaskInput
  $env:R2_ACCESS_KEY_ID = Read-Host 'R2 Access Key ID' -MaskInput
  $env:R2_SECRET_ACCESS_KEY = Read-Host 'R2 Secret Access Key' -MaskInput
  node deploy/setup.mjs install $privateDir $project
  if ($LASTEXITCODE -ne 0) { throw '安装中断，请先核对资源回执' }
} finally {
  Remove-Item Env:CLOUDFLARE_API_TOKEN,Env:R2_ACCESS_KEY_ID,Env:R2_SECRET_ACCESS_KEY -ErrorAction SilentlyContinue
}
~~~

Bash 用户可在密钥管理器已注入三个环境变量的临时会话中运行 `node deploy/setup.mjs install "$privateDir" "实际项目名"`。执行结束后关闭会话。不要把令牌放进参数或仓库。

安装会拒绝同名 Worker、重复首装、非空桶和带公开域名的桶。工具按新建 Worker 的独立 ID 发布，关闭默认 workers.dev 和预览地址。**不会自动配置 Access、工作台域名或官网路由。** 完成后请确认私人目录已生成 `complete.json`。

| 资源 | 自动初始化内容 |
|---|---|
| `DB` | core/cloud-schema.sql、gsc/schema.sql、gsc/bing.sql、business/schema.sql、development/schema.sql |
| `CRM` | crm/schema.sql |
| `MAIL_DB` | cloudmail/schema.sql、register/schema.sql |
| `CMS` | core/schema.sql、gsc/indexnow.sql |
| `BACKUPS` | 连接私有桶，按 reader/manifest.json 上传 reader/ 组件并核对 sha256 元数据与大小 |
| `MAIL_ANALYSIS` | 创建 `<project>-mail-analysis` 队列，私有 Worker 同时生产和消费，每批一条，最多三次重试 |
| Cron | `* * * * *` 每分钟调度一次，各业务有自己的执行周期 |
| 私有 Secrets | `OWNER`、`ARCHIVE_MASTER_V1`、`MAIL_MASTER_V1`、`GSC_MASTER_V1`。备份恢复密钥独立加密后存入 DB |

首装使用空业务库，桌面预览记录不会迁移。无需额外运行旧版升级 SQL。资源行为可查阅 [D1 查询](https://developers.cloudflare.com/api/d1/methods/query/)、[Queues](https://developers.cloudflare.com/queues/configuration/configure-queues/) 和 [Cron](https://developers.cloudflare.com/workers/configuration/cron-triggers/)。

## 6. 绑定域名并验收

1. 先确认 Access 策略已生效。进入主 Worker 的 Settings → Domains & Routes → Add → Custom Domain，添加 `host`。只绑定工作台独立子域。核对 workers.dev 和预览 URL 均关闭。[自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
2. 在未登录的隐私窗口分别访问 `/`、`/api/state` 和 `/crm`。都应要求登录或拒绝访问。若看到工作台数据，立即撤下工作台域名并检查 Access 的覆盖范围。用拥有者邮箱登录，确认其他邮箱无法进入。
3. 在第一个品牌创建虚构客户、询盘、报价和成本。切换到另一个品牌，确认记录没有出现，再切回核对金额。试上传一张无敏感信息的报价图，用示例文件测试 PDF 和 OCR。
4. 进入「系统设置 → 云端备份」，点「手动备份」。四个库会依次处理。核对四库最近完成时间，按第 9 步做一次离线恢复演练。新 Cron 设置最多可能需要约 15 分钟传播，可查看 [Cron 文档](https://developers.cloudflare.com/workers/configuration/cron-triggers/)。
5. 记录 Worker 版本与队列消费状态，妥善保留安装回执。完成验证后再录入正式业务资料。

## 7. 按需启用外部功能

- **邮件**　在已保护的工作台中添加业务邮箱，选择品牌、服务商和用途，再输入客户端授权码。先核对同步和线索复核。需要试发时只使用自己的测试收件地址。未核准发件邮箱、内容、名单和时间前保持开发计划关闭。
- **搜索**　按[搜索接入指南](gsc/SETUP.md)分别配置 Google、Bing、GA4、关键词规划、SERP 和 PageSpeed。IndexNow 使用独立的公开验证文件。禁止把 Bing API 密钥放进公开验证文件。
- **AI**　确认账号支持后将 `analytics` 和 `ai` 同时设为 `true`，走第 8 步更新。核对 `ANALYTICS_SQL` 和 `AI` 绑定，在「模型管理」检查用量。请选择 [Analytics SQL](https://developers.cloudflare.com/workers/runtime-apis/bindings/analytics-sql/)。绑定或用量不可用时保留人工复核。应用的 95% 保护线不能保证整个账号零费用。

### 官网内容 Worker

仅适用于首装选择 `content: true` 的实例。`<project>-content` 只绑定 CMS。使用 [Worker Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) 接入已有官网。先在单独测试站核对透传、站点地图、原稿、预览、发布、下架 404 和恢复。域名要有指向原站的代理 DNS 记录。

以虚构域名和默认目录为例，逐条添加下列路由。内容站跳过两个产品路由。

~~~text
shop.example.invalid/articles
shop.example.invalid/articles/*
shop.example.invalid/products
shop.example.invalid/products/*
shop.example.invalid/sitemap.xml
~~~

请用自己的主机和实际路径替换示例。不要将全站通配符、工作台登录域、邮件、管理路径或原站 404 模板交给内容 Worker。原站需要同主机 HTTPS 的 urlset 和可解析的静态正文、H1、canonical，产品还需要 Product 结构化数据。站点地图索引、纯客户端渲染及其他 CMS 可能需单独适配。

测试站验证通过后，再在自己的正式实例中逐站将 `enabled` 从 `[]` 改为例如 `["orbit"]` 并更新。清空 `enabled` 可关闭后续发布权限。已经上线的内容和官网路由仍然存在，恢复原站前应单独核对。

## 8. 更新已有实例

先在「云端备份」完成四库备份，记录当前 Worker 版本。将私有 `core/brands.json` 保留在新源码副本中。阅读本次版本说明，确认是否还需要数据库迁移或替换阅读组件。

~~~powershell
$privateDir = Join-Path $HOME 'export-crm-private'
npm ci
npm run build
node deploy/setup.mjs plan $privateDir
$project = Read-Host '输入原项目名'
try {
  $env:CLOUDFLARE_API_TOKEN = Read-Host 'Cloudflare API Token' -MaskInput
  node deploy/setup.mjs update $privateDir $project
  if ($LASTEXITCODE -ne 0) { throw '更新中断，请检查两个 Worker 的版本' }
} finally {
  Remove-Item Env:CLOUDFLARE_API_TOKEN -ErrorAction SilentlyContinue
}
~~~

更新仍会读取原 `keys.json` 和 `complete.json`，按原账号、Worker ID 与绑定核对目标，继承线上主密钥和拥有者邮箱。改动本地 `owner` 不会更换登录者。更新不会增删官网 Worker、迁移数据库、替换 R2 文件或修改队列与定时计划。发布后新版本会直接接收流量。两个 Worker 按顺序更新，失败时应分别核对版本。[Worker 版本接口](https://developers.cloudflare.com/api/workers/versions/methods/create/)

## 9. 恢复和排错

### 先验证能恢复

1. 在「云端备份 → 保存密钥和离线恢复」下载 `ExportCRMRestore.html`、`.tdkey` 以及四个数据库各自的 `.tdc`。密钥与备份分开保存。工具按库保留最近 30 份日备份、12 份月备份和 20 份手动备份。
2. 在私人设备断网打开恢复工具，选择一份 `.tdc` 和对应密钥，逐库生成 SQL。导出的 SQL 含业务数据，应按敏感文件保存。
3. 按 [D1 导入指南](https://developers.cloudflare.com/d1/best-practices/import-export-data/) 仅导入独立的全新空库。核对客户、订单、品牌归属、收款、停联名单和发送状态。恢复演练期间不连接实际发信和定时任务。恢复工具会取消开发计划的启用状态，其他队列和待发记录仍需人工核对。
4. 数据库快照不含 R2 附件原件、邮箱原件、Worker 密钥或官网仓库。分别备份这些资源并保留原密钥。切换到新库属于人工迁移，常规 `update` 会拒绝数据库 ID 变更。先验证独立环境，勿直接覆盖生产库。

### 遇到问题

| 现象 | 先检查 |
|---|---|
| 安装中途失败 | 跨服务操作无法统一回滚。保留 `install.json`、各资源回执及密钥。对照控制台盘点已创建资源，必要时暂停 Cron 和消费者。缺少 `complete.json` 不能用 update。勿删除安装记录强行重装 |
| 403 或反复登录 | 逐项核对 host、issuer、AUD、owner 与 Access 策略，不要关闭鉴权 |
| 找不到 S3 模块 | `npm ci` 会重建依赖。首装前在同一目录重新执行第 4 步的 S3 模块安装命令 |
| 阅读器摘要校验失败 | Windows 旧版检出可能把换行转成 CRLF。请在全新目录检出含 `.gitattributes` 的最新版，或重新下载最新版 ZIP 并解压，保持 `reader-assets/` 原始字节。不要跳过校验或改摘要迁就本地文件 |
| 阅读器不可用 | 检查 BACKUPS、reader/ 文件名与 sha256 自定义元数据。手动拖入同名文件可能缺少元数据 |
| 邮件或官网更新不动 | 核对 Cron、MAIL_ANALYSIS、MAIL_QUEUE、队列消费者以及第三方授权 |
| 备份解密失败 | 核对该实例原始主密钥和恢复密钥。不要生成新密钥覆盖旧值 |
| 升级后页面异常 | 先核对两个 Worker 的线上版本。必要时使用 [Worker 回滚](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)，再单独核对数据库、密钥、路由和队列 |
