# Export CRM · 外贸跟单台

[简体中文](README.md) · English　｜　[Product tour](docs/tour.en.md) · [Try locally](#local-preview) · [Deploy on Cloudflare](DEPLOY.en.md) · [Search integrations](gsc/SETUP.en.md)

**A self-hosted CRM for exporters.** Turn an email into an inquiry, prepare a quotation, track payments and calculate gross profit on each order. Run it in your own Cloudflare account. Core sales features need no AI subscription.

**Preview v1.0.1** · [AGPL-3.0-only](LICENSE) · Desktop and mobile browsers

The screenshots show an English demo with fictional records. The downloadable app currently runs in [Simplified Chinese](docs/tour.md).

[![The sales pipeline groups 11 inquiries from seven companies by stage, with next steps and due dates](docs/screenshots/en/board.png)](docs/tour.en.md#crm)

*One company, two inquiries. Sample Stationery has a confirmed order for 300 gift boxes and a separate quote for 150 totes.*

## From a buyer’s email to a partial payment

A buyer asks for **300 gift boxes**. You quote **USD 3 per box**. Link the email to the inquiry and check the PDF before sending it. After the buyer pays USD 300, the order still shows USD 600 outstanding.

| [Link an email to an inquiry](docs/tour.en.md#mail) | [Preview the quotation](docs/tour.en.md#quotes) |
| --- | --- |
| [![Email body, attachment and CRM actions](docs/screenshots/en/inbox.png)](docs/screenshots/en/inbox.png) | [![A4 quote with the buyer, quantity and USD 900 total](docs/screenshots/en/quote.png)](docs/screenshots/en/quote.png) |
| [Check the outstanding balance](docs/tour.en.md#finance) | [Review costs and gross profit](docs/tour.en.md#finance) |
| [![Order view showing payments and outstanding balance](docs/screenshots/en/orders.png)](docs/screenshots/en/orders.png) | [![Ledger separating procurement costs from shipping](docs/screenshots/en/finance.png)](docs/screenshots/en/finance.png) |

At the example exchange rate of CNY 7.20 per USD, sales are CNY 6,480. Subtract CNY 4,200 for goods and CNY 150 for freight to get **CNY 2,130 gross profit** and a **32.9% margin**. The order tracks the cash balance separately.

[Explore 38 screenshots, including prospecting, website publishing, search analytics and mobile screens →](docs/tour.en.md)

## Local preview

With Node.js 24 and npm installed, [download the source ZIP](https://github.com/dennis980612/export-crm-workbench/archive/refs/heads/main.zip), extract it and run these commands in the folder containing `package.json`. The first installation requires an internet connection. You can try the preview without a Cloudflare account.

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

## Explore by task

| Task | What you can do |
| --- | --- |
| [Plan your day](docs/tour.en.md#today) | See reminders, unreviewed email, monthly sales and search trends. |
| [Manage several inquiries per buyer](docs/tour.en.md#crm) | Group contacts by company, track independent opportunities, search records and restore deleted items. |
| [Update the CRM from email](docs/tour.en.md#mail) | Read and reply, save drafts, inspect attachments, review leads and link messages to inquiries. |
| [Prepare a quote](docs/tour.en.md#quotes) | Read PDFs, spreadsheets and scans, check supplier costs, compress images and export quotes or pro forma invoices in several currencies. |
| [Track payments and margins](docs/tour.en.md#finance) | Record receipts, expenses and exchange rates, then review profit per order. |
| [Organize prospects](docs/tour.en.md#outreach) | Map CSV columns, segment lists, review batches, schedule follow-ups and track editorial pitches. |
| [Manage content and search](docs/tour.en.md#web) | Edit products, articles, HTML, CSS and JSON-LD, review publication changes and compare Google and Bing. |
| [Manage your workspace](docs/tour.en.md#settings) | Set branding, menus, model usage, attachment retention and database backups. |
| [Work from a phone](docs/tour.en.md#mobile) | Read messages, schedule reminders and check order balances. |

## Customize an installation

[![Brand settings with a live preview of the logo, seller name, colors and quotation currency](docs/screenshots/en/branding.png)](docs/tour.en.md#settings)

Each installation has one owner, two business profiles (`orbit` and `meadow`) and one content site (`beacon`). These IDs keep records linked when display names change. The preview does not provide separate staff roles or a shared multi-tenant service.

1. Set the workspace name, logo, favicon, colors, seller details, default quote currency and five inquiry field labels. Renaming a field preserves its stored values. Keep copies of issued PDFs, as later exports use the current branding.
2. Reorder, rename or hide menu groups. Hiding a menu leaves services, data, schedules and permissions intact. Settings and global search remain available.
3. Export the site configuration, review it, and replace [core/brands.json](core/brands.json) in your private build. The default `.invalid` sites are placeholders. Rebuild and redeploy to change domains or providers. Never reassign an existing profile to an unrelated company.
4. Give each business its own email domains. Supported provider values are `tencent`, `aliyun`, `gmail` or an empty string for manual selection. The industry description helps classify inquiries. Connect each external service with your own credentials.
5. Business dates use Beijing time. Financial summaries use CNY. Automatic content discovery requires a same-host HTTPS sitemap and supported static detail pages. Other CMS platforms may require an adapter.

## Deployment and testing

Read the [deployment guide](DEPLOY.en.md) before creating resources. Keep installation secrets and recovery keys outside the repository. External services may charge for usage. These checks use local fixtures.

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
