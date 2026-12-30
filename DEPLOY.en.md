# Export CRM · Deploy to Cloudflare

[简体中文](DEPLOY.md) · English · [Features and local preview](README.en.md) · [Google, Bing and search integrations](gsc/SETUP.en.md)

This guide covers a single-owner instance in your own Cloudflare account. **The public release has passed offline setup tests. A live installation in a fresh Cloudflare account has not yet been verified.** Test login, brand isolation and recovery with fictional records before connecting business accounts. The screenshot uses an English demo. The app and installer messages currently use Simplified Chinese. [See the original setup screen](DEPLOY.md).

| Goal | Start here | What changes |
|---|---|---|
| Try the app | Step 1 | Temporary local preview, no Cloudflare account needed |
| Install a new instance | Steps 2–6 | You prepare Access and R2, then run the installer to create cloud resources |
| Add email, search, AI or publishing | Step 7 | Each instance uses its own credentials and services |
| Update, roll back or restore | Steps 8–9 | Use the original installation receipts and keys |

**Costs** · The installer does not purchase plans or activate paid services for you. You must enable R2 yourself and review billing terms. Requests, storage, queues and external providers can incur charges. R2's free allowance applies to Standard storage. Review [R2 pricing](https://developers.cloudflare.com/r2/pricing/) and [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/).

See the [product tour](docs/tour.en.md) to explore the interface before installing.

## 1. Run a local preview

Use Node.js 24, npm and a modern browser. Run all commands in the project root containing `package.json`. The initial dependency installation requires internet access. Install and build before supplying deployment credentials.

~~~sh
node --version
npm ci
npm run build
npm run preview
~~~

Open [the local preview](http://127.0.0.1:4796/) after the startup message. Windows users can also run `本机预览.cmd`. Try opening a contact under 客户管理 → 客户档案 and changing an expense under 经营汇总 → 订单管理. Press Ctrl+C to stop. To start with empty databases after building, run `node preview.cjs --empty`.

The preview uses a simulated identity and temporary databases. Changes disappear when the process stops. Keep the port on the loopback interface. Other local processes may be able to reach it. Live authorization, sending, publishing and scheduled jobs are disabled. Use fictional data only.

Run the following checks offline. Messages about successful uploads in the test refer to a simulation.

~~~sh
node deploy/setup.mjs check
node deploy/setup.mjs plan
node deploy/test.mjs
~~~

`check` initializes four in-memory databases twice, checks foreign keys and verifies the reader file hashes. `plan` prints a resource list using the template. `test.mjs` simulates API calls to check name collisions, key recovery and bindings. None verifies your actual account permissions, DNS, service availability or costs.

## 2. Create a private installation directory

The examples use PowerShell 7.1 or later. On a trusted computer, choose a **new directory outside the repository** with an existing parent directory. Restrict permissions to your user. Run `init` once per new installation.

~~~powershell
$privateDir = Join-Path $HOME 'export-crm-private'
node deploy/setup.mjs init $privateDir
node deploy/setup.mjs plan $privateDir
~~~

- `config.json` contains instance settings. Keep the generated random `project` name. It determines the names of the Workers, databases, queue and bucket.
- `keys.json` contains four independent 32-byte random values. Three master keys protect archives, mail and Google credentials. A separate recovery key protects database backups. **This file contains plaintext keys.** Use an encrypted directory and keep a separate encrypted offline copy. Keep it out of Git, shared drives and support requests.
- After installation the directory also holds resource IDs and `complete.json`. Preserve the whole directory for upgrades from another computer. Never regenerate keys for an existing instance.

On macOS or Linux with Bash, set `privateDir="$HOME/export-crm-private"` and refer to the folder as `"$privateDir"`. The Node commands are the same.

## 3. Set up a hostname and Cloudflare Access

1. Choose an unused subdomain in a zone managed by the destination Cloudflare account. Verify that no website or email service uses that hostname.
2. In Zero Trust, create a **Self-hosted** Access application covering every path on the workspace hostname, including `/api/*`. Add an Allow policy limited to the owner's exact email. Avoid Bypass rules. You can enable [one-time PIN login](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).
3. Copy the Application Audience tag and find the team domain in your team settings. Edit `config.json` in your private directory. Keep the exact fields in [the template](deploy/config.example.json) and leave API tokens out. The Worker checks the signature, issuer, audience and email. See [Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) and [JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

| Field | Value |
|---|---|
| `project` | Keep the generated name. A custom name must contain 5–36 lowercase letters, digits or hyphens, start with a letter and end with a letter or digit. Keep it unchanged after install |
| `accountId` | Target account ID, 32 hex characters. The zone ID is a different value |
| `host` | A dedicated workspace hostname. Replace `desk.example.invalid` with a lowercase hostname without protocol, port or path |
| `issuer` | `https://<team-name>.cloudflareaccess.com` with your team name and no trailing slash |
| `audience` | The Access application's AUD, 64 hex characters |
| `owner` | The single email allowed by the Access policy |
| `analytics` and `ai` | Both default to `false`. AI requires usage reporting |
| `content` | Defaults to `false`. If you plan to publish website content, set this to `true` **at first install** to create the additional Worker. Regular updates cannot add or remove it |
| `enabled` | Keep `[]` for the first installation. Enable publishing one site at a time after you verify routes |

### Business brands and websites

Edit [core/brands.json](core/brands.json) in a private build copy. Alternatively, use 系统设置 → 外观与品牌 → 站点接入 to export the three-site configuration, then replace that file. Keep actual configurations and generated Worker bundles out of the public repository.

| Stable ID | Purpose |
|---|---|
| `orbit` and `meadow` | Two separate business brands with CRM, email, orders, articles and products |
| `beacon` | Content and search only. Set `product` to an empty string |

Retain all three IDs and leave unused sites on `.invalid` hosts. Never reassign an ID with existing records to an unrelated company. Use lowercase hostnames for `host` and `emailDomains`. Different sites cannot claim overlapping domains or parent and child domains. The optional `provider` is `tencent`, `aliyun`, `gmail` or an empty string for manual selection. Article and product paths must begin and end with a slash and cannot contain each other. Use a separate same-host path for `sitemap`. Leave `gsc` empty to skip that site.

Site ownership changes require a new build and deployment. You can save the workspace name, logo, seller information, menus and quote currency directly under 外观与品牌. Hiding a menu leaves scheduled work active.

<details>
<summary>See the Site setup screen and the button to export brands.json</summary>

![Site setup with the brand ID, host, email domain, provider, Search Console property, content paths and sitemap](docs/screenshots/en/sites.png)

</details>

## 4. Prepare a private bucket and temporary credentials

Finish installing dependencies and building before injecting credentials. The S3 client runs only on the installation machine.

~~~powershell
npm ci
npm install --no-save --package-lock=false @aws-sdk/client-s3@3
npm run build
node deploy/setup.mjs plan $privateDir
~~~

Check the project name, four databases, bucket, queue and optional content Worker. The dry run omits live permission, resource collision, account ID and AUD checks. The installer performs additional checks.

1. In R2, create a **new empty bucket** named `<project>-files` as shown by the plan. Use the default jurisdiction and Standard storage. Disable the public development domain and attach no custom domains. Leave the bucket empty.
2. Create temporary [R2 S3 credentials](https://developers.cloudflare.com/r2/api/tokens/) with Object Read & Write access scoped to that bucket. Save the Access Key ID and Secret Access Key privately.
3. Create a short-lived [Cloudflare API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) limited to the target account. Allow read/write access for Workers Scripts, D1 and Queues, plus read access to R2 bucket domain settings. DNS changes, Access policy edits and billing administration are manual. Avoid the global API key.

| Environment variable | Required for |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare API access for initial install and updates |
| `R2_ACCESS_KEY_ID` | Initial installation only, to check the empty bucket and upload reader files |
| `R2_SECRET_ACCESS_KEY` | The matching S3 secret, initial installation only |

## 5. Install in your Cloudflare account

These commands **write to Cloudflare**. Check `config.json` and type the exact project name when prompted. Inject the three variables through a secret manager or use masked prompts in a private PowerShell terminal. Revoke temporary credentials after use.

~~~powershell
$project = Read-Host 'Enter project from config.json'
try {
  $env:CLOUDFLARE_API_TOKEN = Read-Host 'Cloudflare API Token' -MaskInput
  $env:R2_ACCESS_KEY_ID = Read-Host 'R2 Access Key ID' -MaskInput
  $env:R2_SECRET_ACCESS_KEY = Read-Host 'R2 Secret Access Key' -MaskInput
  node deploy/setup.mjs install $privateDir $project
  if ($LASTEXITCODE -ne 0) { throw 'Installation stopped. Check the resource receipts.' }
} finally {
  Remove-Item Env:CLOUDFLARE_API_TOKEN,Env:R2_ACCESS_KEY_ID,Env:R2_SECRET_ACCESS_KEY -ErrorAction SilentlyContinue
}
~~~

In Bash, use a temporary session with all three environment variables supplied by your secret manager. Run `node deploy/setup.mjs install "$privateDir" "your-project-name"` and close the session. Keep secrets out of command arguments and the repository.

The installer stops on a matching Worker name, an existing installation receipt, a nonempty bucket or a bucket with public domain access. It deploys by the immutable IDs of the newly created Workers and disables workers.dev and preview URLs. **Access, custom hostnames and website routes are manual steps.** Look for `complete.json` in your private directory on success.

| Resource | What the installer sets up |
|---|---|
| `DB` | core/cloud-schema.sql, gsc/schema.sql, gsc/bing.sql, business/schema.sql, development/schema.sql |
| `CRM` | crm/schema.sql |
| `MAIL_DB` | cloudmail/schema.sql, register/schema.sql |
| `CMS` | core/schema.sql, gsc/indexnow.sql |
| `BACKUPS` | Binds the private bucket. Uploads reader/ assets from reader/manifest.json and checks sha256 metadata and size |
| `MAIL_ANALYSIS` | Creates `<project>-mail-analysis`. The private Worker produces and consumes jobs, one message per batch with up to three retries |
| Cron | `* * * * *` dispatches once per minute. Individual jobs apply their own schedules |
| Worker secrets | `OWNER`, `ARCHIVE_MASTER_V1`, `MAIL_MASTER_V1` and `GSC_MASTER_V1`. A separate recovery key is stored encrypted in DB |

A new instance starts without sample business data. Skip legacy database upgrade scripts. See [D1 queries](https://developers.cloudflare.com/api/d1/methods/query/), [Queues](https://developers.cloudflare.com/queues/configuration/configure-queues/) and [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

## 6. Connect the domain and verify the instance

1. Verify that the Access policy is in place. On the private Worker, open Settings → Domains & Routes → Add → Custom Domain and enter `host`. Use the dedicated workspace hostname. Check that workers.dev and preview URLs remain disabled. See [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).
2. In a signed-out private window, try `/`, `/api/state` and `/crm`. Each must prompt for login or deny access. If any returns workspace data, remove the workspace domain immediately and review Access coverage. Sign in with the owner address and confirm a different email cannot enter.
3. Create a fictional customer, inquiry, quotation and cost in the first brand. Switch to the second brand, check that those records are absent, then switch back and check the amounts. Try a sample quote image, PDF and OCR.
4. In 系统设置 → 云端备份, select 手动备份. The four databases are processed in sequence. Check each completion time and rehearse recovery using Step 9. New [Cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) can take up to 15 minutes to propagate.
5. Record the deployed versions and check queue consumption. Keep the installation receipts. Start entering real data only after these checks pass.

## 7. Connect optional services

- **Email.** Add a business mailbox from the protected workspace. Choose the correct brand, provider and purpose, then enter a client-specific authorization code. Check synchronization and lead review first. Limit any test sends to an inbox you control. Leave campaigns disabled until you verify the sender, audience, text and timing.
- **Search.** Follow [the search setup guide](gsc/SETUP.en.md) for Google, Bing, GA4, Keyword Planner, SERP and PageSpeed. IndexNow needs a separate public proof file. Never publish the Bing API key in that file.
- **AI.** Check account availability, set both `analytics` and `ai` to `true` and update using Step 8. Verify the `ANALYTICS_SQL` and `AI` bindings and inspect usage in 模型管理. Choose [Analytics SQL](https://developers.cloudflare.com/workers/runtime-apis/bindings/analytics-sql/). Keep manual review available if a binding or usage report fails. The app's 95% threshold cannot guarantee zero charges across an entire account.

### Optional content Worker

If you enabled `content` during installation, `<project>-content` has only the CMS binding. Use [Worker Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) on a site with a proxied DNS record pointing to the existing origin. First use a separate staging site to check pass-through, sitemap, original content, drafts, preview, publishing, a genuine 404 after unpublishing and restoration.

For the default section paths, replace this fictional host and adjust each route. Omit the two product routes for the content-only site.

~~~text
shop.example.invalid/articles
shop.example.invalid/articles/*
shop.example.invalid/products
shop.example.invalid/products/*
shop.example.invalid/sitemap.xml
~~~

Keep the workspace domain, mail, admin paths and original 404 template outside these routes. Avoid a whole-site wildcard. The origin must serve a same-host HTTPS urlset, parseable static article text, H1 and canonical tags. Products also need Product structured data. Sitemap indexes, client-only rendering and third-party CMS templates may require adaptation.

After staging checks, enable publishing one site at a time, for example by changing `enabled` from `[]` to `["orbit"]` and updating the instance. Returning it to `[]` prevents further publication. Existing live content and route bindings require separate review.

## 8. Update an existing instance

Back up all four databases and record current Worker versions. Preserve your private `core/brands.json` in the new build copy. Review the release notes for database migrations and reader asset changes.

~~~powershell
$privateDir = Join-Path $HOME 'export-crm-private'
npm ci
npm run build
node deploy/setup.mjs plan $privateDir
$project = Read-Host 'Enter the original project name'
try {
  $env:CLOUDFLARE_API_TOKEN = Read-Host 'Cloudflare API Token' -MaskInput
  node deploy/setup.mjs update $privateDir $project
  if ($LASTEXITCODE -ne 0) { throw 'Update stopped. Check each Worker version.' }
} finally {
  Remove-Item Env:CLOUDFLARE_API_TOKEN -ErrorAction SilentlyContinue
}
~~~

Updates still read the original `keys.json` and `complete.json`. They check the account, Worker IDs and bindings, then inherit deployed master keys and the owner email. Editing the local `owner` field does not transfer access. Updates cannot add or remove the content Worker, migrate databases, replace R2 objects or change queues and schedules. A successful version upload sends traffic directly to that version. Workers update sequentially, so check each one if an update stops. See [Create Worker Version](https://developers.cloudflare.com/api/workers/versions/methods/create/).

## 9. Recovery and troubleshooting

### Rehearse recovery

1. In 云端备份 → 保存密钥和离线恢复, download `ExportCRMRestore.html`, the `.tdkey` and a `.tdc` for each of the four databases. Store keys separately from backups. Retention per database is 30 daily, 12 monthly and 20 manual backups.
2. On a trusted computer, open the recovery tool offline. Select one `.tdc` and its matching recovery key. Repeat for each database. Protect the exported SQL as sensitive business data.
3. Use the [D1 import guide](https://developers.cloudflare.com/d1/best-practices/import-export-data/) with separate, newly created empty databases. Verify customer and order counts, brand ownership, receipts, suppression lists and queued sends. Keep delivery and scheduled jobs disabled during the rehearsal. The tool removes campaign approval. Review other queues and pending messages manually.
4. Database snapshots exclude original R2 attachments, mailbox originals, Worker secrets and website repositories. Back them up separately and keep the master keys. Rebinding a new database is a manual migration. The normal updater stops if database IDs change. Validate an isolated environment before switching production traffic.

### Common failures

| Symptom | First check |
|---|---|
| Installation stopped halfway | There is no transaction across services. Keep `install.json`, resource receipts and keys. Compare them against the dashboard and pause Cron and consumers if needed. Without `complete.json` you cannot run update. Never delete the receipt to force a reinstall |
| 403 or repeated login | Check host, issuer, AUD, owner and the Access policy. Keep authentication enabled |
| Missing S3 module | `npm ci` recreates dependencies. Repeat the Step 4 S3 client installation in the same directory |
| Reader hash mismatch | Older Windows checkouts may have converted LF to CRLF. Use a fresh checkout containing the current `.gitattributes` or extract a new release ZIP in a clean directory. Preserve the original bytes in `reader-assets/`. Never skip validation or change hashes to fit altered files |
| Reader unavailable | Check BACKUPS, reader/ object names and sha256 metadata. Manual drag-and-drop uploads may omit metadata |
| Mail or website checks stalled | Inspect Cron, MAIL_ANALYSIS, MAIL_QUEUE, queue consumer settings and provider authorization |
| Backup decryption failed | Match the original master and recovery keys to the instance. Never replace them with newly generated keys |
| Pages fail after an upgrade | Check both deployed versions. If needed, use [Worker rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) and separately check databases, secrets, routes and queues |
