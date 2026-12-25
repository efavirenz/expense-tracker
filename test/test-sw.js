// Zero-dependency Service Worker tests for service-worker.js (F-12, activate cleanup).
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

function createSwEnv({ failUrls = [], existingCaches = [] } = {}) {
  const listeners = {};
  const addedUrls = [];
  const deletedCaches = [];
  const warned = [];

  const mockCache = {
    async add(url) {
      if (failUrls.includes(url)) throw new Error(`Failed to fetch ${url}`);
      addedUrls.push(url);
    },
    async match() { return null; },
    async put() {}
  };

  const caches = {
    async open() { return mockCache; },
    async keys() { return existingCaches.slice(); },
    async delete(key) { deletedCaches.push(key); return true; }
  };

  const self = {
    location: { origin: 'http://localhost:8000' },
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
    Promise,
    Response: class Response { constructor(body, init) { this.body = body; this.status = init && init.status; } },
    fetch: async () => ({ status: 200, type: 'basic', clone() { return this; } })
  };

  vm.createContext(context);
  vm.runInContext(swCode, context);

  return {
    addedUrls,
    deletedCaches,
    warned,
    async runInstall() {
      let waitPromise = Promise.resolve();
      listeners.install({ waitUntil(p) { waitPromise = p; } });
      await waitPromise;
    },
    async runActivate() {
      let waitPromise = Promise.resolve();
      listeners.activate({ waitUntil(p) { waitPromise = p; } });
      await waitPromise;
    }
  };
}

(async () => {
  console.log('--- Running Service Worker Tests ---');

  // 1. Clean install caches core and optional shell assets including maskable icons
  {
    const env = createSwEnv();
    await env.runInstall();
    assert(env.addedUrls.includes('./js/app.js') && env.addedUrls.includes('./js/calc.js') && env.addedUrls.includes('./js/rules.js') && env.addedUrls.includes('./js/nlp.js') && env.addedUrls.includes('./js/slip-ocr.js') && env.addedUrls.includes('./index.html'), 'SW caches core app shell assets including calc.js, rules.js, nlp.js, and slip-ocr.js');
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
      existingCaches: ['expense-tracker-v38', 'expense-tracker-v39', 'expense-tracker-v42', 'other-app-v1']
    });
    await env.runActivate();
    assert(env.deletedCaches.includes('expense-tracker-v38') && env.deletedCaches.includes('expense-tracker-v39'), 'Activate deletes old expense-tracker caches');
    assert(!env.deletedCaches.includes('expense-tracker-v42'), 'Activate retains current cache expense-tracker-v42');
    assert(!env.deletedCaches.includes('other-app-v1'), 'Activate never deletes unrelated origin caches');
  }

  console.log('\n-----------------------------------');
  console.log(`SW Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
  if (failedTests > 0) process.exit(1);
  console.log('All SW assertions PASSED successfully.');
})();
