# Export CRM · Search service setup

[简体中文](SETUP.md) · English · [Back to README](../README.en.md) · [Deployment guide](../DEPLOY.en.md)

Search services are optional. You can use the CRM without connecting any of them. **Enter real credentials only in your deployed HTTPS workspace behind Cloudflare Access.** The local preview disables external authorization. Keep keys, tokens, authorization screenshots, private configuration and backups out of the repository and public issues.

## 1. Configure your sites

1. Edit [core/brands.json](../core/brands.json) in your private build copy. You can also export it from System settings → Appearance and branding → Site setup (系统设置 → 外观与品牌 → 站点接入) and save it at the same path. Keep the internal IDs `orbit`, `meadow` and `beacon`. Each ID owns its historical data, so avoid reassigning it to an unrelated business.
2. Set each site's `name`, `host` and content paths. Use the public website's lowercase hostname, such as `shop.example.org`, without the scheme, port or path. Leave unused sites on their sample domains ending in `.invalid`.
3. Set `gsc` as shown below. After changing site configuration, rebuild and deploy following the [deployment guide](../DEPLOY.en.md). Saving appearance settings alone does not change the host used for data collection.

| Search Console property | Example `gsc` value | What to check |
|---|---|---|
| Domain | `sc-domain:shop.example.org` | The domain after the colon must match `host` exactly. This property includes subdomains, so avoid overlapping properties across sites. |
| URL prefix | `https://shop.example.org/` | The hostname must match `host` or its `www.` variant. Match the verified property's scheme, path and trailing slash exactly. |
| Disabled | `""` | Skips GSC for this site only. You can still connect other services. |

The deployment tool's `init` step generates independent master keys in `keys.json` outside the repository. The initial installation binds them to the Worker. Google OAuth uses `GSC_MASTER_V1`. Bing, SerpApi and PageSpeed use `ARCHIVE_MASTER_V1`. Keep an encrypted offline backup. Replacing an existing master key can make saved connections unreadable. The forms below take provider credentials only.

## 2. Prepare Google authorization

Enable the APIs you need in your Google Cloud project, configure the OAuth consent screen and audience, and create a web application OAuth client. Authorize each service separately. The server checks that the token has exactly the single scope listed for that service.

| Keywords & SERP (关键词与 SERP) tab | API | Required scope |
|---|---|---|
| Queries / Top pages (搜索词 / 热门页) | Search Console API | `https://www.googleapis.com/auth/webmasters.readonly` |
| Historical metrics / Related keywords (历史指标 / 相关词) | Google Ads API | `https://www.googleapis.com/auth/adwords` |
| Traffic channels (流量渠道) | Google Analytics Data API | `https://www.googleapis.com/auth/analytics.readonly` |

Use an existing client and matching refresh token if available. Otherwise, you can use the [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/).

1. Add `https://developers.google.com/oauthplayground` to your web OAuth client's authorized redirect URIs.
2. In Playground settings, select **Use your own OAuth credentials** and offline access. Request one scope from the table at a time. Sign in with an account that has access to that service.
3. Exchange the authorization code and copy the **refresh token**. In the workspace, open the corresponding tool's Connect (连接) form. Enter the client ID, client secret and refresh token from the same OAuth client. A short-lived access token cannot support ongoing sync.
4. If you receive no refresh token or authorization expires, check offline access, consent and the project's publishing status. See [Google's offline access guide](https://developers.google.com/identity/protocols/oauth2/web-server#offline).

## 3. Verify and enable each service

<details>
<summary>Where to enter Google Search Console and Bing credentials</summary>

Only enter credentials in your own deployed instance behind Access. These English demo screenshots show empty fields. The app currently uses Simplified Chinese. [See the original setup screens](SETUP.md).

![Google Search Console OAuth fields under Website management → Keywords and SERP](../docs/screenshots/en/search-setup.png)

![Bing Webmaster Tools API key field in the Bing section of SEO alerts](../docs/screenshots/en/bing.png)

</details>

- **Google Search Console (GSC)** uses one read-only connection for all enabled properties. Before saving, the workspace checks every property against [Sites.list](https://developers.google.com/webmaster-tools/v1/sites/list). If a property is missing, check permissions or clear the unused site's `gsc` value and redeploy. Failed validation leaves the previous connection in place. Once connected, wait for each site to sync in turn or select SEO alerts → Google → Sync now (SEO 预警 → Google → 立即同步).
- **Google Keyword Planner (GKP)** requires the Ads customer ID. If you access it through a manager account, also enter the login customer ID. Verification runs one Google Ads API v26 historical metrics query for `example`, which uses API quota. Export CRM only queries keyword data, but Google's `adwords` scope is broader. Use an account with appropriate permissions. The associated Google Cloud project controls production API access. See [Google Ads API access](https://developers.google.com/google-ads/api/docs/api-policy/developer-token).
- **Google Analytics 4 (GA4)** requires a numeric property ID for the selected site. The workspace checks for traffic on the configured host or its `www.` variant over the past 90 days. It will wait to link a property until there is matching data. For each additional site, open Traffic channels → Link this site's GA4 property (流量渠道 → 手动关联当前站点的 GA4 属性). Each property can belong to only one site. Unlink this site (解除本站关联) removes only that site's mapping and cached GA4 report. **Saving shared GA4 credentials again clears all cached GA4 reports and keeps only the site link you just submitted.** Relink the other sites afterward.
- **PageSpeed** uses your PageSpeed Insights API key. Enter it under Page speed (页面测速). Verification runs one mobile test on the site's homepage.
- **SerpApi** checks your account balance when you enter the API key under Top 10 results (搜索前十). A live search requires separate confirmation and uses account quota.
- **Bing** uses a Bing Webmaster Tools API key under SEO alerts → Bing (SEO 预警 → Bing). At least one verified root URL must match a configured host or its `www.` variant. Unmatched sites keep historical data only. Google and Bing store their data in separate tables.
- **IndexNow** uses a public verification file for each site. Download it from the Bing page, place it at the root of the public website, and check that the displayed HTTPS URL serves the file directly. Select Verify URL and enable (核对网址并启用). Once enabled, the workspace queues notifications for confirmed publishing, unpublishing and restoration actions. The file contains only the site's public token. Never put a Bing API key in it.

Disconnecting a shared service removes its credentials from this installation. Historical reports may remain. To revoke access completely, also revoke the token or reset the API key with the provider. Disconnecting Bing leaves IndexNow enabled until you turn it off separately.

## 4. Run offline checks

After installing the project dependencies, run these commands from the repository root. The tests use simulated sites, credentials and provider responses with temporary databases. They do not verify your real accounts or quotas.

~~~sh
npm run test:google
node dashboard/test-search.cjs
node gsc/test-bing.cjs
node gsc/test-indexnow.cjs
~~~
