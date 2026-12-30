---
{
  "title": "See how far each price has moved since entry.",
  "name": "SVKO Trade Nation Tweaks",
  "group": "broker",
  "summary": "See the percentage move beside each current price, check market details on hover and open Quick Chart from a Trade Nation position.",
  "label": "Open positions",
  "order": 14,
  "markets": ["Trade Nation CFD", "Trade Nation Spread"],
  "source": "SVKO Trade Nation Tweaks.user.js",
  "licence": "SVKO 1.0",
  "install": [
    "Install the complete userscript in Tampermonkey, then reload the Trade Nation platform in your desktop browser.",
    "Open the Open Positions tab. Expand a market to compare individual entries.",
    "Rest the pointer on a market name for details or click the price to open Quick Chart."
  ],
  "related": ["trade-nation-hotkeys", "trading-statistics"],
  "illustration": "A pointer selects a green row with a percentage sign beside a small candlestick chart.",
  "screenshots": [
    {
      "file": "trade-nation-tweaks",
      "label": "Open Positions",
      "description": "Alder Labs is up 4.25% from the average entry. The two purchases have different entry prices. Hovering over the name shows trading hours and margin tiers."
    }
  ]
}
---

## Why I built it

When I buy the same share at different prices, I want to see how far it has moved from my average and from each purchase. I also want to check trading hours and open the chart without searching for the share again.

## How it solves the problem

### Compare the average and each entry

**Current Price** now includes the percentage change from **Open Price**. If two equal purchases cost 98.00 and 102.00, their average is 100.00. At 104.25 the group shows **+4.25%**. Expand it to see **+6.38%** and **+2.21%** beside the same price.

Rises appear in green, falls in red and zero in the usual text colour. The sign follows the price for both buys and sells. A fall of 1.50% reads **−1.50%** even on a short position. Use **Open P/L** to see the money gained or lost.

### Check the market without leaving the table

Rest the pointer on a market name for 350 milliseconds. The tooltip shows the information behind Trade Nation’s **ⓘ** button, including London trading hours, margin tiers, minimum trade size, expiry, spread, commission and guaranteed stop terms.

The tab keeps each market’s reply for ten minutes. That includes the spread, which can change during that time. The next hover after ten minutes fetches fresh details. Current prices and percentages still follow the live table.

### Open Quick Chart

Click the name, price or another data cell to open Trade Nation’s chart for that market. The expand button, order controls, Close and More keep their usual actions. Tweaks itself cannot place an order. The entry lines shown in the [Hotkeys guide](/tools/trade-nation-hotkeys/) come from a separate script.

This version targets the desktop CFD and Spread platforms. I checked the CFD table in Edge with Tampermonkey. I have yet to check the Spread table. Changes to Trade Nation’s table or chart controls may affect the script.
