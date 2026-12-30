(() => {
  const currentTool = document.body.dataset.toolName || 'General';

  function record(name, area, tool = currentTool) {
    if (typeof window.gtag !== 'function') return;
    window.gtag('event', name, {tool_name: tool, link_location: area});
  }

  function linkArea(link) {
    if (link.closest('#reader')) return 'Screenshot preview';
    if (link.closest('.tool-intro')) return 'Tool introduction';
    if (link.closest('.guide-index')) return 'Contents';
    if (link.closest('.installation')) return 'Installation steps';
    if (link.closest('.source-panel')) return 'Source section';
    if (link.closest('.site-footer')) return 'Footer';
    return 'Page content';
  }

  function followLink(event) {
    if (event.defaultPrevented || event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
    const link = event.target.closest?.('a[href]');
    if (!link) return;
    const {origin, pathname, hash} = link;
    if (origin === location.origin) {
      if (link.hasAttribute('download') && pathname.startsWith('/sources/') && pathname.endsWith('.user.js')) {
        record('download_userscript', linkArea(link));
      } else if (pathname === '/install/' || (pathname.startsWith('/tools/') && hash === '#setup')) {
        record('open_install_guide', linkArea(link), link.dataset.toolName);
      }
    } else if (origin === 'https://www.tradingview.com' && pathname.startsWith('/script/')) {
      record('open_indicator', linkArea(link));
    } else if (origin === 'https://github.com' && /^\/cvladan\/trading-tools\/(?:tree|blob)\/main\/public\/sources(?:\/[^/]+\.(?:pine|user\.js))?\/?$/.test(pathname)) {
      record('open_source_code', linkArea(link));
    }
  }

  document.addEventListener('click', followLink);
  document.addEventListener('auxclick', followLink);

  // Internal links already record the guide opening on the referring page.
  if (!document.referrer.startsWith(location.origin + '/') &&
      (location.pathname === '/install/' || (currentTool !== 'General' && location.hash === '#setup'))) {
    record('open_install_guide', document.referrer ? 'External entry' : 'Direct entry');
  }
})();
