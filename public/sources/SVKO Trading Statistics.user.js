// ==UserScript==
// @name         SVKO Trading Statistics
// @namespace    cvladan.com
// @version      0.7.18
// @description  Archive Trade Nation CFD and Spread transactions and open trading statistics from any page.
// @author       cvladan
// @icon         https://tradenation.com/favicon-32x32.png
// @match        https://*/*
// @match        http://*/*
// @noframes
// @run-at       document-idle
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.getValues
// @grant        GM.setValues
// @grant        GM.listValues
// @grant        GM.getResourceText
// @grant        GM.registerMenuCommand
// @grant        GM.notification
// @grant        GM.openInTab
// @grant        unsafeWindow
// @grant        GM.xmlHttpRequest
// @connect      charts.finsatechnology.com
// @resource     uPlotJS https://cdn.jsdelivr.net/npm/uplot@1.6.32/dist/uPlot.iife.min.js
// @resource     uPlotCSS https://cdn.jsdelivr.net/npm/uplot@1.6.32/dist/uPlot.min.css
// @license      LicenseRef-SVKO-Personal-Use-Commercial-1.0; https://trading.cvladan.com/licences/SVKO-1.0.txt
// ==/UserScript==
// Copyright (c) 2026 Vladan Colovic (SVKO).
// SVKO Personal Use and Commercial Licence 1.0.
// Free personal use includes trading real money for your own profit.
// Company, employment and other business use requires a separate paid licence.
// Terms: https://trading.cvladan.com/licences/SVKO-1.0.txt
// Third-party material retains its own licence.

(() => {
  'use strict';

  const BROKERS = {
    'trade-nation-cfd': { origin: 'https://platform-cfd.tradenation.com', label: 'CFD', method: 'GetTransactionHistoryByCurrency' },
    'trade-nation-spread': { origin: 'https://platform.tradenation.com', label: 'Spread', method: 'GetTransactionHistory' },
  };
  const VERSION = '0.7.18';
  const PREFIX = 'svko-stats:';
  const PRICE_PREFIX = PREFIX + 'daily-mid:';
  const TICKER_PREFIX = PRICE_PREFIX + 'ticker:';
  const PRICE_LOCK = 'svko-trading-statistics-prices';
  const priceKey = (source, market, currency) => PRICE_PREFIX + canonical([source, market, currency]);
  const OVERLAY = '#svko-trading-statistics', FULL_TAB = OVERLAY + '-full';
  const VIEWS = ['Overview', 'Calendar', 'Streaks', 'Transactions', 'Costs', 'Transfers', 'Data', 'Settings'];
  const CATEGORIES = ['Trade P/L', 'Funding charges', 'Funding received', 'Dividends', 'Subscriptions', 'Commissions', 'Other adjustments'];
  const TRANSACTION_TYPES = [
    ['trades', 'Trades', ['Trade P/L']],
    ['dividends', 'Dividends', ['Dividends']],
    ['funding', 'Funding', ['Funding charges', 'Funding received']],
  ];
  let panel = null, activeJob = null, Plot = null;

  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
    return JSON.stringify(value);
  }

  function minor(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value).trim());
    if (!match) return null;
    const amount = Number(match[2]) * 100 + Number((match[3] || '').padEnd(2, '0'));
    return Number.isSafeInteger(amount) ? (match[1] ? -amount : amount) : null;
  }

  function addMoney(a, b) {
    const sum = a + b;
    if (!Number.isSafeInteger(sum)) throw Error('The monetary total exceeds exact integer precision.');
    return sum;
  }

  function dayAt(ms, zone) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ms);
    const part = type => parts.find(p => p.type === type).value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  function shiftDay(day, offset) {
    const date = new Date(day + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }

  function brokerClock() {
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const cache = new Map();
    return text => {
      if (cache.has(text)) return cache.get(text);
      const match = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(text));
      if (!match) return null;
      const [, d, m, y, h, min, s] = match;
      const year = y.length === 2 ? 2000 + Number(y) : Number(y);
      if (year < 2000 || year > 2099) return null;
      const expected = { year: String(year), month: m, day: d, hour: h, minute: min, second: s };
      const utc = Date.UTC(year, Number(m) - 1, Number(d), Number(h), Number(min), Number(s));
      // London uses UTC or UTC+1 in the supported archive years. Preserve ambiguity instead of inventing an offset.
      const candidates = [utc - 3600000, utc].filter(ms => {
        const parts = Object.fromEntries(formatter.formatToParts(ms).map(p => [p.type, p.value]));
        return Object.entries(expected).every(([key, value]) => parts[key] === value);
      });
      const result = candidates.length ? { ms: candidates[0], ambiguous: candidates.length > 1 } : null;
      cache.set(text, result);
      return result;
    };
  }

  function classify(raw) {
    const action = String(raw.Action || '').trim().toLowerCase();
    const description = String(raw.Description || '').trim();
    if (action === 'trade payable' || action === 'trade receivable') return 'Trade P/L';
    if (action === 'funding charges') return 'Funding charges';
    if (action === 'funding refund') return 'Funding received';
    if (action === 'trading adjustment(div)') return 'Dividends';
    if ((action === 'fund payable' || action === 'fund receivable') && /^Currency conversion (?:from|to) /.test(description)) return 'Conversion';
    if ((action === 'fund payable' || action === 'fund receivable') && /^Online Transfer Cash (?:In|Out)$/i.test(description)) return 'Transfer';
    if (action === 'fund payable' && description === 'Subscription Payment') return 'Subscriptions';
    if (action === 'commission' || action === 'commissions') return 'Commissions';
    return 'Unknown';
  }

  function conversionCurrency(raw) {
    const match = /^Currency conversion (?:from ([A-Z]{3})-C to ([A-Z]{3})-C|to ([A-Z]{3})-C from ([A-Z]{3})-C) @ [\d.]+$/.exec(String(raw.Description));
    if (!match) return null;
    const pair = match[1] ? [match[1], match[2]] : [match[3], match[4]];
    return pair.includes('USD') && pair[0] !== pair[1] ? pair.find(c => c !== 'USD') : null;
  }

  function analyse(records, zone) {
    const clock = brokerClock(), rows = [], groups = new Map(), events = [], issues = [];
    for (const entry of records) {
      const raw = entry.raw, time = clock(raw.TransactionDate), cents = minor(raw.ProfitLoss);
      const row = { ...entry, category: classify(raw), currency: String(raw.Currency || ''), cents, ms: time?.ms, day: time ? dayAt(time.ms, zone) : '', usd: null, convertedGroup: null };
      rows.push(row);
      if (!time || cents === null) { row.issue = 'Invalid date or monetary amount'; issues.push(row); continue; }
      if (time.ambiguous) { row.issue = 'Ambiguous London clock during daylight saving change'; issues.push(row); }
      const foreign = row.category === 'Conversion' ? conversionCurrency(raw) : row.currency !== 'USD' ? row.currency : null;
      if (foreign) {
        const key = canonical([entry.accountKey, raw.TransactionDate, foreign]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      if (row.category === 'Unknown') { row.issue = 'Unclassified transaction'; issues.push(row); }
      if (CATEGORIES.includes(row.category) && row.currency === 'USD') {
        row.usd = cents;
        events.push({ day: row.day, ms: row.ms, accountKey: row.accountKey, market: String(raw.Description), category: row.category, cents, rows: [row] });
      }
    }
    const sum = entries => entries.reduce((total, row) => addMoney(total, row.cents), 0);
    function match(group) {
      const economic = group.filter(r => CATEGORIES.includes(r.category));
      const foreign = economic[0]?.currency;
      const legs = group.filter(r => r.category === 'Conversion');
      const usdLegs = legs.filter(r => r.currency === 'USD');
      const nativeLegs = legs.filter(r => r.currency === foreign);
      const signature = r => canonical([r.category, r.raw.Description]);
      const canMatch = economic.length && economic.length + legs.length === group.length &&
        new Set(economic.map(signature)).size === 1 && usdLegs.length && nativeLegs.length &&
        legs.every(r => r.currency === 'USD' || r.currency === foreign) && addMoney(sum(economic), sum(nativeLegs)) === 0 &&
        (sum(economic) === 0 ? sum(usdLegs) === 0 : Math.sign(sum(economic)) === Math.sign(sum(usdLegs)));
      return canMatch ? { economic, cents: sum(usdLegs) } : null;
    }
    function applyMatch(group, matched, adjacent = false) {
      const { economic, cents } = matched, first = economic[0];
      const event = { day: first.day, ms: first.ms, accountKey: first.accountKey, market: String(first.raw.Description), category: first.category, cents, rows: economic, adjacent };
      events.push(event);
      for (const row of group) row.convertedGroup = event;
      // A group total is exact; distributing rounded USD cents between individual postings would be an estimate.
      if (economic.length === 1) first.usd = cents;
    }
    const unmatched = new Map();
    for (const [key, group] of groups) {
      const matched = match(group);
      if (matched) applyMatch(group, matched);
      else unmatched.set(key, group);
    }
    // Retry only complete, mutually unique groups split across two adjacent seconds.
    const neighbours = new Map(), candidates = new Map();
    for (const [key, group] of unmatched) {
      const [accountKey, , currency] = JSON.parse(key);
      neighbours.set(canonical([accountKey, group[0].ms, currency]), key);
    }
    for (const [key, group] of unmatched) {
      const [accountKey, , currency] = JSON.parse(key), matches = [];
      for (const offset of [-1000, 1000]) {
        const otherKey = neighbours.get(canonical([accountKey, group[0].ms + offset, currency]));
        if (!otherKey) continue;
        const combined = [...group, ...unmatched.get(otherKey)];
        if (combined.some(row => row.issue) || new Set(combined.map(row => row.day)).size !== 1) continue;
        const matched = match(combined);
        if (matched && matched.economic.every(row => Math.sign(row.cents) === Math.sign(matched.cents))) matches.push({ key: otherKey, combined, matched });
      }
      candidates.set(key, matches);
    }
    for (const [key, matches] of candidates) {
      if (matches.length !== 1 || unmatched.get(key)[0].convertedGroup) continue;
      const candidate = matches[0], reverse = candidates.get(candidate.key);
      if (reverse?.length === 1 && reverse[0].key === key) applyMatch(candidate.combined, candidate.matched, true);
    }
    for (const group of unmatched.values()) for (const row of group) {
      if (!row.convertedGroup && (CATEGORIES.includes(row.category) || row.category === 'Conversion')) {
        row.issue = 'Unmatched currency conversion';
        if (!issues.includes(row)) issues.push(row);
      }
    }
    for (const row of rows) if (row.category === 'Conversion' && !row.convertedGroup && !row.issue) {
      row.issue = 'Unmatched currency conversion'; issues.push(row);
    }
    return { rows, events, issues };
  }

  function summarise(data, filter) {
    const accepts = row => (!filter.account || row.accountKey === filter.account) &&
      (!filter.market || (row.market || row.raw?.Description) === filter.market) &&
      row.day && row.day >= filter.from && row.day <= filter.to;
    const rows = data.rows.filter(accepts), events = data.events.filter(accepts);
    const issues = data.issues.filter(row => (!filter.account || row.accountKey === filter.account) &&
      (!filter.market || row.raw.Description === filter.market) && (!row.day || row.day >= filter.from && row.day <= filter.to));
    const categories = Object.fromEntries(CATEGORIES.map(category => [category, 0]));
    const daily = new Map();
    for (const row of rows) if (!daily.has(row.day)) daily.set(row.day, { day: row.day, pl: 0, adjustments: 0, trades: 0, incomplete: false });
    for (const event of events) {
      categories[event.category] = addMoney(categories[event.category], event.cents);
      if (!daily.has(event.day)) daily.set(event.day, { day: event.day, pl: 0, adjustments: 0, trades: 0, incomplete: false });
      const bucket = daily.get(event.day), field = event.category === 'Trade P/L' ? 'pl' : 'adjustments';
      bucket[field] = addMoney(bucket[field], event.cents);
    }
    const trades = rows.filter(r => r.category === 'Trade P/L' && r.cents !== null);
    for (const row of trades) daily.get(row.day).trades++;
    for (const row of issues) if (daily.has(row.day)) daily.get(row.day).incomplete = true;
    const winners = trades.filter(r => r.cents > 0).length, losers = trades.filter(r => r.cents < 0).length;
    const tradeEvents = events.filter(r => r.category === 'Trade P/L');
    const profit = tradeEvents.filter(r => r.cents > 0).reduce((s, r) => addMoney(s, r.cents), 0);
    const loss = -tradeEvents.filter(r => r.cents < 0).reduce((s, r) => addMoney(s, r.cents), 0);
    const adjustments = Object.entries(categories).filter(([k]) => k !== 'Trade P/L').reduce((s, [, v]) => addMoney(s, v), 0);
    const points = trades.reduce((s, r) => {
      const { Amount, OpenPrice, ClosePrice } = r.raw;
      if (![Amount, OpenPrice, ClosePrice].every(v => v !== '' && Number.isFinite(Number(v)))) return s;
      return s + (Number(Amount) > 0 ? 1 : -1) * (Number(ClosePrice) - Number(OpenPrice));
    }, 0);
    return { rows, events, issues, categories, daily, trades: trades.length, winners, losers, flat: trades.length - winners - losers,
      long: trades.filter(r => Number(r.raw.Amount) > 0).length, short: trades.filter(r => Number(r.raw.Amount) < 0).length,
      profit, loss, points, pl: categories['Trade P/L'], adjustments, total: addMoney(categories['Trade P/L'], adjustments) };
  }

  const DAY_MS = 86400000;
  const STREAK_DAY = 32, STREAK_HEIGHT = 48;
  const WEEKDAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const dayNumber = day => Date.parse(day) / DAY_MS;
  const dayText = n => new Date(n * DAY_MS).toISOString().slice(0, 10);

  function quantity(value) {
    const match = /^-?(\d{1,14})(?:\.(\d{1,8}))?$/.exec(String(value));
    return match ? BigInt(match[1] + (match[2] || '').padEnd(8, '0')) || null : null;
  }

  function closingValue(size, price, betPer, basis = 0n, rate) {
    if (size == null || basis === null || !Number.isFinite(price) || price <= 0) return null;
    const mid = quantity(price.toFixed(8));
    return mid ? contractCents(size * mid - basis, betPer, rate) : null;
  }

  function contractCents(value, betPer, rate) {
    if (value == null || !Number.isFinite(betPer) || betPer <= 0) return null;
    const per = quantity(betPer);
    if (!per) return null;
    const divisor = per * 1000000n * (rate?.denominator ?? 1n);
    return roundedCents(value * (rate?.numerator ?? 1n), divisor);
  }

  function roundedCents(value, divisor) {
    const cents = Number((value + (value < 0n ? -divisor : divisor) / 2n) / divisor);
    return Number.isSafeInteger(cents) ? cents : null;
  }

  function holdings(data, accounts, filter, zone, all = false) {
    const clock = brokerClock(), series = new Map(), unavailable = [];
    const selected = new Map(accounts.filter(a => !filter.account || a.key === filter.account).map(a => [a.key, a]));
    const postingDays = new Map(), coverage = new Map();
    for (const account of selected.values()) {
      if (!account.incomplete && account.coverageFrom && account.completedAt) {
        coverage.set(account.key, [account.coverageFrom, account.completedAt].map(t => dayNumber(dayAt(Date.parse(t), zone))));
      }
    }
    let from = dayNumber(filter.from), skipped = 0;
    const to = dayNumber(filter.to);
    function add(account, market, currency, opened, end, size, entry, position, closePrice) {
      if (filter.market && filter.market !== market) return;
      if (!market || !Number.isFinite(opened) || !Number.isFinite(end) || opened > end) { skipped++; return; }
      const start = dayNumber(dayAt(opened, zone)), last = dayNumber(dayAt(end, zone));
      if (all) from = Math.min(from, start);
      if (start > to || last < from) return;
      const source = account.source, key = priceKey(source, market, currency);
      if (!series.has(key)) series.set(key, { key, source, market, currency, accounts: new Set(), days: new Map() });
      const item = series.get(key);
      item.accounts.add(account.key);
      const postingKey = canonical([account.key, market]), covered = coverage.get(account.key);
      if (!postingDays.has(postingKey)) postingDays.set(postingKey, new Map());
      const booked = postingDays.get(postingKey);
      if (position) {
        if (item.marketID && (item.marketID !== position.marketID || item.betPer !== position.betPer)) item.conflict = true;
        item.marketID = position.marketID; item.betPer = position.betPer;
      }
      // Each partial close is one lot. Count its last day, but remove it from that evening's size.
      const units = quantity(size), price = Number(entry) > 0 ? quantity(entry) : null;
      const signed = units && units * BigInt(position ? position.side : Math.sign(Number(size)));
      for (let day = Math.max(from, start); day <= Math.min(to, last); day++) {
        if (!item.days.has(day)) item.days.set(day, { size: 0n, net: 0n, basis: 0n, account: account.key, funding: 0, realised: 0 });
        const value = item.days.get(day);
        // Funding belongs to an account, instrument and date, even when several lots overlap.
        if (!booked.has(day)) booked.set(day, value);
        if (!covered || day < covered[0] || day > covered[1]) value.funding = value.realised = null;
        if (!all && day === from && start < from) value.clipped = true;
        if (day === last && !position) {
          // Only the percentage needs the exit value. The broker supplies realised P/L separately.
          const close = Number(closePrice) > 0 ? quantity(closePrice) : null;
          value.exitValue = units && close && value.exitValue !== null ? (value.exitValue ?? 0n) + units * close : null;
          if (currency !== 'USD') value.exitAccount = value.exitAccount === undefined || value.exitAccount === account.key ? account.key : null;
          continue;
        }
        if (value.account !== account.key) value.account = null;
        value.size = units && value.size !== null ? value.size + units : null;
        if (signed && price && value.basis !== null) {
          value.net += signed;
          value.basis += signed * price;
        } else value.basis = null;
        if (position && day === last) {
          value.at = account.positions.at;
          value.notional = position.notional === null || value.notional === null ? null : addMoney(value.notional || 0, position.notional);
          if (value.notional !== null) value.signedNotional = addMoney(value.signedNotional || 0, position.side * position.notional);
        }
      }
    }
    for (const row of data.rows) {
      if (row.category !== 'Trade P/L' || !selected.has(row.accountKey) || !all && row.day && row.day < filter.from) continue;
      const r = row.raw;
      add(selected.get(row.accountKey), r.Description, row.currency, clock(r.OpenPeriod)?.ms, row.ms, r.Amount, r.OpenPrice, null, r.ClosePrice);
    }
    for (const account of selected.values()) {
      if (account.incomplete || !account.positions) { unavailable.push(account.name); continue; }
      for (const r of account.positions.rows) add(account, r.market, r.currency, r.opened, account.positions.at, r.size, r.entry, r);
    }
    // Matched events already contain the broker's USD total once per conversion group.
    const field = category => category === 'Trade P/L' ? 'realised' : category.startsWith('Funding ') ? 'funding' : null;
    for (const event of data.events || []) {
      const key = field(event.category);
      if (!key) continue;
      const value = postingDays.get(canonical([event.accountKey, event.market]))?.get(dayNumber(event.day));
      if (value && value[key] !== null) value[key] = addMoney(value[key], event.cents);
    }
    for (const issue of data.issues || []) {
      const key = field(issue.category);
      if (!key) continue;
      const booked = postingDays.get(canonical([issue.accountKey, issue.raw.Description]));
      if (!booked) continue;
      if (!issue.day) {
        for (const value of booked.values()) value[key] = null;
      } else {
        const value = booked.get(dayNumber(issue.day));
        if (value) value[key] = null;
      }
    }
    // Use the same account and price date for the exposure and the unrealised result.
    let rates;
    for (const item of series.values()) {
      if (item.currency === 'USD') continue;
      rates ??= postedRates(data.rows);
      for (const [day, value] of item.days) {
        value.rate = rates.get(canonical([value.account, item.currency, quoteDay(day)]));
        if (value.exitValue) value.exitRate = rates.get(canonical([value.exitAccount, item.currency, day]));
      }
    }
    return { series: [...series.values()], from, to, skipped, unavailable };
  }

  function quoteDay(day) {
    const weekday = new Date(day * DAY_MS).getUTCDay();
    return weekday === 0 ? day - 2 : weekday === 6 ? day - 1 : day;
  }

  function checkedPriceDate(saved, day) {
    return saved?.ranges?.some(([from, to]) => day >= from && day <= to);
  }

  function missingPrice(item, saved, today) {
    let first = Infinity;
    for (const [day, value] of item.days) {
      if (value.at || !value.size || day >= today) continue;
      const date = quoteDay(day);
      if (!saved?.prices?.[date] && !checkedPriceDate(saved, date)) first = Math.min(first, date);
    }
    return first;
  }

  function parseCloses(response, today) {
    if (!Array.isArray(response?.data) || !response.data.length) throw Error('No daily prices available.');
    const prices = {};
    for (const line of response.data) {
      const fields = typeof line === 'string' ? line.split(',') : [];
      const day = dayNumber(fields[0]?.slice(0, 10)), price = Number(fields[4]);
      if (fields.length < 5 || !Number.isInteger(day) || dayText(day) !== fields[0].slice(0, 10) ||
          fields[0][10] !== 'T' || !Number.isFinite(price) || price <= 0 || prices[day] !== undefined) throw Error('Invalid daily price data.');
      if (day < today) prices[day] = price;
    }
    return prices;
  }

  function firstTier(info, market, today) {
    if (!info || info.Name !== market || (info.TierInfo != null && typeof info.TierInfo !== 'string')) return null;
    const match = /^(\d+(?:\.\d+)?)\s*%$/.exec(String(info.Margin).trim());
    if (!match) return null;
    const tier = info.TierInfo ? info.TierInfo.split('|')[0].split(',') : null;
    if (tier && (tier.length !== 4 || tier[0] !== '1')) return null;
    const marginPercent = Number((Number(match[1]) * (tier ? Number(tier[3]) : 1)).toFixed(8));
    if (!Number.isFinite(marginPercent) || marginPercent <= 0) return null;
    return { marginPercent, leverage: 100 / marginPercent, observedOn: dayText(today) };
  }

  function needsTerms(saved, account, today) {
    const tier = saved?.terms?.[account.key];
    return !tier?.observedOn && tier?.failedOn !== today;
  }

  async function readTier(market, marketID, today) {
    const response = await fetch('/UTSAPI.asmx/GetMarketInfo', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000), body: JSON.stringify({ MarketID: marketID }) });
    if (!response.ok) throw Error('Margin check failed: HTTP ' + response.status);
    const info = (await response.json()).d;
    if (info?.MarketID != null && Number(info.MarketID) !== marketID) return null;
    const now = Date.now(), tier = firstTier(info, market, today);
    if (tier && Math.floor(now / DAY_MS) === today) tier.observedAt = now;
    return tier;
  }

  function tierHistory(tier) {
    if (!tier?.observedOn) return [];
    const { history = [], ...latest } = tier;
    return [...history, latest];
  }

  const tierTime = tier => tier.observedAt ?? Date.parse(tier.observedOn);
  const leverageText = value => value == null ? 'N/A' : value > 0 && value < 0.005 ? '<0.01×' :
    value.toLocaleString('en-GB', { maximumFractionDigits: 2 }) + '×';

  function mergeTiers(local, incoming) {
    const samples = new Map();
    for (const source of [incoming, local]) {
      let last, index = 0;
      for (const sample of tierHistory(source)) {
        const { observedOn, observedAt, leverage, marginPercent } = sample;
        const time = tierTime(sample);
        // A browser can give two successive checks the same timestamp.
        index = time === last ? index + 1 : 0;
        last = time;
        samples.set(time + '/' + index, { observedOn, ...(observedAt != null ? { observedAt } : {}), leverage, marginPercent });
      }
    }
    const history = [...samples.values()].sort((a,b) => tierTime(a) - tierTime(b));
    const latest = history.pop();
    return history.length ? { ...latest, history } : latest;
  }

  async function loadPrices(item, account, today, current) {
    const key = item.key;
    const saved = await GM.getValue(key, null);
    const first = missingPrice(item, saved, today);
    const terms = needsTerms(saved, account, today);
    if ((!Number.isFinite(first) && !terms) || saved?.failedOn === today || item.conflict) return saved;
    const allowed = () => current() && !activeJob && brokerAccount()?.key === account.key && item.accounts.has(account.key);
    if (!allowed()) return saved;
    const next = { ...saved };
    try {
      if (item.marketID && saved?.marketID && item.marketID !== saved.marketID) throw Error('Market ID changed.');
      if (!next.marketID && item.marketID && item.betPer) {
        next.marketID = item.marketID; next.betPer = item.betPer;
      }
      if (!next.marketID || (!marketClass(item.market, next) && (terms || !next.prices))) {
        const response = await fetch('/UTSAPI.asmx/GetMarketQuote', { method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000),
          body: JSON.stringify({ groupID: '', keyword: item.market, portfolio: false, search: true, popular: false }) });
        if (!response.ok) throw Error('Market lookup failed: HTTP ' + response.status);
        const matches = (await response.json()).d?.filter(r => r.MarketName === item.market &&
          r.Currency?.replace(/-C$/, '') === item.currency && Number.isSafeInteger(r.MarketID) && r.MarketID > 0 && Number.isFinite(r.BetPer) && r.BetPer > 0);
        if (matches?.length === 1 && (!next.marketID || next.marketID === matches[0].MarketID)) {
          next.marketID = matches[0].MarketID; next.betPer = matches[0].BetPer;
          next.groupID = matches[0].SuperGroupID;
        } else if (!next.marketID) {
          await GM.setValue(key, { ...next, failedOn: today });
          return { ...next, failedOn: today };
        }
      }
      if (!allowed()) return saved;
      if (terms) {
        next.assetClass = marketClass(item.market, next);
        let tier;
        try {
          tier = await readTier(item.market, next.marketID, today);
        } catch { /* A missing margin schedule must not prevent loading daily prices. */ }
        if (!allowed()) return saved;
        next.terms = { ...next.terms, [account.key]: tier || { failedOn: today } };
      }
      if (!Number.isFinite(first)) {
        await GM.setValue(key, next);
        return next;
      }
      // The chart returns the latest N candles. One request covers every missing day for this market.
      const response = await GM.xmlHttpRequest({ method: 'GET', anonymous: true, redirect: 'error', responseType: 'json',
        url: 'https://charts.finsatechnology.com/data/day/' + next.marketID + '/mid?l=' + (today - first + 1) });
      if (response.status !== 200) throw Error('Chart request failed: HTTP ' + response.status);
      const prices = parseCloses(response.response, today);
      next.prices = { ...saved?.prices, ...prices };
      const ranges = saved?.ranges ? [...saved.ranges] : [];
      let from = first;
      while (ranges.length && ranges.at(-1)[1] >= from - 1) from = Math.min(from, ranges.pop()[0]);
      next.ranges = [...ranges, [from, today - 1]];
      delete next.failedOn;
      await GM.setValue(key, next);
      return next;
    } catch (error) {
      await GM.setValue(key, { ...next, failedOn: today });
      throw error;
    }
  }

  function streakName(market) {
    return market.replace(/ - (?:EXTENDED HOURS|Mini)$/i, '');
  }

  // Trade Nation's market groups identify the asset class even when different contracts have similar margins.
  function marketClass(market, saved) {
    if ([2, 5, 7, 36, 200].includes(saved?.groupID)) return 'Shares';
    const group = { 1: 'Indices', 20: 'FX', 32: 'Metals', 33: 'Bonds', 35: 'Energy', 41: 'Cryptocurrency', 42: 'Soft commodities' }[saved?.groupID];
    if (group || saved?.assetClass) return group || saved.assetClass;
    const name = streakName(market);
    if (/^(?:US Tech 100|US 2000|US 500|Wall Street 30|Germany 40|UK 100|Euro Stocks 50|Japan 225|France 40|Hong Kong 50|South Africa 40|Spain 35|Switzerland 20|Australia 200)\b/i.test(name)) return 'Indices';
    return Object.hasOwn(TICKERS, name) ? 'Shares' : null;
  }

  // Symbol in history is the currency sign. These display codes come from the product list and chart lookup.
  const TICKERS = {
    'ALIBABA GROUP': 'BABA', ALPHABET: 'GOOG', 'AMAZON COM': 'AMZN', AMD: 'AMD', APPLE: 'AAPL',
    'ARM HOLDINGS PLC': 'ARM', 'ASML HOLDING NV': 'ASML', 'BAKER HUGHES': 'BKR', 'BERKSHIRE CL B SHARES': 'BRK.B',
    'BOOKING HOLDINGS INC': 'BKNG', 'BROADCOM LTD': 'AVGO', CITIGROUP: 'C', 'CORNING INC': 'GLW',
    'DELL TECHNOLOGIES INC': 'DELL', 'ELI LILLY': 'LLY', HALLIBURTON: 'HAL', 'INTEL CORP': 'INTC',
    'LOEWS CORP': 'L', 'META PLATFORMS INC': 'META', 'MICRON TECHNOLOGY': 'MU', MICROSOFT: 'MSFT',
    'NETFLIX INC': 'NFLX', 'NIKE INC': 'NKE', 'NOVO NORDISK AS': 'NOVOB', 'NVIDIA CORP': 'NVDA',
    ORACLE: 'ORCL', 'PALANTIR TECHNOLOGIES INC': 'PLTR', QUALCOMM: 'QCOM', 'ROBINHOOD MARKETS': 'HOOD',
    SCHLUMBERGER: 'SLB', 'SK HYNIX ADR': 'SKHYV', SPACEX: 'SPCX', 'SUPER MICRO COMPUTER INC': 'SMCI',
    'TAIWAN SEMICONDUCTOR MANUFACTURING': 'TSM', 'TESLA INC': 'TSLA', 'WESTERN DIGITAL': 'WDC',
    'US Tech 100': 'USTEC', 'US 500': 'US500', 'UK 100': 'UK100', 'Germany 40': 'DE40',
  };

  async function priceCache(series) {
    if (!series.length) return {};
    const tickerKey = item => TICKER_PREFIX + streakName(item.market);
    const cache = await GM.getValues([...new Set(series.flatMap(item => [item.key, tickerKey(item)]))]);
    const additions = {};
    for (const item of series) {
      const key = tickerKey(item), name = streakName(item.market);
      item.ticker = Object.hasOwn(TICKERS, name) ? TICKERS[name] : cache[key];
      if (item.ticker && item.ticker !== cache[key]) additions[key] = item.ticker;
    }
    if (Object.keys(additions).length) await GM.setValues(additions);
    return cache;
  }

  function marketLabel(name, ticker) {
    return ticker || name.replace(/[^\p{L}]/gu, '').slice(0, 4).toUpperCase() || name;
  }

  function marketTitle(name, ticker, marketID) {
    return ticker ? name : name + ' · Ticker unavailable' + (marketID ? ' · TN ' + marketID : '');
  }

  function possibleClosures(series, cache, cutoff) {
    const dates = new Map(), closures = new Map();
    for (const item of series) {
      const name = streakName(item.market), saved = cache[item.key];
      const reliable = saved && !item.conflict && !saved.failedOn && (!item.marketID || item.marketID === saved.marketID);
      for (const [day, value] of item.days) {
        if (day >= cutoff || !value.size || value.at || quoteDay(day) !== day) continue;
        if (!dates.has(day)) dates.set(day, new Map());
        const markets = dates.get(day);
        // Count a combined instrument once. Every component must have a checked gap.
        const gap = reliable && !saved.prices?.[day] && checkedPriceDate(saved, day);
        markets.set(name, (markets.get(name) ?? true) && Boolean(gap));
      }
    }
    for (const [day, markets] of dates) {
      if (markets.size < 3) continue;
      const missing = [...markets.values()].filter(Boolean).length;
      if (missing * 5 >= markets.size * 4) closures.set(day, { missing, total: markets.size });
    }
    return closures;
  }

  function streakRows(series, cache) {
    const rows = new Map();
    const sum = (a, b) => a == null || b == null ? null : addMoney(a, b);
    const maxima = new Map();
    for (const item of series) {
      const name = streakName(item.market), saved = cache[item.key];
      const marketID = !item.conflict && (item.marketID || saved?.marketID);
      const assetClass = marketClass(item.market, saved) || 'Unclassified';
      if (!rows.has(name)) rows.set(name, { name, ticker: item.ticker, marketID, assetClass, days: new Map() });
      const row = rows.get(name), days = row.days;
      if (row.marketID !== marketID) row.marketID = null;
      if (row.assetClass !== assetClass) row.assetClass = 'Unclassified';
      for (const [day, value] of item.days) {
        if (!days.has(day)) days.set(day, { cents: 0, exit: true, funding: 0, realised: 0, openPL: 0, soldCents: 0 });
        const point = days.get(day);
        point.funding = sum(point.funding, value.funding);
        point.realised = sum(point.realised, value.realised);
        if (value.clipped) point.clipped = true;
        const conflict = item.conflict || item.marketID && saved?.marketID && item.marketID !== saved.marketID;
        const foreign = item.currency !== 'USD';
        if (value.exitValue !== undefined) {
          const invalid = conflict || item.betPer && saved?.betPer && item.betPer !== saved.betPer || foreign && !value.exitRate?.numerator;
          point.soldCents = sum(point.soldCents, invalid ? null : contractCents(value.exitValue, item.betPer || saved?.betPer, value.exitRate));
        }
        if (value.size === 0n) continue;
        if (value.at) point.open = true;
        const date = quoteDay(day);
        const price = conflict ? null : saved?.prices?.[date];
        let cents = null;
        if (value.at) cents = foreign ? null : value.notional;
        else if (!foreign || value.rate?.numerator) cents = closingValue(value.size, price, saved?.betPer, 0n, value.rate);
        if (foreign && !value.at) {
          const local = closingValue(value.size, price, saved?.betPer);
          point.local = local === null || point.local === null ? null : addMoney(point.local || 0, local);
          point.rate = point.exit || point.rate === value.rate?.label ? value.rate?.label : null;
        }
        if (!point.exit && (point.currency !== item.currency || point.at !== value.at)) point.cents = point.local = null;
        point.exit = false; point.currency = item.currency; point.at = value.at; point.quoteDay = date;
        point.cents = sum(point.cents, cents);
        point.openPL = point.cents === null ? null : sum(point.openPL, contractOpenPL(item, value, saved, price));
      }
    }
    for (const row of rows.values()) {
      row.streaks = [];
      let streak;
      for (const day of [...row.days.keys()].sort((a, b) => a - b)) {
        const point = row.days.get(day);
        if (!streak || day > streak.to + 1 || row.days.get(streak.to).exit) {
          streak = { from: day, to: day, funding: 0, realised: 0, soldCents: 0, clipped: !!point.clipped, peak: null };
          row.streaks.push(streak);
        }
        streak.to = day;
        if (point.open) streak.open = true;
        streak.closed = point.exit && !streak.open;
        streak.funding = sum(streak.funding, point.funding);
        // Closing part of a position moves its result from open to realised P/L.
        streak.realised = sum(streak.realised, point.realised);
        streak.soldCents = sum(streak.soldCents, point.soldCents);
        point.streak = streak;
        if (point.exit) point.openPL = null;
        point.plPercent = point.cents > 0 && point.openPL != null ? point.openPL / point.cents * 100 : null;
        point.colour = streakColour(point.plPercent);
        const gross = sum(streak.soldCents, point.cents);
        point.totalPL = sum(streak.realised, point.exit ? 0 : point.openPL);
        point.totalPercent = gross > 0 && point.totalPL != null ? point.totalPL / gross * 100 : null;
        // Compare signed USD cents in date order so a repeated close keeps its first marker.
        if (point.totalPL != null) {
          streak.hasPL = true;
          if (point.totalPL > (row.days.get(streak.profitDay)?.totalPL ?? 0)) streak.profitDay = day;
          if (point.totalPL < (row.days.get(streak.lossDay)?.totalPL ?? 0)) streak.lossDay = day;
        }
        if (point.cents === null) streak.missingValues = true;
        if (!point.exit && point.cents !== null && (streak.peak === null || point.cents > streak.peak)) {
          streak.peak = point.cents;
          streak.peakDay = day;
          maxima.set(row.assetClass, Math.max(maxima.get(row.assetClass) || 0, point.cents));
        }
      }
    }
    return { rows: [...rows.values()], maxima };
  }

  function streakMargin(row, day, series, cache) {
    const point = row.days.get(day);
    if (!point || point.exit || !(point.cents > 0)) return null;
    const dates = new Set();
    let total = 0n, holding = 0;
    for (const item of series) {
      if (streakName(item.market) !== row.name) continue;
      const value = item.days.get(day);
      if (!value || value.size === 0n) continue;
      const saved = cache[item.key];
      if (!saved || item.conflict || item.marketID && item.marketID !== saved.marketID ||
          item.betPer && item.betPer !== saved.betPer) return null;
      let rate;
      for (const account of value.account ? [value.account] : item.accounts) {
        const history = tierHistory(saved.terms?.[account]);
        // Before the first check, assume the earliest observed rate. Never replace an older known rate with today's.
        const tier = history.findLast(t => value.at ? tierTime(t) <= value.at : t.observedOn <= dayText(day)) || history[0];
        if (!tier || rate != null && rate !== tier.marginPercent) return null;
        rate = tier.marginPercent;
        dates.add(tier.observedOn);
      }
      const cents = value.at ? value.notional : closingValue(value.size, saved.prices?.[point.quoteDay], saved.betPer, 0n, value.rate);
      const scaled = rate > 0 && quantity(rate.toFixed(8));
      if (!scaled || cents == null) return null;
      holding = addMoney(holding, cents);
      total += BigInt(cents) * scaled;
    }
    // Weight each contract by its own USD holding and round once, after adding the components.
    const cents = roundedCents(total, 10000000000n);
    if (holding !== point.cents || cents === null) return null;
    return { cents, percent: Number((Number(total) / holding / 1e8).toFixed(8)), dates: [...dates].sort() };
  }

  function contractOpenPL(item, value, saved, price) {
    if (value.basis == null || item.conflict || item.marketID && saved?.marketID && item.marketID !== saved.marketID ||
        item.betPer && saved?.betPer && item.betPer !== saved.betPer) return null;
    if (!value.at) return closingValue(value.net, price, saved?.betPer, value.basis, value.rate);
    const unit = quantity(item.betPer || saved?.betPer);
    const divisor = unit && unit * 1000000n;
    return divisor && value.signedNotional != null && item.currency === 'USD'
      ? roundedCents(BigInt(value.signedNotional) * divisor - value.basis, divisor) : null;
  }

  function streakColour(percent) {
    if (percent == null) return null;
    // Give small moves a visible tint while keeping large moves on a continuous scale.
    const magnitude = Math.abs(percent);
    const weight = Math.sqrt(magnitude / (magnitude + 5));
    const target = percent < 0 ? [192, 97, 103] : [36, 149, 123];
    return 'rgb(' + [96, 132, 164].map((base, i) => (base + weight * (target[i] - base)).toFixed(2)).join(' ') + ')';
  }

  function streakFill(days, day) {
    const { colour, streak } = days.get(day);
    if (!colour) return '#9ca9b6';
    const adjacent = point => point?.streak === streak && point.colour || colour;
    const left = adjacent(days.get(day - 1)), right = adjacent(days.get(day + 1));
    // Both sides of a day boundary use the same blend. The centre keeps the day's own colour.
    return left === colour && right === colour ? colour :
      `linear-gradient(to right, ${left} -35%, ${colour} 35% 65%, ${right} 135%)`;
  }

  function streakPercent(percent, signDisplay = 'exceptZero') {
    if (percent == null) return 'N/A';
    const digits = Math.abs(percent) < 0.01 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 };
    return percent.toLocaleString('en-GB', { ...digits, signDisplay }) + '%';
  }

  function streakPLText({ openPL, plPercent }, money = formatMoney) {
    if (openPL == null) return 'Open P/L N/A';
    return 'Open P/L ' + (openPL > 0 ? '+' : '') + money(openPL) + ' / ' + streakPercent(plPercent);
  }

  function streakExtremes(days, streak, shortDay, money = formatMoney) {
    const label = (name, day) => {
      const { totalPL, totalPercent } = days.get(day);
      return name + ' ' + streakPercent(totalPercent, 'never') + ' on ' + shortDay(day, streak) + ' · ' + money(Math.abs(totalPL));
    };
    return {
      profit: streak.profitDay != null ? label('Peak profit', streak.profitDay) :
        streak.hasPL ? 'No profitable day recorded' : 'Peak profit N/A',
      loss: streak.lossDay != null ? label('Max loss', streak.lossDay) : null,
    };
  }

  function shareHoldings(rows, points) {
    const daily = new Map(points.map(p => [p.day, { day: p.day, equity: p.cents, reported: p.reported, holding: 0 }]));
    for (const row of rows) {
      if (row.assetClass !== 'Shares' && row.assetClass !== 'Unclassified') continue;
      for (const [day, point] of row.days) {
        const total = daily.get(day);
        if (!total || total.holding === null || point.exit) continue;
        total.holding = row.assetClass === 'Unclassified' || point.cents == null ? null : addMoney(total.holding, point.cents);
      }
    }
    let peak, last;
    for (const item of daily.values()) {
      last = item;
      if (item.holding != null && item.equity > 0 && (!peak || item.holding / item.equity > peak.holding / peak.equity)) peak = item;
    }
    return { daily, last, peak };
  }

  function holdingPercent(cents, equity) {
    if (cents == null || !(equity > 0)) return 'N/A';
    const percent = 100 * cents / equity;
    return percent > 0 && percent < 0.05 ? '<0.1%' : percent.toLocaleString('en-GB', { maximumFractionDigits: 1 }) + '%';
  }

  function visibleStreaks(rows, from, to, firstDot = from, lastDot = to) {
    const visible = [];
    for (const row of rows) {
      let active;
      for (const streak of row.streaks) {
        if (streak.from > to) break;
        if (streak.to < from) continue;
        // An exit occupies only the dot at the centre of its day.
        if (row.days.get(streak.to).exit && (streak.to < firstDot || streak.from === streak.to && streak.to > lastDot)) continue;
        if (!active || streak.to - streak.from > active.to - active.from) active = streak;
      }
      if (active) visible.push({ row, active });
    }
    return visible.sort((a, b) => a.active.from - b.active.from || a.row.name.localeCompare(b.row.name, 'en-GB'));
  }

  function streakHeight(cents, maximum) {
    // A single large holding can otherwise compress smaller positions into thin lines.
    const ratio = cents / (maximum || 1);
    return 2 + (STREAK_HEIGHT - 2) * (Math.log1p(20 * ratio) / Math.log1p(20));
  }

  function streakShape(days, day, maximum) {
    const point = days.get(day), w = STREAK_DAY, h = STREAK_HEIGHT;
    const inset = value => Math.round((h - streakHeight(value, maximum)) * 50) / 100;
    const y = inset(point.cents);
    const edge = neighbour => neighbour?.streak === point.streak && !neighbour.exit && neighbour.cents !== null
      ? (inset(neighbour.cents) + y) / 2 : y;
    const left = edge(days.get(day - 1)), right = edge(days.get(day + 1));
    // The two quadratic curves meet at the day's value, with matching slopes at both day boundaries.
    return `path("M0 ${left} Q${w/4} ${y} ${w/2} ${y} T${w} ${right} V${h-right} Q${3*w/4} ${h-y} ${w/2} ${h-y} T0 ${h-left} Z")`;
  }

  function streakSidebar(streak, money = formatMoney) {
    const count = streak.to - streak.from + 1;
    const cost = 'cost ' + (streak.funding > 0 ? '+' : '') + money(streak.funding);
    return {
      text: 'for ' + count + (count === 1 ? ' day' : ' days') + '\n' + cost,
      costs: 'Streak ' + cost,
    };
  }

  function streakResult(streak, money = formatMoney) {
    const { realised, funding, clipped } = streak;
    if (!streak.closed) return '';
    const label = clipped ? 'P/L in selected period ' : 'P/L ';
    if (realised == null || funding == null) return label + money(realised) + ' · Net funding ' + money(funding) + ' · Net N/A';
    const amount = money(Math.abs(funding));
    const percent = realised > 0 ? 100 * Math.abs(funding) / realised : null;
    const share = percent === null ? '' : percent > 0 && percent < 0.05 ? '<0.1% ' :
      percent.toLocaleString('en-GB', { maximumFractionDigits: 1 }) + '% ';
    const kind = funding > 0 ? 'refund' : 'cost';
    return label + money(realised) + (funding > 0 ? ' + ' : ' − ') + share + kind + ' (' + amount + ') = ' + money(addMoney(realised, funding));
  }

  function postedRates(rows) {
    const rates = new Map();
    for (const row of rows) {
      if (row.category !== 'Conversion' || !row.convertedGroup || row.currency === 'USD' || row.issue) continue;
      const text = row.raw.Description, quote = text.split(' @ ')[1], rate = quantity(quote);
      if (!rate) continue;
      const key = canonical([row.accountKey, row.currency, dayNumber(row.day)]);
      const previous = rates.get(key);
      if (previous?.ms > row.ms) continue;
      const direct = text.includes('to USD-C');
      const numerator = direct ? rate : 100000000n, denominator = direct ? 100000000n : rate;
      if (previous?.ms === row.ms && (previous.numerator !== numerator || previous.denominator !== denominator)) {
        rates.set(key, { ms: row.ms });
      } else {
        const label = direct ? '1 ' + row.currency + ' = ' + quote + ' USD' : '1 USD = ' + quote + ' ' + row.currency;
        rates.set(key, { ms: row.ms, numerator, denominator, label });
      }
    }
    return rates;
  }

  function accountValues(data, accounts, selected, cache, zone) {
    const points = [], snapshots = accounts.map(a => !a.incomplete && a.positions);
    const result = { points, latest: null };
    if (!accounts.length || snapshots.some(s => !s)) return result;
    const dates = snapshots.map(s => dayNumber(dayAt(s.at, zone)));
    const last = Math.min(...dates);
    if (dates.every(d => d === last) && snapshots.every(s => Number.isSafeInteger(s.equity))) {
      result.latest = { day: last, cents: snapshots.reduce((n, s) => addMoney(n, s.equity), 0), reported: true };
    }
    if (selected.skipped || accounts.some(a => !a.coverageFrom)) return result;
    const first = Math.max(selected.from, ...accounts.map(a => dayNumber(dayAt(Date.parse(a.coverageFrom), zone))));
    const end = Math.min(selected.to, last - 1);
    const totals = new Map();
    for (const account of accounts) {
      // Broker balances include cash movements and adjustments. Only the final USD balance of each day is needed.
      const entries = data.rows.filter(r => r.accountKey === account.key && r.currency === 'USD' && r.day)
        .sort((a, b) => a.ms - b.ms);
      let i = 0, cash = null;
      for (let day = first; day <= end; day++) {
        const date = dayText(day);
        while (i < entries.length && entries[i].day <= date) {
          const stamp = entries[i].ms, amounts = new Map();
          const batch = [];
          let valid = true, debits = false, credits = false;
          do {
            const row = entries[i++], after = minor(row.raw.Balance);
            if (after === null || row.cents === null) { valid = false; continue; }
            debits ||= row.cents < 0; credits ||= row.cents > 0;
            batch.push({ after, cents: row.cents, conversion: row.category === 'Conversion' });
            const before = addMoney(after, -row.cents);
            amounts.set(before, (amounts.get(before) || 0) - 1);
            amounts.set(after, (amounts.get(after) || 0) + 1);
          } while (i < entries.length && entries[i].ms === stamp);
          // Rounded FX postings can differ by a penny. A batch in one direction still has a unique final balance.
          if (!valid) { cash = null; continue; }
          if (debits !== credits) {
            batch.sort((a, b) => debits ? b.after - a.after : a.after - b.after);
            cash = batch.every((r, j) => !j || Math.abs(r.after - r.cents - batch[j - 1].after) <= (r.conversion ? 1 : 0))
              ? batch.at(-1).after : null;
            continue;
          }
          // For mixed directions, cancel matching before and after balances without relying on reference order.
          const ends = [...amounts].filter(([, n]) => n);
          cash = ends.length === 2 && ends.every(([, n]) => Math.abs(n) === 1)
            ? ends.find(([, n]) => n === 1)[0] : amounts.size === 1 ? batch[0].after : null;
        }
        const previous = totals.get(day);
        totals.set(day, cash === null || previous === null ? null : addMoney(previous || 0, cash));
      }
    }
    for (const item of selected.series) {
      const saved = cache[item.key];
      for (const [day, value] of item.days) {
        if (value.size === 0n || totals.get(day) == null) continue;
        const date = quoteDay(day);
        const pl = item.currency !== 'USD' && !value.rate?.numerator || item.conflict || item.marketID && item.marketID !== saved?.marketID
          ? null : closingValue(value.net, saved?.prices?.[date], saved?.betPer, value.basis, value.rate);
        totals.set(day, pl === null ? null : addMoney(totals.get(day), pl));
      }
    }
    for (const [day, cents] of totals) if (cents !== null) points.push({ day, cents });
    if (result.latest && last >= selected.from && last <= selected.to) points.push(result.latest);
    let peak;
    for (const point of points) {
      if (!result.low || point.cents < result.low.cents) result.low = point;
      if (!peak || point.cents > peak.cents) peak = point;
      const fall = addMoney(peak.cents, -point.cents);
      if (!result.fall || fall > result.fall.cents) result.fall = { peak, bottom: point, cents: fall };
    }
    result.high = peak;
    return result;
  }

  function transferSummary(data, filter, overrides = {}) {
    const all = data.rows.filter(row => row.category === 'Transfer').map(row => {
      const key = recordKey(row.accountKey, row.raw), saved = overrides[key];
      const stale = Boolean(saved && saved.fingerprint !== canonical(row.raw));
      const valid = row.cents !== null && Boolean(row.day) && !row.issue &&
        (row.cents > 0 && /^Online Transfer Cash In$/i.test(row.raw.Description.trim()) && row.raw.Action.trim().toLowerCase() === 'fund receivable' ||
         row.cents < 0 && /^Online Transfer Cash Out$/i.test(row.raw.Description.trim()) && row.raw.Action.trim().toLowerCase() === 'fund payable');
      return { ...row, key, stale, valid, mode: saved && !stale ? saved.mode : 'auto', fingerprint: canonical(row.raw) };
    });
    // ponytail: cash movements are few; index by currency/amount if quadratic pairing becomes costly.
    const candidates = new Map(all.map(row => [row.key, !row.valid || row.stale || row.mode === 'external' ? [] : all.filter(other =>
      other.valid && !other.stale && other.mode !== 'external' && other.accountKey !== row.accountKey &&
      other.currency === row.currency && other.cents === -row.cents && Math.abs(other.ms - row.ms) <= 1000)]));
    for (const row of all) {
      const matches = candidates.get(row.key);
      row.pair = matches.length === 1 && candidates.get(matches[0].key).length === 1 ? matches[0] : null;
      row.internal = row.valid && !row.stale && (row.mode === 'internal' || Boolean(row.pair));
    }
    const rows = all.filter(row => (!filter.account || row.accountKey === filter.account) &&
      (!row.day || row.day >= filter.from && row.day <= filter.to)).sort((a,b) => (b.ms || 0) - (a.ms || 0));
    const totals = new Map();
    for (const row of rows) {
      if (!row.valid) continue;
      if (!totals.has(row.currency)) totals.set(row.currency, { deposits: 0, withdrawals: 0, net: 0, internal: 0 });
      const total = totals.get(row.currency);
      if (row.internal) { total.internal++; continue; }
      const field = row.cents > 0 ? 'deposits' : 'withdrawals';
      total[field] = addMoney(total[field], Math.abs(row.cents));
      total.net = addMoney(total.net, row.cents);
    }
    if (!totals.size) totals.set('USD', { deposits: 0, withdrawals: 0, net: 0, internal: 0 });
    return { rows, totals };
  }

  function validateRaw(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('A transaction must be an object.');
    if (!/^[\w.-]{1,100}$/.test(String(raw.RefID ?? ''))) throw Error('A transaction has no usable reference.');
    if (typeof raw.TransactionDate !== 'string' || !/^[A-Z]{3}$/.test(String(raw.Currency || ''))) throw Error('A transaction has an invalid date or currency field.');
    if (typeof raw.Action !== 'string' || typeof raw.Description !== 'string') throw Error('A transaction has invalid descriptive fields.');
  }

  function validateAccount(account) {
    if (!account || !Object.hasOwn(BROKERS, account.source) || !/^\d{1,30}$/.test(String(account.id)) || account.key !== account.source + ':' + account.id) throw Error('Unsupported or invalid account.');
  }

  function validPositions(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.rows) || !Number.isSafeInteger(snapshot.at) || snapshot.at <= 0 || snapshot.at > Date.now()) return false;
    if (snapshot.equity != null && !Number.isSafeInteger(snapshot.equity)) return false;
    const ids = new Set();
    for (const r of snapshot.rows) {
      if (!r || !Number.isSafeInteger(r.id) || r.id <= 0 || ids.has(r.id) ||
          !Number.isSafeInteger(r.marketID) || r.marketID <= 0 || typeof r.market !== 'string' || !r.market.trim() ||
          typeof r.currency !== 'string' || !/^[A-Z]{3}$/.test(r.currency) ||
          !Number.isSafeInteger(r.opened) || r.opened <= 0 || r.opened > snapshot.at ||
          ![-1, 1].includes(r.side) || !Number.isFinite(r.entry) || r.entry <= 0 ||
          !Number.isFinite(r.size) || r.size <= 0 || !(r.betPer === null || Number.isFinite(r.betPer) && r.betPer > 0) ||
          !(r.notional === null || Number.isSafeInteger(r.notional) && r.notional > 0)) return false;
      ids.add(r.id);
    }
    return true;
  }

  function openPositions(account) {
    // Read the platform's existing position list once. Summary rows repeat the individual trades.
    try {
      const proxy = unsafeWindow.ConnectionProxy, positions = proxy.lastAccountPositions;
      if (String(proxy.lastAccountSummary?.AccountID) !== account.id || proxy.tradingAccountType?.toUpperCase() !== BROKERS[account.source].label.toUpperCase() ||
          proxy.unstableConnection || positions?.Status !== 0 || !Array.isArray(positions.Records) ||
          positions.TotalRecords !== positions.Records.length || positions.Records.some(r => typeof r.IsTotal !== 'boolean')) return null;
      const rows = [];
      for (const r of positions.Records) {
        if (r.IsTotal) continue;
        const currency = r.CurrencyCode.replace(/-C$/, '');
        rows.push({ id: r.PositionID, market: r.MarketName, marketID: r.MarketID, currency, entry: r.OpeningPriceDecimal,
          side: r.Direction === 'Buy' ? 1 : r.Direction === 'Sell' ? -1 : null,
          opened: /Z$/.test(r.CreationTimeUTC) ? Date.parse(r.CreationTimeUTC) : NaN,
          size: typeof r.Stake === 'number' ? Math.abs(r.Stake) : NaN, betPer: r.BetPer > 0 ? r.BetPer : null,
          notional: currency === 'USD' && Number.isFinite(r.NotionalValue) && r.NotionalValue ? Math.round(Math.abs(r.NotionalValue) * 100) : null });
      }
      const valuation = proxy.lastAccountSummary.AccountValuation;
      const snapshot = { at: Date.now(), rows, equity: Number.isFinite(valuation) ? Math.round(valuation * 100) : null };
      return validPositions(snapshot) ? snapshot : null;
    } catch { return null; }
  }

  function fullTabURL(value) {
    const message = 'Enter an HTTPS page URL without credentials, query parameters or a fragment.';
    if (typeof value !== 'string' || !/^https:\/\/[^/]/i.test(value) || /[\\\s?#]/.test(value)) throw Error(message);
    let url;
    try { url = new URL(value); } catch { throw Error(message); }
    if (url.username || url.password) throw Error(message);
    return url.href;
  }

  function preferences(value = {}) {
    const settings = { weekStart: value.weekStart ?? 0, zone: value.zone || '', reminderDays: value.reminderDays ?? 3, usdSymbol: value.usdSymbol ?? '$', period: value.period ?? '30', account: value.account ?? '', gainThreshold: value.gainThreshold ?? 60, lossThreshold: value.lossThreshold ?? 40 };
    settings.sourceSize = value.sourceSize == null ? null : { width: value.sourceSize.width, height: value.sourceSize.height };
    if (settings.sourceSize && (Array.isArray(value.sourceSize) || !Object.values(settings.sourceSize).every(size => typeof size === 'number' && Number.isFinite(size) && size > 0 && size <= 10000))) throw Error('Invalid saved JSON window size.');
    if (value.tradesOnly != null && typeof value.tradesOnly !== 'boolean') throw Error('Invalid trades only preference.');
    settings.transactionFilter = value.transactionFilter ?? (value.tradesOnly ? 'trades' : 'all');
    selectedTransactionTypes(settings.transactionFilter);
    settings.tradesOnly = settings.transactionFilter === 'trades';
    settings.fullTabURL = value.fullTabURL == null ? 'https://trading.cvladan.com/' : fullTabURL(value.fullTabURL);
    settings.openInNewTab = value.openInNewTab ?? false;
    if (typeof settings.openInNewTab !== 'boolean') throw Error('Invalid new tab preference.');
    settings.calendarMonth = value.calendarMonth ?? '';
    if (typeof settings.calendarMonth !== 'string' || settings.calendarMonth && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(settings.calendarMonth)) throw Error('Invalid saved calendar month.');
    const overrides = value.transferOverrides ?? {};
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw Error('Invalid transfer classifications.');
    settings.transferOverrides = Object.fromEntries(Object.entries(overrides).map(([key, item]) => {
      if (!/^svko-stats:record:trade-nation-(?:cfd|spread):\d{1,30}:[\w.-]{1,100}$/.test(key) || !item || !['internal', 'external'].includes(item.mode) || typeof item.fingerprint !== 'string') throw Error('Invalid transfer classification.');
      return [key, { mode: item.mode, fingerprint: item.fingerprint }];
    }));
    if (![0, 1].includes(settings.weekStart)) throw Error('Choose Sunday or Monday as the first calendar day.');
    if (settings.zone) new Intl.DateTimeFormat('en-GB', { timeZone: settings.zone }).format();
    if (!Number.isInteger(settings.reminderDays) || settings.reminderDays < 1 || settings.reminderDays > 365) throw Error('Enter a reminder interval from 1 to 365 days.');
    if (!['$', 'US$'].includes(settings.usdSymbol)) throw Error('Choose $ or US$ for USD amounts.');
    for (const field of ['gainThreshold', 'lossThreshold']) if (typeof settings[field] !== 'number' || settings[field] < 0 || minor(String(settings[field])) === null) throw Error('Enter non-negative calendar thresholds with at most two decimal places.');
    if (typeof settings.account !== 'string') throw Error('Invalid saved account selection.');
    if (!['today', 'yesterday', '7', '30', '90', 'year', 'all', 'custom'].includes(settings.period)) throw Error('Invalid saved period.');
    if (settings.period === 'custom') {
      for (const field of ['customFrom', 'customTo']) {
        const date = value[field], ms = Date.parse(date + 'T00:00:00Z');
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) throw Error('Invalid saved custom dates.');
        settings[field] = date;
      }
      if (settings.customFrom > settings.customTo) throw Error('Invalid saved custom date range.');
      // Older builds can still open the saved dates without understanding month presets.
      if (value.monthPreset === 'this-month' || value.monthPreset === 'past-month' ||
          value.monthPreset === settings.customFrom.slice(0, 7) && settings.customFrom.endsWith('-01') && monthRange(value.monthPreset).to === settings.customTo) {
        settings.monthPreset = value.monthPreset;
      }
    }
    return settings;
  }

  function marketBackup(keys, values) {
    const contracts = [], tickers = [];
    for (const key of keys) {
      if (key.startsWith(TICKER_PREFIX)) {
        tickers.push([key.slice(TICKER_PREFIX.length), values[key]]);
      } else if (key.startsWith(PRICE_PREFIX + '[') && values[key]?.marketID) {
        const [source, market, currency] = JSON.parse(key.slice(PRICE_PREFIX.length));
        const { marketID, betPer, groupID, assetClass, prices = {}, ranges = [], terms = {} } = values[key];
        // Retry flags belong to the browser that made the request.
        contracts.push({ source, market, currency, marketID, betPer, groupID, assetClass, prices, ranges,
          terms: Object.fromEntries(Object.entries(terms).filter(([, tier]) => tier.observedOn)) });
      }
    }
    return { contracts, tickers: Object.fromEntries(tickers) };
  }

  function validateMarketData(data, accounts) {
    const object = x => x && typeof x === 'object' && !Array.isArray(x);
    const name = x => typeof x === 'string' && x.trim() && !/[\x00-\x1f]/.test(x);
    const positive = x => Number.isFinite(x) && x > 0;
    const today = Math.floor(Date.now() / DAY_MS);
    const day = n => Number.isInteger(n) && n >= 0 && n < today;
    if (!Array.isArray(data?.contracts) || !object(data.tickers)) throw Error('Invalid market data in the JSON archive.');
    for (const [market, ticker] of Object.entries(data.tickers)) {
      if (!name(market) || !name(ticker) || ticker.length > 40) throw Error('Invalid ticker in the JSON archive.');
    }
    const seen = new Set();
    for (const c of data.contracts) {
      if (!object(c) || typeof c.source !== 'string' || !Object.hasOwn(BROKERS, c.source) || !name(c.market) ||
          typeof c.currency !== 'string' || !/^[A-Z]{3}$/.test(c.currency) || !Number.isSafeInteger(c.marketID) || c.marketID <= 0 ||
          !positive(c.betPer) || c.groupID != null && !Number.isSafeInteger(c.groupID) ||
          c.assetClass != null && !['Shares','Indices','FX','Metals','Bonds','Energy','Cryptocurrency','Soft commodities'].includes(c.assetClass) ||
          !object(c.prices) || !Array.isArray(c.ranges) || !object(c.terms)) throw Error('Invalid market contract in the JSON archive.');
      const key = priceKey(c.source, c.market, c.currency);
      if (seen.has(key)) throw Error('Duplicate market contract in the JSON archive.');
      seen.add(key);
      for (const [date, price] of Object.entries(c.prices)) {
        if (!day(Number(date)) || String(Number(date)) !== date || !positive(price)) throw Error('Invalid daily closing price in the JSON archive.');
      }
      for (const range of c.ranges) {
        if (!Array.isArray(range) || range.length !== 2 || !range.every(day) || range[0] > range[1]) throw Error('Invalid price coverage in the JSON archive.');
      }
      for (const [account, tier] of Object.entries(c.terms)) {
        if (!accounts.has(account) || !account.startsWith(c.source + ':') || !tier?.observedOn ||
            tier.history !== undefined && !Array.isArray(tier.history)) throw Error('Invalid margin terms in the JSON archive.');
        let previous = -1;
        for (const sample of tierHistory(tier)) {
          const date = typeof sample?.observedOn === 'string' ? dayNumber(sample.observedOn) : NaN;
          if (!Number.isInteger(date) || date < 0 || date > today || dayText(date) !== sample.observedOn ||
              !positive(sample.marginPercent) || !positive(sample.leverage) || Math.abs(sample.marginPercent * sample.leverage - 100) > 1e-8 ||
              sample.history !== undefined || !Number.isSafeInteger(tierTime(sample)) || Math.floor(tierTime(sample) / DAY_MS) !== date ||
              tierTime(sample) < previous || tierTime(sample) > Date.now()) throw Error('Invalid margin terms in the JSON archive.');
          previous = tierTime(sample);
        }
      }
    }
  }

  function validateArchive(value) {
    if (!value || value.format !== 'svko-trading-statistics' || ![1, 2, 3].includes(value.schemaVersion) || !Array.isArray(value.accounts) || !Array.isArray(value.records)) throw Error('Unsupported JSON archive format.');
    const accounts = new Set();
    for (const account of value.accounts) {
      validateAccount(account);
      if (account.positions != null && !validPositions(account.positions)) throw Error('Invalid open positions in the JSON archive.');
      if (accounts.has(account.key)) throw Error('Duplicate account in the JSON archive.');
      for (const field of ['completedAt', 'coverageFrom', 'lastAttempt']) if (account[field] !== undefined && !Number.isFinite(Date.parse(account[field]))) throw Error('Invalid account coverage date.');
      if (account.completedAt && account.coverageFrom && Date.parse(account.coverageFrom) > Date.parse(account.completedAt)) throw Error('Invalid account coverage interval.');
      if (account.baseCurrency !== 'USD') throw Error('Only USD base accounts are supported.');
      accounts.add(account.key);
    }
    const seen = new Map();
    for (const row of value.records) {
      validateRaw(row.raw);
      if (!accounts.has(row.accountKey) || !Number.isFinite(Date.parse(row.fetchedAt))) throw Error('A transaction has an invalid account or retrieval date.');
      const key = recordKey(row.accountKey, row.raw);
      if (seen.has(key) && seen.get(key) !== canonical(row.raw)) throw Error('Conflicting references in the JSON archive.');
      seen.set(key, canonical(row.raw));
    }
    preferences(value.settings);
    if (value.conflicts && !Array.isArray(value.conflicts)) throw Error('Invalid conflict archive.');
    if ((value.audit !== undefined || value.schemaVersion >= 2) && !Array.isArray(value.audit)) throw Error('Invalid audit archive.');
    if (value.schemaVersion === 3) validateMarketData(value.marketData, accounts);
    const auditIds = new Set();
    for (const audit of value.audit || []) {
      if (!audit || typeof audit.id !== 'string' || !/^[\w-]{1,80}$/.test(audit.id) || auditIds.has(audit.id) || !accounts.has(audit.accountKey) || !['change', 'reconciliation'].includes(audit.kind) || !Number.isFinite(Date.parse(audit.at)) || !Array.isArray(audit.details) || typeof audit.reviewed !== 'boolean') throw Error('Invalid audit entry.');
      if (audit.warningDeleted !== undefined && (audit.kind !== 'change' || audit.warningDeleted !== true)) throw Error('Invalid source change history.');
      if (audit.details.some(d => !d || typeof d.field !== 'string' || typeof d.before !== 'string' || typeof d.after !== 'string')) throw Error('Invalid audit field difference.');
      if (audit.kind === 'change') {
        validateRaw(audit.previous?.raw); validateRaw(audit.incoming?.raw);
        if (audit.previous.accountKey !== audit.accountKey || audit.incoming.accountKey !== audit.accountKey || String(audit.previous.raw.RefID) !== String(audit.incoming.raw.RefID)) throw Error('Invalid audit account or reference.');
      }
      auditIds.add(audit.id);
    }
    return value;
  }

  const EXPORT_FIELDS = { 'Transaction Date': 'TransactionDate', Serial: 'RefID', Action: 'Action', Description: 'Description', Amount: 'Amount', 'Open date': 'OpenPeriod', Opening: 'OpenPrice', Closing: 'ClosePrice', 'P/L': 'ProfitLoss', Status: 'DepWithStatus', Balance: 'Balance', Currency: 'Currency' };

  function parseBrokerExport(text) {
    const rows = []; let row = [], field = '', quoted = false, endedQuote = false;
    text = text.replace(/^\uFEFF/, '');
    // The broker's Windows export uses tabs and Excel text wrappers (="value").
    // Select the format from the complete known header, never from the local OS or field contents.
    const header = text.split(/\r\n|\r|\n/, 1)[0];
    const validHeaders = values => values.length === Object.keys(EXPORT_FIELDS).length && new Set(values).size === values.length && values.every(h => Object.hasOwn(EXPORT_FIELDS, h));
    const separator = [',', '\t'].find(candidate => validHeaders(header.split(candidate).map(h => h.replace(/^(?:=)?"((?:[^"]|"")*)"$/, (_, value) => value.replace(/""/g, '"')))));
    if (!separator) throw Error('Unexpected broker export columns. Verification was not performed.');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') { quoted = false; endedQuote = true; }
        else field += c;
      } else if (c === separator || c === '\r' || c === '\n') {
        row.push(field); field = ''; endedQuote = false;
        if (c !== separator) { if (row.some(v => v !== '')) rows.push(row); row = []; if (c === '\r' && text[i + 1] === '\n') i++; }
      } else if (separator === '\t' && c === '=' && text[i + 1] === '"' && !field && !endedQuote) { quoted = true; i++; }
      else if (c === '"' && !field && !endedQuote) quoted = true;
      else { if (endedQuote || c === '"') throw Error(`Malformed quoted field in broker export at row ${rows.length + 1}, column ${row.length + 1}.`); field += c; }
    }
    if (quoted) throw Error('Truncated quoted field in broker export.');
    if (field || row.length || endedQuote) { row.push(field); rows.push(row); }
    const headers = rows.shift();
    if (!headers || !validHeaders(headers)) throw Error('Unexpected broker export columns. Verification was not performed.');
    const references = new Set(), clock = brokerClock();
    return rows.map(values => {
      if (values.length !== headers.length) throw Error('Truncated row in broker export.');
      const raw = Object.fromEntries(headers.map((h, i) => [EXPORT_FIELDS[h], values[i]]));
      validateRaw(raw);
      if (!clock(raw.TransactionDate) || minor(raw.ProfitLoss) === null || minor(raw.Balance) === null) throw Error('Invalid broker export date or amount at reference ' + raw.RefID);
      if (references.has(raw.RefID)) throw Error('Duplicate broker export reference ' + raw.RefID);
      references.add(raw.RefID);
      return raw;
    });
  }

  function comparable(raw, field, clock) {
    let value = raw[field];
    if (field === 'RefID') return String(value);
    if (field === 'TransactionDate' || field === 'OpenPeriod') return value ? clock(value)?.ms ?? value : '';
    if (['Amount', 'OpenPrice', 'ClosePrice', 'ProfitLoss', 'Balance'].includes(field)) {
      // The broker exports zero prices for cash entries whose API prices are blank.
      if ((field === 'OpenPrice' || field === 'ClosePrice') && classify(raw) !== 'Trade P/L' && (value === '' || value == null)) value = '0';
      const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(value ?? '').trim());
      if (!match) return value ?? '';
      const integer = match[2].replace(/^0+(?=\d)/, ''), fraction = (match[3] || '').replace(/0+$/, '');
      return (match[1] === '-' && (integer !== '0' || fraction) ? '-' : '') + integer + (fraction ? '.' + fraction : '');
    }
    return value ?? '';
  }

  function displayed(value) { return value === undefined ? '(missing)' : canonical(value); }

  function rawDifferences(before, after) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(field => canonical(before[field]) !== canonical(after[field]))
      .map(field => ({ field, before: displayed(before[field]), after: displayed(after[field]) }));
  }

  function reconcile(records, brokerRows, accountKey) {
    const local = new Map(), remote = new Map(), details = [], totals = new Map(), clock = brokerClock();
    for (const entry of records.filter(r => r.accountKey === accountKey)) {
      const ref = String(entry.raw.RefID);
      if (local.has(ref)) throw Error('Duplicate local reference ' + ref);
      local.set(ref, entry.raw);
    }
    for (const raw of brokerRows) {
      const ref = String(raw.RefID);
      if (remote.has(ref)) throw Error('Duplicate broker export reference ' + ref);
      remote.set(ref, raw);
    }
    const difference = (raw, kind, field, before, after) => details.push({ ref: String(raw.RefID), date: raw.TransactionDate, description: raw.Description, kind, field, before, after });
    for (const [ref, raw] of remote) {
      const saved = local.get(ref);
      if (!saved) difference(raw, 'Missing locally', 'Record', '(missing)', 'Present in broker export');
      else for (const field of Object.values(EXPORT_FIELDS)) if (comparable(saved, field, clock) !== comparable(raw, field, clock)) difference(raw, 'Changed field', field, displayed(saved[field]), displayed(raw[field]));
    }
    for (const [ref, raw] of local) if (!remote.has(ref)) difference(raw, 'Not in broker export', 'Record', 'Retained in archive', '(not returned by broker)');
    for (const [side, values] of [['local', local], ['broker', remote]]) for (const raw of values.values()) {
      const cents = minor(raw.ProfitLoss);
      if (cents === null) throw Error('Invalid monetary amount at reference ' + raw.RefID);
      if (!totals.has(raw.Currency)) totals.set(raw.Currency, { currency: raw.Currency, local: 0, broker: 0 });
      const bucket = totals.get(raw.Currency); bucket[side] = addMoney(bucket[side], cents);
    }
    return { status: details.length ? 'different' : 'matched', scope: 'All history currently returned by the broker export', fields: Object.values(EXPORT_FIELDS), localCount: local.size, brokerCount: remote.size,
      differingRecords: new Set(details.map(d => d.ref)).size, details, totals: [...totals.values()].map(t => ({ ...t, difference: addMoney(t.broker, -t.local) })) };
  }

  function notifyCheck(text) {
    try { if (typeof GM.notification === 'function') Promise.resolve(GM.notification({ title: 'Trading statistics', text, onclick: () => openPanel('Data') })).catch(error => console.warn('[SVKO Trading Statistics] Notification:', error.message || error)); }
    catch (error) { console.warn('[SVKO Trading Statistics] Notification:', error.message || error); }
  }

  async function storeAudit(value) {
    const audit = { ...value, id: crypto.randomUUID(), at: new Date().toISOString(), reviewed: false };
    await GM.setValue(PREFIX + 'audit:' + audit.id, audit);
  }

  async function verifyBroker(account, check, progress) {
    let result;
    try {
      await check();
      if (brokerAccount()?.key !== account.key) throw Error('Open the matching signed-in broker account to verify this archive.');
      const key = PREFIX + 'account:' + account.key, current = await GM.getValue(key, account);
      await GM.setValue(key, { ...current, verification: { status: 'checking', at: new Date().toISOString(), details: [] } });
      progress('Verifying all available broker history, including older records…');
      const response = await fetch('/GetTransactionHistoryCSVFile.aspx?days=-1&transType=1' + (account.source === 'trade-nation-cfd' ? '&currency=' : '') + '&platform=' + encodeURIComponent(navigator.platform), { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw Error('Broker export failed: HTTP ' + response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
      const rows = parseBrokerExport(new TextDecoder(encoding, { fatal: true }).decode(bytes));
      await check();
      if (brokerAccount()?.key !== account.key) throw Error('The signed-in account changed during verification.');
      const keys = (await GM.listValues()).filter(k => k.startsWith(PREFIX + 'record:' + account.key + ':'));
      result = reconcile(Object.values(await GM.getValues(keys)), rows, account.key);
    } catch (error) { result = { status: 'failed', error: error.message, details: [] }; }
    await check();
    result.at = new Date().toISOString();
    const key = PREFIX + 'account:' + account.key, current = await GM.getValue(key, account);
    await GM.setValue(key, { ...current, verification: result, ...(result.status === 'matched' ? {} : { incomplete: true }) });
    if (result.status !== 'matched') {
      await storeAudit({ ...result, accountKey: account.key, kind: 'reconciliation' });
      activeJob.notices.add(result.status === 'different' ? `${result.differingRecords} records differ from the broker export.` : 'Broker verification failed.');
    }
    return result;
  }

  function recordKey(accountKey, raw) { return PREFIX + 'record:' + accountKey + ':' + raw.RefID; }

  function mergeBatch(existing, entries) {
    const writes = {}, conflicts = [], revisions = [];
    for (const entry of entries) {
      validateRaw(entry.raw);
      const key = recordKey(entry.accountKey, entry.raw), old = writes[key] || existing[key];
      if (!old) writes[key] = entry;
      else if (canonical(old.raw) !== canonical(entry.raw)) {
        const revision = { previous: old, incoming: entry, details: rawDifferences(old.raw, entry.raw), resolution: 'Older or equal retrieval date; current record retained' };
        revisions.push(revision);
        if (old.raw.TransactionDate !== entry.raw.TransactionDate || old.raw.OpenPeriod !== entry.raw.OpenPeriod || old.raw.Currency !== entry.raw.Currency) {
          revision.resolution = 'Identity conflict; current record retained';
          conflicts.push({ previous: old, incoming: entry });
        } else if (Date.parse(entry.fetchedAt) > Date.parse(old.fetchedAt)) { writes[key] = entry; revision.resolution = 'Newer source observed'; }
      }
    }
    return { writes, conflicts, revisions };
  }

  function historyPage(response, requested, pages) {
    const data = response?.d?.d;
    if (!data || !Array.isArray(data.records) || !Number.isInteger(data.totalPages) || data.totalPages < 0 || !Number.isInteger(data.currentPage)) throw Error('Invalid history response. Your session may have expired.');
    if (data.totalPages === 0 && data.records.length === 0 && requested === 0) return { records: [], totalPages: 0 };
    if (data.currentPage !== (requested || 1) || (pages !== undefined && pages !== data.totalPages) || (!data.records.length && requested < data.totalPages)) throw Error('History pagination changed. Stop other history queries and pull again.');
    return data;
  }

  function brokerAccount() {
    const match = Object.entries(BROKERS).find(([, broker]) => broker.origin === location.origin);
    if (!match || !/\/Advanced\.aspx$/i.test(location.pathname)) return null;
    const [source, broker] = match, text = document.getElementById('divAccountFlag')?.textContent || '';
    const id = /Account ID\s*(\d+)/i.exec(text)?.[1];
    return id && new RegExp('\\b' + broker.label + '\\s*USD\\b', 'i').test(text) ? { key: source + ':' + id, id, source, name: 'Trade Nation ' + broker.label + ' ' + id, baseCurrency: 'USD' } : null;
  }

  async function readArchive(includeMarkets = true) {
    const snapshotAt = new Date().toISOString(), job = await GM.getValue(PREFIX + 'job', null);
    const keys = (await GM.listValues()).filter(k => k.startsWith(PREFIX) && k !== PREFIX + 'job' && k !== PREFIX + 'launch' &&
      (includeMarkets || !k.startsWith(PRICE_PREFIX)));
    const values = await GM.getValues(keys);
    return { format: 'svko-trading-statistics', schemaVersion: includeMarkets ? 3 : 2, appVersion: VERSION, exportedAt: new Date().toISOString(),
      ...(includeMarkets ? { marketData: marketBackup(keys, values) } : {}),
      accounts: keys.filter(k => k.startsWith(PREFIX + 'account:')).map(k => (job?.until > Date.now() && !job.warningsOnly) || values[k].lastAttempt > snapshotAt ? { ...values[k], incomplete: true } : values[k]),
      records: keys.filter(k => k.startsWith(PREFIX + 'record:')).map(k => values[k]),
      conflicts: keys.filter(k => k.startsWith(PREFIX + 'conflict:')).map(k => values[k]),
      audit: keys.filter(k => k.startsWith(PREFIX + 'audit:')).map(k => values[k]).filter(a => !a.warningDeleted || a.kind === 'change'),
      settings: values[PREFIX + 'settings'] || {} };
  }

  async function withJob(task, { warningsOnly = false } = {}) {
    if (activeJob) throw Error('An import is already running in this tab.');
    const run = async lock => {
      if (!lock) throw Error('Another import is already running.');
      const current = await GM.getValue(PREFIX + 'job', null);
      if (current?.until > Date.now()) throw Error('An import is running in another tab.');
      // ponytail: GM leases are best-effort across origins; native Web Locks serialise same-origin imports.
      const job = { id: crypto.randomUUID(), until: Date.now() + 600000, cancelled: false, notices: new Set(), accounts: [] };
      activeJob = job;
      try {
        await GM.setValue(PREFIX + 'job', { id: job.id, until: job.until, warningsOnly });
        const check = async () => {
          if (job.cancelled) throw Error('Import stopped. Saved records are retained; the period remains incomplete.');
          if ((await GM.getValue(PREFIX + 'job', null))?.id !== job.id) throw Error('Another tab acquired the import. Pull again after it finishes.');
          job.until = Date.now() + 600000;
          await GM.setValue(PREFIX + 'job', { id: job.id, until: job.until, warningsOnly });
        };
        return await task(check);
      } catch (error) {
        if ((await GM.getValue(PREFIX + 'job', null))?.id === job.id) for (const accountKey of job.accounts) {
          const key = PREFIX + 'account:' + accountKey, current = await GM.getValue(key, null);
          if (current) await GM.setValue(key, { ...current, incomplete: true, verification: { status: 'failed', at: new Date().toISOString(), error: 'Import did not finish: ' + error.message, details: [] } });
        }
        if (!warningsOnly) job.notices.add('Import did not finish; broker verification is not current.');
        throw error;
      } finally {
        if ((await GM.getValue(PREFIX + 'job', null))?.id === job.id) await GM.setValue(PREFIX + 'job', null);
        activeJob = null;
        if (job.notices.size) notifyCheck([...job.notices].join(' ') + ' Open Data for details.');
      }
    };
    if (!navigator.locks && warningsOnly) return run(true);
    if (!navigator.locks) throw Error('This page cannot coordinate imports. Open statistics on an HTTPS page.');
    return navigator.locks.request('svko-trading-statistics-import', { ifAvailable: true }, run);
  }

  async function updateWarnings(items, remove = false) {
    if (!items.length) return;
    await withJob(async check => {
      const keys = items.map(a => PREFIX + 'audit:' + a.id);
      const current = await GM.getValues(keys), writes = {};
      for (const [i, item] of items.entries()) {
        const key = keys[i], saved = current[key];
        if (!saved || saved.warningDeleted || canonical(saved) !== canonical(item)) throw Error('Warnings have changed. Refresh the view and try again.');
        if (!remove) writes[key] = { ...saved, reviewed: true };
        else {
          // Keep both source versions. For broker warnings only the identity survives, to prevent restoration from older backups.
          if (saved.kind === 'change') writes[key] = { ...saved, warningDeleted: true };
          else if (saved.kind === 'reconciliation' && !saved.previous && !saved.incoming) writes[key] = { id: saved.id, accountKey: saved.accountKey, kind: saved.kind, warningDeleted: true };
          else throw Error('This entry contains protected history.');
        }
      }
      await check();
      await GM.setValues(writes);
    }, { warningsOnly: true });
  }

  async function saveEntries(entries, check, source = 'Broker history') {
    const keys = entries.map(r => recordKey(r.accountKey, r.raw));
    const result = mergeBatch(await GM.getValues(keys), entries);
    await check();
    for (const revision of result.revisions) {
      await storeAudit({ ...revision, kind: 'change', source, accountKey: revision.incoming.accountKey });
      activeJob.notices.add('Previously saved transactions have changed.');
    }
    if (result.conflicts.length) {
      await GM.setValues(Object.fromEntries(result.conflicts.map(c => [PREFIX + 'conflict:' + crypto.randomUUID(), c])));
      throw Error('Conflicting references were preserved separately. Review the archive before continuing.');
    }
    const count = Object.keys(result.writes).length;
    if (count) await GM.setValues(result.writes);
    return count;
  }

  async function checkLeverage(account, positions, check, progress) {
    const open = new Map();
    for (const row of positions.rows) {
      const key = priceKey(account.source, row.market, row.currency);
      const old = open.get(key);
      if (!open.has(key)) open.set(key, row);
      else if (old && (old.marketID !== row.marketID || old.betPer !== row.betPer)) open.set(key, null);
    }
    let checked = 0, changed = 0;
    for (const [key, row] of open) {
      await check();
      if (brokerAccount()?.key !== account.key) break;
      if (!row?.betPer) continue;
      const saved = await GM.getValue(key, {});
      if (saved.marketID && saved.marketID !== row.marketID || saved.betPer && saved.betPer !== row.betPer) continue;
      progress('Checking leverage · ' + row.market);
      let tier;
      try { tier = await readTier(row.market, row.marketID, Math.floor(Date.now() / DAY_MS)); }
      catch { break; }
      if (brokerAccount()?.key !== account.key) break;
      if (!tier) continue;
      checked++;
      const before = saved.terms?.[account.key];
      const change = before?.observedOn && before.marginPercent !== tier.marginPercent;
      if (!change && before?.observedOn === tier.observedOn) continue;
      if (before?.observedOn) tier.history = tierHistory(before);
      const terms = { ...saved.terms, [account.key]: tier };
      const writes = { [key]: { ...saved, marketID: row.marketID, betPer: row.betPer, assetClass: marketClass(row.market, saved), terms } };
      let status;
      if (change) {
        status = 'Leverage changed · ' + row.market + ' · ' + leverageText(before.leverage) + ' → ' + leverageText(tier.leverage);
        const id = crypto.randomUUID();
        writes[PREFIX + 'audit:' + id] = { id, accountKey: account.key, kind: 'reconciliation', status,
          at: new Date().toISOString(), reviewed: false, details: [{ ref: String(row.marketID), date: tier.observedOn,
            description: row.market, kind: 'Leverage changed', field: 'First-tier margin',
            before: before.marginPercent + '%', after: tier.marginPercent + '%' }] };
      }
      await GM.setValues(writes);
      if (change) { changed++; activeJob.notices.add(status); }
    }
    return { checked, changed, total: open.size };
  }

  async function pullData(mode = 'incremental', progress = () => {}) {
    const account = brokerAccount();
    if (!account) throw Error('Open the signed-in Trade Nation CFD or Spread USD platform to pull data.');
    return withJob(async check => {
      activeJob.accounts = [account.key];
      const key = PREFIX + 'account:' + account.key, previous = await GM.getValue(key, {}), started = new Date().toISOString();
      const days = mode === 'all' || mode === 'incremental' && !previous.completedAt ? -1 : mode === 'incremental' ? Math.max(1, Math.ceil((Date.now() - Date.parse(previous.completedAt)) / 86400000) + 3) : Number(mode);
      if (!(days === -1 || Number.isInteger(days) && days > 0 && days <= 36500)) throw Error('Enter a positive number of days.');
      let changed = 0, count = 0, oldest = Infinity;
      const clock = brokerClock(), seen = new Set();
      await GM.setValue(key, { ...previous, ...account, incomplete: true, lastAttempt: started, verification: { status: 'checking', at: started, details: [] } });
      const read = async (page, totalPages) => {
        await check();
        if (brokerAccount()?.key !== account.key) throw Error('The signed-in account changed.');
        const response = await fetch('/UTSAPI.asmx/' + BROKERS[account.source].method, { method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transType: 1, days, page, ...(account.source === 'trade-nation-cfd' ? { currencyCode: '' } : {}) }), signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw Error('History request failed: HTTP ' + response.status);
        const data = historyPage(await response.json(), page, totalPages);
        if (brokerAccount()?.key !== account.key) throw Error('The signed-in account changed.');
        const entries = [];
        for (const raw of data.records) {
          try { validateRaw(raw); } catch (error) {
            await GM.setValue(PREFIX + 'conflict:' + crypto.randomUUID(), { accountKey: account.key, raw, error: error.message, fetchedAt: started });
            throw Error('An invalid broker record was preserved separately. ' + error.message);
          }
          if (seen.has(String(raw.RefID))) throw Error('A reference repeated across history pages. Pull again without other history queries.');
          seen.add(String(raw.RefID));
          oldest = Math.min(oldest, clock(raw.TransactionDate)?.ms ?? Infinity);
          entries.push({ accountKey: account.key, fetchedAt: started, raw });
        }
        changed += await saveEntries(entries, check);
        count += entries.length;
        progress(`Page ${page || 1} of ${data.totalPages || 1} · ${count.toLocaleString('en-GB')} records · ${changed.toLocaleString('en-GB')} new or changed`);
        return data;
      };
      const first = await read(0);
      for (let page = 2; page <= first.totalPages; page++) await read(page, first.totalPages);
      await check();
      if (brokerAccount()?.key !== account.key) throw Error('The signed-in account changed.');
      const coverageFrom = days === -1 ? (Number.isFinite(oldest) ? new Date(oldest).toISOString() : started) : new Date(Date.parse(started) - days * 86400000).toISOString();
      const overlaps = previous.completedAt && previous.coverageFrom && coverageFrom <= previous.completedAt;
      const verification = await verifyBroker(account, check, progress);
      const matched = verification.status === 'matched';
      const positions = matched && brokerAccount()?.key === account.key ? openPositions(account) : null;
      const leverageCheck = positions?.rows.length ? await navigator.locks.request(PRICE_LOCK, {}, () => checkLeverage(account, positions, check, progress)) : null;
      await GM.setValue(key, { ...previous, ...account, incomplete: !matched, lastAttempt: started, lastCount: count, verification,
        ...(matched ? { positions, leverageCheck, completedAt: started, fullHistory: days === -1 || Boolean(overlaps && previous.fullHistory), coverageFrom: overlaps && previous.coverageFrom < coverageFrom ? previous.coverageFrom : coverageFrom } : {}) });
      progress(`${count.toLocaleString('en-GB')} records read · ${changed.toLocaleString('en-GB')} new or changed · Broker check: ${verification.status}`);
      return { count, changed, verification };

    });
  }

  async function marketWrites({ contracts, tickers }) {
    const keys = contracts.map(c => priceKey(c.source, c.market, c.currency));
    const current = await GM.getValues([...keys, ...Object.keys(tickers).map(name => TICKER_PREFIX + name)]);
    const writes = {};
    for (const [name, ticker] of Object.entries(tickers)) {
      const key = TICKER_PREFIX + name;
      if (!current[key]) writes[key] = ticker;
    }
    for (const [i, c] of contracts.entries()) {
      const key = keys[i], local = current[key] || {};
      if ((local.marketID && local.marketID !== c.marketID) || (local.betPer && local.betPer !== c.betPer)) {
        throw Error('Market ID or contract unit differs from local data for ' + c.market + '. No records were imported.');
      }
      // Keep local quotes on overlapping dates. Never bridge an unchecked gap between ranges.
      const ranges = [];
      for (const [start, end] of [...(local.ranges || []), ...c.ranges].sort((a, b) => a[0] - b[0])) {
        const last = ranges.at(-1);
        if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
        else ranges.push([start, end]);
      }
      const terms = { ...local.terms };
      for (const [account, tier] of Object.entries(c.terms)) terms[account] = mergeTiers(terms[account], tier);
      const merged = { ...local, marketID: c.marketID, betPer: c.betPer, prices: { ...c.prices, ...local.prices }, ranges, terms };
      if (c.groupID != null) merged.groupID ??= c.groupID;
      if (c.assetClass) merged.assetClass ??= c.assetClass;
      if (canonical(local) !== canonical(merged)) writes[key] = merged;
    }
    return writes;
  }

  async function importArchive(value, progress = () => {}) {
    validateArchive(value);
    const restore = async check => {
      const markets = value.schemaVersion === 3 ? await marketWrites(value.marketData) : {};
      activeJob.accounts = value.accounts.map(a => a.key);
      let changed = 0;
      const completedAccounts = {};
      for (const account of value.accounts) {
        const key = PREFIX + 'account:' + account.key, old = await GM.getValue(key, null);
        const latest = !old || Date.parse(account.completedAt || '') >= Date.parse(old.completedAt || '') || !old.completedAt ? account : old;
        // Keep the latest known interval; a backup must not claim coverage across an uncollected gap.
        completedAccounts[key] = { ...latest, incomplete: latest.incomplete !== false, verification: { status: 'pending', error: 'JSON restored; a fresh check against the matching broker account is required.', details: [] } };
        await check(); await GM.setValue(key, { ...(old || account), incomplete: true, verification: { status: 'pending', error: 'JSON import in progress; a fresh broker check is required.', details: [] } });
      }
      for (let i = 0; i < value.records.length; i += 100) {
        changed += await saveEntries(value.records.slice(i, i + 100), check, 'JSON import');
        progress(`${Math.min(i + 100, value.records.length)} of ${value.records.length} records · ${changed} new or changed`);
      }
      await check();
      if (value.conflicts?.length) await GM.setValues(Object.fromEntries(value.conflicts.map(c => [PREFIX + 'conflict:' + crypto.randomUUID(), c])));
      if (value.settings) await GM.setValue(PREFIX + 'settings', preferences(value.settings));
      await check();
      if (Object.keys(markets).length) await GM.setValues(markets);
      await GM.setValues(completedAccounts);
      for (const audit of value.audit || []) {
        const key = PREFIX + 'audit:' + audit.id, old = await GM.getValue(key, null);
        if (old?.warningDeleted && old.kind === 'reconciliation' && audit.kind === old.kind && audit.accountKey === old.accountKey && audit.id === old.id) continue;
        if (old && canonical({ ...old, reviewed: false, warningDeleted: false }) !== canonical({ ...audit, reviewed: false, warningDeleted: false })) throw Error('Conflicting audit ID in JSON archive.');
        if (!old) { await check(); await GM.setValue(key, audit); }
      }
      const account = brokerAccount();
      let verification = null;
      if (account && value.accounts.some(a => a.key === account.key)) verification = await verifyBroker(account, check, progress);
      if (value.accounts.some(a => a.key !== account?.key)) activeJob.notices.add('JSON restored; some accounts still need a broker check.');
      progress(`JSON imported · ${changed} new or changed records · Broker check: ${verification?.status || 'pending'}`);
      return { changed, verification };
    };
    return withJob(check => value.schemaVersion === 3 ? navigator.locks.request(PRICE_LOCK, {}, () => restore(check)) : restore(check));
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, action, className) {
    const node = element('button', text, className);
    node.type = 'button'; node.onclick = action;
    return node;
  }

  function snapChartCursor(plot, left, top) {
    if (left < 0 || top < 0 || !plot.data[0].length) return [left, top];
    return [plot.valToPos(plot.data[0][plot.posToIdx(left)], 'x'), top];
  }

  function bestCalendarDay(days) {
    return days.reduce((best, day) => !best || day.pl + day.adjustments > best.pl + best.adjustments || (day.pl + day.adjustments === best.pl + best.adjustments && day.day < best.day) ? day : best, null)?.day;
  }

  function monthRange(month) {
    const last = new Date(month + '-01T12:00:00Z');
    last.setUTCMonth(last.getUTCMonth() + 1); last.setUTCDate(0);
    return { from: month + '-01', to: month + '-' + String(last.getUTCDate()).padStart(2, '0') };
  }

  function monthPresets(today) {
    const from = today.slice(0, 7) + '-01';
    const months = [{ id: 'this-month', label: 'This month', from, to: today }];
    const format = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    for (let i = 1; i <= 4; i++) {
      const to = shiftDay(months.at(-1).from, -1), month = to.slice(0, 7);
      months.push({ id: i === 1 ? 'past-month' : month, label: i === 1 ? 'Past month' : format.format(Date.parse(to)), from: month + '-01', to });
    }
    return months;
  }

  function periodIsCovered(accounts, from, to, zone) {
    if (from > to) return true;
    return accounts.length > 0 && accounts.every(a => !a.incomplete && a.coverageFrom && a.completedAt &&
      from >= dayAt(Date.parse(a.coverageFrom), zone) && to <= dayAt(Date.parse(a.completedAt), zone));
  }

  function calendarStart(first, weekStart) {
    return shiftDay(first, -(new Date(first + 'T12:00:00Z').getUTCDay() - weekStart + 7) % 7);
  }

  function calendarShade(amount, gainThreshold, lossThreshold, trades) {
    if (!trades || !amount) return '';
    const threshold = amount > 0 ? gainThreshold : lossThreshold;
    return (amount > 0 ? ' gain-' : ' loss-') + (Math.abs(amount) > threshold ? 2 : 1);
  }

  function pullIsDue(accounts, days, now = Date.now()) {
    return !accounts.length || accounts.some(a => !Number.isFinite(Date.parse(a.completedAt)) || now - Date.parse(a.completedAt) > days * 86400000);
  }

  function dataNotices(accounts, days, unreviewed, now = Date.now()) {
    const notices = [], completed = accounts.filter(a => Number.isFinite(Date.parse(a.completedAt)));
    if (!accounts.length || completed.length < accounts.length) notices.push('No successful pull yet');
    if (completed.length && pullIsDue(completed, days, now)) notices.push('Pull overdue');
    if (accounts.some(a => a.verification?.status === 'failed')) notices.push('Broker check failed');
    if (accounts.some(a => a.verification?.status === 'different')) notices.push('Broker differences to review');
    if (completed.some(a => !a.verification || a.verification.status === 'pending')) notices.push('Broker check needed');
    if (unreviewed) notices.push(`${unreviewed} ${unreviewed === 1 ? 'warning' : 'warnings'} to review`);
    return notices;
  }

  function selectedTransactionTypes(selection) {
    const ids = typeof selection === 'string' ? selection.split('-') : [];
    const types = TRANSACTION_TYPES.filter(([id]) => ids.includes(id));
    if ((types.map(([id]) => id).join('-') || 'all') !== selection) throw Error('Invalid transaction filter.');
    return types;
  }

  function filterTransactions(rows, selection) {
    const types = selectedTransactionTypes(selection);
    if (!types.length || types.length === TRANSACTION_TYPES.length) return rows;
    const categories = types.flatMap(([, , values]) => values);
    return rows.filter(row => categories.includes(row.category));
  }

  function compareFunding(a, b, column) {
    const value = ([market, row]) => [market, row.paid, row.received, row.paid + row.received, row.count][column];
    return column === 0 ? a[0].localeCompare(b[0], 'en-GB') : value(a) - value(b) || a[0].localeCompare(b[0], 'en-GB');
  }

  function formatMoney(cents, currency = 'USD', usdSymbol = '$') {
    if (cents === null || cents === undefined) return 'N/A';
    const formatted = new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(cents / 100);
    return currency === 'USD' ? formatted.replace('US$', usdSymbol) : formatted;
  }

  function calendarEquation(pl, adjustments, usdSymbol) {
    const net = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(addMoney(pl, adjustments) / 100);
    return `P/L ${formatMoney(pl, 'USD', usdSymbol)} ${adjustments < 0 ? '−' : '+'} ${formatMoney(Math.abs(adjustments), 'USD', usdSymbol)} = ${net}`;
  }

  function downloadJSON(value) {
    const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = element('a');
    link.href = url; link.download = 'Trading Statistics ' + new Date().toISOString().slice(0, 10) + '.json';
    link.hidden = true; panel.dialog.append(link); link.click(); link.remove();
    // Release on the next task, after the browser has accepted the download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function loadPlot() {
    if (Plot) return Plot;
    if (!crypto.subtle) throw Error('Open statistics on an HTTPS page to load verified charts.');
    const source = await GM.getResourceText('uPlotJS');
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))), b => b.toString(16).padStart(2, '0')).join('');
    if (digest !== '19c8d4c6ad88929a79f4ae49d6f7161566dfd0ba3d15cc495e974f787eb78f1f') throw Error('The cached uPlot resource failed its integrity check. Reinstall this script.');
    // The pinned, verified resource executes in the userscript sandbox only when charts are requested.
    Plot = Function(source + '\nreturn uPlot;')();
    return Plot;
  }

  async function openFullTab(url, page, market) {
    const href = url + FULL_TAB;
    // Keep the view in userscript storage. Only the fixed launch fragment travels with the URL.
    await GM.setValue(PREFIX + 'launch', { href, page, market, until: Date.now() + 60000 });
    await GM.openInTab(href, { active: true });
  }

  async function takeLaunchView() {
    const launch = await GM.getValue(PREFIX + 'launch', null);
    if (!launch || launch.href !== location.href) return;
    await GM.setValue(PREFIX + 'launch', null);
    if (launch.until > Date.now() && VIEWS.includes(launch.page) && typeof launch.market === 'string') return launch;
  }

  async function openPanel(initialPage = 'Overview', fullTab = false) {
    if (panel) { if (initialPage === 'Data') panel.showData(); panel.dialog.focus(); return; }
    const host = element('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    const dialog = element('dialog');
    dialog.setAttribute('aria-label', 'Trading statistics');
    const style = element('style', `
      :host{all:initial} *{box-sizing:border-box} dialog{color-scheme:light;scrollbar-gutter:stable;border:1px solid #dce1e7;border-radius:12px;padding:0;width:1380px;max-width:96vw;height:96vh;max-height:96vh;background:#fff;color:#202b39;font:14px/1.5 system-ui,sans-serif;box-shadow:0 18px 80px #0004} dialog::backdrop{background:#17202d88} button,input,select{font:inherit;color:inherit} button,select,input{border:1px solid #cfd6df;border-radius:6px;padding:7px 11px;background:#fff} button{cursor:pointer} button:hover{background:#edf3fa} button:disabled{opacity:.5;cursor:default} :focus-visible{outline:3px solid #88b7ed;outline-offset:2px} button.primary{background:#246399;color:white;border-color:#246399} h1{font-size:22px;line-height:1.2;margin:0} h2{font-size:16px;margin:0 0 15px} h3{font-size:14px;margin:0 0 10px} p{margin:8px 0} .muted{color:#6b7684;font-size:12px}.positive{color:#226397}.negative{color:#c93535}.top{position:sticky;top:0;z-index:10;background:#fff;border-bottom:1px solid #e2e6ec;padding:8px 28px 0;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0 24px}.heading,.actions,.filters,.navigation,.calendar-heading{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.heading{margin-left:auto;order:1}.heading h1{font-size:14px;font-weight:400;letter-spacing:2px;line-height:1;text-transform:uppercase}.subtitle{margin:0;font-size:12px;text-align:right}.data-reminder{background:none;color:#795400;border:0;border-radius:0;padding:4px 0;margin-right:10px;font-size:12px;text-align:right;min-width:0}.data-reminder:hover{text-decoration:underline;text-underline-offset:3px}.close{font-size:24px;border:0;padding:0 8px}.heading .actions{flex-wrap:nowrap}.heading .close{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;line-height:1;flex:none}.heading .close svg{display:block;width:16px;height:16px}.navigation{gap:22px;margin-top:0}.navigation button{border:0;border-radius:0;padding:10px 0;background:none;border-bottom:3px solid transparent;color:#6b7684}.navigation button.active{color:#246399;border-bottom-color:#246399;font-weight:600}.filters{padding:10px 28px;background:#f7f9fb;border-bottom:1px solid #e2e6ec;gap:12px}.filters label{display:flex;gap:5px;align-items:center;font-size:12px;color:#586476}.filters select{max-width:250px}.body{padding:24px 28px}.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-bottom:22px}.card{border:1px solid #e0e5eb;border-radius:8px;padding:18px}.card-label{font-size:12px;color:#6b7684}.card-value{font-size:28px;font-weight:600;margin-top:4px;letter-spacing:-.5px}.card small{display:block;color:#6b7684;margin-top:5px}.cost-summary{display:grid;grid-template-columns:220px minmax(0,1fr);gap:18px 28px;border:1px solid #e0e5eb;border-radius:8px;padding:20px;margin-bottom:12px;align-items:center}.cost-summary .card{border:0;padding:0}.cost-summary h2{font-size:14px;margin-bottom:12px}.cost-breakdown{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px 24px;margin:0}.cost-breakdown dt{font-size:12px;color:#6b7684}.cost-breakdown dd{font-size:16px;font-weight:500;margin:3px 0 0}.cost-total{grid-column:1/-1;border-top:1px solid #e2e6ec;padding-top:12px;display:flex;justify-content:space-between;gap:12px;font-size:13px}.body[data-view="Costs"]>h2{margin-top:20px}.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:22px 0}.metrics .card-value{font-size:22px}.chart{position:relative;margin:22px 0 28px;padding-top:18px;border-top:1px solid #e2e6ec;min-width:0}.plot{width:100%;min-height:270px}.u-cursor-x{border-right:1px solid #d5d9df!important}.tooltip{position:absolute;transition:left 250ms ease-out,top 250ms ease-out;z-index:5;pointer-events:none;background:#fff;border:1px solid #dce1e7;border-radius:6px;box-shadow:0 3px 12px #0002;padding:10px 13px;min-width:165px;white-space:pre-line;color:#202b39;font:12px/1.7 system-ui}.status{padding:9px 28px;margin:0;color:#546478;background:#eef4fa;font-size:12px;min-height:35px}.warning{padding:10px 14px;background:#fff6dc;color:#795400;border:1px solid #ead7a1;border-radius:6px;margin-bottom:16px}.table-wrap{overflow:auto;max-height:58vh;border:1px solid #e2e6ec;border-radius:7px}table{border-collapse:collapse;width:100%;font-size:12px;white-space:nowrap}th{position:sticky;top:0;background:#f4f6f9;text-align:left;z-index:1;color:#647184;font-weight:500}th,td{padding:9px 12px;border-bottom:1px solid #edf0f4}.body[data-view="Transfers"] th,.body[data-view="Transfers"] td,.body[data-view="Transactions"] th,.body[data-view="Transactions"] td,.body[data-view="Costs"] th,.body[data-view="Costs"] td{padding:5px 12px}.body[data-view="Transactions"] td button,.body[data-view="Costs"] td button{padding:0 6px}th button.sort{border:0;border-radius:0;padding:0;background:none;font:inherit;color:inherit}td.number,th.number{text-align:right}tbody tr:hover{background:#f6f9fd}tr.internal-transfer{background:#f4f6f8;color:#697482}tr.internal-transfer:hover{background:#edf0f3}.transfer-type{font-size:12px;padding:3px 6px}.transfer-note{margin-bottom:14px}td button{font-size:12px;padding:2px 6px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f6f9;padding:14px;border-radius:6px;font:12px/1.5 ui-monospace,monospace}.pager{display:flex;align-items:center;gap:12px;margin-top:10px}.calendar-heading{justify-content:space-between;flex-wrap:nowrap;margin-bottom:8px}.calendar-heading:focus{outline:none}.calendar-title{flex:1;text-align:center}.calendar-title h2{margin:0}.calendar-notice{margin:2px 0 0;font-size:11px;line-height:14px;color:#795400}.calendar-notice.neutral{color:#6b7684}.calendar-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px}.weekday{text-align:center;color:#7a8491;font-size:12px;padding:5px}.day{border:0;border-radius:16px;aspect-ratio:1.534;height:auto;min-height:0;padding:5px 8px;text-align:right;background:#f4f6f8;display:flex;flex-direction:column;gap:1px}.day b,.day small,.day .day-amount{align-self:center}.day span.day-amount{font-weight:400}.day .day-amount{font-size:16px;line-height:21px}.day .day-amount.best-day{color:#ffeb00}.day .day-breakdown{position:relative;margin-top:auto;padding-top:5px;font-size:10px;line-height:1.4;text-align:center;white-space:normal;overflow-wrap:anywhere}.day .day-breakdown::before{content:"";position:absolute;top:1.5px;left:50%;width:32px;transform:translateX(-50%);border-top:1px solid currentColor;opacity:.2}.day.gain-1{background:#16a654;color:#fff}.day.gain-2{background:#009943;color:#fff}.day.loss-1{background:#b45b56;color:#fff}.day.loss-2{background:#c83f37;color:#fff}.day.incomplete{outline:2px solid #d59b26;outline-offset:-2px}.day.outside{opacity:.4}.calendar-total.gain{color:#168244}.calendar-total.loss{color:#c93535}.calendar-total{background:#f4f7fa;text-align:center;padding:6px 8px;margin-bottom:8px;border-radius:5px}.empty{padding:45px 12px;text-align:center;color:#6b7684}.settings{max-width:700px}.settings label{display:block;margin:16px 0}.settings input{margin-left:12px;min-width:220px}.details{margin-top:20px}.controls{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:16px}[hidden]{display:none!important}@media(prefers-reduced-motion:reduce){.tooltip{transition:none}}@media(max-width:760px){.cost-summary{grid-template-columns:1fr;padding:16px;gap:16px}.cost-breakdown{grid-template-columns:repeat(2,minmax(0,1fr))}.top{padding:8px 16px 0}.body{padding:16px}.filters{padding:10px 16px}.cards{grid-template-columns:1fr}.metrics{grid-template-columns:repeat(2,1fr)}.day{padding:5px;font-size:11px}.navigation{gap:14px}.card-value{font-size:23px}.filters label{flex-wrap:wrap}.filters select{max-width:180px}}
    `);
    style.textContent += `
      dialog.full-tab{position:fixed;inset:0;margin:0;width:100%;height:100%;max-width:none;max-height:none;border:0;border-radius:0;box-shadow:none;overscroll-behavior:contain}
      dialog.full-tab::backdrop{background:#fff}
      .full-tab .body[data-view="Transactions"] .table-wrap{max-height:max(58vh,calc(100dvh - 260px))}
      .settings input[type=url]{width:min(390px,100% - 12px);min-width:0}
      @media(max-width:600px){.heading .actions{flex-wrap:wrap;justify-content:flex-end}.data-reminder{flex-basis:100%;text-align:right;margin-right:0}}
      .settings input[type=checkbox]{min-width:0;margin:0 8px 0 0;vertical-align:middle}
      .settings a{color:#246399;overflow-wrap:anywhere}
      dialog[open]:has(.body:is([data-view="Calendar"],[data-view="Streaks"])){display:flex;flex-direction:column}
      dialog:has(.body:is([data-view="Calendar"],[data-view="Streaks"]))>:is(.top,.filters){flex-shrink:0}
      .body:is([data-view="Calendar"],[data-view="Streaks"]){display:flex;flex-direction:column;flex:1;min-height:0;padding-top:8px;padding-bottom:8px}
      .body[data-view="Calendar"]>*{flex-shrink:0}
      .calendar-frame{flex:1 0 658px;container-type:size;overflow:auto}
      .calendar-grid{width:min(100%,calc((100cqh - 58px)/6*1.534*7 + 30px));min-width:1103.8px;margin:0 auto}
      .filters [popovertarget="streak-info"]{margin-left:auto;padding:4px 12px;color:#246399;font-weight:600}
      #streak-info{width:590px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px);padding:0 20px 12px;overflow:auto;overscroll-behavior:contain;border:1px solid #cfd6df;border-radius:10px;background:#fff;color:#202b39;box-shadow:0 8px 32px #0003}
      #streak-info header{position:sticky;top:0;padding:12px 0 6px;background:#fff;justify-content:space-between;margin:0}
      #streak-info h2{margin:0}
      #streak-info h3{margin:16px 0 4px}
      .equity-heading{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(235px,100%),1fr));gap:12px 20px;margin:12px 0;padding:12px 0;border-block:1px solid #e2e6ec}
      .equity-heading strong{display:block;font-size:16px;line-height:1.6;font-variant-numeric:tabular-nums}
      .equity-heading>div:first-child strong{color:#246399}
      .streaks .equity-row td{height:98px;font-weight:600;color:#246399}
      .equity-track{height:96px}
      .equity-track svg{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:#246399;stroke-width:2}
      .equity-track .equity-point{width:var(--day);height:100%;transform:translate(-50%,-50%)}
      .equity-point::after{content:"";position:absolute;left:50%;top:var(--y);transform:translate(-50%,-50%);width:4px;height:4px;border-radius:50%;background:#246399}
      .equity-point:hover{background:#24639912}
      .equity-point.reported::after{background:#087d77;width:8px;height:8px}
      .equity-point.low::after{background:#c65539;width:9px;height:9px;box-shadow:0 0 0 2px white}
      .body[data-view="Streaks"]>p:empty{display:none}
      .streak-chart{display:flex;flex-direction:column;flex:1;min-height:220px;--day:${STREAK_DAY}px;--pinned:152px;--timeline:calc(var(--days) * var(--day))}
      .streak-chart .table-wrap{display:flex;flex-direction:row-reverse;align-items:flex-start;overscroll-behavior-x:contain;overflow-anchor:none;max-height:none;scrollbar-gutter:stable}
      .streak-chart .table-wrap::-webkit-scrollbar{height:0;width:12px}
      .streak-chart .table-wrap::-webkit-scrollbar-thumb{background:#b1becd;border-radius:6px}
      .streak-scroll{display:block;flex:none;appearance:none;margin:4px 0 9px calc(var(--pinned) + 1px);padding:0;border:0;height:12px;border-radius:6px;background:#edf1f6;cursor:pointer}
      .streak-scroll::-webkit-slider-thumb{appearance:none;background:#93a9be;border-radius:6px;width:var(--thumb);height:12px;cursor:grab}
      .streak-scroll:active::-webkit-slider-thumb{background:#637e99;cursor:grabbing}
      .streak-scroll::-moz-range-thumb{background:#93a9be;border:0;border-radius:6px;width:var(--thumb);height:12px;cursor:grab}
      .streaks{flex:none;margin-right:auto;border-collapse:separate;border-spacing:0;table-layout:fixed;width:calc(var(--pinned) + var(--timeline));cursor:grab;user-select:none}
      .streaks:active,.streaks:active .streak-bar{cursor:grabbing}
      .streaks :is(th,td){padding:0;height:${STREAK_HEIGHT}px}
      .streaks :is(th,td):first-child{position:sticky;left:0;width:var(--pinned);padding:0 8px;white-space:pre-line;overflow-wrap:anywhere;line-height:19px;font-variant-numeric:tabular-nums;border-right:1px solid #e2e6ec}
      .streaks td:first-child{z-index:1;background:#fff}
      .streaks td:first-child strong{font-weight:600}
      .streaks td:first-child span{color:#546478}
      .streak-hint,.streak-detail{position:fixed;inset:0 auto auto 0;z-index:11;pointer-events:none}
      .streak-hint{width:max-content;max-width:min(380px,calc(100vw - 36px));white-space:pre-line;overflow-wrap:anywhere;padding:5px 10px;background:#202b39;color:#fff;border-radius:6px;box-shadow:0 3px 10px #0002;font-size:12px}
      .streaks th:first-child{z-index:2}
      .streaks tr:hover td{background:#f4f8fd}
      .streak-track{position:relative;height:100%;min-height:${STREAK_HEIGHT - 2}px;background:linear-gradient(90deg,#dfe6ee 1px,transparent 1px) 0 0/var(--day) 100%,linear-gradient(90deg,#516e9512 calc(2 * var(--day)),transparent 0) calc(var(--saturday) * var(--day)) 0/calc(7 * var(--day)) 100%,var(--closures,none)}
      .streak-track>span{position:absolute;top:50%;transform:translateY(-50%)}
      .streak-axis{display:flex;font-variant-numeric:tabular-nums;min-height:56px}
      .streak-axis>div{flex:none;white-space:nowrap}
      .streak-axis>div::before{content:attr(data-month);display:block;position:sticky;left:var(--pinned);width:fit-content;padding:1px 3px;color:#246399;background:#f4f6f9}
      .streak-axis span{display:inline-block;width:var(--day);text-align:center;white-space:pre;vertical-align:top}
      .streak-axis .weekend{color:#354e71;font-weight:600}
      .streak-axis .possible-closure{color:#85520c;font-weight:600;box-shadow:inset 0 -2px #d7a34b}
      .streak-bar{width:var(--day);height:${STREAK_HEIGHT}px;cursor:help}
      .streak-bar:hover{filter:brightness(.8)}
      .streak-mark{width:13px;height:11px;margin-left:calc((var(--day) - 13px) / 2);pointer-events:none;background:#fff;clip-path:polygon(50% 0,100% 100%,0 100%)}
      .streak-mark::after{content:"";position:absolute;inset:3px 2.5px 1.5px;clip-path:inherit;background:currentColor}
      .streak-mark.max-loss{transform:translateY(-50%) rotate(180deg)}
      .peak-profit{color:#125f57}
      .max-loss{color:#9d3547}
      .streak-detail{margin:0;padding:10px 14px;width:min(468px,calc(100vw - 36px));border:1px solid #cfd6df;border-radius:8px;box-shadow:0 6px 20px #0002;background:#fff;color:#202b39;font:13px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}
      .streak-detail:popover-open{pointer-events:auto}
      .streak-detail strong{color:#246399}
      .streak-bar.unknown{height:12px;background:repeating-linear-gradient(135deg,#97a6b8 0 2px,#e2e8ef 2px 4px)}
      .streak-bar.exit{width:8px;height:8px;margin-left:calc(var(--day) / 2 - 4px);border-radius:50%;background:#3e5874}
      .streak-bar.exit + .streak-mark{margin-top:-12px;pointer-events:auto;cursor:help}
      .streak-bar.exit + .streak-mark.max-loss{margin-top:12px}
      .streak-bar.observed{box-shadow:inset -3px 0 #275570}
      .calendar-grid .day small{line-height:14px}
      .body[data-view="Calendar"]>.details:empty{display:none}
      .filters select,.filters input{padding-top:4px;padding-bottom:4px}
      .calendar-notes{margin:6px 0 0;cursor:help;width:fit-content;text-decoration:underline dotted;text-underline-offset:3px}
      .source-popover{position:fixed;inset:auto;margin:0;width:400px;max-width:calc(100vw - 24px);max-height:calc(100vh - 24px);padding:0;border:1px solid #cfd6df;border-radius:9px;background:#fff;color:#202b39;box-shadow:0 8px 32px #0004;font:14px/1.5 system-ui,sans-serif;overflow:hidden}
      summary button.negative{margin-left:10px;padding:1px 7px}
      .source-popover:popover-open{display:flex;flex-direction:column}
      .source-resize{position:absolute;right:2px;bottom:2px;width:20px;height:20px;padding:0;border:0;background:#fff;display:grid;place-items:center;cursor:nwse-resize;touch-action:none}
      .source-resize::after{content:"";width:9px;height:9px;border-right:2px solid #8a96a3;border-bottom:2px solid #8a96a3}
      .source-header{flex-shrink:0;position:sticky;top:0;display:flex;align-items:center;gap:10px;padding:10px 14px;background:#fff;border-bottom:1px solid #e2e6ec;cursor:move;touch-action:none;user-select:none}
      .details h2:focus{outline:none}.source-header h3{flex:1;min-width:0;margin:0;overflow-wrap:anywhere}.source-header button{flex-shrink:0}.source-content{min-height:0;overflow:auto;padding:0 14px 24px;user-select:text}.source-content pre{margin:12px 0 0}.source-message{font-size:12px}
      .transaction-filter{display:flex;align-items:center;flex-wrap:wrap;gap:4px 18px;margin:10px 0;border:0;padding:0;min-width:0}
      .transaction-filter label{display:flex;align-items:center;gap:6px;cursor:pointer;padding:3px 0}
      .transaction-filter input{margin:0;padding:0;width:15px;height:15px;accent-color:#246399;cursor:inherit}
      .transaction-filter:has(input:checked):has(input:not(:checked)) .muted{display:none}
    `;
    shadow.append(style, dialog); document.documentElement.append(host);
    const previousFocus = document.activeElement;
    let archive, data, summary, zone, page = initialPage, plots = [], renderId = 0, moveMonth = null;
    const filter = { account: '', market: '', from: '', to: '' };
    const fundingSort = { column: 0, direction: 1 };
    let sourcePopover = null;
    function money(cents, currency = 'USD') { return formatMoney(cents, currency, archive.settings.usdSymbol); }
    const top = element('header', undefined, 'top'), heading = element('div', undefined, 'heading');
    const title = element('h1', 'Trading statistics'); title.title = 'Your trading archive stored in Userscript';
    function headerButton(label, path, action) {
      const control = button('', action, 'close');
      control.title = label; control.setAttribute('aria-label', label);
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 16 16'); icon.setAttribute('aria-hidden', 'true'); icon.setAttribute('focusable', 'false');
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      shape.setAttribute('d', path); shape.setAttribute('fill', 'none'); shape.setAttribute('stroke', 'currentColor'); shape.setAttribute('stroke-width', '1.5'); shape.setAttribute('stroke-linecap', 'round');
      icon.append(shape); control.append(icon);
      return control;
    }
    const close = headerButton('Close trading statistics', 'M3 3L13 13M13 3L3 13', () => dialog.close());
    const expandPath = 'M6 2H2V6M10 2H14V6M2 10V14H6M14 10V14H10';
    const expand = headerButton('Fill this tab', expandPath, async () => {
      if (!fullTab && archive?.settings.openInNewTab) {
        try { await openFullTab(archive.settings.fullTabURL, page, filter.market); }
        catch (error) { status.hidden = false; status.textContent = 'Could not open a new tab: ' + error.message; }
        return;
      }
      fullTab = !fullTab;
      updateDisplay(); resize();
    });
    function updateDisplay() {
      dialog.classList.toggle('full-tab', fullTab);
      expand.title = fullTab ? 'Restore overlay' : archive?.settings.openInNewTab ? 'Open in a new tab' : 'Fill this tab';
      expand.setAttribute('aria-label', expand.title);
      expand.querySelector('path').setAttribute('d', fullTab ? 'M2 6H6V2M10 2V6H14M2 10H6V14M10 14V10H14' : expandPath);
    }
    const reminder = button('', () => { page = 'Data'; render(); }, 'data-reminder'); reminder.hidden = true;
    const headingActions = element('div', undefined, 'actions'); headingActions.append(reminder, title, expand, close);
    heading.append(headingActions); top.append(heading);
    const navigation = element('nav', undefined, 'navigation'); navigation.setAttribute('aria-label', 'Statistics views');
    const navButtons = new Map();
    for (const name of VIEWS) {
      const tab = button(name, () => { page = name; render(); }); navButtons.set(name, tab); navigation.append(tab);
    }
    top.append(navigation);
    const filters = element('section', undefined, 'filters');
    const accountSelect = element('select'), marketSelect = element('select'), periodSelect = element('select');
    const from = element('input'), to = element('input'); from.type = to.type = 'date';
    const calendarMonth = element('input'); calendarMonth.type = 'month';
    function field(label, input) { const wrapper = element('label', label); wrapper.append(input); filters.append(wrapper); return input; }
    field('Account', accountSelect); field('Instrument', marketSelect); field('Period', periodSelect); field('From', from); field('To', to); field('Month', calendarMonth);
    const streakInfo = element('button', 'Info');
    streakInfo.type = 'button'; streakInfo.hidden = true;
    streakInfo.setAttribute('popovertarget', 'streak-info'); streakInfo.setAttribute('aria-haspopup', 'dialog');
    filters.append(streakInfo);
    let months = [];
    const status = element('p', 'Loading archive…', 'status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const body = element('main', undefined, 'body');
    dialog.append(top, filters, status, body);
    function destroyPlots() { for (const plot of plots) plot.destroy(); plots = []; }
    const resize = () => {
      if (sourcePopover?.matches(':popover-open')) positionSource();
      if (page === 'Streaks') body.querySelector('.table-wrap')?.onscroll?.();
      for (const plot of plots) plot.setSize({ width: Math.max(220, plot.root.parentElement.clientWidth), height: 280 });
    };
    window.addEventListener('resize', resize);
    dialog.onclose = () => {
      renderId++; destroyPlots(); window.removeEventListener('resize', resize); host.remove(); panel = null;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
    panel = { dialog, setStatus: text => {
      status.textContent = text;
      shadow.querySelector('[data-import-start]')?.toggleAttribute('disabled', Boolean(activeJob));
      shadow.querySelector('[data-import-stop]')?.toggleAttribute('disabled', !activeJob);
    }, reload: () => refresh(), showData: () => { page = 'Data'; render(); } };
    dialog.onkeydown = event => {
      if (sourcePopover?.matches(':popover-open')) {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); sourcePopover.hidePopover(); }
        return;
      }
      if (page !== 'Calendar' || !moveMonth || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target.closest('input,select,textarea,[contenteditable]')) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); moveMonth(event.key === 'ArrowLeft' ? -1 : 1, true); }
    };
    updateDisplay(); dialog.showModal(); close.focus();

    function options(select, entries, value) {
      select.replaceChildren();
      for (const [id, label] of entries) { const option = element('option', label); option.value = id; select.append(option); }
      select.value = entries.some(([id]) => id === value) ? value : '';
    }
    function setDates(value = periodSelect.value) {
      const today = dayAt(Date.now(), zone);
      if (months[0]?.to !== today) {
        months = monthPresets(today);
        options(periodSelect, [['today','Today'],['yesterday','Yesterday'],['7','Last 7 days'],['30','Last 30 days'],['90','Last 90 days'],
          ...months.map(m => [m.id, m.label]), ['year','This year'],['all','All stored data'],['custom','Custom dates']], value);
      } else if (periodSelect.value !== value) periodSelect.value = value;
      // A named month that has left the menu keeps its original date range.
      if (!periodSelect.value) periodSelect.value = 'custom';
      if (page === 'Calendar') {
        calendarMonth.value = archive.settings.calendarMonth || today.slice(0, 7);
        Object.assign(filter, monthRange(calendarMonth.value));
        return;
      }
      const month = months.find(m => m.id === periodSelect.value);
      if (month) {
        from.value = month.from; to.value = month.to;
      } else if (periodSelect.value !== 'custom') {
        to.value = value === 'yesterday' ? shiftDay(today, -1) : today;
        from.value = value === 'year' ? today.slice(0, 4) + '-01-01' : value === 'all' ? data.rows.map(r => r.day).filter(Boolean).sort()[0] || today : value === 'today' || value === 'yesterday' ? to.value : shiftDay(today, 1 - Number(value));
      }
      filter.from = from.value; filter.to = to.value;
    }
    async function refresh(warningPage = 0) {
      archive = await readArchive(false);
      archive.settings = preferences(archive.settings);
      if (!host.isConnected) return;
      updateDisplay();
      zone = archive.settings.zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      data = analyse(archive.records, zone);
      options(accountSelect, [['','All accounts'], ...archive.accounts.map(a => [a.key, a.name])], archive.settings.account);
      filter.account = accountSelect.value;
      const markets = new Set(data.rows.filter(r => CATEGORIES.includes(r.category)).map(r => r.raw.Description));
      for (const a of archive.accounts) if (!a.incomplete) for (const r of a.positions?.rows || []) markets.add(r.market);
      options(marketSelect, [['','All instruments'], ...[...markets].sort().map(m => [m,m])], filter.market);
      filter.market = marketSelect.value;
      if (archive.settings.period === 'custom') { from.value = archive.settings.customFrom; to.value = archive.settings.customTo; }
      setDates(archive.settings.monthPreset || archive.settings.period);
      const latest = archive.accounts.map(a => a.completedAt).filter(Boolean).sort().at(-1);
      status.textContent = `${archive.records.length.toLocaleString('en-GB')} stored records · ${zone} · ${latest ? 'Last complete pull: ' + new Date(latest).toLocaleString('en-GB') : 'No complete pull yet'}`;
      render(warningPage);
    }
    accountSelect.onchange = () => { filter.account = accountSelect.value; saveSelection({ account: filter.account }); render(); };
    marketSelect.onchange = () => { filter.market = marketSelect.value; render(); };
    function saveSelection(changes) {
      archive.settings = preferences({ ...archive.settings, ...changes });
      GM.setValue(PREFIX + 'settings', archive.settings).catch(error => { status.hidden = false; status.textContent = 'Could not save selection: ' + error.message; });
    }
    function applyPeriod() {
      setDates();
      const monthPreset = months.find(m => m.id === periodSelect.value)?.id;
      if (filter.from && filter.to && filter.from <= filter.to) saveSelection({ period: monthPreset ? 'custom' : periodSelect.value, monthPreset, customFrom: from.value, customTo: to.value });
      render();
    }
    calendarMonth.onchange = () => {
      if (!calendarMonth.value || !calendarMonth.validity.valid) return;
      saveSelection({ calendarMonth: calendarMonth.value }); render();
    };
    periodSelect.onchange = applyPeriod;
    for (const input of [from, to]) input.onchange = () => { periodSelect.value = 'custom'; applyPeriod(); };

    function card(label, value, note) {
      const node = element('div', undefined, 'card');
      node.append(element('div', label, 'card-label'), element('div', typeof value === 'number' ? money(value) : value, 'card-value' + (typeof value === 'number' ? value < 0 ? ' negative' : ' positive' : '')));
      if (note) node.append(element('small', note));
      return node;
    }
    function table(parent, headers, rows) {
      const wrapper = element('div', undefined, 'table-wrap'), node = element('table'), head = element('thead'), header = element('tr'), content = element('tbody');
      for (const label of headers) header.append(element('th', label));
      head.append(header);
      for (const values of rows) {
        const row = element('tr');
        for (const value of values) { const cell = element('td'); if (value && typeof value === 'object' && value.nodeType) cell.append(value); else cell.textContent = String(value ?? ''); row.append(cell); }
        content.append(row);
      }
      node.append(head, content); wrapper.append(node); parent.append(wrapper);
      if (!rows.length) parent.append(element('p', 'No records for this selection.', 'empty'));
      return node;
    }
    function positionSource(left, top) {
      const rect = sourcePopover.getBoundingClientRect();
      sourcePopover.style.left = Math.max(12, Math.min(left ?? rect.left, window.innerWidth - rect.width - 12)) + 'px';
      sourcePopover.style.top = Math.max(12, Math.min(top ?? rect.top, window.innerHeight - rect.height - 12)) + 'px';
    }
    function sourceDetails(row) {
      const group = row.convertedGroup;
      const note = group ? 'Broker conversion group: ' + money(group.cents) + ' across ' + group.rows.length + ' original postings.' + (group.adjacent ? ' Matched across adjacent seconds.' : '') + ' Individual USD amounts are not estimated.' : '';
      showJSON('Original transaction ' + row.raw.RefID, row.raw, note);
    }
    function showJSON(title, value, note = '') {
      if (!sourcePopover) {
        sourcePopover = element('section', undefined, 'source-popover');
        sourcePopover.popover = 'auto'; sourcePopover.setAttribute('role', 'dialog'); sourcePopover.setAttribute('aria-label', 'Original transaction');
        const header = element('div', undefined, 'source-header'), title = element('h3');
        const message = element('span', '', 'source-message'); message.setAttribute('role', 'status');
        const content = element('div', undefined, 'source-content');
        const copy = button('Copy JSON', async () => {
          const text = content.querySelector('pre').textContent;
          try { await navigator.clipboard.writeText(text); message.textContent = 'Copied'; }
          catch { message.textContent = 'Select the JSON and copy it manually.'; }
        });
        const close = button('×', () => sourcePopover.hidePopover(), 'close'); close.setAttribute('aria-label', 'Close original transaction');
        header.append(title, message, copy, close); sourcePopover.append(header, content); dialog.append(sourcePopover);
        const resize = button('', () => {}, 'source-resize');
        resize.setAttribute('aria-label', 'Resize JSON window'); resize.title = 'Drag to resize, or use the arrow keys';
        sourcePopover.append(resize);
        function resizeSource(width, height) {
          const rect = sourcePopover.getBoundingClientRect(), maxWidth = Math.max(1, window.innerWidth - rect.left - 12), maxHeight = Math.max(1, window.innerHeight - rect.top - 12);
          sourcePopover.style.width = Math.max(Math.min(320, maxWidth), Math.min(width, maxWidth)) + 'px';
          sourcePopover.style.height = Math.max(Math.min(180, maxHeight), Math.min(height, maxHeight)) + 'px';
        }
        function saveSourceSize() {
          const rect = sourcePopover.getBoundingClientRect();
          saveSelection({ sourceSize: { width: Math.round(rect.width), height: Math.round(rect.height) } });
        }
        let resizing = null;
        resize.onpointerdown = event => {
          if (event.button !== 0) return;
          const rect = sourcePopover.getBoundingClientRect();
          resizing = { x: event.clientX, y: event.clientY, width: rect.width, height: rect.height };
          resize.setPointerCapture(event.pointerId); event.preventDefault();
        };
        resize.onpointermove = event => { if (resizing) resizeSource(resizing.width + event.clientX - resizing.x, resizing.height + event.clientY - resizing.y); };
        resize.onpointerup = resize.onpointercancel = event => {
          if (!resizing) return;
          resizing = null; saveSourceSize();
          if (resize.hasPointerCapture(event.pointerId)) resize.releasePointerCapture(event.pointerId);
        };
        resize.onlostpointercapture = () => { if (resizing) { resizing = null; saveSourceSize(); } };
        resize.onkeydown = event => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          const rect = sourcePopover.getBoundingClientRect(), step = event.shiftKey ? 40 : 10;
          resizeSource(rect.width + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0), rect.height + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0));
          saveSourceSize();
        };
        let drag = null;
        header.onpointerdown = event => {
          if (event.button !== 0 || event.target.closest('button')) return;
          const rect = sourcePopover.getBoundingClientRect();
          drag = { x: event.clientX - rect.left, y: event.clientY - rect.top };
          header.setPointerCapture(event.pointerId); event.preventDefault();
        };
        header.onpointermove = event => { if (drag) positionSource(event.clientX - drag.x, event.clientY - drag.y); };
        header.onpointerup = event => { drag = null; if (header.hasPointerCapture(event.pointerId)) header.releasePointerCapture(event.pointerId); };
        header.onlostpointercapture = () => { drag = null; };
      }
      if (archive.settings.sourceSize) {
        sourcePopover.style.width = archive.settings.sourceSize.width + 'px';
        sourcePopover.style.height = archive.settings.sourceSize.height + 'px';
      }
      sourcePopover.querySelector('h3').textContent = title;
      sourcePopover.setAttribute('aria-label', title);
      sourcePopover.querySelector('.source-message').textContent = '';
      const content = sourcePopover.querySelector('.source-content');
      content.replaceChildren(element('pre', JSON.stringify(value, null, 2)));
      if (note) content.append(element('p', note, 'muted'));
      sourcePopover.showPopover();
      if (!sourcePopover.style.left) positionSource((window.innerWidth - sourcePopover.offsetWidth) / 2, (window.innerHeight - sourcePopover.offsetHeight) / 2);
      else positionSource();
    }
    function scrollToDetails(detail) {
      const heading = detail.querySelector('h2');
      heading.tabIndex = -1; heading.focus({ preventScroll: true });
      dialog.scrollTo({ top: dialog.scrollTop + detail.getBoundingClientRect().top - dialog.getBoundingClientRect().top - top.offsetHeight - 16, behavior: 'instant' });
    }
    function transactions(parent, rows, drilldown = false) {
      let index = 0;
      const area = element('div'), pager = element('div', undefined, 'pager'), label = element('span', '', 'muted');
      const sorted = [...rows].sort((a,b) => (b.ms || 0) - (a.ms || 0));
      const prev = button('Previous', () => { index--; draw(); }), next = button('Next', () => { index++; draw(); });
      let visible = sorted;
      if (drilldown) {
        const control = element('fieldset', undefined, 'transaction-filter');
        control.setAttribute('aria-label', 'Transaction types');
        const selected = archive.settings.transactionFilter.split('-');
        for (const [id, text] of TRANSACTION_TYPES) {
          const item = element('label'), choice = element('input');
          choice.type = 'checkbox'; choice.value = id; choice.checked = selected.includes(id);
          item.append(choice, text); control.append(item);
        }
        control.append(element('span', 'Showing all transactions', 'muted')); parent.append(control);
        visible = filterTransactions(sorted, archive.settings.transactionFilter);
        control.onchange = () => {
          const transactionFilter = Array.from(control.querySelectorAll('input:checked'), input => input.value).join('-') || 'all';
          saveSelection({ transactionFilter });
          visible = filterTransactions(sorted, transactionFilter);
          index = 0; draw();
        };
      }
      pager.append(prev, label, next); parent.append(area, pager);
      function draw() {
        sourcePopover?.hidePopover();
        area.replaceChildren();
        table(area, ['Date / time', 'Instrument / description', 'Category', 'Quantity', 'Original P/L', 'USD', 'Reference'], visible.slice(index * 100, index * 100 + 100).map(row => {
          const ref = button(String(row.raw.RefID), () => sourceDetails(row)); ref.title = 'Show all original fields';
          return [row.ms === undefined ? row.raw.TransactionDate : new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' }).format(row.ms), row.raw.Description, row.category + (row.issue ? ' · ' + row.issue : ''), row.raw.Amount,
            money(row.cents, /^[A-Z]{3}$/.test(row.currency) ? row.currency : 'USD'), row.usd === null ? row.convertedGroup ? 'Group ' + money(row.convertedGroup.cents) : 'N/A' : money(row.usd), ref];
        }));
        prev.disabled = index === 0; next.disabled = (index + 1) * 100 >= visible.length;
        label.textContent = `Page ${index + 1} of ${Math.max(1, Math.ceil(visible.length / 100))} · ${visible.length} records`;
      }
      draw();
    }
    function transfers(parent) {
      const result = transferSummary(data, filter, archive.settings.transferOverrides);
      for (const [currency, total] of result.totals) {
        const cards = element('div', undefined, 'cards');
        cards.append(card('Deposits · ' + currency, money(total.deposits, currency)), card('Withdrawals · ' + currency, money(total.withdrawals, currency)),
          card('Net deposited · ' + currency, money(total.net, currency), 'Deposits minus withdrawals'));
        parent.append(cards);
      }
      parent.append(element('p', 'Internal transfers are grey and excluded. Automatic matches require one opposite entry on another saved account, in the same currency and amount, within one second. This is inferred from the records, not a broker-provided transfer ID. Unpaired movements are included in deposits and withdrawals; review them if another account’s history is missing.', 'muted transfer-note'));
      parent.append(element('p', 'Account and period filters apply; the instrument filter does not. Matching uses all saved accounts and dates. You can override each entry below; mark both legs when classifying a transfer manually.', 'muted transfer-note'));
      const review = result.rows.filter(row => !row.valid || row.stale);
      if (review.length) parent.append(element('p', `${review.length} cash movements need review. Invalid entries are excluded; changed records need their previous manual classification checked again.`, 'warning'));
      let index = 0;
      const area = element('div'), pager = element('div', undefined, 'pager'), label = element('span', '', 'muted'), message = element('p');
      message.setAttribute('role', 'status');
      const previous = button('Previous', () => { index--; draw(); }), next = button('Next', () => { index++; draw(); });
      pager.append(previous, label, next); parent.append(area, pager, message);
      const accountName = row => archive.accounts.find(a => a.key === row.accountKey)?.name || row.accountKey;
      function draw() {
        area.replaceChildren();
        const visible = result.rows.slice(index * 100, index * 100 + 100);
        const node = table(area, ['Date / time', 'Account', 'Cash movement', 'Amount', 'Classification', 'Reference'], visible.map(row => {
          const choice = element('select', undefined, 'transfer-type');
          options(choice, [['auto', row.pair ? 'Internal · automatic match' : 'External · unpaired'], ['internal', 'Internal · manual'], ['external', 'External · manual']], row.mode);
          choice.setAttribute('aria-label', 'Classification for reference ' + row.raw.RefID);
          choice.disabled = !row.valid;
          choice.onchange = async () => {
            choice.disabled = true;
            try {
              const latest = preferences(await GM.getValue(PREFIX + 'settings', {}));
              if (choice.value === 'auto') delete latest.transferOverrides[row.key];
              else latest.transferOverrides[row.key] = { mode: choice.value, fingerprint: row.fingerprint };
              await GM.setValue(PREFIX + 'settings', latest); await refresh();
            } catch (error) { choice.disabled = !row.valid; choice.value = row.mode; message.textContent = 'Could not save classification: ' + error.message; }
          };
          const classification = element('div'); classification.append(choice);
          if (row.pair) classification.append(element('div', accountName(row.pair) + ' · Ref ' + row.pair.raw.RefID, 'muted'));
          if (row.stale || !row.valid) classification.append(element('div', row.stale ? 'Source changed · review classification' : 'Invalid cash movement · excluded', 'negative'));
          const ref = button(String(row.raw.RefID), () => sourceDetails(row)); ref.title = 'Show all original fields';
          return [row.ms === undefined ? row.raw.TransactionDate : new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' }).format(row.ms),
            accountName(row), row.raw.Description, money(row.cents, row.currency), classification, ref];
        }));
        visible.forEach((row, i) => { if (row.internal) node.tBodies[0].rows[i].classList.add('internal-transfer'); });
        previous.disabled = index === 0; next.disabled = (index + 1) * 100 >= result.rows.length;
        label.textContent = `Page ${index + 1} of ${Math.max(1, Math.ceil(result.rows.length / 100))} · ${result.rows.length} cash movements · ${result.rows.filter(row => row.internal).length} internal entries excluded`;
      }
      draw();
    }

    function adjustmentDetails(parent) {
      const overview = element('section', undefined, 'cost-summary');
      overview.append(card('Net funding', addMoney(summary.categories['Funding charges'], summary.categories['Funding received']), 'Funding paid plus funding received'));
      const breakdown = element('div'), items = element('dl', undefined, 'cost-breakdown');
      breakdown.append(element('h2', 'Adjustments details'));
      for (const category of CATEGORIES.filter(c => c !== 'Trade P/L')) {
        const item = element('div'), amount = summary.categories[category];
        item.append(element('dt', category === 'Funding charges' ? 'Funding paid' : category), element('dd', money(amount), amount < 0 ? 'negative' : amount > 0 ? 'positive' : ''));
        items.append(item);
      }
      breakdown.append(items);
      const total = element('div', undefined, 'cost-total');
      total.append(element('span', 'Total adjustments'), element('strong', money(summary.adjustments), summary.adjustments < 0 ? 'negative' : summary.adjustments > 0 ? 'positive' : ''));
      overview.append(breakdown, total); parent.append(overview);
      parent.append(element('p', 'Booked adjustments include funding for positions that are still open. Unknown or unmatched amounts are listed separately.', 'muted'));
    }
    function metrics(parent) {
      const nodes = element('div', undefined, 'metrics');
      const priced = summary.rows.filter(r => r.category === 'Trade P/L').every(r => r.usd !== null);
      const avgProfit = priced && summary.winners ? summary.profit / summary.winners : null;
      const avgLoss = priced && summary.losers ? summary.loss / summary.losers : null;
      nodes.append(card('Closed trades', String(summary.trades)), card('Long / short', `${summary.long} / ${summary.short}`), card('Winners / losers / flat', `${summary.winners} / ${summary.losers} / ${summary.flat}`),
        card('Win rate', summary.trades ? (100 * summary.winners / summary.trades).toFixed(2) + '%' : 'N/A'),
        card('Average profit', avgProfit === null ? 'N/A' : money(avgProfit)), card('Average loss', avgLoss === null ? 'N/A' : money(-avgLoss)),
        card('Profit/loss ratio', avgProfit !== null && avgLoss ? (avgProfit / avgLoss).toFixed(2) + ':1' : 'N/A'),
        card('Profit factor', priced && summary.loss ? (summary.profit / summary.loss).toFixed(2) : 'N/A'));
      parent.append(nodes);
      if (filter.market) parent.append(element('p', 'Price points for this instrument: ' + summary.points.toFixed(4) + '. Unweighted price differences; point values differ between instruments.', 'muted'));
    }
    async function streaks(parent, accounts, id, today) {
      const selected = holdings(data, accounts, { ...filter, market: '' }, zone, periodSelect.value === 'all');
      const { from: first, to: last, skipped, unavailable } = selected;
      const series = selected.series.filter(item => !filter.market || filter.market === item.market);
      const count = last - first + 1, current = () => id === renderId;
      if (periodSelect.value === 'all') from.value = filter.from = dayText(first);
      if (!periodIsCovered(accounts, filter.from, filter.to < today ? filter.to : today, zone)) {
        parent.append(element('p', 'Data does not cover the full selected period. Showing recorded holdings only.', 'warning'));
      }
      if (skipped || unavailable.length || archive.conflicts.length) {
        const notes = [];
        if (unavailable.length) notes.push('Closed lots only for ' + unavailable.join(', ') + '. Pull history on the matching platform to include open positions.');
        if (skipped) notes.push(skipped + ' trades with missing or inconsistent dates excluded.');
        if (archive.conflicts.length) notes.push(archive.conflicts.length + ' preserved conflicts.');
        parent.append(element('p', notes.join(' '), 'warning'));
      }
      const stamp = ms => new Date(ms).toLocaleString('en-GB', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
      const confirmed = accounts.filter(a => !a.incomplete && a.positions).map(a => BROKERS[a.source].label + ' as of ' + stamp(a.positions.at));
      const info = element('section'), header = element('header', undefined, 'heading');
      info.id = 'streak-info'; info.popover = 'auto';
      info.setAttribute('role', 'dialog'); info.setAttribute('aria-label', 'Streaks info');
      header.append(element('h2', 'Streaks info'), headerButton('Close Streaks info', 'M3 3L13 13M13 3L3 13', () => info.hidePopover()));
      info.append(header);
      if (confirmed.length) info.append(element('p', 'Open positions · ' + confirmed.join(' · ') + ' · ' + zone, 'muted'));
      const heading = element('div', undefined, 'equity-heading');
      info.append(heading,
        element('p', 'Estimated equity includes cash movements and open P/L at daily Mid prices. Foreign positions use the last booked rate on the price date. Missing data leave gaps. The curve does not measure margin headroom.', 'muted'),
        element('h3', 'Reading the chart'),
        element('p', 'Drag in any direction. Hover over a ticker for the full name or over the duration or cost for streak details. Hover over a bar for daily values or an exit dot for the final result. Click or tap to pin the details. Click outside to dismiss them.'),
        element('p', 'Daily values are estimates unless the platform reported them. Margin uses the first tier for each contract at the last check on or before that day, or the earliest saved rate for older dates.', 'muted'),
        element('p', 'Open P/L compares the remaining position with its entry prices before funding. Peak holding uses the available values in the selected period.', 'muted'),
        element('p', 'The sidebar shows the longest visible streak and its net funding in USD. Each asset class has its own logarithmic scale. The largest holding in each class fills its row.'),
        element('h3', 'Colours and symbols'),
        element('p', 'Open P/L as a percentage of the day’s holding sets the colour. Blue at zero shades towards teal for gains and rose for losses. Grey means the percentage is unavailable.'),
        element('p', '▲ marks the largest profit in USD and ▼ the largest loss. Each day includes realised P/L in the streak so far and any remaining open P/L, before funding. Percentages use the value of closed lots at exit plus the remaining holding. The first day wins a tie.'),
        element('p', 'Weekends use Friday’s close. Amber columns mark possible market holidays. A dark right edge marks a platform snapshot. A dot marks an exit. Stripes mean the USD value is unknown.'));
      const message = element('p', '', 'muted'), chart = element('div', undefined, 'streak-chart');
      chart.style.setProperty('--days', count);
      chart.style.setProperty('--saturday', 6 - new Date(first * DAY_MS).getUTCDay());
      parent.append(info, message, chart);
      streakInfo.hidden = false;
      const cutoff = Math.min(dayNumber(today), Math.floor(Date.now() / DAY_MS));
      const cache = await priceCache(selected.series);
      if (!current()) return;
      function draw() {
        const { rows, maxima } = streakRows(series, cache);
        const labels = new Map(selected.series.map(item => [item.market, item]));
        for (const option of marketSelect.options) {
          if (!option.value) continue;
          const name = streakName(option.value), item = labels.get(option.value);
          const ticker = item?.ticker || (Object.hasOwn(TICKERS, name) ? TICKERS[name] : null);
          if (!ticker && !item) continue;
          option.label = marketLabel(name, ticker) + option.value.slice(name.length);
          option.title = marketTitle(option.value, ticker, item?.marketID || cache[item?.key]?.marketID);
        }
        marketSelect.title = marketSelect.selectedOptions[0]?.title || '';
        const closures = possibleClosures(selected.series, cache, cutoff), bands = [];
        const scroll = chart.querySelector('.table-wrap');
        const axis = element('div', undefined, 'streak-track streak-axis');
        const monthName = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
        let month;
        for (let day = first; day <= last; day++) {
          const date = dayText(day);
          if (!month || date.endsWith('-01')) {
            month = element('div');
            month.dataset.month = monthName.format(day * DAY_MS).slice(0, 3);
            axis.append(month);
          }
          const weekday = new Date(day * DAY_MS).getUTCDay();
          const tick = element('span', date.slice(-2) + '\n' + WEEKDAYS[weekday], weekday === 0 || weekday === 6 ? 'weekend' : '');
          tick.title = date;
          if (closures.has(day)) {
            const { missing, total } = closures.get(day), index = day - first;
            tick.className = 'possible-closure';
            tick.title += ' · Possible market holiday. No closing price for ' + missing + ' of ' + total + ' instruments. Broker data may be incomplete.';
            bands.push('transparent calc(' + index + ' * var(--day)), #f9bf452b 0 calc(' + (index + 1) + ' * var(--day)), transparent 0');
          }
          month.append(tick);
          if (month.childElementCount === 3) month.dataset.month += ' ' + date.slice(0, 4);
        }
        chart.style.setProperty('--closures', bands.length ? 'linear-gradient(90deg,' + bands.join(',') + ')' : 'none');
        const left = scroll?.scrollLeft, top = scroll?.scrollTop;
        chart.replaceChildren();
        const { points, latest, low, high, fall } = accountValues(data, accounts, selected, cache, zone);
        const shares = shareHoldings(filter.market ? streakRows(selected.series, cache).rows : rows, points);
        heading.replaceChildren();
        const metric = (label, value, note) => {
          const block = element('div');
          block.append(element('span', label, 'muted'), element('strong', value), element('span', note, 'muted'));
          heading.append(block);
        };
        metric('Last reported equity', money(latest?.cents), latest ? dayText(latest.day) : 'No common snapshot');
        metric('Lowest recorded or estimated equity', money(low?.cents), low ? dayText(low.day) : 'Insufficient data');
        const decline = fall?.cents && fall.peak.cents > 0 ? ' (' + (100 * fall.cents / fall.peak.cents).toFixed(1) + '%)' : '';
        metric('Largest fall from a peak', points.length > 1 ? money(fall.cents) + decline : 'N/A',
          fall?.cents ? dayText(fall.peak.day) + ' to ' + dayText(fall.bottom.day) : 'Within this period');
        metric('Days with a value', points.length + ' / ' + count, 'All instruments');
        for (const [label, sample] of [['Share holdings', shares.last], ['Highest share holdings / equity', shares.peak]]) {
          metric(label, sample?.holding != null ? money(sample.holding) + ' · ' + holdingPercent(sample.holding, sample.equity) : 'N/A',
            sample ? (sample.reported ? 'Reported' : 'Estimated') + ' · ' + dayText(sample.day) : 'Insufficient data');
        }
        if (!rows.length && !points.length) { chart.append(element('p', 'No recorded holdings overlap these dates.', 'empty')); return; }
        const slider = element('input', undefined, 'streak-scroll');
        slider.type = 'range'; slider.max = '0';
        slider.setAttribute('aria-label', 'Scroll through dates');
        chart.append(slider);
        const grid = table(chart, ['Ticker · Days · Cost', ''], rows.map(row => {
          const track = element('div', undefined, 'streak-track');
          for (const [day, point] of row.days) {
            const { cents, currency, exit, at } = point;
            const kind = exit ? 'exit' : cents === null ? 'unknown' : at ? 'observed' : '';
            const bar = element('span', undefined, 'streak-bar ' + kind);
            bar.style.left = 'calc(' + (day - first) + ' * var(--day))';
            if (!exit && cents !== null) {
              bar.style.clipPath = streakShape(row.days, day, maxima.get(row.assetClass));
              bar.style.background = streakFill(row.days, day);
            }
            let note = 'Holding in USD unavailable';
            if (exit) note = 'Closed by the end of the day';
            else if (at) {
              if (cents !== null) note = 'Holding ' + money(cents) + ' @ ' + stamp(at);
            } else if (cents !== null || point.local != null) {
              if (cents !== null) note = 'Holding ' + money(cents) + ' @ ' + dayText(point.quoteDay);
              if (point.local != null) note += ' · ' + money(point.local, currency);
              if (point.rate) note += ' · ' + point.rate;
              else if (cents === null) note += ' · No unique USD rate';
              if (cents === null) note += ' · Mid close ' + dayText(point.quoteDay);
            }
            bar.dataset.day = day;
            track.append(bar);
            const profit = point.streak.profitDay === day;
            if (profit || point.streak.lossDay === day) {
              const mark = element('span', undefined, 'streak-mark ' + (profit ? 'peak-profit' : 'max-loss'));
              mark.style.left = bar.style.left;
              mark.setAttribute('aria-hidden', 'true');
              track.append(mark);
              note += profit ? ' · Peak profit' : ' · Max loss';
            }
            bar.setAttribute('aria-label', row.name + ' · ' + dayText(day) + ' · ' + note);
          }
          return [element('strong', marketLabel(row.name, row.ticker)), track];
        }));
        grid.className = 'streaks';
        const columns = grid.tHead.rows[0].cells, tbody = grid.tBodies[0];
        columns[0].title = 'Hover over the ticker for the full name. The longest visible streak determines the duration and net funding.';
        columns[1].append(axis);
        rows.forEach((row, i) => {
          row.node = tbody.rows[i];
          const sidebar = row.node.cells[0], ticker = sidebar.firstElementChild, days = element('span');
          sidebar.append(' ', days);
          ticker.setAttribute('aria-description', marketTitle(row.name, row.ticker, row.marketID));
          ticker.tabIndex = days.tabIndex = 0;
        });
        let total;
        if (points.length) {
          const line = element('div', undefined, 'streak-track equity-track');
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('viewBox', '0 0 1000 100'); svg.setAttribute('preserveAspectRatio', 'none');
          const path = document.createElementNS(svg.namespaceURI, 'path');
          const commands = [];
          let previous;
          for (const p of points) {
            const x = 100 * (p.day - first + 0.5) / count;
            const y = high.cents === low.cents ? 50 : 90 - 80 * (p.cents - low.cents) / (high.cents - low.cents);
            commands.push((p.day === previous + 1 ? 'L' : 'M') + x * 10 + ' ' + y);
            previous = p.day;
            const marker = element('span', undefined, 'equity-point' + (p === low ? ' low' : p.reported ? ' reported' : ''));
            marker.style.left = x + '%'; marker.style.setProperty('--y', y + '%');
            const held = shares.daily.get(p.day).holding;
            marker.title = dayText(p.day) + ' · ' + (p.reported ? 'Reported equity ' : 'Estimated equity ') + money(p.cents) +
              '\nShare holdings ' + money(held) + ' · ' + holdingPercent(held, p.cents) + ' of equity';
            line.append(marker);
          }
          path.setAttribute('d', commands.join(' ')); path.setAttribute('vector-effect', 'non-scaling-stroke');
          svg.append(path); line.prepend(svg);
          total = tbody.insertRow(0);
          total.className = 'equity-row';
          total.insertCell().textContent = 'Account equity · USD';
          total.insertCell().append(line);
        }
        const viewport = grid.parentElement;
        if (scroll) viewport.scrollTo(left, top);
        const shortDay = (day, streak, dot = '') => Number(dayText(day).slice(-2)) + dot + ' ' + monthName.format(day * DAY_MS).slice(0, 3) +
          (dayText(streak.from).slice(0, 4) === dayText(streak.to).slice(0, 4) ? '' : ' ' + dayText(day).slice(0, 4));
        const rangeLabel = streak => shortDay(streak.from, streak) + ' to ' + shortDay(streak.to, streak);
        const peakLabel = streak => streak.peak === null ? 'Peak holding N/A' :
          'Peak holding ' + money(streak.peak) + ' on ' + shortDay(streak.peakDay, streak);
        const hint = element('div', undefined, 'streak-hint');
        hint.hidden = true;
        hint.setAttribute('aria-hidden', 'true');
        chart.append(hint);
        let shown, previousRange, detail, pressed, hovered;
        function fillDetail(tip, bar) {
          const tr = bar.closest('tr'), row = rows.find(r => r.node === tr);
          const day = Number(bar.dataset.day), point = row.days.get(day);
          const { streak, cents, exit, at, quoteDay, openPL } = point;
          const duration = streak.to - streak.from + 1;
          tip.replaceChildren(element('strong', row.node.cells[0].firstElementChild.getAttribute('aria-description') + ' @ ' + dayText(day)),
            element('div', 'Streak ' + duration + (duration === 1 ? ' day' : ' days') + ' · from ' + rangeLabel(streak), 'muted'));
          if (exit) {
            tip.append(element('div', 'Closed by the end of the day'), element('div', streakResult(streak, money)));
          } else {
            const margin = streakMargin(row, day, series, cache);
            const line = element('div', 'Holding ' + money(cents) + ' @ ' + shortDay(at ? day : quoteDay, streak, '.') +
              ' · Margin ' + (margin ? money(margin.cents) + ' · ' + margin.percent + '% of holding' : 'N/A'));
            line.title = bar.getAttribute('aria-label') + (margin ? '\nFirst-tier rate checked on ' + margin.dates.join(', ') : '');
            tip.append(line, element('div', streakPLText(point, money),
              openPL < 0 ? 'negative' : openPL > 0 ? 'positive' : ''));
          }
          const peak = element('div', peakLabel(streak));
          if (streak.missingValues) peak.title = 'Some daily values are missing.';
          const { profit, loss } = streakExtremes(row.days, streak, shortDay, money);
          tip.append(peak, element('div', profit, streak.profitDay != null ? 'peak-profit' : 'muted'));
          if (loss) tip.append(element('div', loss, 'max-loss'));
        }
        function positionTip(tip, x, y) {
          // Move across the available width in proportion to the pointer, without flipping sides at the edge.
          tip.style.transform = `translate(calc(12px + (100vw - 100% - 36px) * ${x / innerWidth}), max(12px, ${y - 14}px - 100%))`;
        }
        const barAt = target => target.classList.contains('streak-mark') ? target.previousElementSibling : target.closest('.streak-bar');
        grid.onmouseleave = grid.onfocusout = () => { hint.hidden = true; };
        grid.onmousemove = grid.onfocusin = event => {
          const bar = barAt(event.target), target = bar || event.target;
          const text = target.getAttribute('aria-description');
          if (event.buttons || (!bar && !text) || detail?.matches(':popover-open')) {
            if (!hint.hidden) hint.hidden = true;
            return;
          }
          if (target !== hovered || hint.hidden) {
            hovered = target;
            hint.className = bar ? 'streak-detail' : 'streak-hint';
            if (bar) fillDetail(hint, target);
            else hint.textContent = text;
            hint.hidden = false;
          }
          const rect = event.type === 'focusin' && target.getBoundingClientRect();
          positionTip(hint, rect ? rect.right : event.clientX, rect ? rect.top : event.clientY);
        };
        slider.oninput = () => { viewport.scrollLeft = slider.valueAsNumber; };
        viewport.onscroll = event => {
          hint.hidden = true;
          if (detail?.matches(':popover-open')) detail.hidePopover();
          // Only the part of the date axis beyond the pinned sidebar is visible.
          const rect = axis.getBoundingClientRect(), width = rect.width / count;
          const leftEdge = columns[0].getBoundingClientRect().right - rect.left;
          const rightEdge = viewport.getBoundingClientRect().left + viewport.clientLeft + viewport.clientWidth - rect.left;
          if (!event) {
            const available = rightEdge - leftEdge;
            slider.min = viewport.clientWidth - viewport.scrollWidth;
            slider.hidden = viewport.scrollWidth <= viewport.clientWidth;
            slider.style.width = available + 'px';
            slider.style.setProperty('--thumb', Math.max(36, available * available / rect.width) + 'px');
          }
          if (slider.valueAsNumber !== viewport.scrollLeft) slider.valueAsNumber = viewport.scrollLeft;
          const inset = width / 2 - 4;
          const range = [first + Math.floor(leftEdge / width), first + Math.ceil(rightEdge / width) - 1,
            first + Math.floor((leftEdge + inset) / width), first + Math.ceil((rightEdge - inset) / width) - 1];
          if (previousRange?.every((day, i) => day === range[i])) return;
          previousRange = range;
          const next = visibleStreaks(rows, ...range);
          if (shown?.length === next.length && next.every(({ active }, i) => active === shown[i].active)) return;
          shown = next;
          const nodes = total ? [total] : [];
          for (const { row, active } of shown) {
            const days = row.node.cells[0].lastElementChild;
            const { text, costs } = streakSidebar(active, money);
            days.textContent = text;
            days.setAttribute('aria-description', costs + ' · ' + rangeLabel(active) + '\n' + peakLabel(active));
            nodes.push(row.node);
          }
          tbody.replaceChildren(...nodes);
        };
        viewport.onscroll();
        grid.onpointerdown = event => {
          if (event.button !== 0 || !event.isPrimary) return;
          hint.hidden = true;
          pressed = barAt(event.target);
          if (event.pointerType === 'touch') return;
          const originX = viewport.scrollLeft, originY = viewport.scrollTop;
          grid.setPointerCapture(event.pointerId);
          event.preventDefault();
          grid.onpointermove = move => {
            if (move.pointerId !== event.pointerId) return;
            const dx = move.clientX - event.clientX, dy = move.clientY - event.clientY;
            if (pressed && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
            pressed = null;
            viewport.scrollTo(originX - dx, originY - dy);
          };
        };
        grid.onlostpointercapture = () => { grid.onpointermove = null; };
        grid.onclick = event => {
          const bar = pressed;
          pressed = null;
          if (!bar?.isConnected) return;
          if (!detail) {
            detail = element('div', undefined, 'streak-detail');
            detail.popover = 'auto';
            chart.append(detail);
          }
          fillDetail(detail, bar);
          positionTip(detail, event.clientX, event.clientY);
          detail.showPopover();
        };
      }
      draw();
      const account = brokerAccount();
      const pending = series.filter(item => !item.conflict && Number.isFinite(missingPrice(item, cache[item.key], cutoff)));
      const needed = account ? series.filter(s => !s.conflict && s.accounts.has(account.key) && cache[s.key]?.failedOn !== cutoff &&
        (pending.includes(s) || needsTerms(cache[s.key], account, cutoff))) : [];
      const other = [...new Set(pending.filter(s => !s.accounts.has(account?.key)).map(s => BROKERS[s.source].label))];
      const note = other.length ? 'Open Streaks on the matching ' + other.join(' or ') + ' account to load missing prices.' : '';
      const priceStatus = () => {
        const failed = pending.filter(s => cache[s.key]?.failedOn === cutoff).length;
        return [note, failed ? 'Prices unavailable for ' + failed + ' ' + (failed === 1 ? 'market' : 'markets') + '. The next lookup can run tomorrow.' : ''].filter(Boolean).join(' ');
      };
      message.textContent = priceStatus();
      if (!needed.length || activeJob || !navigator.locks) return;
      let error = '';
      try {
        await navigator.locks.request(PRICE_LOCK, async () => {
          for (const [i, item] of needed.entries()) {
            if (!current() || activeJob || brokerAccount()?.key !== account.key) return;
            message.textContent = 'Loading missing market data · ' + (i + 1) + ' of ' + needed.length + ' · ' + marketLabel(streakName(item.market), item.ticker);
            cache[item.key] = await loadPrices(item, account, cutoff, current);
          }
        });
      } catch (e) { error = 'Could not load market data. ' + e.message; }
      if (!current()) return;
      message.textContent = [priceStatus(), error].filter(Boolean).join(' ');
      draw();
    }

    function calendar(parent, coverageIncomplete) {
      const month = calendarMonth.value, first = filter.from, last = filter.to;
      const header = element('div', undefined, 'calendar-heading');
      header.tabIndex = -1;
      moveMonth = (offset, arrowKey = false) => {
        const date = new Date(first + 'T12:00:00Z'); date.setUTCMonth(date.getUTCMonth() + offset);
        saveSelection({ calendarMonth: date.toISOString().slice(0, 7) }); render();
        body.querySelector(arrowKey ? '.calendar-heading' : offset < 0 ? '[aria-label="Previous month"]' : '[aria-label="Next month"]').focus({ preventScroll: true });
      };
      const previous = button('‹', () => moveMonth(-1));
      const next = button('›', () => moveMonth(1));
      previous.setAttribute('aria-label', 'Previous month'); previous.title = 'Previous month (Left arrow)';
      next.setAttribute('aria-label', 'Next month'); next.title = 'Next month (Right arrow)';
      const title = element('div', undefined, 'calendar-title');
      const currentMonth = dayAt(Date.now(), zone).slice(0, 7);
      const notice = element('p', coverageIncomplete ? 'DATA DOES NOT COVER THE FULL SELECTED PERIOD. SHOWING AVAILABLE RECORDS.' : month === currentMonth ? 'CURRENT MONTH' : month > currentMonth ? 'FUTURE MONTH' : '', 'calendar-notice' + (coverageIncomplete ? '' : ' neutral'));
      if (!notice.textContent) { notice.textContent = 'CURRENT MONTH'; notice.style.visibility = 'hidden'; }
      title.append(element('h2', new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(first + 'T12:00:00Z'))), notice);
      header.append(previous, title, next);
      parent.append(header);
      const monthly = [...summary.daily.values()].filter(d => d.day.startsWith(month));
      const bestDay = bestCalendarDay(monthly);
      const gainThreshold = minor(String(archive.settings.gainThreshold)), lossThreshold = minor(String(archive.settings.lossThreshold));
      const monthlyPL = monthly.reduce((sum, d) => addMoney(sum, d.pl), 0), monthlyAdjustments = monthly.reduce((sum, d) => addMoney(sum, d.adjustments), 0);
      const monthlyNet = addMoney(monthlyPL, monthlyAdjustments), monthlyTrades = monthly.reduce((sum, d) => sum + d.trades, 0);
      parent.append(element('div', `Month P&L: ${money(monthlyPL)} ${monthlyAdjustments < 0 ? '−' : '+'} ${money(Math.abs(monthlyAdjustments))} = ${money(monthlyNet)}${monthly.some(d => d.incomplete) ? '*' : ''} · ${monthlyTrades} closed trades`, 'calendar-total ' + (monthlyNet === 0 ? '' : monthlyNet > 0 ? 'gain' : 'loss')));
      const grid = element('div', undefined, 'calendar-grid'), detail = element('div', undefined, 'details');
      const weekStart = archive.settings.weekStart;
      for (let n = 0; n < 7; n++) grid.append(element('div', WEEKDAYS[(n + weekStart) % 7], 'weekday'));
      const start = calendarStart(first, weekStart);
      for (let day = start, n = 0; n < 42; n++, day = shiftDay(day, 1)) {
        const selectedDay = day, value = summary.daily.get(day), amount = value ? value.pl + value.adjustments : 0;
        const cell = button('', () => {
          detail.replaceChildren(element('h2', 'Transactions on ' + selectedDay));
          if (value) detail.append(element('p', `P/L ${money(value.pl)} · Adjustments ${money(value.adjustments)} · Total ${money(amount)}`));
          transactions(detail, summary.rows.filter(r => r.day === selectedDay), true);
          scrollToDetails(detail);
        }, 'day' + (day < first || day > last ? ' outside' : '') + calendarShade(amount, gainThreshold, lossThreshold, value?.trades || 0) + (value?.incomplete ? ' incomplete' : ''));
        cell.setAttribute('aria-label', day + (value ? ' ' + money(amount) + ', ' + value.trades + ' closed trades' : ', no stored activity'));
        cell.append(element('span', String(Number(day.slice(8)))));
        if (value) {
          const breakdown = calendarEquation(value.pl, value.adjustments, archive.settings.usdSymbol) + (value.incomplete ? '*' : '');
          cell.append(element(value.trades ? 'b' : 'span', money(amount) + (value.incomplete ? '*' : ''), 'day-amount' + (day === bestDay ? ' best-day' : '')));
          if (value.trades) cell.append(element('small', value.trades + (value.trades === 1 ? ' trade' : ' trades')), element('small', breakdown, 'day-breakdown'));
          cell.setAttribute('aria-label', cell.getAttribute('aria-label') + '. ' + breakdown + (day === bestDay ? '. Best day of the month.' : ''));
        }
        grid.append(cell);
      }
      const notes = element('p', 'Calendar notes', 'muted calendar-notes');
      notes.title = `Colours become more vivid above a daily net gain of ${money(gainThreshold)} or loss of ${money(lossThreshold)}. Change these fixed thresholds in Settings. Days without closed trades are light grey. Use Left and Right arrow keys to browse months when not editing a filter. The amount added to or subtracted from P/L includes overnight funding, dividends and other booked adjustments. Empty cells mean no stored activity. An asterisk marks an incomplete result.`;
      notes.setAttribute('aria-label', 'Calendar notes. ' + notes.title);
      const frame = element('div', undefined, 'calendar-frame');
      frame.append(grid);
      parent.append(frame, notes, detail);
    }
    function funding(parent) {
      adjustmentDetails(parent);
      parent.append(element('h2', 'Funding by instrument'));
      const byMarket = new Map();
      for (const event of summary.events.filter(e => e.category.startsWith('Funding '))) {
        if (!byMarket.has(event.market)) byMarket.set(event.market, { paid: 0, received: 0, count: 0 });
        const row = byMarket.get(event.market); const field = event.category === 'Funding charges' ? 'paid' : 'received'; row[field] = addMoney(row[field], event.cents); row.count += event.rows.length;
      }
      const details = element('div', undefined, 'details'), area = element('div');
      parent.append(area);
      function draw() {
        area.replaceChildren();
        const headers = ['Instrument', 'Funding paid', 'Funding received', 'Net funding', 'Postings'];
        const node = table(area, headers, [...byMarket].sort((a,b) => fundingSort.direction * compareFunding(a, b, fundingSort.column)).map(([market,r]) => [button(market, () => {
          details.replaceChildren(element('h2', market)); transactions(details, summary.rows.filter(row => row.raw.Description === market), true);
          scrollToDetails(details);
        }), money(r.paid), money(r.received), money(r.paid + r.received), r.count]));
        [...node.tHead.rows[0].cells].forEach((cell, column) => {
          const selected = fundingSort.column === column;
          cell.setAttribute('aria-sort', selected ? fundingSort.direction === 1 ? 'ascending' : 'descending' : 'none');
          const sort = button(headers[column] + (selected ? fundingSort.direction === 1 ? ' ▲' : ' ▼' : ' ↕'), () => {
            fundingSort.direction = selected ? -fundingSort.direction : 1; fundingSort.column = column; draw();
            area.querySelectorAll('th button')[column].focus();
          }, 'sort');
          sort.title = 'Sort ' + headers[column] + (selected && fundingSort.direction === 1 ? ' descending' : ' ascending');
          cell.replaceChildren(sort);
        });
      }
      draw();
      parent.append(details, element('p', 'Funding is attributed to the instrument named by the broker. A specific position ID is not available in these postings.', 'muted'));
    }
    function differences(parent, entries) {
      if (!entries.length) return;
      let index = 0;
      const area = element('div'), pager = element('div', undefined, 'pager'), label = element('span');
      const previous = button('Previous differences', () => { index--; draw(); }), next = button('Next differences', () => { index++; draw(); });
      pager.append(previous, label, next); parent.append(area, pager);
      function draw() {
        area.replaceChildren();
        table(area, ['Reference', 'Broker date', 'Instrument / description', 'Finding', 'Field', 'Stored / previous', 'Broker / incoming'], entries.slice(index * 100, index * 100 + 100).map(d => [d.ref, d.date, d.description, d.kind, d.field, d.before, d.after]));
        previous.disabled = index === 0; next.disabled = (index + 1) * 100 >= entries.length;
        label.textContent = `${entries.length} field differences · Page ${index + 1} of ${Math.ceil(entries.length / 100)}`;
      }
      draw();
    }

    function leverageHistory(parent, account) {
      const details = element('details');
      details.append(element('summary', 'Leverage history'));
      parent.append(details);
      details.ontoggle = async () => {
        if (!details.open) return;
        details.ontoggle = null;
        try {
          const keys = (await GM.listValues()).filter(k => k.startsWith(PRICE_PREFIX + '["' + account.source + '",'));
          const data = await GM.getValues(keys), rows = [];
          for (const key of keys) {
            const history = tierHistory(data[key]?.terms?.[account.key]);
            const [, market, currency] = JSON.parse(key.slice(PRICE_PREFIX.length));
            for (const [i, tier] of history.entries()) {
              const previous = history[i - 1];
              rows.push({ market, currency, tier, previous });
            }
          }
          details.append(element('p', 'First-tier rates observed on the platform. Each day includes the first check and any later changes. Times show when we noticed a change.', 'muted'));
          table(details, ['Checked', 'Instrument', 'Currency', 'Leverage', 'Margin', 'Previous leverage'],
            rows.sort((a, b) => tierTime(b.tier) - tierTime(a.tier) || a.market.localeCompare(b.market)).map(({ market, currency, tier, previous }) => [
              tier.observedAt ? new Date(tier.observedAt).toLocaleString('en-GB', { timeZone: zone }) : tier.observedOn,
              market, currency, leverageText(tier.leverage), tier.marginPercent + '%',
              previous && previous.marginPercent !== tier.marginPercent ? leverageText(previous.leverage) : '—']));
        } catch (error) { details.append(element('p', error.message, 'warning')); }
      };
    }

    function checks(parent, warningPage) {
      const accounts = archive.accounts.filter(a => !filter.account || a.key === filter.account);
      parent.append(element('h2', 'Broker reconciliation and change history'), element('p', 'Checks cover the entire available broker export, regardless of the date and instrument filters. Missing records are retained, never deleted automatically.', 'muted'));
      const signedIn = brokerAccount();
      if (signedIn && (!filter.account || filter.account === signedIn.key)) parent.append(button('Check broker now', async () => {
        try {
          const result = await withJob(async check => { activeJob.accounts = [signedIn.key]; return verifyBroker(signedIn, check, text => panel?.setStatus(text)); });
          await refresh(); status.textContent = 'Broker check: ' + result.status;
        } catch (error) { await refresh(); status.textContent = error.message; }
      }));
      for (const account of accounts) {
        const report = account.verification, section = element('section', undefined, 'details');
        section.append(element('h2', account.name));
        const rates = account.leverageCheck;
        if (rates) section.append(element('p', 'Last pull · Leverage checked for ' + rates.checked + ' of ' + rates.total +
          ' open contracts · ' + rates.changed + ' changed', rates.checked < rates.total ? 'warning' : 'muted'));
        leverageHistory(section, account);
        section.append(element('p', `Latest broker check: ${report?.status || 'not checked'}${report?.at ? ' · ' + new Date(report.at).toLocaleString('en-GB') : ''}`, report?.status === 'matched' ? 'positive' : 'warning'));
        if (report?.error) section.append(element('p', report.error));
        if (report?.brokerCount !== undefined) section.append(element('p', `${report.localCount} local records · ${report.brokerCount} broker records · ${report.differingRecords} differing references`));
        section.append(element('p', 'All 12 exported fields are compared by reference. Date formats and insignificant decimal zeros are normalised. The five API-only fields are checked for changes when re-fetched. Separate broker responses are not an atomic snapshot.', 'muted'));
        if (report?.totals) table(section, ['Currency', 'Local posting total', 'Broker posting total', 'Broker minus local'], report.totals.map(t => [t.currency, money(t.local, t.currency), money(t.broker, t.currency), money(t.difference, t.currency)]));
        section.append(element('p', 'These control totals include transfers and conversion legs in each original currency. They are not the trading return shown in Overview.', 'muted'));
        differences(section, report?.details || []); parent.append(section);
      }
      const history = archive.audit.filter(a => !filter.account || a.accountKey === filter.account);
      const audit = history.filter(a => !a.warningDeleted).sort((a,b) => b.at.localeCompare(a.at));
      const preserved = history.filter(a => a.warningDeleted);
      parent.append(element('h2', 'Saved warnings and source changes'));
      if (preserved.length) parent.append(button(`Show preserved source changes (${preserved.length})`, () => showJSON('Preserved source changes', preserved)));
      if (!audit.length) { parent.append(element('p', 'No saved warnings.')); return; }
      let index = Math.min(warningPage, Math.ceil(audit.length / 20) - 1);
      async function save(items, remove) {
        try { await updateWarnings(items, remove); await refresh(index); }
        catch (error) { status.textContent = error.message; }
      }
      const actions = element('div', undefined, 'actions');
      const review = button('Mark saved warnings as reviewed', () => save(audit.filter(a => !a.reviewed)));
      review.disabled = audit.every(a => a.reviewed);
      const delAll = button('Del all', () => save(audit, true), 'negative');
      delAll.title = `Permanently delete all saved warnings for ${filter.account || 'all accounts'} across all pages (${audit.length})`;
      delAll.setAttribute('aria-label', delAll.title);
      actions.append(review, delAll);
      parent.append(actions);
      const area = element('div'), pager = element('div', undefined, 'pager'), label = element('span');
      const previous = button('Previous warnings', () => { index--; draw(); }), next = button('Next warnings', () => { index++; draw(); });
      pager.append(previous, label, next); parent.append(area, pager);
      function draw() {
        area.replaceChildren();
        for (const item of audit.slice(index * 20, index * 20 + 20)) {
          const entry = element('details', undefined, 'details'), title = element('summary');
          title.textContent = `${new Date(item.at).toLocaleString('en-GB')} · ${item.accountKey} · ${item.kind === 'change' ? item.source + ' · Reference ' + item.incoming.raw.RefID : 'Broker check: ' + item.status} · ${item.reviewed ? 'Reviewed' : 'Unreviewed'}`;
          const del = button('Del', event => {
            event.preventDefault();
            return save([item], true);
          }, 'negative');
          del.title = 'Permanently delete this saved warning · ' + title.textContent;
          del.setAttribute('aria-label', del.title);
          title.append(del);
          entry.append(title);
          if (item.error) entry.append(element('p', item.error));
          if (item.resolution) entry.append(element('p', item.resolution));
          entry.ontoggle = () => {
            if (!entry.open || entry.dataset.loaded) return;
            entry.dataset.loaded = 'true';
            const raw = item.incoming?.raw;
            differences(entry, raw ? item.details.map(d => ({ ...d, ref: raw.RefID, date: raw.TransactionDate, description: raw.Description, kind: item.resolution })) : item.details);
          };
          area.append(entry);
        }
        previous.disabled = index === 0; next.disabled = (index + 1) * 20 >= audit.length;
        label.textContent = `${audit.length} saved ${audit.length === 1 ? 'warning' : 'warnings'} · Page ${index + 1} of ${Math.ceil(audit.length / 20)}`;
      }
      draw();
    }

    function settings(parent) {
      const section = element('section', undefined, 'settings'), status = element('p', undefined, 'preferences-status'); status.setAttribute('role', 'status');
      const report = text => body.querySelector('.preferences-status')?.replaceChildren(text);
      section.append(element('h2', 'Archive and display settings'));
      const label = element('label', 'Reporting time zone'), input = element('input'), list = element('datalist'); list.id = 'svko-statistics-zones'; input.setAttribute('list', list.id);
      input.placeholder = 'Automatic (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')'; input.value = archive.settings.zone || '';
      for (const value of ['UTC', ...Intl.supportedValuesOf('timeZone')]) { const option = element('option'); option.value = value; list.append(option); }
      label.append(input); section.append(label, list);
      const thresholdLabel = element('label', 'Remind to pull after (days)'), threshold = element('input');
      threshold.type = 'number'; threshold.min = '1'; threshold.max = '365'; threshold.step = '1'; threshold.value = archive.settings.reminderDays;
      thresholdLabel.append(threshold);
      const symbolLabel = element('label', 'USD symbol'), symbol = element('select');
      options(symbol, [['$', '$'], ['US$', 'US$']], archive.settings.usdSymbol); symbolLabel.append(symbol);
      const weekLabel = element('label', 'Calendar week starts on'), week = element('select');
      options(week, [['0', 'Sunday'], ['1', 'Monday']], String(archive.settings.weekStart)); weekLabel.append(week);
      const gainLabel = element('label', 'Vivid green above gain (USD)'), gain = element('input');
      const lossLabel = element('label', 'Vivid red above loss (USD)'), loss = element('input');
      for (const [control, value] of [[gain, archive.settings.gainThreshold], [loss, archive.settings.lossThreshold]]) { control.type = 'number'; control.min = '0'; control.step = '0.01'; control.value = value; }
      gainLabel.append(gain); lossLabel.append(loss);
      const urlLabel = element('label', 'Full tab URL'), url = element('input');
      url.type = 'url'; url.value = archive.settings.fullTabURL; urlLabel.append(url);
      const newTabLabel = element('label'), newTab = element('input');
      newTab.type = 'checkbox'; newTab.checked = archive.settings.openInNewTab; newTabLabel.append(newTab, 'Open in a new tab when expanding');
      const link = element('a', url.value + FULL_TAB);
      link.href = link.textContent; link.target = '_blank'; link.rel = 'noopener noreferrer';
      const direct = element('p', 'Direct link: ', 'muted'); direct.append(link);
      section.append(thresholdLabel, symbolLabel, weekLabel, gainLabel, lossLabel, element('h2', 'Full tab'), urlLabel, newTabLabel, direct, button('Save preferences', async () => {
        try {
          if (!threshold.value.trim()) throw Error('Enter a reminder interval.');
          if (!gain.value.trim() || !loss.value.trim()) throw Error('Enter both calendar colour thresholds.');
          const selected = preferences({ ...archive.settings, fullTabURL: url.value.trim(), openInNewTab: newTab.checked, weekStart: Number(week.value), gainThreshold: Number(gain.value), lossThreshold: Number(loss.value), zone: input.value.trim(), reminderDays: Number(threshold.value), usdSymbol: symbol.value });
          await GM.setValue(PREFIX + 'settings', selected); await refresh(); report('Preferences saved.');
        } catch (error) { report(error.message); }
      }));
      section.append(element('p', 'The first day of the week affects only the calendar layout. Leave the time zone empty to follow your browser. Original broker timestamps are retained and interpreted as London time.', 'muted'));
      section.append(status, element('h2', 'JSON backup'));
      const controls = element('div', undefined, 'controls'), file = element('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true;
      const contents = value => {
        const records = value.records.length.toLocaleString('en-GB') + ' records';
        if (value.schemaVersion !== 3) return records + ' · No market data in this backup';
        const { contracts } = value.marketData;
        const prices = contracts.reduce((total, c) => total + Object.keys(c.prices).length, 0);
        return records + ' · ' + contracts.length + ' contracts · ' + prices.toLocaleString('en-GB') + ' daily prices';
      };
      controls.append(button('Export JSON archive', async () => {
        try {
          const backup = await readArchive();
          downloadJSON(backup);
          report('JSON download requested · ' + contents(backup) + '. Save the file if prompted.');
        } catch (error) { report(error.message); }
      }), button('Import JSON archive', () => file.click()));
      file.onchange = async () => {
        if (!file.files[0]) return;
        try {
          // ponytail: a JSON archive is held in memory; use streaming only if archives outgrow browser memory.
          const value = JSON.parse(await file.files[0].text());
          const result = await importArchive(value, report);
          await refresh();
          report('JSON imported · ' + contents(value) + ' · Broker check ' + (result.verification?.status || 'pending'));
        } catch (error) { await refresh(); report(error.message); }
        file.value = '';
      };
      section.append(controls, file, element('p', 'One file contains your transactions, positions and saved market data, including daily prices. Use version 0.7.7 or later on the other computer. Keep this financial backup somewhere safe outside the browser.', 'muted'));
      section.append(element('h2', 'Stored accounts'));
      table(section, ['Account', 'Coverage starts', 'Last complete pull', 'Status'], archive.accounts.map(a => [a.name, a.coverageFrom?.slice(0,10) || 'Unknown', a.completedAt ? new Date(a.completedAt).toLocaleString('en-GB') : 'Never', a.incomplete ? 'Incomplete pull' : a.fullHistory ? 'All available history collected' : 'Limited history']));
      if (archive.conflicts.length) {
        section.append(element('p', archive.conflicts.length + ' preserved conflicts. These are included in JSON exports and excluded from the calculated result.', 'warning'));
        section.append(button('Show preserved conflicts', () => showJSON('Preserved conflicts', archive.conflicts)));
      }
      parent.append(section);
    }

    async function charts(parent, id) {
      const line = element('section', undefined, 'chart'), bars = element('section', undefined, 'chart');
      const linePlot = element('div', undefined, 'plot'), barsPlot = element('div', undefined, 'plot');
      line.append(element('h2', 'Cumulative total return over time'), linePlot); bars.append(element('h2', 'Daily total return'), barsPlot); parent.append(line, bars);
      try {
        const U = await loadPlot(), css = await GM.getResourceText('uPlotCSS');
        if (!host.isConnected || id !== renderId) return;
        if (!shadow.querySelector('[data-uplot-style]')) { const sheet = element('style', css); sheet.dataset.uplotStyle = ''; shadow.append(sheet); }
        const days = [];
        for (let day = filter.from; day <= filter.to; day = shiftDay(day, 1)) {
          if (days.length > 36600) throw Error('Select a period shorter than 100 years.');
          days.push(summary.daily.get(day) || { day, pl: 0, adjustments: 0, trades: 0 });
        }
        let cumulative = 0;
        const cumulativeValues = days.map(d => (cumulative = addMoney(cumulative, addMoney(d.pl, d.adjustments))) / 100);
        const dailyValues = days.map(d => (d.pl + d.adjustments) / 100);
        function create(target, daily) {
          const tooltip = element('div', undefined, 'tooltip'); tooltip.hidden = true;
          const values = daily ? [dailyValues.map(v => v >= 0 ? v : null), dailyValues.map(v => v < 0 ? v : null)] : [cumulativeValues];
          const opts = { width: Math.max(220, target.clientWidth), height: 280, padding: [14, 18, 0, 0], legend: { show: false }, select: { show: false },
            cursor: { move: snapChartCursor, drag: { x: false, y: false }, y: false, points: { ...(daily ? { show: false } : {}), size: 8, width: 1, stroke: '#286698', fill: '#b9d7ee' } },
            scales: { x: { time: false, range: (_,min,max) => min === max ? [min - .5, max + .5] : [min - (daily ? .5 : 0), max + (daily ? .5 : 0)] }, y: { auto: true, range: (_,min,max) => U.rangeNum(Math.min(0,min), Math.max(0,max), .15, true) } },
            axes: [{ stroke: '#788494', grid: { show: false }, incrs: [1,2,5,7,14,30,60,90,180,365,730,3650], values: (_, ticks) => ticks.map(i => days[Math.round(i)]?.day.slice(5).split('-').reverse().join('/') || '') }, { stroke: '#788494', size: 75, grid: { stroke: '#e9edf2', width: 1 }, values: (_,ticks) => ticks.map(v => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2, notation: 'compact' }).format(v)) }],
            series: [{} , ...values.map((_,index) => ({ label: daily ? index ? 'Loss' : 'Gain' : 'Cumulative total return', stroke: daily ? index ? '#c93535' : '#286698' : summary.total < 0 ? '#c93535' : '#286698',
              ...(daily ? { fill: index ? '#c93535' : '#286698', paths: U.paths.bars({ size: [.7, 35] }), points: { show: false } } : { width: 1.5, points: { show: false } }) }))],
            hooks: { ready: [u => { u.over.append(tooltip); }], setCursor: [u => {
              const index = u.cursor.idx, d = days[index];
              if (!d || u.cursor.left < 0 || u.cursor.top < 0) { tooltip.hidden = true; return; }
              tooltip.textContent = d.day + '\n' + (daily ? `Total return  ${money(d.pl + d.adjustments)}\nClosed P/L  ${money(d.pl)}\nAdjustments  ${money(d.adjustments)}\nClosed trades  ${d.trades}` : 'Cumulative total return\n' + money(Math.round(cumulativeValues[index] * 100))) + (d.incomplete ? '\nIncomplete USD result' : '');
              tooltip.hidden = false; tooltip.style.left = Math.max(0, Math.min(u.cursor.left + 15, u.over.clientWidth - tooltip.offsetWidth)) + 'px'; tooltip.style.top = Math.max(0, Math.min(u.cursor.top + 10, u.over.clientHeight - tooltip.offsetHeight)) + 'px';
            }] } };
          const plot = new U(opts, [days.map((_,i) => i), ...values], target); plots.push(plot);
        }
        create(linePlot, false); create(barsPlot, true);
        parent.append(element('p', 'USD amounts. The cumulative curve starts at zero for the selected period. Days without stored entries are drawn at zero; archive coverage and incomplete conversions are reported above.', 'muted'));
      } catch (error) { if (id === renderId) linePlot.textContent = 'Charts could not load: ' + error.message; }
    }

    function dataControls(parent) {
      const controls = element('div', undefined, 'controls'), mode = element('select'); mode.setAttribute('aria-label', 'History to pull');
      for (const [value,label] of [['incremental','New and recent records'],['7','Last 7 days'],['30','Last 30 days'],['90','Last 90 days'],['custom','Number of days'],['all','All available history']]) { const option = element('option', label); option.value = value; mode.append(option); }
      const days = element('input'); days.type = 'number'; days.min = '1'; days.max = '36500'; days.value = '30'; days.hidden = true; days.setAttribute('aria-label', 'Number of days to pull'); days.style.width = '95px'; mode.onchange = () => { days.hidden = mode.value !== 'custom'; };
      const pull = button('Pull data', async () => {
        pull.disabled = true; stop.disabled = false;
        try { const result = await pullData(mode.value === 'custom' ? days.value : mode.value, text => { status.textContent = text; }); await refresh(); status.textContent = `${result.count} records read · ${result.changed} new or changed · Broker check: ${result.verification.status}`; }
        catch (error) { await refresh(); status.textContent = error.message; }
        finally { pull.disabled = false; stop.disabled = true; }
      }, 'primary');
      const stop = button('Stop import', () => { if (activeJob) activeJob.cancelled = true; }); stop.disabled = !activeJob;
      pull.dataset.importStart = ''; stop.dataset.importStop = ''; pull.disabled = Boolean(activeJob);
      const signedIn = brokerAccount();
      if (signedIn && (!filter.account || filter.account === signedIn.key)) controls.append(mode, days, pull, stop);
      else for (const [source, broker] of Object.entries(BROKERS)) if (!filter.account || archive.accounts.find(a => a.key === filter.account)?.source === source) controls.append(button('Open Trade Nation ' + broker.label, () => GM.openInTab(broker.origin + '/', { active: true })));
      controls.append(button('Refresh view', () => refresh().catch(error => { status.textContent = error.message; })));
      parent.append(controls);
    }

    function render(warningPage = 0) {
      const id = ++renderId;
      sourcePopover?.hidePopover();
      if (body.dataset.view === 'Streaks' && page !== 'Streaks') {
        marketSelect.removeAttribute('title');
        for (const option of marketSelect.options) {
          option.removeAttribute('label');
          option.removeAttribute('title');
        }
      }
      destroyPlots(); body.replaceChildren(); body.dataset.view = page; moveMonth = null;
      setDates();
      for (const control of [periodSelect, from, to]) control.parentElement.hidden = page === 'Calendar';
      calendarMonth.parentElement.hidden = page !== 'Calendar';
      streakInfo.hidden = true;
      status.hidden = page !== 'Data';
      marketSelect.disabled = page === 'Transfers';
      for (const [name,node] of navButtons) { node.classList.toggle('active', name === page); node.setAttribute('aria-current', name === page ? 'page' : 'false'); }
      const accounts = archive.accounts.filter(a => !filter.account || a.key === filter.account);
      const unreviewed = archive.audit.filter(a => !a.warningDeleted && !a.reviewed && (!filter.account || a.accountKey === filter.account)).length;
      const notVerified = accounts.filter(a => a.verification?.status !== 'matched');
      const notices = dataNotices(accounts, archive.settings.reminderDays, unreviewed);
      reminder.hidden = !notices.length;
      reminder.textContent = notices.join(' · ');
      reminder.setAttribute('aria-label', `${notices.join('. ')}. Open Data`);
      if (page === 'Data') {
        dataControls(body);
        if (unreviewed || notVerified.length) body.append(element('p', `${unreviewed} saved ${unreviewed === 1 ? 'warning needs' : 'warnings need'} review. ${notVerified.length} ${notVerified.length === 1 ? 'account has' : 'accounts have'} no current matching broker check.`, 'warning'));
        else if (accounts.length) body.append(element('p', 'Latest broker export check matched all 12 exported fields. See below for the verification time and scope.', 'muted'));
        checks(body, warningPage); return;
      }
      if (page === 'Settings') { settings(body); return; }
      if (!filter.from || !filter.to || filter.from > filter.to) { body.append(element('p', 'Choose a valid date range.', 'warning')); return; }
      const today = dayAt(Date.now(), zone);
      if (page === 'Streaks') {
        streaks(body, accounts, id, today).catch(error => { if (id === renderId) body.append(element('p', error.message, 'warning')); });
        return;
      }
      summary = summarise(data, page === 'Transfers' ? { ...filter, market: '' } : filter);
      const coverageTo = page === 'Calendar' && filter.to > today ? today : filter.to;
      const coverageIncomplete = !periodIsCovered(accounts, filter.from, coverageTo, zone);
      if (coverageIncomplete && page !== 'Calendar') body.append(element('p', 'DATA DOES NOT COVER THE FULL SELECTED PERIOD. SHOWING AVAILABLE RECORDS.', 'warning'));
      if (page === 'Transfers') { transfers(body); return; }
      if (summary.issues.length || archive.conflicts.length) {
        const warning = element('div', undefined, 'warning');
        warning.append(element('span', `${summary.issues.length} selected postings need review; ${archive.conflicts.length} preserved conflicts. USD totals may be incomplete. `), button('Review postings', () => {
          const issues = summary.issues;
          page = 'Transactions'; render();
          const review = element('section', undefined, 'details'); review.append(element('h2', 'Postings requiring review')); transactions(review, issues); body.prepend(review); scrollToDetails(review);
        })); body.append(warning);
      }
      if (!archive.records.length) { body.append(element('p', 'Your archive is empty. Open the Trade Nation CFD or Spread USD platform to collect history, or import a JSON archive in Settings.', 'empty')); return; }
      if (page === 'Overview') {
        const cards = element('div', undefined, 'cards');
        cards.append(card('Total return', summary.total, summary.issues.length ? 'Incomplete USD result' : 'Closed P/L plus booked adjustments'), card('P/L from closed positions', summary.pl, summary.trades + ' closed trades'));
        const adjustments = card('Total adjustments', summary.adjustments, 'Includes funding for open positions'); adjustments.append(button('Check details', () => { page = 'Costs'; render(); })); cards.append(adjustments); body.append(cards);
        const chartArea = element('div'); body.append(chartArea); charts(chartArea, id); metrics(body);
      } else if (page === 'Calendar') calendar(body, coverageIncomplete);
      else if (page === 'Costs') funding(body);
      else if (page === 'Transactions') transactions(body, summary.rows);
    }
    try {
      const launch = fullTab && await takeLaunchView();
      if (launch) { page = launch.page; filter.market = launch.market; }
      await refresh();
    } catch (error) { status.textContent = error.message; }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { filterTransactions, streakColour, streakFill, streakPLText, streakExtremes, streakSidebar, streakMargin, monthPresets, shareHoldings, holdingPercent, holdings, openPositions, accountValues, dayNumber, dayText, closingValue, missingPrice, parseCloses, loadPrices, possibleClosures, streakRows, visibleStreaks, streakHeight, streakShape, streakResult, marketLabel, marketTitle, priceCache, firstTier, marketClass, openPanel, openFullTab, takeLaunchView, updateWarnings, monthRange, periodIsCovered, transferSummary, brokerAccount, snapChartCursor, bestCalendarDay, calendarStart, pullIsDue, dataNotices, preferences, formatMoney, calendarEquation, calendarShade, compareFunding, parseBrokerExport, reconcile, rawDifferences, verifyBroker, EXPORT_FIELDS, pullData, importArchive, readArchive, addMoney, minor, brokerClock, dayAt, shiftDay, classify, conversionCurrency, analyse, summarise, validateRaw, validateArchive, mergeBatch, historyPage, recordKey };
    return;
  }
  if (window.top !== window.self || !/^https?:$/.test(location.protocol)) return;
  GM.registerMenuCommand('Open trading statistics', () => openPanel());
  if (location.hash === OVERLAY || location.hash === FULL_TAB) openPanel('Overview', location.hash === FULL_TAB).catch(error => console.warn('[SVKO Trading Statistics]', error.message));
  if (Object.values(BROKERS).some(broker => broker.origin === location.origin) && /\/Advanced\.aspx$/i.test(location.pathname)) {
    const collect = () => {
      panel?.reload().catch(error => panel?.setStatus(error.message));
      pullData('incremental', text => panel?.setStatus(text))
        .then(() => panel?.reload())
        .catch(error => { console.warn('[SVKO Trading Statistics]', error.message); panel?.setStatus(error.message); });
    };
    const start = () => {
      if (brokerAccount()) { collect(); return; }
      const flag = document.getElementById('divAccountFlag');
      if (!flag) return;
      // The broker fills its account label asynchronously. Watch only that label until it is ready.
      const observer = new MutationObserver(() => {
        if (brokerAccount()) { observer.disconnect(); clearTimeout(expiry); collect(); }
      });
      observer.observe(flag, { childList: true, characterData: true, subtree: true });
      const expiry = setTimeout(() => observer.disconnect(), 30000);
    };
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
  }
})();
