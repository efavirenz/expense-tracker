// Zero-dependency Service Worker tests for service-worker.js (install, activate, fetch).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const swCode = fs.readFileSync(path.join(__dirname, '../service-worker.js'), 'utf8');

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

function assert(condition, name) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ ${name}`);
  } else {
    failedTests++;
    console.error(`  ✗ FAIL: ${name}`);
  }
}

function createSwEnv({ failUrls = [], existingCaches = [], responses = {}, offline = false } = {}) {
  const listeners = {};
  const addedUrls = [];
  const deletedCaches = [];
  const warned = [];
  const cacheStore = new Map(Object.entries(responses));
  let fetchCalls = 0;

  const mockCache = {
    async add(url) {
      if (failUrls.includes(url)) throw new Error(`Failed to fetch ${url}`);
      addedUrls.push(url);
    },
    async match(req) {
      return cacheStore.has(req.url) ? cacheStore.get(req.url) : undefined;
    },
    async put(req, res) {
      cacheStore.set(req.url, res);
    }
  };

  const caches = {
    async open() { return mockCache; },
    async keys() { return existingCaches.slice(); },
    async delete(key) { deletedCaches.push(key); return true; }
  };

  const self = {
    location: { origin: 'http://localhost:8000', href: 'http://localhost:8000/service-worker.js' },
    addEventListener(type, fn) {
      listeners[type] = fn;
    }
  };

  const context = {
    self,
    caches,
    console: {
      log() {},
      warn: (...args) => warned.push(args.join(' ')),
      error() {}
    },
    URL,
    Set,
    Promise,
    Response: class Response {
      constructor(body, init) {
        this.body = body;
        this.status = init && init.status;
        this.type = 'basic';
      }
      clone() { return this; }
    },
    fetch: async () => {
      fetchCalls++;
      if (offline) throw new TypeError('offline');
      return { status: 200, type: 'basic', body: 'network', clone() { return this; } };
    }
  };

  vm.createContext(context);
  vm.runInContext(swCode, context);

  return {
    addedUrls,
    deletedCaches,
    warned,
    cacheStore,
    getFetchCalls: () => fetchCalls,
    async runInstall() {
      let waitPromise = Promise.resolve();
      listeners.install({ waitUntil(p) { waitPromise = p; } });
      await waitPromise;
    },
    async runActivate() {
      let waitPromise = Promise.resolve();
      listeners.activate({ waitUntil(p) { waitPromise = p; } });
      await waitPromise;
    },
    async runFetch(request) {
      let responded = null;
      const waits = [];
      listeners.fetch({
        request,
        waitUntil(p) { waits.push(Promise.resolve(p).catch(() => {})); },
        respondWith(p) { responded = p; }
      });
      if (!responded) return { handled: false, status: null, body: null };
      const res = await responded;
      await Promise.all(waits);
      return { handled: true, status: res.status, body: res.body };
    }
  };
}

(async () => {
  console.log('--- Running Service Worker Tests ---');

  // 1. Clean install caches core and optional shell assets including theme-boot.js and maskable icons
  {
    const env = createSwEnv();
    await env.runInstall();
    assert(
      env.addedUrls.includes('./js/theme-boot.js') &&
      env.addedUrls.includes('./js/app.js') &&
      env.addedUrls.includes('./js/calc.js') &&
      env.addedUrls.includes('./js/rules.js') &&
      env.addedUrls.includes('./js/nlp.js') &&
      env.addedUrls.includes('./js/slip-ocr.js') &&
      env.addedUrls.includes('./index.html'),
      'SW caches core app shell assets including theme-boot.js, calc.js, rules.js, nlp.js, and slip-ocr.js'
    );
    assert(!env.addedUrls.some(u => u.includes('vendor/tesseract')), 'SW does not eagerly cache vendor/tesseract assets during install');
    assert(env.addedUrls.includes('./icons/icon-maskable-192.png') && env.addedUrls.includes('./icons/icon-maskable-512.png'), 'F-21: SW pre-caches dedicated maskable icons');
  }

  // 2. F-12: Optional asset failure warns but allows install to succeed
  {
    const env = createSwEnv({ failUrls: ['./icons/icon-192.png'] });
    let rejected = false;
    try {
      await env.runInstall();
    } catch (e) {
      rejected = true;
    }
    assert(!rejected, 'F-12: optional icon fetch failure does not fail SW install');
    assert(env.warned.some(m => m.includes('icon-192.png')), 'F-12: optional asset failure logs a warning');
  }

  // 3. F-12: Core asset failure rejects install so old working SW stays active
  {
    const env = createSwEnv({ failUrls: ['./js/app.js'] });
    let rejected = false;
    try {
      await env.runInstall();
    } catch (e) {
      rejected = true;
    }
    assert(rejected, 'F-12: core asset failure rejects SW install');
  }

  // 4. Activate removes only outdated expense-tracker- caches
  {
    const env = createSwEnv({
      existingCaches: ['expense-tracker-v46', 'expense-tracker-v47', 'expense-tracker-v48', 'other-app-v1']
    });
    await env.runActivate();
    assert(env.deletedCaches.includes('expense-tracker-v46') && env.deletedCaches.includes('expense-tracker-v47'), 'Activate deletes old expense-tracker caches');
    assert(!env.deletedCaches.includes('expense-tracker-v48'), 'Activate retains current cache expense-tracker-v48');
    assert(!env.deletedCaches.includes('other-app-v1'), 'Activate never deletes unrelated origin caches');
  }

  // 5. A-01 / N-02: Force Update probe bypasses SW cache even when cached and offline
  {
    const manifestUrl = 'http://localhost:8000/manifest.json';
    const probeUrl = 'http://localhost:8000/manifest.json?probe=123';
    const env = createSwEnv({
      offline: true,
      responses: { [manifestUrl]: { status: 200, body: 'cached' } }
    });
    const noStoreRes = await env.runFetch({ method: 'GET', url: manifestUrl, cache: 'no-store' });
    const reloadRes = await env.runFetch({ method: 'GET', url: manifestUrl, cache: 'reload' });
    const probeRes = await env.runFetch({ method: 'GET', url: probeUrl, cache: 'default' });
    assert(!noStoreRes.handled, 'A-01: cache:"no-store" request bypasses SW cache');
    assert(!reloadRes.handled, 'A-01: cache:"reload" request bypasses SW cache');
    assert(!probeRes.handled, 'N-02: ?probe= request bypasses SW cache');
  }

  // 6. A-06: Versioned APP_SHELL URLs are served Cache-First with zero background network fetch
  {
    const appUrl = 'http://localhost:8000/js/app.js';
    const env = createSwEnv({
      offline: false,
      responses: { [appUrl]: { status: 200, body: 'cached-shell-v48' } }
    });
    const shellRes = await env.runFetch({ method: 'GET', url: appUrl, cache: 'default' });
    assert(shellRes.handled && shellRes.status === 200 && shellRes.body === 'cached-shell-v48', 'A-06: cached shell asset served from cache');
    assert(env.getFetchCalls() === 0, 'A-06: cached shell asset fires zero background fetch calls');
    assert(env.cacheStore.get(appUrl).body === 'cached-shell-v48', 'A-06: cached shell asset is never overwritten in place');
  }

  // 7. Lazy non-shell asset uses SWR, uncached offline returns 503, non-GET/cross-origin ignored
  {
    const lazyUrl = 'http://localhost:8000/vendor/tesseract/tesseract.min.js';
    const envOnline = createSwEnv({
      offline: false,
      responses: { [lazyUrl]: { status: 200, body: 'old-lazy' } }
    });
    const lazyRes = await envOnline.runFetch({ method: 'GET', url: lazyUrl, cache: 'default' });
    assert(lazyRes.handled && lazyRes.body === 'old-lazy', 'SWR: lazy asset serves cached response first');
    assert(envOnline.getFetchCalls() === 1 && envOnline.cacheStore.get(lazyUrl).body === 'network', 'SWR: lazy asset revalidates and updates cache');

    const envOffline = createSwEnv({ offline: true });
    const missRes = await envOffline.runFetch({ method: 'GET', url: lazyUrl, cache: 'default' });
    assert(missRes.handled && missRes.status === 503 && missRes.body === 'Offline', 'Offline uncached asset returns 503 Offline');
    const postRes = await envOffline.runFetch({ method: 'POST', url: lazyUrl, cache: 'default' });
    const crossRes = await envOffline.runFetch({ method: 'GET', url: 'https://other.example/x.js', cache: 'default' });
    assert(!postRes.handled && !crossRes.handled, 'SW ignores non-GET and cross-origin requests');
  }

  console.log('\n-----------------------------------');
  console.log(`SW Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
  if (failedTests > 0) process.exit(1);
  console.log('All SW assertions PASSED successfully.');
})();
