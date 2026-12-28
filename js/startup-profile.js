// Choose the map and renderer together, before loading any map extensions.
// A killed tab cannot run cleanup. A recent unfinished attempt in this tab
// signals recovery, while normal navigation and successful starts clear it.
export function beginStartup(browser) {
  const { navigator, location } = browser;
  const appleMobile = Boolean(navigator && (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)));
  const requested = new URLSearchParams(location?.search).get('quality');
  const key = 'ede-startup:' + location?.pathname;
  let recovery = false;
  function complete() {
    try { browser.sessionStorage?.removeItem(key); } catch { /* Storage may be disabled. */ }
    browser.removeEventListener?.('pagehide', complete);
  }
  if (location && browser.addEventListener) {
    try {
      const now = Date.now();
      const last = JSON.parse(browser.sessionStorage.getItem(key));
      recovery = last?.at > now - 5 * 60 * 1000 && last.at <= now;
      // If recovery was also interrupted, wait for a deliberate Retry.
      const blocked = recovery && last.recovery;
      browser.sessionStorage.setItem(key, JSON.stringify({ at: now, recovery: recovery && !blocked }));
      if (blocked) return { blocked: true };
      browser.addEventListener('pagehide', complete);
    } catch { /* Allow explicit Compact mode even without session storage. */ }
  }
  const compact = recovery || requested === 'compact' || (appleMobile && requested !== 'standard');
  let quality = requested === 'standard' ? 'standard' : 'fast';
  if (compact) quality = appleMobile ? 'fast' : 'compact';
  return { appleMobile, compact, quality, recovery, complete };
}
