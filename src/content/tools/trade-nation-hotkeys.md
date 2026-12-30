---
{
  "title": "Place and manage trades with hotkeys.",
  "name": "SVKO Trade Nation Hotkeys",
  "group": "broker",
  "summary": "Manual trading shortcuts and a position overlay for supported Trade Nation and TradeDirect365 chart pages.",
  "label": "Manual shortcuts",
  "order": 9,
  "markets": [
    "Trade Nation",
    "TradeDirect365"
  ],
  "source": "SVKO Trade Nation Hotkeys.user.js",
  "licence": "SVKO 1.0",
  "install": [
    "Use Edge with Tampermonkey or Firefox or Chrome with Violentmonkey.",
    "If you already have Trade Nation Hotkeys - Market Buy/Sell, replace its contents with this source. Keep only one copy enabled.",
    "Set DEMO_ONLY to true for your first checks and open a supported demo chart."
  ],
  "related": [
    "trade-nation-tweaks",
    "trading-statistics"
  ],
  "illustration": "The Ctrl, Alt and B keys sit in front of price candles.",
  "screenshots": [
    {
      "file": "trade-nation-hotkeys",
      "label": "Entry lines",
      "description": "Two blue lines mark two entries on the same Trade Nation chart. The crop leaves out the market name, prices and position sizes."
    },
    {
      "file": "trade-nation-hotkeys-example",
      "label": "Stop and target",
      "description": "The blue line shows the entry at 140.00. The orange stop sits at 138.50 and the green take profit level at 142.75. The shortcut reminder appears at the bottom."
    }
  ]
}
---

## Why I built it

Repeated manual actions are easier to reach when they have consistent keyboard shortcuts. The chart overlay keeps entry and protection levels visible alongside the candles.

## How it solves the problem

The script supplies shortcuts for market buy and sell, moving a selected stop towards entry, placing take profit near the current closing price, and closing positions.

| Shortcut | Action |
| --- | --- |
| Ctrl + Alt + B | Market buy |
| Ctrl + Alt + S | Market sell |
| Ctrl + Alt + E | Move selected stop to the configured break even offset |
| Ctrl + Alt + T | Place selected take profit near the closing price |
| Ctrl + Alt + X | Close the selected position |
| Ctrl + Alt + A | Close positions on the current chart market by default |

You can also open this chart by clicking a position with [Trade Nation Tweaks](/tools/trade-nation-tweaks/).

### Read the configuration first

**These shortcuts can submit real orders.** `DEMO_ONLY` is `false` in the source, so set it to `true` for initial testing. The default stake is `0.5`, stop distance is 10 points multiplied by the market's `BetPer`, and the break even offset is one point better than entry. These are configurable values, not recommendations for a position.

The script's selected position may be the latest one it opened, the newest open single position or a position near the pointer. Confirm the selection in a demo account before relying on a position shortcut. Broker risk controls and order acceptance still apply.

### Overlay and supported pages

The blue lines mark entries. You can read the levels but cannot drag them to change a position. I checked the overlay in Edge with Tampermonkey on a Trade Nation CFD Quick Chart without using an order shortcut. The overlay disables itself when Trade From Chart is detected, while the hotkeys remain available.

Supported hosts are `chart.tradenation.com`, `demochart.tradenation.com`, `chart-cfd.tradenation.com`, and the documented chart/demo hosts on `tradedirect365.com` and `tradedirect365.com.au`. This is not an IG integration or a TradingView add-on.

The script depends on internal platform objects and can break when the platform changes. Syntax checks are not proof of live trading behaviour. It acts when a hotkey is pressed; it is not an automated trading strategy.
