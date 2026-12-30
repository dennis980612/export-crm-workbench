# Export CRM · 外贸跟单台

[简体中文](README.md) · English

Export CRM is a self-hosted CRM for exporters. Track a buyer's first inquiry through quotations, samples, orders and payment, and calculate gross profit for each order. Multiple contacts at one company can work on the same inquiry while separate purchase requests keep their own timelines.

The application runs in your own Cloudflare account. Core CRM workflows work without a desktop agent or an AI subscription. Website publishing, search analytics and AI integrations are optional.

**Preview 1.0.1** · [AGPL-3.0-only](LICENSE) · [Cloudflare deployment guide, Chinese](DEPLOY.md) · [Google and Bing setup, Chinese](gsc/SETUP.md) · [Site configuration](core/brands.json)

## Local preview

Use Node.js 24 and npm in the project root. The first installation requires an internet connection.

~~~sh
npm ci
npm run build
npm run preview
~~~

Open [the local preview](http://127.0.0.1:4796/). On Windows, you can also run `本机预览.cmd`. Start with customer profiles under 客户管理 → 客户档案, open a quote, then change an order expense and check the margin. To try a different logo or seller name, go to 系统设置 → 外观与品牌. The current interface is in Simplified Chinese.

Press Ctrl+C to stop the server. To start with empty databases after building, run the following command.

~~~sh
node preview.cjs --empty
~~~

The preview uses Miniflare, a simulated identity and temporary data. It listens on the loopback address. Other local processes may be able to access it. Keep the port off the public internet and local network. Use fictional records only. Never enter real credentials or upload company backups.

You can try customer records, quotes, costs, attachments and settings. External service connections, email delivery, production publishing and scheduled jobs are disabled in the preview. Data is discarded when the server stops. A deployed instance starts with empty business databases and uses the operator's own Cloudflare Access policy.

## Features

| Area | What you can do |
| --- | --- |
| Dashboard | View separate site metrics, tasks, business reminders, website changes and search trends. |
| Orders and finance | Track payments, outstanding balances, expenses, manual exchange rates, gross profit and margins. |
| CRM | Group contacts by company, manage independent inquiries, set reminders, review leads and restore deleted records. |
| Quotations | Manage prices, supplier costs and currencies, compress images, read PDFs and spreadsheets, run OCR, and export quotes or pro forma invoices. |
| Email | Manage inquiry, prospecting and editorial accounts, drafts, attachments, order links and unanswered conversations. |
| Prospecting | Map CSV columns, group prospects, review campaigns and schedule batches and follow-ups for unanswered messages. |
| Website content | Review changes, edit HTML, CSS, SEO and JSON-LD, preview publishing, and unpublish or restore content. |
| Search | Compare Google and Bing separately and connect GA4, Keyword Planner, SERP data, PageSpeed and IndexNow. |
| Administration | Manage optional AI models and usage limits, file storage, database backups, the handbook and release history. |

## Customize an installation

Each installation has one owner, two business profiles (`orbit` and `meadow`) and one content site (`beacon`). These IDs keep records linked when display names change. The preview does not provide separate staff roles or a shared multi-tenant service.

1. Set the workspace name, logo, favicon, colors, seller details, default quote currency and five inquiry field labels. Renaming a field preserves its stored values. Keep copies of issued PDFs, as later exports use the current branding.
2. Reorder, rename or hide menu groups. Hiding a menu leaves services, data, schedules and permissions intact. Settings and global search remain available.
3. Export the site configuration, review it, and replace `core/brands.json` in your private build. The default `.invalid` sites are placeholders. Rebuild and redeploy to change domains or providers. Never reassign an existing profile to an unrelated company.
4. Give each business its own email domains. Supported provider values are `tencent`, `aliyun`, `gmail` or an empty string for manual selection. The industry description helps classify inquiries. Connect each external service with your own credentials.
5. Business dates use Beijing time. Financial summaries use CNY. Automatic content discovery requires a same-host HTTPS sitemap and supported static detail pages. Other CMS platforms may require an adapter.

## Deployment and testing

Read the [deployment guide](DEPLOY.md) before creating resources. Keep installation secrets and recovery keys outside the repository. External services may charge for usage. These checks use local fixtures.

~~~sh
node deploy/setup.mjs check
node deploy/setup.mjs plan
npm test
npm run test:setup
npm run test:crm
npm run test:settings
~~~

Browser tests require Chromium. Run `npx playwright install chromium` or set `BROWSER_PATH` and `CHROME_BIN` to your browser executable. Backup compatibility tests require Python 3 with SQLite serialization support. See [package.json](package.json) for the other test commands. Use the example site configuration for regression tests.

## Protect your data

Keep private builds, exported settings, backups, secrets, tokens and production screenshots out of the public repository. Use sample settings and empty database schemas for public contributions.

## License

Unless otherwise noted, the original code in this project is licensed under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). You may use it commercially, modify it, redistribute it and charge for deployment, hosting or support under the applicable license terms.

- If you modify the program and users interact with your version remotely over a network, prominently offer all such users access to the corresponding source of that version at no charge. See section 13.
- When distributing copies, preserve applicable copyright and license notices, identify changes and provide corresponding source as required by sections 4–6. Keep customer records, live credentials and backups out of source packages.
- Contact the maintainers to discuss alternative terms. This summary is for convenience. The [full license](LICENSE) governs.

Third-party components retain their respective licenses. See [third-party notices](core/licenses.txt), [Tabler Icons](navigation/TABLER-LICENSE.txt), [jose](jose-LICENSE.md), [parse5](presentation/parse5.mjs) and [the PDF and OCR components](reader-assets/).
