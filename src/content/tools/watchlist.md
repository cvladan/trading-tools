---
{
  "title": "See watchlist prices on hover.",
  "name": "SVKO TradingView Watchlist",
  "group": "tradingview",
  "summary": "Keep extended session percentages visible, then hover for a price without leaving the watchlist.",
  "label": "Watchlist detail",
  "order": 8,
  "markets": [
    "Browser"
  ],
  "source": "SVKO TradingView Watchlist.user.js",
  "licence": "SVKO 1.0",
  "install": [
    "Install the complete userscript in Tampermonkey.",
    "Open the watchlist on a TradingView chart, symbol page or market page. Reload the page after installation.",
    "Hover an extended session badge, or an ordinary instrument row, to see its price."
  ],
  "related": [
    "tradingview-links",
    "info"
  ],
  "illustration": "A pointer lifts a paper flap beside NVDA to reveal an example price.",
  "screenshots": [
    {
      "file": "watchlist",
      "label": "Change",
      "description": "The percentage beside AAPL shows the move outside normal trading hours. The Last column still shows the regular session price."
    },
    {
      "file": "watchlist-price",
      "label": "Hover",
      "description": "Hover over the AAPL percentage to see the calculated price. A rounded percentage can make this estimate differ slightly from the quote."
    },
    {
      "file": "watchlist-regular",
      "label": "Last price",
      "description": "Gold has no extended session badge here. Hover over its row to see the Last price in white beside the symbol."
    }
  ]
}
---

## Why I built it

I want extended session context without adding another permanent price column. The percentage can stay visible until I need the actual price.

## How it solves the problem

Open the watchlist on a TradingView chart, symbol page or market page. Premarket and postmarket badges appear beside the symbol wherever the native watchlist is available. Gains are green, losses red and a flat price amber. Hover the badge to replace its percentage with a white calculated price. Move away and the percentage returns.

For instruments without extended session data, nothing extra is shown at rest. Hover the row to show its native **Last** price beside the symbol. Existing watchlist columns remain unchanged.

### Where the price comes from

Both values come from the same watchlist row, even when you have hidden the corresponding columns. The ordinary daily change is excluded. Where available, the script combines regular Last with the absolute extended session change. Otherwise it uses the displayed extended percentage:

```text
extended price = Last × (1 + extended percentage / 100)
```

A rounded percentage can produce an approximate price. Missing price data leaves the valid percentage visible; missing regular prices do not create a placeholder price. The script does not request a separate market data feed.

### Browser requirement

This runs on the TradingView website in a desktop browser, not inside the native TradingView Desktop app. Install it as a userscript, not as a Pine indicator. Edge with Tampermonkey is the documented current workflow.

Rows refresh every 1.5 seconds while the tab is visible, and hover reads the row immediately. TradingView layout changes or unavailable feed data can affect the result.

### Credits

Another author's TradingView watchlist script inspired the idea. I wrote the SVKO implementation independently and publish it under the SVKO Personal Use and Commercial Licence 1.0, like the other userscripts in this collection. See [the licence terms](/licensing/).
