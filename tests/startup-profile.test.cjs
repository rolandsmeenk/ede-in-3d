const assert = require('node:assert/strict');
const test = require('node:test');

function browserTab(search = '', userAgent = 'iPhone') {
  const session = new Map();
  return Object.assign(new EventTarget(), {
    navigator: { userAgent },
    location: { pathname: '/ede/', search },
    sessionStorage: {
      getItem: key => session.get(key) ?? null,
      setItem: (key, value) => session.set(key, value),
      removeItem: key => session.delete(key),
    },
  });
}

test('interrupted mobile startup recovers once, then waits for Retry', async () => {
  const { beginStartup } = await import('../js/startup-profile.js');
  const browser = browserTab('?quality=standard');
  assert.equal(beginStartup(browser).compact, false);
  const retry = beginStartup(browser);
  assert.equal(retry.recovery, true);
  assert.equal(retry.compact, true);
  assert.equal(beginStartup(browser).blocked, true);
  const manual = beginStartup(browser);
  assert.equal(manual.recovery, true);
  manual.complete();
  assert.equal(beginStartup(browser).compact, false);
});

test('normal navigation, expired attempts and other game paths do not trigger recovery', async () => {
  const { beginStartup } = await import('../js/startup-profile.js');
  const browser = browserTab();
  assert.equal(beginStartup(browser).compact, true);
  browser.dispatchEvent(new Event('pagehide'));
  assert.equal(beginStartup(browser).recovery, false);
  browser.location.pathname = '/other/';
  assert.equal(beginStartup(browser).recovery, false);
  browser.sessionStorage.setItem('ede-startup:/other/', JSON.stringify({ at: Date.now() - 600000, recovery: true }));
  assert.equal(beginStartup(browser).recovery, false);
});

test('mobile defaults survive blocked storage and desktop Safari stays unchanged', async () => {
  const { beginStartup } = await import('../js/startup-profile.js');
  const browser = browserTab();
  Object.defineProperty(browser, 'sessionStorage', { get() { throw new Error('disabled'); } });
  const first = beginStartup(browser);
  assert.equal(first.compact, true);
  first.complete();
  browser.navigator = { userAgent: 'Safari', platform: 'MacIntel', maxTouchPoints: 5 };
  assert.equal(beginStartup(browser).compact, true);
  browser.navigator.maxTouchPoints = 0;
  assert.equal(beginStartup(browser).compact, false);
});

test('desktop keeps full graphics unless Compact is requested or startup was interrupted', async () => {
  const { beginStartup } = await import('../js/startup-profile.js');
  const browser = browserTab('', 'Windows NT 10.0');
  const normal = beginStartup(browser);
  assert.equal(normal.quality, 'fast');
  assert.equal(normal.compact, false);
  normal.complete();
  browser.location.search = '?quality=standard';
  assert.equal(beginStartup(browser).quality, 'standard');
  const recovery = beginStartup(browser);
  assert.equal(recovery.quality, 'compact');
  assert.equal(recovery.compact, true);
  assert.equal(recovery.recovery, true);
  recovery.complete();
  assert.equal(beginStartup(browser).quality, 'standard');
  browser.dispatchEvent(new Event('pagehide'));
  browser.location.search = '?quality=compact';
  const compact = beginStartup(browser);
  assert.equal(compact.quality, 'compact');
  assert.equal(compact.compact, true);
  assert.equal(compact.recovery, false);
  assert.equal(compact.appleMobile, false);
});
