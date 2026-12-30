# Trading Tools

TradingView indicators and desktop browser userscripts with open source + commercial licence terms, clear setup guides and annotated visual examples. Personal use is free, including real-money trading for your own profit. Company and employment use require a separate paid agreement.

- Website: [trading.cvladan.com](https://trading.cvladan.com)
- [Source code](https://github.com/cvladan/trading-tools/tree/main/public/sources)
- Main groups: Indicators and Userscripts
- Each tool has a stable `/tools/<slug>/` page

## Trade Nation userscripts

[Trade Nation Tweaks](https://trading.cvladan.com/tools/trade-nation-tweaks/) adds percentage changes, market information and Quick Chart to Open Positions. [Trade Nation Hotkeys](https://trading.cvladan.com/tools/trade-nation-hotkeys/) adds entry lines and manual order shortcuts to supported charts.

Upgrading from `Trade Nation Hotkeys - Market Buy/Sell`? Replace the old script in place. Keep only one copy enabled because a shortcut can send a real order.

## Development

Use Node.js 22.12 or later and npm.

```sh
npm ci
npm run dev
```

The local development server is available at `http://127.0.0.1:4321/`.

```sh
npm run check
npm run build
npm run preview
```

Astro builds static HTML from the Markdown entries in `src/content/tools/`. Shared layouts and components live in `src/layouts/` and `src/components/`. Plain CSS lives in `src/styles/global.css`. Small browser scripts handle the colour theme, illustrative hover prices and decorative effects. No application backend, database or client framework is required.

## Website analytics

Production builds use the Trading Tools GA4 web stream `G-8KY11ZNXL2`. The development server omits the tag and event handlers. These events record actions on the website. They cannot confirm that a visitor installed a script or added an indicator to a chart.

| Event | What it records |
| --- | --- |
| `download_userscript` | A click on the userscript file download |
| `open_indicator` | A click through to an indicator on TradingView |
| `open_source_code` | A click through to a source file or the source directory on GitHub |
| `open_install_guide` | A link to the installation guide or a tool’s setup steps, including direct and external visits to these destinations |

Each event includes `tool_name` and `link_location`. General pages use `General` unless the link opens setup steps from a specific tool preview.

## Deployment

The website uses Cloudflare Workers Static Assets. `wrangler.jsonc` targets the `trading-tools` Worker and its custom domain, `trading.cvladan.com`.

```sh
npx wrangler login
npm run deploy
```

Use an authorised Cloudflare account. Credentials stay in Wrangler's local credential store or deployment secrets, never in this repository. Deployment serves the Astro `dist/` directory; it does not execute the distributed tool sources.

## Content and illustrations

Public content uses British English. Tool pages explain the problem, the practical solution, setup and relevant limitations. Source copies in `public/sources/` are separate from the site implementation and retain their notices.

Each tool has an ink and gouache illustration and a gallery with original and annotated views. The Hotkeys entry lines come from a cropped Trade Nation chart. The stop and target example, Tweaks table, Trading Statistics portfolio and homepage chart use illustrative data. Keep account details and private records out of public media.

The website is responsive and can be read on phones. Userscripts require a supported desktop browser and manager. Pine mobile rendering is possible, but the author's mobile output has not been reviewed or tested.

## Licences and contributions

Current original website, userscripts and Pine sources: [SVKO Personal Use and Commercial Licence 1.0](LICENSE). Read [the licensing guide and commercial enquiries](https://trading.cvladan.com/licensing/) and [source licensing and attribution](public/sources/LICENSING.md). Public source access does not grant unrestricted business use: this is a source-available licence, not an OSI open-source licence.


Open an issue for a reproducible problem, or send a focused pull request. Read [CONTRIBUTING.md](CONTRIBUTING.md) before proposing changes. Do not include private trading records or account information.
