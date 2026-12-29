# Third-party marks

Every file under `public/marks/` is a logo, icon or button that belongs to another company:

- Google Analytics, Google Search Console, Google Drive and the Sign in with Google button belong to Google LLC.
- Cloudflare and the Cloudflare logo are trademarks and/or registered trademarks of Cloudflare, Inc. in the United States and other jurisdictions.
- Vizzybl and its name belong to Vizzybl.
- Stripe and the Stripe logo belong to Stripe, Inc.
- Papermark and its mark belong to Papermark.
- Carta and its mark belong to Carta.
- Fund Momentum and its mark belong to Fund Momentum.
- ChartMogul and its mark belong to ChartMogul.
- Base44 and its mark belong to Base44.
- Lovable and its mark belong to Lovable.
- n8n and its mark belong to n8n.

The Accounts tab (Settings › Connections › Accounts) also draws the GitHub, GitLab, LinkedIn and X marks, from the Simple Icons paths in `src/components/site/BrandIcons.tsx`. They belong to GitHub, Inc., GitLab Inc., LinkedIn Corporation and X Corp.

The site's "The stack" section draws the same four from that file, and the Mailchimp, Gemini, Instagram and Node.js marks. Mailchimp belongs to Intuit Inc., Gemini to Google LLC, Instagram to Meta Platforms, Inc. and Node.js to the OpenJS Foundation.

YouGrow shows these marks only to name the services it connects to. Showing them doesn't mean any of these companies endorses or sponsors YouGrow, or is affiliated with it.

These marks are not covered by the GNU AGPL version 3, the YouGrow Enterprise Licence or the MIT licence, and this repository grants no rights in them. Each stays under its owner's terms. Google's and Cloudflare's guidelines ask for permission before their product icons are used, and a permission is given to whoever asked for it, not passed on. If you run your own copy of YouGrow, check the owners' terms for your use:

- Google Analytics developer branding: https://developers.google.com/analytics/terms/branding-policy
- Google brand features: https://partnermarketinghub.withgoogle.com/brands/google/
- Sign in with Google branding: https://developers.google.com/identity/branding-guidelines
- Cloudflare trademarks: https://www.cloudflare.com/trademark/
- Stripe brand assets: https://stripe.com/newsroom/brand-assets

Every connector shows its owner's own mark, and `src/lib/connectors/marks.test.ts` fails on a manifest without one. If your copy can't show a connector's mark under its owner's terms, leave that connector's switch off, so it isn't offered, rather than showing it without its mark. The public help page (`/help/connected-data`) still describes every connector this build knows, with its mark, whatever its switch says, except one that finds investors (Fund Momentum), which it shows only while `CONNECTOR_INVESTORS_ENABLED` is on: to take a mark off that page too, take the connector's manifest out of your copy.

The app builders' marks (`builders/`) show beside a builder's name in Connect a product and on a connected product, each only while that builder's own switch is on (`BASE44_CONNECT_ENABLED`, `LOVABLE_CONNECT_ENABLED`, `N8N_CONNECT_ENABLED`). If your copy can't show one under its owner's terms, leave its switch off.

## How YouGrow shows them

- Never recoloured or reshaped, and cropped only where the table below says so (the Cloudflare cloud). Each icon sits on a plain plate with the service's name beside it.
- The Google Analytics logo with its name links straight into Google Analytics (analytics.google.com), as Google's policy allows, wherever YouGrow shows Google Analytics data, at 189 by 50 pixels (Google's minimum is 154 by 50), with the white version on dark backgrounds.
- The Sign in with Google button is Google's own art, in Google's light and dark themes.

## Files

Downloaded from the owners' own servers, on 22 Nov 2026 but for the Vizzybl icon, on 27 Nov 2026, the Stripe icon, on 3 Dec 2026, the Google Drive icon, on 13 Dec 2026, the Papermark icon, on 15 Dec 2026, the Carta icon, on 16 Dec 2026, the Fund Momentum icon, on 24 Dec 2026, the ChartMogul icon, on 25 Dec 2026, the Base44 and Lovable icons, on 27 Dec 2026, and the n8n icon, on 28 Dec 2026. `src/lib/connectors/marks.test.ts` checks every file here is listed, unchanged (by its SHA-256), safe to serve, and downloaded from an https address of its owner's.

| File | What | Owner | Source | SHA-256 |
| --- | --- | --- | --- | --- |
| `connectors/search-console/icon.png` | Google Search Console icon, 128 by 128 | Google LLC | https://www.gstatic.com/images/branding/product/2x/search_console_64dp.png | `97db2ff60097307843a6f9bfc5b936735873d3cde4262cb0283f327d3040fa46` |
| `connectors/google-drive/icon.png` | Google Drive icon, 96 by 96, unchanged | Google LLC | https://ssl.gstatic.com/images/branding/product/2x/drive_2020q4_48dp.png | `72ea8d2de5e0568158cf48029cb9121564ab20c275465a65453776baf1160ebd` |
| `connectors/google-analytics/icon.svg` | Google Analytics icon | Google LLC | https://www.gstatic.com/analytics-suite/header/suite/v2/ic_analytics.svg | `aa7d39ae684b9dc29b319257ad078f97fd90350aa6ace71fc9cfb66eb316c045` |
| `connectors/google-analytics/lockup-light.png` | Google Analytics logo with its name, for light backgrounds | Google LLC | https://developers.google.com/static/analytics/images/terms/lockup_ic_Analytics_horiz_272px_clr.png | `002312435b861aa805e73809a785548140378fdfae4d3d4d7d66864ddf494b09` |
| `connectors/google-analytics/lockup-dark.png` | Google Analytics logo with its name, for dark backgrounds | Google LLC | https://developers.google.com/static/analytics/images/terms/lockup_ic_Analytics_horiz_272px_wht.png | `4ca3e35eaddac99d7c4d4457579655e14e6863f903d35a6bebfde6905e40e621` |
| `connectors/cloudflare/icon.png` | The cloud from the Cloudflare logo ("CF-Logo 1.png" in the press kit's Logos.zip), cropped to the cloud with its colours unchanged | Cloudflare, Inc. | https://cf-assets.www.cloudflare.com/dzlvafdwdttg/2Twekn3xyYyd94qDYAl0ed/9ab649caa40958f195166e0d9f5d9a04/Logos.zip | `c3ed0d2bb4e9de7a6c49518d59aa6305235755cd90e80206ea93242f272b5ef2` |
| `connectors/vizzybl/icon.png` | Vizzybl's eye mark, the icon its own site names in its pages, 1024 by 1024 scaled to 128 by 128, colours unchanged | Vizzybl | https://storage.googleapis.com/vizstor-public/web-assets/Vizzybl.ai-logo-black.png | `5750e4317fedcd2688d4cd474a5655af78d2c3bc4b4f9a68c624210569f9d17a` |
| `connectors/stripe/icon.svg` | Stripe's icon, the one its own site names in its pages (`<link rel="icon">`), unchanged | Stripe, Inc. | https://images.stripeassets.com/fzn2n1nzq965/1hgcBNd12BfT9VLgbId7By/01d91920114b124fb4cf6d448f9f06eb/favicon.svg | `7253e3eb4657773723a696a1f4ad9c8f62794191b9f09c1359db74a51d2d3ae5` |
| `connectors/papermark/icon.svg` | Papermark's icon, the one its own site names in its pages (`<link rel="icon">`), unchanged | Papermark | https://www.papermark.com/favicon.svg | `cd6ab768ee1f1dffea040c5cff4360000d7bc78aabd2dfdf8830473d61422b69` |
| `connectors/carta/icon.svg` | Carta's icon, served at carta.com/favicon.svg, with a viewBox added so it scales, otherwise unchanged | Carta | https://carta.com/favicon.svg | `972c3c217019f3230de09bd674595fa48f2962b23464c9503dc4b10eeab25e6b` |
| `connectors/fund-momentum/icon.svg` | Fund Momentum's icon, the one its own site names in its pages (`<link rel="icon">`), unchanged | Fund Momentum | https://fundmomentum.vc/_cdn/static/0639fbce-d7dc-481d-a61a-bd0625f23183-fm-mark-v2.svg | `dc4bce2079fedeccdbf80d2965798c72f63a07372f7c301929d6b564c64e8e68` |
| `connectors/chartmogul/icon.svg` | ChartMogul's icon, the one its own site names in its pages (`<link rel="icon">`), unchanged | ChartMogul | https://chartmogul.com/-/brand/icon-blue.svg | `15e981f5b6aadecd9afe34e4b8d18bd415a70d09acaea473b3b7f9e2b6b259f1` |
| `builders/base44/icon.svg` | Base44's logo mark, unchanged | Base44 | https://base44.com/logo_v2.svg | `1c4e60dc0746c499a3827ca70464a01f05347ccd7c753883670efd9240babb2a` |
| `builders/lovable/icon.svg` | Lovable's icon, the one its own site names in its pages (`<link rel="icon">`), unchanged | Lovable | https://lovable.dev/favicon.svg | `85ccc869f50ab06a59664b1f629708078f56effc094bc916689da45ab0eb2af1` |
| `builders/n8n/icon.svg` | n8n's own symbol in pink ("Symbol, Pink (.svg)" on its brand page), unchanged | n8n | https://guidelines.n8n.design/downloads/logo/symbol/n8n-symbol-accent.svg | `30c9c3805971765a8d3b30e1ba488d957f18c86d623296c3482a36213bf44646` |
| `google/signin-light.png` | Sign in with Google button, light theme, pill, 3x ("Android + Web/PNG @3x/Light" in the zip) | Google LLC | https://developers.google.com/static/identity/images/signin-assets.zip | `1785e04475553fcec1b63524af33ebfde36ff422008c371589a014c03bf224a4` |
| `google/signin-dark.png` | Sign in with Google button, dark theme, pill, 3x ("Android + Web/PNG @3x/Dark" in the zip) | Google LLC | https://developers.google.com/static/identity/images/signin-assets.zip | `c2170246da7db96313062aba5e8e39b15431b2e2fd202c563a81c498f8b2b1f8` |

The Cloudflare icon is a crop. The press kit's Logos.zip holds only the full logo with the word Cloudflare (`CF-Logo 1.png` and `CF Logo 2.jpg`), with no cloud on its own, so the icon is that logo cut to its cloud, colours unchanged. Cloudflare's trademark guidelines say not to modify its marks, so the crop is a change to clear with Cloudflare along with the permission request. Until then, a copy that can't show it leaves `CONNECTOR_CLOUDFLARE_ENABLED` off. If Cloudflare doesn't clear it, replace it with a mark Cloudflare approves: every connector shows its owner's own mark, and `src/lib/connectors/marks.test.ts` fails on a manifest without one.

The Vizzybl icon is the file Vizzybl's own site names as its icon (`<link rel="icon">`), served from Vizzybl's public storage. It is only scaled down, keeping its shape and colours.

The Sign in with Google button is the PNG version from Google's zip. The zip's SVG versions draw the G's colours with an embedded HTML element (`foreignObject`), which YouGrow doesn't serve, and taking it out would change the G.
