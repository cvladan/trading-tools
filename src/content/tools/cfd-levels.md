---
{
  "title": "Map percentage moves onto CFD prices.",
  "name": "SVKO CFD NQ-ES Levels",
  "group": "indicator",
  "summary": "Translate the underlying market’s percentage move into levels on your Nasdaq 100 or S&P 500 CFD chart.",
  "label": "Index levels",
  "order": 4,
  "markets": [
    "Indices",
    "CFDs"
  ],
  "source": "SVKO_CFD_NQ-ES_Levels.pine",
  "licence": "SVKO 1.0",
  "publication": "https://www.tradingview.com/script/VWtZmFRE-SVKO-CFD-NQ-ES-Levels/",
  "install": [
    "Add Levels to the intended NQ or ES CFD chart.",
    "Check the During main session and Outside main session source mappings.",
    "Keep a DEFAULT row in Level definitions and add exact chart overrides if needed.",
    "Use Position to set the distance and line lengths for your usual chart intervals.",
    "Use the optional Mapper only when the active local source mapping has no match."
  ],
  "related": [
    "real-volume",
    "symbol-mapper"
  ],
  "illustration": "A wooden ruler measures how far the candles sit above or below the 0% line.",
  "screenshots": [
    {
      "file": "cfd-levels",
      "label": "USTEC · 5 min",
      "description": "The white line marks the 0% basis at 28,000.5. The label beside the last candle puts the USTEC CFD 0.86% below that level."
    },
    {
      "file": "cfd-levels-stock",
      "label": "Apple · 15 min",
      "description": "On Apple’s Nasdaq chart, the previous close of 342.43 sets the 0% level. The last candle sits just below the +1% line."
    }
  ]
}
---

## Why I built it

I prefer working with my CFD chart around futures rollovers, but the CFD and the reference market do not share the same price scale. I need percentage moves translated onto the chart I actually use. This is my workflow preference, not a guarantee that CFDs avoid rollovers or broker adjustments.

## How it solves the problem

Levels reconstructs the mapped symbol's daily percentage change and calculates a **0% basis** on the CFD chart. Other percentage levels sit above and below that basis. A current price label shows the chart price's distance from it.

During the default New York weekday session, 09:30 to 16:00, NQ/ES defaults use QQQ and SPY. Outside that session they use the configured NQ, MNQ or ES futures. IG, Trade Nation and Trade Nation SB pairs are included. Active local mappings take priority over Mapper fallback.

### Define the levels you use

```text
DEFAULT = -ATR/2 to ATR step 1
TRADENATION:USTEC = -ATR/2 to ATR+1 step 0.5
```

Use explicit values, ascending or descending ranges, or ATR endpoints. ATR is the chart symbol's last confirmed daily ATR(14), not the mapped symbol's ATR. The script always includes 0%, removes duplicates and permits up to 50 unique levels. Exact chart overrides replace the default definition.

Stocks are a secondary configurable use: provide an appropriate mapping or Mapper counterpart. Native charts use their own ticker. The primary examples here remain NQ and ES.

### Position the lines

Under **Position**, set the gap and both line lengths independently. The values are measured in one-minute bars. The defaults are shown below.

| Setting | Presets |
| --- | --- |
| Distance from candle | `1m = 5, 5m = 300` |
| Other line length | `1m = 100, 5m = 300` |
| Zero line length | `1m = 200, 5m = 600` |

On a five-minute chart, a gap of 300 one-minute bars becomes 60 chart bars. The script interpolates between the intervals you enter. Beyond them, it continues the slope between the nearest two points. Use one pair for a fixed number of one-minute bars across all intervals. Use `m` for minutes and `mo` for months.

The longest line starts after the gap. The shorter lines end at the same point. If the gap and length would extend more than 500 bars beyond the last candle, the script shortens the lines to fit.

### When the basis changes

The first valid live basis is cached for the active calculation symbol. Reloading, changing inputs or changing that symbol can create a different basis. Historical bars cannot reproduce the exact moment of the earlier snapshot. The moving price label remains live.

Feeds, sessions, spreads, currencies and permissions can cause differences. Unresolved mappings or unavailable daily data leave the display empty. Invalid level syntax shows a configuration error rather than partial levels. No alert conditions are defined.

### Credits

Original work by SVKO. Open source + commercial licence: free personal use, including trading for your own profit; company and work use require a separate paid agreement. See [the licence terms](/licensing/).
