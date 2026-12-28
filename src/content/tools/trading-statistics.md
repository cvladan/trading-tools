---
{
  "title": "Review your trading results and costs.",
  "name": "SVKO Trading Statistics",
  "group": "statistics",
  "summary": "See how much you made after funding, follow each holding day by day and check the figures against your Trade Nation history.",
  "label": "Trading archive",
  "order": 10,
  "markets": [
    "Imports: Trade Nation",
    "USD accounts"
  ],
  "source": "SVKO Trading Statistics.user.js",
  "licence": "SVKO 1.0",
  "install": [
    "Install the complete userscript in Tampermonkey in a desktop browser.",
    "Sign in to Trade Nation CFD or Spread with a USD account. Open Data and choose All available history for the first pull.",
    "Choose Open trading statistics from the Tampermonkey menu on an HTTPS page. Select the account and dates you want to review.",
    "Check the comparison in Data, then choose Export JSON archive in Settings and keep the file somewhere private."
  ],
  "related": [
    "trade-nation-hotkeys"
  ],
  "illustration": "A pencil circles a day on a calendar of gains and losses.",
  "screenshots": [
    {
      "file": "trading-statistics",
      "section": "Overview",
      "label": "Monthly result",
      "description": "The demo portfolio made $142 on 40 closed trades in November. Funding cost $10, leaving $132. The line shows how that result built up from the start of the month."
    },
    {
      "file": "trading-statistics-daily",
      "section": "Overview",
      "label": "Daily returns",
      "description": "Hover over 9 November. The two trades earned $69 and funding cost $1.25, leaving $67.75. Below the chart, 23 wins out of 40 trades give a win rate of 57.5%."
    },
    {
      "file": "trading-statistics-instrument",
      "section": "Overview",
      "label": "One instrument",
      "description": "Select Apple in the Instrument list. Its seven trades lost $3.14 before funding. Another $5 in charges brought the loss to $8.14."
    },
    {
      "file": "trading-statistics-calendar",
      "section": "Calendar",
      "label": "Monthly calendar",
      "description": "The two trades on 4 November lost $76. Yellow marks the best net result of the month, $68 on 19 November. Select any day to see its entries."
    },
    {
      "file": "trading-statistics-day",
      "section": "Calendar",
      "label": "One day in detail",
      "description": "Select 9 November. Microsoft and Tesla earned $50.37 and $18.63. The $1.25 funding charge belongs to Apple, which was still open."
    },
    {
      "file": "trading-statistics-trades",
      "section": "Calendar",
      "label": "Filter the day",
      "description": "Tick Trades to show only the two closures. The funding row disappears, but the day still shows $67.75 because the filter only changes the list."
    },
    {
      "file": "trading-statistics-streaks",
      "section": "Streaks",
      "label": "Holding periods",
      "description": "Follow the AAPL row from 2 to 13 November. Its first stretch lasted 12 calendar days and cost $5 in funding. The blue line above the rows tracks equity across the whole account."
    },
    {
      "file": "trading-statistics-holding",
      "section": "Streaks",
      "label": "A day while open",
      "description": "Hover over Saturday 7 November. The holding uses Friday’s closing price, giving a value of $983.56 and an estimated margin of $245.89. Open profit was $19.56."
    },
    {
      "file": "trading-statistics-exit",
      "section": "Streaks",
      "label": "The closing result",
      "description": "The dot on 13 November marks the end of the first Apple holding. The closed trades lost $2.88. After $5 in funding, the loss for that stretch came to $7.88."
    },
    {
      "file": "trading-statistics-equity",
      "section": "Streaks",
      "label": "Account equity",
      "description": "Open Info to compare the latest reported equity of $4,706 with the low for the period. Share holdings totalled $2,664 on 30 November, or 56.6% of equity."
    },
    {
      "file": "trading-statistics-transactions",
      "section": "Transactions",
      "label": "Transaction list",
      "description": "Start with the category, then compare the original amount with its USD value. Reference 2050 identifies the $7.56 profit on Amazon."
    },
    {
      "file": "trading-statistics-reference",
      "section": "Transactions",
      "label": "Original record",
      "description": "Select 2050 to see the broker fields for that trade. The record includes the opening time, quantity and both prices. Copy JSON copies the whole record."
    },
    {
      "file": "trading-statistics-costs",
      "section": "Costs",
      "label": "Funding costs",
      "description": "The portfolio paid $10 in funding and received no refunds. Apple accounts for $5 across four entries. Select its name to check the individual charges."
    },
    {
      "file": "trading-statistics-postings",
      "section": "Costs",
      "label": "Funding entries",
      "description": "With Apple selected, tick Funding. The four charges of $1.25 match the $5 in the summary. You can combine Funding with Trades or Dividends."
    },
    {
      "file": "trading-statistics-transfers",
      "section": "Transfers",
      "label": "Cash movements",
      "description": "A $5,000 deposit less a $200 withdrawal leaves $4,800 in net deposits. The two grey entries move $250 between the demo accounts and contribute nothing to that total."
    },
    {
      "file": "trading-statistics-classification",
      "section": "Transfers",
      "label": "Manual match",
      "description": "Check the date, amount and reference on each account. Here both sides of the $250 movement have been set to Internal manually."
    },
    {
      "file": "trading-statistics-data",
      "section": "Data",
      "label": "Import check",
      "description": "The archive contains 52 records across both accounts. All 51 records in the selected portfolio match the broker export. Its $4,682 control total includes cash movements."
    },
    {
      "file": "trading-statistics-leverage",
      "section": "Data",
      "label": "Leverage history",
      "description": "Open Leverage history. Apple showed 4× leverage and a 25% margin on 11 November. The later check recorded 5× and 20%. The times show when the script observed each rate."
    },
    {
      "file": "trading-statistics-differences",
      "section": "Data",
      "label": "A field difference",
      "description": "In this example the broker reports $15.56 for reference 2001 and the archive holds $16.06. The difference is $0.50 even though the record counts agree."
    },
    {
      "file": "trading-statistics-warnings",
      "section": "Data",
      "label": "Saved warnings",
      "description": "A later check now matches. Expand the earlier warning to see what changed, then mark it as reviewed once you have checked the figures."
    },
    {
      "file": "trading-statistics-settings",
      "section": "Settings",
      "label": "Preferences",
      "description": "Choose the time zone that decides which day a trade belongs to. The two $50 thresholds here control when the calendar uses a stronger shade of green or red."
    },
    {
      "file": "trading-statistics-backup",
      "section": "Settings",
      "label": "Backup and history",
      "description": "Export a JSON archive before changing browser profiles. The account table shows where coverage starts and when each pull finished. Both demo accounts have limited history."
    }
  ]
}
---

## Why I built it

A deposit can make a losing month look profitable if all I check is the balance. I wanted to see what the trades earned, what it cost to keep positions open and which entries made up the difference.

## How it solves the problem

Trading Statistics keeps a local archive of Trade Nation CFD and Spread transactions. In the example above, the demo portfolio made **$132 after funding**. Net deposits across the two demo accounts came to **$4,800**. The two figures answer different questions.

The screenshots use fictional transactions and prices. Each view has an annotated example and a clean original. Choose a view above or follow the links below to see the records behind a figure.

## Overview

[Start with total return](#trading-statistics). Add booked adjustments to the profit or loss on closed positions. Funding and dividends count on the date they were posted, even if a position is still open. Deposits and withdrawals stay separate. The result is a cash amount in USD.

The line starts at zero for the selected period. Hover over the [daily bars](#trading-statistics-daily) to see what changed on a particular day. Below them, compare the win rate with the average profit and loss. Profit factor divides total winning amounts by the magnitude of total losses.

Select [one instrument](#trading-statistics-instrument) to see how it contributed. The account and instrument carry across the analysis views. Calendar remembers its own month. Transfers ignores the instrument filter and Data checks all available dates for the selected account.

## Calendar

[Compare the days in a month](#trading-statistics-calendar). The amount on each trading day includes adjustments. Grey cells can contain a posting without a closed trade. An empty cell means the archive has no activity recorded for that date. Check coverage before drawing conclusions from a blank week.

Select [9 November](#trading-statistics-day) to see why two winning trades worth $69 added $67.75 to the result. Tick [Trades](#trading-statistics-trades) to isolate the closures. **Trades**, **Dividends** and **Funding** work together in Calendar and Costs. Select all three or clear all three to include every entry, including transfers and conversions.

## Streaks

[Read one row from left to right](#trading-statistics-streaks). Each run covers consecutive calendar days with a position in that instrument. Entry and exit dates count, including weekends in between. A same-day trade counts once. The sidebar gives the longest visible run and its net funding within the selected period.

The thickness of the coloured band represents the gross value held, with a separate scale for each asset class. Colour shows open profit or loss as a percentage of that holding. The colour moves from blue at zero towards teal for gains or rose for losses. A striped bar means the value is unknown. A gap means no holding was recorded. A dot means the position was closed by the end of the day.

### While a position is open

[Hover over a day](#trading-statistics-holding) to see the price date, holding, estimated first-tier margin and open result. Click to pin the details. Weekend values can use Friday’s close. The margin estimate uses observed rates and can differ from the amount the broker required.

The triangles mark the highest profit and largest loss in that run. Each combines realised results so far with the open result on the lots still held. Funding stays separate. [Hover over the exit dot](#trading-statistics-exit) to see how much was left after funding.

### Account equity

[Open Info](#trading-statistics-equity) for the latest reported equity, the lowest available value and the largest fall from a peak. The equity line includes cash movements. A withdrawal can therefore explain a fall in the line. Historical estimates use balances and daily prices. Missing values leave gaps.

For new daily prices, open Streaks while signed in to the matching Trade Nation platform. Ordinary transaction pulls do not fetch daily candles. On another HTTPS page the view uses saved data.

## Transactions

[Find a row](#trading-statistics-transactions) by date, instrument and category. Transactions lists the newest records first, in pages of 100. Compare the original currency amount with the USD column. A missing USD value stays unavailable.

[Select the reference](#trading-statistics-reference) to inspect the original fields. Drag the heading to move the window or its lower corner to resize it. **Copy JSON** includes the complete record. Check for account details before sharing it.

## Costs

[Compare funding paid and received](#trading-statistics-costs). The summary also shows dividends, commissions, subscriptions and other adjustments. Sort the instrument table by net funding to see where the largest charges arose.

[Select Apple and tick Funding](#trading-statistics-postings) to check the four charges behind its $5 total. Each funding entry belongs to the instrument named by the broker. Several lots can be open at once, so the script cannot assign that charge to a particular lot.

## Transfers

[Compare deposits and withdrawals](#trading-statistics-transfers). A grey pair is an internal movement. An automatic match requires a unique opposite amount in the same currency on another saved account within one second. The script checks all saved accounts and dates, even when you display just one account.

Incomplete history can leave one side unpaired. Check both records before [setting the classification manually](#trading-statistics-classification). For an internal move, mark both sides. This changes how the archive counts the movement and leaves the broker records untouched.

## Data

Sign in to Trade Nation CFD at `platform-cfd.tradenation.com` or Spread at `platform.tradenation.com` with a **USD base account**. For the first pull, choose all available history. Later, use a recent period to collect new activity. There is no IG importer. Support for IG.com is planned but is not yet implemented.

[Check the latest comparison](#trading-statistics-data). Each pull compares 12 fields per reference against a separate broker export. The control totals include transfers and currency conversions in their original currencies. They serve a different purpose from the return in Overview.

[Leverage history](#trading-statistics-leverage) records first-tier rates by contract. The timestamps show when a rate was observed. The broker may have changed it earlier.

### When figures disagree

[Find the differing reference](#trading-statistics-differences) and compare the stored and incoming values. Equal totals or record counts can hide a change to one field. A match covers the export available at the time of that check.

[Expand a saved warning](#trading-statistics-warnings) for the original comparison. A later successful pull leaves that warning available until you deal with it. Marking it reviewed clears the reminder and retains the history.

## Settings

[Choose the reporting time zone](#trading-statistics-settings), first weekday, dollar symbol, pull reminder and calendar colour thresholds. Select **Save preferences**. Changing the time zone can move a posting across midnight. Changing the first weekday only rearranges the grid.

### Open the archive in a full tab

Choose **Open trading statistics** from the Tampermonkey menu on a regular HTTPS page. The expand button fills that tab. In Settings, you can choose to open a separate tab and set its destination. Bookmark the direct link shown there. If the page blocks charts, try another HTTPS page.

### Back up the records

[Check account coverage and export the archive](#trading-statistics-backup) before switching browsers or profiles. The archive lives in the userscript’s storage in that browser profile. The website does not collect it. Save the JSON file privately because it contains financial records.

On the other browser, choose **Import JSON archive**. The script validates the file and merges entries by reference. Review any preserved conflicts in Settings and check the coverage dates again. A broker may no longer supply the oldest records.
