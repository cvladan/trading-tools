// ==UserScript==
// @name         SVKO Trade Nation Tweaks
// @namespace    cvladan.com
// @version      0.3.0
// @description  See price changes, check market information and open Quick Chart from Trade Nation positions.
// @author       cvladan
// @icon         https://tradenation.com/favicon-32x32.png
// @match        https://platform-cfd.tradenation.com/Advanced.aspx*
// @match        https://platform.tradenation.com/Advanced.aspx*
// @noframes
// @run-at       document-idle
// @grant        none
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

  if (window !== window.top || location.pathname !== '/Advanced.aspx' ||
      !/^https:\/\/platform(?:-cfd)?\.tradenation\.com$/.test(location.origin)) return;

  const content = document.getElementById('divDynamicContent');
  if (!content) return;
  let positions;
  const chartCells = `td:is(.yui-dt-col-MarketName, .yui-dt-col-Direction, .yui-dt-col-Stake,
    .yui-dt-col-OpeningPrice, .yui-dt-col-CurrentPrice, .yui-dt-col-OpenPL,
    .yui-dt-col-IMR, .yui-dt-col-NotionalValue, .yui-dt-col-CreationTime)`;

  const percent = new Intl.NumberFormat('en-US', {
    style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2
  });

  document.head.appendChild(document.createElement('style')).textContent = `
    #divCurrentPositions ${chartCells} { cursor: pointer; }
    #divCurrentPositions [data-svko-change] { text-align: right; white-space: nowrap; }
    #divCurrentPositions [data-svko-change]::after {
      content: attr(data-svko-change);
      display: inline-block;
      width: 48px;
      margin-left: 6px;
      text-align: left;
      font-size: 11px;
    }
    #divCurrentPositions [data-svko-change^="−"]::after { color: #bf4045; }
    #divCurrentPositions [data-svko-change^="+"]::after { color: #13804c; }
    #svko-market-info {
      position: fixed; z-index: 10000; pointer-events: none;
      box-sizing: border-box; width: min(342px, 100vw - 16px);
      padding: 12px 14px; background: white; color: #18232e;
      border: 1px solid #d6dce1; border-radius: 8px;
      box-shadow: 0 5px 20px #0b233026;
      font: 500 12px/1.5 Montserrat, sans-serif; font-variant-numeric: tabular-nums;
      text-align: center; text-wrap: balance;
    }
    #svko-market-info strong { font-size: 13px; }
    #svko-market-info div { display: flex; justify-content: space-between; gap: 8px; }
    #svko-market-info div::before { content: attr(data-label); color: #526170; }
    #svko-market-info .section { border-top: 1px solid #e1e5e9; margin-top: 6px; padding-top: 6px; }
    #svko-market-info .tier { display: grid; grid-template-columns: 42px 1fr 108px; text-align: left; }
    #svko-market-info .tier::after { content: attr(data-rate); text-align: right; }
    #svko-market-info .hours { display: block; }
    #svko-market-info .hours::before { display: block; margin-top: 4px; }
  `;

  function price(element) {
    return Number(element?.textContent.trim().replaceAll(',', '') || NaN);
  }

  function update(row) {
    const quote = row.querySelector('[id^="cp-currentPrice-"]');
    if (!quote) return;
    const open = price(row.querySelector('.yui-dt-col-OpeningPrice'));
    const current = price(quote);
    const change = (current - open) / open;
    if (!Number.isFinite(change)) {
      delete quote.dataset.svkoChange;
      return;
    }
    const label = percent.format(change).replace('-', '−');
    if (quote.dataset.svkoChange !== label) quote.dataset.svkoChange = label;
  }

  function refresh() {
    if (active && !active.isConnected) hideInfo();
    positions.querySelectorAll('.yui-dt-data tr').forEach(update);
  }

  const tip = document.createElement('div');
  tip.id = 'svko-market-info';
  tip.setAttribute('role', 'tooltip');
  const cache = new Map();
  let active;
  let hoverTimer;

  function hideInfo() {
    clearTimeout(hoverTimer);
    active = null;
    tip.remove();
  }

  function showInfo() {
    const rect = active.getBoundingClientRect();
    document.body.appendChild(tip);
    tip.style.left = Math.max(8, Math.min(rect.right + 14, innerWidth - tip.offsetWidth - 8)) + 'px';
    tip.style.top = Math.max(8, Math.min(rect.top - 10, innerHeight - tip.offsetHeight - 8)) + 'px';
  }

  function renderInfo(info) {
    function line(label, value, className = '') {
      const div = document.createElement('div');
      div.className = className;
      div.dataset.label = label;
      div.textContent = String(value ?? '').trim() || 'N/A';
      return tip.appendChild(div);
    }

    tip.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = info.Name;
    tip.appendChild(heading);
    line('Trading Hours (London time)', info.TradeSession, 'hours');
    const tiers = info.TierInfo?.split('|') || [];
    if (tiers.length) line('Tier', 'Notional Value', 'section tier').dataset.rate = 'Margin Required';
    else line('Margin Required', info.Margin, 'section');
    tiers.forEach((tier, index) => {
      const [number, low, high, factor] = tier.split(',');
      const range = index === tiers.length - 1 ? '> ' + low : low + ' – ' + high;
      const rate = Number(info.Margin?.replace('%', '')) * Number(factor);
      line(number, range, 'tier').dataset.rate = Number.isFinite(rate) ? +rate.toFixed(8) + '%' : 'N/A';
    });
    line('Trade Per', info.BetPer, 'section');
    line('Min Trade', info.MinMaxStake?.split(',').slice(0, 2).join(' '));
    line('Expiry', info.IsRollingMarket ? 'Rolling' : info.ExpiryDate);
    line('Current Spread', info.SpreadType === 'S' ? info.Spreads : null);
    line('Commission', info.SpreadType === 'C' ? info.Spreads : null);
    line('Guaranteed Stop Charge', info.GSLCharge, 'section');
    line('Guaranteed Stop Distance', info.GSLDis);
  }

  async function readInfo(id, name) {
    const response = await fetch('/UTSAPI.asmx/GetMarketInfo', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ MarketID: id })
    });
    if (!response.ok) throw Error('Market information unavailable');
    const info = (await response.json()).d;
    if (info?.Name !== name || (info.MarketID != null && Number(info.MarketID) !== id)) {
      throw Error('Unexpected market');
    }
    return info;
  }

  function marketFor(target) {
    // Individual rows carry a position ID. Only the group carries the market ID.
    let row = target.closest('tr');
    const name = row.querySelector('.marketName')?.textContent.trim();
    while (row?.querySelector('.positionBox')) row = row.previousElementSibling;
    const group = row?.querySelector('.groupBox[id^="cp-market-"]');
    const id = Number(group?.id.slice('cp-market-'.length));
    if (id && name && group.nextElementSibling?.textContent.trim() === name) return { id, name };
  }

  async function hoverInfo(target) {
    if (target !== active || !target.isConnected || !target.matches(':hover')) return;
    const market = marketFor(target);
    if (!market) return;
    const { id, name } = market;
    let entry = cache.get(id);
    if (!entry || Date.now() - entry.time >= 10 * 60 * 1000) {
      entry = { time: Date.now(), data: readInfo(id, name) };
      cache.set(id, entry);
    }
    try {
      const info = await entry.data;
      if (target !== active || !target.isConnected || info.Name !== target.textContent.trim()) return;
      renderInfo(info);
    } catch {
      cache.delete(id);
      if (target !== active) return;
      tip.textContent = 'Market information unavailable';
    }
    showInfo();
  }

  function openChart(event) {
    const target = event.target;
    if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        target.closest('.groupBox, .tradeInfoIcon, a, button, input, select') ||
        !target.closest(chartCells) || !window.getSelection().isCollapsed) return;
    const market = marketFor(target);
    if (!market) return;
    hideInfo();
    const page = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
    page.MarketChart?.show(market.id, false, market.name);
  }

  function attach() {
    positions = document.getElementById('divCurrentPositions');
    if (!positions) return;
    observer.disconnect();
    observer.observe(positions, { childList: true, characterData: true, subtree: true });
    positions.addEventListener('mouseover', ({ target }) => {
      if (!target.matches('.marketName')) return;
      active = target;
      hoverTimer = setTimeout(() => hoverInfo(target), 350);
    });
    positions.addEventListener('mouseout', event => {
      if (event.target === active) hideInfo();
    });
    positions.addEventListener('click', openChart);
    refresh();
  }

  const observer = new MutationObserver(changes => {
    if (!positions) return attach();
    for (const { target } of changes) {
      const element = target.nodeType === 1 ? target : target.parentElement;
      const cell = element?.closest('#divCurrentPositions td');
      if (!cell) return refresh();
      if (cell.matches('.yui-dt-col-OpeningPrice, .yui-dt-col-CurrentPrice')) update(cell.parentElement);
    }
  });

  // Trade Nation can build the table after document-idle.
  attach();
  if (!positions) observer.observe(content, { childList: true, subtree: true });
})();
