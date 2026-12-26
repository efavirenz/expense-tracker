// Zero-dependency Router & UI behavior tests for js/app.js.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const storeCode = fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8');
const calcCode = fs.readFileSync(path.join(__dirname, '../js/calc.js'), 'utf8');
const rulesCode = fs.readFileSync(path.join(__dirname, '../js/rules.js'), 'utf8');
const nlpCode = fs.readFileSync(path.join(__dirname, '../js/nlp.js'), 'utf8');
const slipCode = fs.readFileSync(path.join(__dirname, '../js/slip-ocr.js'), 'utf8');
const appCode = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');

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

class FakeElement {
  constructor(tag, id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.value = '';
    this.textContent = '';
    this._innerHTML = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.inert = false;
    this.isConnected = true;
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.style = { setProperty() {} };
    this._classes = new Set();
    this.children = [];
    this.classList = {
      add: (...cs) => cs.forEach(c => this._classes.add(c)),
      remove: (...cs) => cs.forEach(c => this._classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (this._classes.has(c)) { this._classes.delete(c); return false; }
          this._classes.add(c); return true;
        }
        if (force) this._classes.add(c); else this._classes.delete(c);
        return !!force;
      },
      contains: (c) => this._classes.has(c)
    };
  }
  get childElementCount() { return this.children.length; }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(val) {
    this._innerHTML = String(val || '');
    this.children = this._innerHTML.trim() ? [new FakeElement('div')] : [];
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k === 'id') this.id = String(v);
    if (k === 'class') this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }
  removeEventListener(type, fn) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(f => f !== fn);
  }
  dispatchEvent(evt) {
    evt.target = evt.target || this;
    evt.preventDefault = evt.preventDefault || (() => { evt.defaultPrevented = true; });
    (this.listeners[evt.type] || []).slice().forEach(fn => fn(evt));
  }
  click() {
    this.dispatchEvent({ type: 'click', target: this });
  }
  focus() { if (this._doc) this._doc.activeElement = this; }
  select() {}
  appendChild(child) { this.children.push(child); return child; }
  contains(node) { return node === this || this.children.includes(node); }
  closest() { return null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}

function createHarness(options = {}) {
  const backing = { ...(options.initialStorage || {}) };
  const elements = new Map();
  const downloads = [];
  const winListeners = {};
  const historyCalls = { push: 0, replace: 0, back: 0, go: [] };
  const timers = new Map();
  let nextTimerId = 1;
  let nextUuid = 0;

  const historyEntries = [];
  let historyPos = -1;
  const deferPopstate = !!options.deferPopstate;
  const pendingPopstates = [];

  const reg = (id, tag = 'div') => {
    const el = new FakeElement(tag, id);
    el._doc = document;
    elements.set(id, el);
    return el;
  };

  const docListeners = {};
  const document = {
    body: new FakeElement('body'),
    documentElement: new FakeElement('html'),
    activeElement: null,
    hidden: false,
    title: '',
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners[type]) return;
      docListeners[type] = docListeners[type].filter(f => f !== fn);
    },
    dispatchEvent(evt) {
      evt.target = evt.target || document;
      evt.preventDefault = evt.preventDefault || (() => { evt.defaultPrevented = true; });
      (docListeners[evt.type] || []).slice().forEach(fn => fn(evt));
    },
    createElement(tag) {
      const el = new FakeElement(tag);
      el._doc = document;
      return el;
    },
    getElementById(id) {
      return modalElements.get(id) || elements.get(id) || null;
    },
    querySelector(sel) {
      if (sel === '.app-header') return headerEl;
      if (sel === 'meta[name="theme-color"]') return themeMeta;
      return null;
    }
  };
  document.activeElement = document.body;
  document.body.appendChild = (el) => {
    if (el.tagName === 'A' && el.download) downloads.push({ filename: el.download, href: el.href });
    return el;
  };
  document.body.removeChild = (el) => el;

  const appEl = reg('app', 'main');
  const titleEl = reg('pageTitle', 'h1');
  const backBtn = reg('backBtn', 'button');
  const searchBtn = reg('searchBtn', 'button');
  const homeBtn = reg('homeBtn', 'button');
  const headerAddActions = reg('headerAddActions', 'div');
  const importSlipBtn = reg('importSlipBtn', 'button');
  const quickTypeOpenBtn = reg('quickTypeOpenBtn', 'button');
  const addMoreMenuBtn = reg('addMoreMenuBtn', 'button');
  const toastEl = reg('toast', 'div');
  const origInnerSetter = Object.getOwnPropertyDescriptor(FakeElement.prototype, 'innerHTML').set;
  const modalRoot = reg('modalRoot', 'div');
  const modalElements = new Map();
  Object.defineProperty(modalRoot, 'innerHTML', {
    get() { return modalRoot._innerHTML; },
    set(val) {
      origInnerSetter.call(modalRoot, val);
      modalElements.clear();
      const mRe = /<(?:div|button|p|input)\b[^>]*\bid="([^"]+)"[^>]*>/g;
      let mm;
      while ((mm = mRe.exec(modalRoot._innerHTML)) !== null) {
        const mel = new FakeElement('button', mm[1]);
        mel._doc = document;
        modalElements.set(mm[1], mel);
      }
    }
  });
  const headerEl = new FakeElement('header');
  headerEl._doc = document;
  const themeMeta = new FakeElement('meta');
  themeMeta.setAttribute('content', '#0866CB');

  // Dynamic elements synced whenever appEl.innerHTML is rendered.
  let formButtons = [];
  const syncAppDom = () => {
    formButtons = [];
    // Clear previous screen-local IDs (keep shell IDs).
    const keep = new Set(['app', 'pageTitle', 'backBtn', 'searchBtn', 'homeBtn', 'headerAddActions', 'importSlipBtn', 'quickTypeOpenBtn', 'addMoreMenuBtn', 'toast', 'modalRoot']);
    for (const k of Array.from(elements.keys())) {
      if (!keep.has(k)) elements.delete(k);
    }
    const html = appEl._innerHTML;
    const idRe = /<(input|select|textarea|button|div|form|ul|img|progress)\b[^>]*\bid="([^"]+)"[^>]*>/g;
    let match;
    while ((match = idRe.exec(html)) !== null) {
      const tag = match[1];
      const id = match[2];
      const fullTag = match[0];
      const el = new FakeElement(tag, id);
      el._doc = document;
      const valMatch = fullTag.match(/\bvalue="([^"]*)"/);
      if (valMatch) el.value = valMatch[1];
      const maxMatch = fullTag.match(/\bmax="([^"]*)"/);
      if (maxMatch) el.setAttribute('max', maxMatch[1]);
      if (/\bdisabled\b/.test(fullTag)) el.disabled = true;
      if (/\bhidden\b/.test(fullTag)) el.hidden = true;
      if (/\bchecked\b/.test(fullTag)) el.checked = true;
      elements.set(id, el);
    }
    // Sync pre-selected <option selected> value onto select elements
    const selectRe = /<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g;
    let sm;
    while ((sm = selectRe.exec(html)) !== null) {
      const selEl = elements.get(sm[1]);
      if (!selEl) continue;
      const optMatch = sm[2].match(/<option\b[^>]*\bvalue="([^"]*)"[^>]*\bselected\b[^>]*>/);
      if (optMatch) selEl.value = optMatch[1];
    }
    // Capture buttons inside form for createSubmitGuard
    const btnRe = /<button\b([^>]*)>/g;
    let bm;
    while ((bm = btnRe.exec(html)) !== null) {
      const attrs = bm[1];
      const idM = attrs.match(/\bid="([^"]+)"/);
      const el = idM && elements.get(idM[1]) ? elements.get(idM[1]) : new FakeElement('button');
      if (/\bdisabled\b/.test(attrs)) el.disabled = true;
      formButtons.push(el);
    }
    const formEl = elements.get('expenseForm') || elements.get('catAddForm') || elements.get('catRenameForm') ||
      elements.get('merchAddForm') || elements.get('merchRenameForm') || elements.get('expenseEditForm') ||
      elements.get('changeColorForm') || elements.get('favoriteForm') || elements.get('recurringForm');
    if (formEl) {
      formEl.querySelectorAll = (sel) => sel === 'button' ? formButtons : [];
    }
  };
  Object.defineProperty(appEl, 'innerHTML', {
    get() { return appEl._innerHTML; },
    set(val) {
      origInnerSetter.call(appEl, val);
      syncAppDom();
    }
  });

  const emitPopstate = (state) => {
    (winListeners.popstate || []).forEach(fn => fn({ state }));
  };

  const history = {
    get state() {
      return historyPos >= 0 && historyPos < historyEntries.length ? historyEntries[historyPos] : null;
    },
    pushState(state) {
      historyCalls.push++;
      historyEntries.splice(historyPos + 1);
      historyEntries.push(JSON.parse(JSON.stringify(state)));
      historyPos = historyEntries.length - 1;
    },
    replaceState(state) {
      historyCalls.replace++;
      if (historyPos < 0) {
        historyEntries.push(JSON.parse(JSON.stringify(state)));
        historyPos = 0;
      } else {
        historyEntries[historyPos] = JSON.parse(JSON.stringify(state));
      }
    },
    back() {
      historyCalls.back++;
      if (historyPos > 0) {
        historyPos--;
        const st = historyEntries[historyPos];
        if (deferPopstate) pendingPopstates.push(st);
        else emitPopstate(st);
      }
    },
    go(delta) {
      historyCalls.go.push(delta);
      const target = historyPos + delta;
      if (target >= 0 && target < historyEntries.length) {
        historyPos = target;
        const st = historyEntries[historyPos];
        if (deferPopstate) pendingPopstates.push(st);
        else emitPopstate(st);
      }
    }
  };

  if (options.initialHistoryState !== undefined) {
    historyEntries.push(JSON.parse(JSON.stringify(options.initialHistoryState)));
    historyPos = 0;
  }

  const localStorage = {
    getItem: (k) => Object.prototype.hasOwnProperty.call(backing, k) ? backing[k] : null,
    setItem: (k, v) => { backing[k] = String(v); },
    removeItem: (k) => { delete backing[k]; },
    clear: () => Object.keys(backing).forEach(k => delete backing[k])
  };

  const window = {
    history,
    location: { href: 'http://localhost:8000/' },
    scrollTo() {},
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!winListeners[type]) return;
      winListeners[type] = winListeners[type].filter(f => f !== fn);
    },
    onStoreUpdated: null
  };
  if (options.windowTop) window.top = options.windowTop;
  if (options.windowSelf) window.self = options.windowSelf;
  if (options.caches) window.caches = options.caches;

  const setTimeoutFn = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  const clearTimeoutFn = (id) => { timers.delete(id); };

  const context = {
    console,
    localStorage,
    window,
    document,
    navigator: options.navigator || { onLine: options.onLine !== false },
    caches: options.caches,
    fetch: options.fetch,
    Intl,
    Date,
    Math,
    JSON,
    Array,
    Object,
    Set,
    Map,
    String,
    Number,
    BigInt,
    RegExp,
    parseFloat,
    parseInt,
    isNaN,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    Blob: class Blob { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
    crypto: {
      randomUUID: () => `uuid-${++nextUuid}`,
      getRandomValues: buf => buf.fill(1)
    }
  };

  vm.createContext(context);
  const Store = vm.runInContext(`${storeCode}; Store;`, context);
  context.Store = Store;
  const AmountCalc = vm.runInContext(`${calcCode}; AmountCalc;`, context);
  context.AmountCalc = AmountCalc;
  const CategoryRules = vm.runInContext(`${rulesCode}; CategoryRules;`, context);
  context.CategoryRules = CategoryRules;
  const ExpenseParser = vm.runInContext(`${nlpCode}; ExpenseParser;`, context);
  context.ExpenseParser = ExpenseParser;
  const SlipOCR = vm.runInContext(`${slipCode}; SlipOCR;`, context);
  context.SlipOCR = SlipOCR;
  vm.runInContext(appCode, context);

  const clickAction = (action, dataset = {}) => {
    const el = new FakeElement('button');
    el.dataset = { action, ...dataset };
    appEl.dispatchEvent({ type: 'click', target: { closest: () => el } });
  };
  appEl.listeners.click = (appEl.listeners.click || []).map(orig => orig);

  return {
    Store,
    SlipOCR,
    window,
    document,
    history,
    historyCalls,
    historyEntries,
    appEl,
    titleEl,
    toastEl,
    backBtn,
    searchBtn,
    homeBtn,
    headerEl,
    headerAddActions,
    importSlipBtn,
    quickTypeOpenBtn,
    addMoreMenuBtn,
    themeMeta,
    searchBtn,
    homeBtn,
    downloads,
    backing,
    getEl: (id) => modalElements.get(id) || elements.get(id) || null,
    emitStorage(key) {
      (winListeners.storage || []).slice().forEach(fn => fn({ key }));
    },
    clickAction,
    flushPopstates() {
      while (pendingPopstates.length) {
        emitPopstate(pendingPopstates.shift());
      }
    },
    flushTimers() {
      for (const [id, entry] of Array.from(timers.entries())) {
        timers.delete(id);
        entry.fn();
      }
    },
    clearTimers() { timers.clear(); }
  };
}

console.log('--- Running Router & UI Tests ---');

// 1. Standard navigation: navigate, goBack, goHome, popToView
{
  const h = createHarness();
  assert(h.titleEl.textContent === 'Expenses', 'Initial view is Home');
  h.clickAction('nav', { view: 'summaryMenu' });
  assert(h.titleEl.textContent === 'Summary', 'Navigated to Summary menu');
  h.clickAction('nav', { view: 'rangePicker', mode: 'display' });
  assert(h.titleEl.textContent === 'Choose Period', 'Navigated to Choose Period');
  const maxEnd = h.getEl('rangeEnd').getAttribute('max');
  assert(maxEnd === h.Store.tomorrowISO(), 'F-17: rangePicker max date is tomorrowISO()');
  h.backBtn.click();
  assert(h.titleEl.textContent === 'Summary', 'Back returns to Summary menu');
  h.homeBtn.click();
  assert(h.titleEl.textContent === 'Expenses', 'Home returns to Home screen');
  h.clearTimers();
}

// 2. N-01: Double-submit guard during deferred popstate
{
  const h = createHarness({ deferPopstate: true });
  h.clickAction('nav', { view: 'addExpense' });
  h.getEl('expDate').value = h.Store.todayISO();
  h.getEl('expAmount').value = '42.50';
  h.getEl('expCategory').value = 'Food & Drink🍔';
  h.getEl('expMerchant').value = '';
  h.getEl('expNote').value = 'First';
  const form = h.getEl('expenseForm');
  form.dispatchEvent({ type: 'submit' });
  form.dispatchEvent({ type: 'submit' });
  h.flushPopstates();
  assert(h.Store.getExpenses().length === 1, 'N-01: double-submit creates only one expense');
  assert(h.historyCalls.go.length === 1, 'N-01: double-submit fires history.go only once');
  h.clearTimers();
}

// 3. N-02: Duplicated tab with stale history.state.stack.length > 1
{
  const h = createHarness({
    initialHistoryState: {
      expenseTrackerRouter: true,
      sessionId: 'old-tab-session',
      entryIndex: 5,
      stack: [
        { view: 'home' },
        { view: 'summaryMenu' },
        { view: 'rangePicker', mode: 'display' }
      ]
    }
  });
  assert(h.titleEl.textContent === 'Choose Period', 'N-02: restored tab displays top screen');
  h.backBtn.click();
  assert(h.historyCalls.back === 0, 'N-02: back on unverified restored stack never calls history.back()');
  assert(h.titleEl.textContent === 'Summary', 'N-02: back still pops to Summary menu in-memory');
  h.homeBtn.click();
  assert(h.historyCalls.go.length === 0, 'N-02: home on unverified restored stack never calls history.go()');
  assert(h.titleEl.textContent === 'Expenses', 'N-02: home returns safely to Expenses');
  h.clearTimers();
}

// 4. N-03 & F-17: currentMonth summary includes tomorrow within current month
{
  const h = createHarness();
  const today = h.Store.todayISO();
  const tomorrow = h.Store.tomorrowISO();
  h.clickAction('currentMonth', { mode: 'display' });
  const end = h.history.state.stack[h.history.state.stack.length - 1].end;
  if (tomorrow.slice(0, 7) === today.slice(0, 7)) {
    assert(end === tomorrow, 'N-03: currentMonth extends to tomorrow when still inside the current month');
  } else {
    assert(end === today, 'N-03: currentMonth clamps at month-end and does not spill into next month');
  }
  h.clearTimers();
}

// 5. N-04: Header Search button defaults, no duplicate push, no future-month inversion
{
  const h = createHarness();
  h.clickAction('nav', { view: 'expensesList', month: '2099-05' });
  h.searchBtn.click();
  const top = h.history.state.stack[h.history.state.stack.length - 1];
  assert(top.view === 'searchExpenses', 'N-04: Search button opens searchExpenses');
  const smVal = h.getEl('searchStartMonth').value;
  const emVal = h.getEl('searchEndMonth').value;
  assert(Boolean(smVal) && Boolean(emVal) && smVal <= emVal, 'N-04: Search from future month does not invert start/end');
  assert(smVal < emVal, 'N-04: Search from future month uses multi-month default range');
  const stackLen = h.history.state.stack.length;
  h.searchBtn.click();
  assert(h.history.state.stack.length === stackLen, 'N-04: clicking Search while on Search does not push a duplicate entry');
  h.clearTimers();
}

// 6. F-08: Search history sync debounces typing and flushes on navigation
{
  const h = createHarness();
  h.searchBtn.click();
  const replacesBefore = h.historyCalls.replace;
  const qInput = h.getEl('searchInput');
  qInput.value = 'co';
  qInput.dispatchEvent({ type: 'input' });
  qInput.value = 'coffee';
  qInput.dispatchEvent({ type: 'input' });
  assert(h.historyCalls.replace === replacesBefore, 'F-08: rapid typing does not immediately call replaceState');
  h.clickAction('nav', { view: 'home' });
  assert(h.historyCalls.replace === replacesBefore + 1, 'F-08: pending search history flushes synchronously before navigation');
  h.clearTimers();
}

// 7. F-03: Stored #0B81FE applies directly with no warning toast
{
  const h = createHarness({
    initialStorage: {
      expenseApp_accentColor_v1: JSON.stringify('#0B81FE')
    }
  });
  assert(h.titleEl.textContent === 'Expenses', 'F-03: app starts normally with #0B81FE');
  assert(h.document.querySelector('meta[name="theme-color"]').getAttribute('content') === '#0B81FE', 'F-03: #0B81FE is applied directly to theme-color meta');
  assert(h.toastEl.textContent === '', 'F-03: no low-contrast warning toast shown');
  h.clearTimers();
}

// 8. F-05: Accessible Backup Restore button
{
  const h = createHarness();
  h.clickAction('nav', { view: 'backup' });
  assert(h.appEl.innerHTML.includes('id="chooseBackupBtn"') && h.appEl.innerHTML.includes('data-action="chooseBackupFile"'), 'F-05: Backup screen uses native button with data-action');
  h.clearTimers();
}

// 9. F-16: Malformed restored history params sanitize cleanly without throwing
{
  const h = createHarness({
    initialHistoryState: {
      expenseTrackerRouter: true,
      stack: [
        { view: 'summaryResult', start: 'not-a-date', end: '2026-99-99' },
        { view: 'unknownView' }
      ]
    }
  });
  assert(h.titleEl.textContent === 'Expenses', 'F-16: malformed restored history state falls back safely to Home');
  h.clearTimers();
}

// 10. F-23: Change color accepts any valid #RRGGBB, rejects malformed hex, normalizes missing #
{
  const h = createHarness();
  h.clickAction('nav', { view: 'changeColor' });
  assert(!h.appEl.innerHTML.includes('colorContrastWarn'), 'F-23: changeColor screen has no contrast warning banner');
  const hex = h.getEl('colorHex');
  const form = h.getEl('changeColorForm');
  hex.value = '#GGGGGG';
  form.dispatchEvent({ type: 'submit' });
  assert(h.getEl('formError').textContent.includes('#RRGGBB'), 'F-23: malformed hex reports format error');
  hex.value = '#FFFF00';
  form.dispatchEvent({ type: 'submit' });
  assert(h.Store.getAccentColor() === '#FFFF00', 'F-23: bright color #FFFF00 saves freely');
  h.clickAction('nav', { view: 'changeColor' });
  h.getEl('colorHex').value = '0651A2';
  h.getEl('changeColorForm').dispatchEvent({ type: 'submit' });
  assert(h.Store.getAccentColor() === '#0651A2', 'F-23: valid hex without leading # normalizes and saves');
  h.clearTimers();
}

// 11. N-09: CSV "Both" navigates to two-button download screen
{
  const h = createHarness();
  h.clickAction('exportCSVChoice', { start: '2026-12-01', end: '2026-12-23', csvtype: 'both', returnto: 'summaryMenu' });
  assert(h.titleEl.textContent === 'Download CSV Files', 'N-09: choosing Both opens the two-button download screen');
  assert(h.downloads.length === 0, 'N-09: no automatic dual downloads fired simultaneously');
  h.clickAction('downloadSingleCSV', { start: '2026-12-01', end: '2026-12-23', csvtype: 'summary' });
  h.clickAction('downloadSingleCSV', { start: '2026-12-01', end: '2026-12-23', csvtype: 'detailed' });
  assert(h.downloads.length === 2, 'N-09: separate button taps trigger Summary and Detailed CSV downloads');
  h.clearTimers();
}

// 12. N-10: expenseEdit treats non-[Removed] orphan category as unsavable until changed
{
  const h = createHarness({
    initialStorage: {
      expenseApp_categories_v1: JSON.stringify(['Food']),
      expenseApp_expenses_v1: JSON.stringify([{ id: 'ghost-e1', date: '2026-12-01', amount: 12, category: 'GhostCat', merchant: '', note: '' }]),
      expenseApp_merchants_v1: JSON.stringify([]),
      expenseApp_showMerchants_v1: 'true',
      expenseApp_accentColor_v1: JSON.stringify('#0866CB')
    }
  });
  h.clickAction('nav', { view: 'expenseEdit', id: 'ghost-e1' });
  assert(h.getEl('editSaveBtn').disabled === true, 'N-10: Save button disabled for non-[Removed] orphan category');
  assert(h.appEl.innerHTML.includes('GhostCat') && h.appEl.innerHTML.includes('no longer active'), 'N-10: guidance message shown for orphan category');
  h.clearTimers();
}

// 13. Summary menu: Display Previous 2 Months and Display Previous 3 Months presets
{
  const h = createHarness();
  h.clickAction('nav', { view: 'summaryMenu' });
  const html = h.appEl.innerHTML;
  const idxCurrent = html.indexOf('Display Current Month');
  const idxPrev2 = html.indexOf('Display Previous 2 Months');
  const idxPrev3 = html.indexOf('Display Previous 3 Months');
  const idxPeriod = html.indexOf('Display Period');
  assert(idxCurrent !== -1 && idxPrev2 > idxCurrent && idxPrev3 > idxPrev2 && idxPeriod > idxPrev3, 'Summary menu orders Previous 2 Months and Previous 3 Months above Display Period');

  const currMonth = h.Store.currentMonthISO();
  const [y, m] = currMonth.split('-').map(Number);
  const expectedStart = (monthsBack) => {
    const total = y * 12 + (m - 1) - (monthsBack - 1);
    const sy = Math.floor(total / 12);
    const sm = (total % 12) + 1;
    return `${String(sy).padStart(4, '0')}-${String(sm).padStart(2, '0')}-01`;
  };
  const today = h.Store.todayISO();
  const tomorrow = h.Store.tomorrowISO();
  const expectedEnd = tomorrow.slice(0, 7) === currMonth ? tomorrow : today;

  h.clickAction('recentMonths', { months: '2', mode: 'display' });
  const top2 = h.history.state.stack[h.history.state.stack.length - 1];
  assert(top2.view === 'summaryResult' && top2.start === expectedStart(2) && top2.end === expectedEnd, 'recentMonths(2) opens summaryResult for previous 2 calendar months');

  h.clickAction('recentMonths', { months: '3', mode: 'display' });
  const top3 = h.history.state.stack[h.history.state.stack.length - 1];
  assert(top3.view === 'summaryResult' && top3.start === expectedStart(3) && top3.end === expectedEnd, 'recentMonths(3) opens summaryResult for previous 3 calendar months');

  const stackLen = h.history.state.stack.length;
  h.clickAction('recentMonths', { months: '0', mode: 'display' });
  h.clickAction('recentMonths', { months: 'abc', mode: 'display' });
  assert(h.history.state.stack.length === stackLen, 'recentMonths ignores invalid month counts');
  h.clearTimers();
}

// 14. Step 1: Redesigned Home CTA and Add Expense keypad, quick date, chips, details, and error retention
{
  const h = createHarness();
  assert(h.appEl.innerHTML.includes('class="btn btn--primary home-add-cta"'), 'Step 1: Home renders prominent Add Expense CTA');
  h.clickAction('nav', { view: 'addExpense' });
  assert(h.titleEl.textContent === 'Add Expense', 'Step 1: Add Expense screen opens from Home');
  assert(h.appEl.innerHTML.includes('id="amountNumpad"'), 'Step 1: Add Expense renders in-app numeric keypad');
  assert(h.appEl.innerHTML.includes('id="detailsSheet"') && h.appEl.innerHTML.includes('id="detailsSheetBtn"'), 'Step 1: Optional fields are placed inside Merchant & Note bottom sheet');
  assert(h.getEl('expAmountClear').hidden === true, 'Step 1: Clear amount button is hidden when amount is empty');

  // Keypad input: leading zero replacement, decimal guard, 2-decimal cap, backspace, clear
  h.clickAction('keypadKey', { key: '0' });
  h.clickAction('keypadKey', { key: '5' });
  h.clickAction('keypadKey', { key: '.' });
  h.clickAction('keypadKey', { key: '.' });
  h.clickAction('keypadKey', { key: '2' });
  h.clickAction('keypadKey', { key: '5' });
  h.clickAction('keypadKey', { key: '9' });
  assert(h.getEl('expAmount').value === '5.25', 'Step 1: Keypad enforces leading-zero, single-decimal, and 2-decimal rules');
  assert(h.getEl('expAmountClear').hidden === false, 'Step 1: Clear amount button becomes visible when amount is non-empty');

  h.clickAction('keypadKey', { key: 'backspace' });
  assert(h.getEl('expAmount').value === '5.2', 'Step 1: Keypad backspace removes last digit');

  h.clickAction('clearAmount');
  assert(h.getEl('expAmount').value === '', 'Step 1: Clear action empties amount');
  assert(h.getEl('expAmountClear').hidden === true, 'Step 1: Clear button hides again after clearing');

  h.clickAction('keypadKey', { key: '.' });
  h.clickAction('keypadKey', { key: '7' });
  h.clickAction('keypadKey', { key: '5' });
  assert(h.getEl('expAmount').value === '0.75', 'Step 1: Starting with decimal prefixes leading zero');

  // Quick date selection
  const today = h.Store.todayISO();
  const [ty, tm, td] = today.split('-').map(Number);
  const yDate = new Date(ty, tm - 1, td - 1);
  const yesterday = `${yDate.getFullYear()}-${String(yDate.getMonth() + 1).padStart(2, '0')}-${String(yDate.getDate()).padStart(2, '0')}`;
  h.clickAction('setAddDate', { date: yesterday });
  assert(h.getEl('expDate').value === yesterday, 'Step 1: Yesterday quick pill updates date');
  h.clickAction('setAddDate', { date: 'not-a-date' });
  assert(h.getEl('expDate').value === yesterday, 'Step 1: Invalid quick date is ignored');

  // Validation error preserves entered values
  h.getEl('expCategory').value = '';
  h.getEl('expNote').value = 'Morning snack';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  assert(h.getEl('formError').hidden === false, 'Step 1: Missing category shows inline form error');
  assert(h.getEl('expAmount').value === '0.75' && h.getEl('expNote').value === 'Morning snack', 'Step 1: Validation error preserves valid input');

  // Quick category chip selects without auto-saving (5B)
  h.clickAction('selectCategory', { category: '7-11🏪' });
  assert(h.getEl('expCategory').value === '7-11🏪', 'Step 1: Quick category chip updates selected category');
  assert(h.getEl('formError').hidden === true, 'Step 1: Selecting a category clears previous form error');
  assert(h.Store.getExpenses().length === 0, 'Step 1: Tapping a category chip does not auto-save');

  // Explicit Save creates expense
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  const saved = h.Store.getExpenses();
  assert(saved.length === 1 && saved[0].amount === 0.75 && saved[0].category === '7-11🏪' && saved[0].date === yesterday && saved[0].note === 'Morning snack', 'Step 1: Explicit Save persists redesigned Add Expense record');
  h.clearTimers();
}

// 15. Step 2: Quick Favorites strip, applyFavorite (no auto-save), reorder, history suggestions, deleted category warning, delete safety
{
  const h = createHarness();
  assert(h.appEl.innerHTML.includes('Categories, Merchants &amp; Favorites') && !h.appEl.innerHTML.includes('data-view="favoritesManage"'), 'Step 2: Home shows renamed Categories, Merchants & Favorites menu without standalone Quick Favorites');
  h.clickAction('nav', { view: 'categoriesMenu' });
  assert(h.titleEl.textContent === 'Categories, Merchants & Favorites' && h.appEl.innerHTML.includes('data-view="favoritesManage"'), 'Step 2: Quick Favorites lives inside Categories, Merchants & Favorites menu');
  h.homeBtn.click();
  h.clickAction('nav', { view: 'addExpense' });
  assert(!h.appEl.innerHTML.includes('class="fav-strip"') && h.appEl.innerHTML.includes('+ Add favorite'), 'Step 2: Add Expense hides empty favorites strip and exposes + Add favorite in options sheet');

  // Create two favorites through favoriteForm
  h.clickAction('nav', { view: 'favoriteForm' });
  assert(h.titleEl.textContent === 'New Favorite', 'Step 2: New Favorite form opens');
  h.getEl('favName').value = 'Coffee';
  h.getEl('favAmount').value = '65';
  h.getEl('favCategory').value = 'Food & Drink🍔';
  h.getEl('favMerchant').value = 'Shopee';
  h.getEl('favNote').value = 'Latte';
  h.getEl('favoriteForm').dispatchEvent({ type: 'submit' });
  assert(h.Store.getFavorites().length === 1, 'Step 2: favoriteForm creates preset');
  assert(h.titleEl.textContent === 'Add Expense', 'Step 2: saving favorite returns to Add Expense');
  assert(h.appEl.innerHTML.includes('data-action="applyFavorite"'), 'Step 2: saved favorite renders in Add Expense strip');

  const coffeeId = h.Store.getFavorites()[0].id;
  const anyAmtRes = h.Store.addFavorite({ name: 'BTS', amount: '', category: 'Transportation🚗', merchant: '', note: '' });
  assert(anyAmtRes.ok, 'Step 2: amount-less favorite fixture added');

  // Applying a favorite populates form without auto-saving (5B)
  h.clickAction('applyFavorite', { id: coffeeId });
  assert(h.getEl('expAmount').value === '65' && h.getEl('expCategory').value === 'Food & Drink🍔' && h.getEl('expMerchant').value === 'Shopee' && h.getEl('expNote').value === 'Latte', 'Step 2: applyFavorite populates amount, category, merchant, and note');
  assert(h.Store.getExpenses().length === 0, 'Step 2: applyFavorite never auto-saves');

  // Applying an amount-less favorite clears stale amount from previous favorite
  h.clickAction('applyFavorite', { id: anyAmtRes.record.id });
  assert(h.getEl('expAmount').value === '' && h.getEl('expCategory').value === 'Transportation🚗' && h.getEl('expMerchant').value === '' && h.getEl('expNote').value === '', 'Step 2: amount-less favorite clears previous stale fields');

  // Reorder favorites on favoritesManage
  h.clickAction('nav', { view: 'favoritesManage' });
  assert(h.titleEl.textContent === 'Quick Favorites', 'Step 2: Quick Favorites management screen opens');
  h.clickAction('moveFavorite', { id: anyAmtRes.record.id, dir: 'up' });
  assert(h.Store.getFavorites()[0].name === 'BTS', 'Step 2: moveFavorite reorders favorites and persists');

  // History-suggested favorite 1-tap add
  const today = h.Store.todayISO();
  for (let i = 0; i < 3; i++) {
    h.Store.addExpense({ date: today, amount: 45, category: '7-11🏪', merchant: '7-11' });
  }
  h.clickAction('nav', { view: 'favoritesManage' });
  assert(h.appEl.innerHTML.includes('Suggested from your history') && h.appEl.innerHTML.includes('data-action="addSuggestedFavorite"'), 'Step 2: Manage screen displays history-suggested favorites');
  h.clickAction('addSuggestedFavorite', { name: '7-11', amount: '45', category: '7-11🏪', merchant: '7-11' });
  assert(h.Store.getFavorites().some(f => f.name === '7-11' && f.amount === 45), 'Step 2: addSuggestedFavorite saves suggested preset');

  // Deleted category shows warning on apply and never breaks form
  h.Store.addCategory('TempCat');
  const tempFav = h.Store.addFavorite({ name: 'TempPreset', amount: 30, category: 'TempCat', note: 'keep note' });
  h.Store.deleteCategory('TempCat');
  h.clickAction('nav', { view: 'addExpense' });
  assert(h.appEl.innerHTML.includes('Pick category'), 'Step 2: favorite with deleted category shows Pick category warning');
  h.clickAction('applyFavorite', { id: tempFav.record.id });
  assert(h.getEl('expCategory').value === '' && h.getEl('expAmount').value === '30' && h.getEl('expNote').value === 'keep note', 'Step 2: applying favorite with deleted category clears category while keeping amount and note');
  assert(h.toastEl.textContent.includes('Choose a category'), 'Step 2: applying broken-category favorite shows guidance toast');

  // Deleting a favorite leaves saved expenses intact
  const expBefore = h.Store.getExpenses().length;
  h.Store.deleteFavorite(coffeeId);
  assert(h.Store.getExpenses().length === expBefore, 'Step 2: deleting favorite never deletes saved expenses');
  h.clearTimers();
}

// 16. Step 3: Add Expense displays frequent categories ranked from history while keeping full alphabetical select
{
  const h = createHarness();
  const today = h.Store.todayISO();
  for (let i = 0; i < 4; i++) {
    h.Store.addExpense({ date: today, amount: 100, category: 'Utilities💡' });
  }
  for (let i = 0; i < 2; i++) {
    h.Store.addExpense({ date: today, amount: 200, category: 'Travel✈️' });
  }
  h.clickAction('nav', { view: 'addExpense' });
  const chipsHtml = h.appEl.innerHTML.slice(
    h.appEl.innerHTML.indexOf('class="cat-chips"'),
    h.appEl.innerHTML.indexOf('id="expCategory"')
  );
  const idxUtil = chipsHtml.indexOf('data-category="Utilities💡"');
  const idxTravel = chipsHtml.indexOf('data-category="Travel✈️"');
  const idx711 = chipsHtml.indexOf('data-category="7-11🏪"');
  assert(idxUtil !== -1 && idxTravel !== -1 && idxUtil < idxTravel && idxTravel < idx711, 'Step 3: frequent categories Utilities and Travel appear ahead of alphabetical fallback chips');

  // Full alphabetical select still contains all categories including first alphabetical entry before Utilities
  const selectHtml = h.appEl.innerHTML.slice(h.appEl.innerHTML.indexOf('id="expCategory"'));
  assert(selectHtml.indexOf('value="7-11🏪"') < selectHtml.indexOf('value="Utilities💡"'), 'Step 3: full category dropdown preserves alphabetical configured order');

  // Deleting a frequent category removes it and never surfaces [Removed] in chips
  h.Store.deleteCategory('Utilities💡');
  h.clickAction('nav', { view: 'addExpense' });
  const chipsAfterDel = h.appEl.innerHTML.slice(
    h.appEl.innerHTML.indexOf('class="cat-chips"'),
    h.appEl.innerHTML.indexOf('id="expCategory"')
  );
  assert(!chipsAfterDel.includes('Utilities💡') && !chipsAfterDel.includes('[Removed]'), 'Step 3: deleted frequent category and [Removed] never appear in quick chips');
  h.clearTimers();
}

// 17. Step 4: Calculator keypad preview, = apply, direct expression submit, rejections, and Edit Expense expressions
{
  const h = createHarness();
  h.clickAction('nav', { view: 'addExpense' });
  assert(h.appEl.innerHTML.includes('data-key="+"') && h.appEl.innerHTML.includes('data-key="-"') && h.appEl.innerHTML.includes('data-key="*"') && h.appEl.innerHTML.includes('data-key="/"'), 'Step 4: keypad renders +, -, *, / operator keys');

  for (const k of ['1', '2', '0', '+', '3', '5']) {
    h.clickAction('keypadKey', { key: k });
  }
  assert(h.getEl('expAmount').value === '120+35', 'Step 4: keypad builds expression string');
  assert(h.getEl('expAmountPreview').hidden === false && h.getEl('expAmountPreview').textContent.includes('155.00'), 'Step 4: live preview displays calculated THB total');
  assert(h.getEl('expAmountEval').hidden === false, 'Step 4: apply = button appears for valid expression');

  h.clickAction('keypadKey', { key: '=' });
  assert(h.getEl('expAmount').value === '155', 'Step 4: tapping = resolves expression in place');
  assert(h.getEl('expAmountPreview').hidden === true && h.getEl('expAmountEval').hidden === true, 'Step 4: preview and = hide after resolving');

  // Submitting expression directly persists only final numeric THB amount
  h.getEl('expAmount').value = '2 * 79';
  h.getEl('expCategory').value = 'Food & Drink🍔';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  const saved = h.Store.getExpenses();
  assert(saved.length === 1 && saved[0].amount === 158, 'Step 4: submitting expression saves evaluated numeric amount (158)');

  // Invalid expressions block save without clearing input
  h.clickAction('nav', { view: 'addExpense' });
  h.getEl('expCategory').value = 'Food & Drink🍔';
  for (const badExpr of ['100 / 0', '50 - 100']) {
    h.getEl('expAmount').value = badExpr;
    h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
    assert(h.getEl('formError').hidden === false && h.getEl('expAmount').value === badExpr, `Step 4: invalid expression "${badExpr}" blocks save and keeps input`);
  }
  assert(h.Store.getExpenses().length === 1, 'Step 4: invalid expressions never create expense records');

  // Repeating/excess-decimal expressions truncate to 2 decimal places (no rounding)
  h.getEl('expAmount').value = '';
  for (const k of ['1', '0', '0', '/', '3']) {
    h.clickAction('keypadKey', { key: k });
  }
  assert(h.getEl('expAmountPreview').hidden === false && h.getEl('expAmountPreview').textContent.includes('33.33') && !h.getEl('expAmountPreview').classList.contains('amount-preview--error'), 'Step 4: 100÷3 shows truncated live preview = ฿33.33 without error');
  assert(h.getEl('expAmountEval').hidden === false, 'Step 4: apply = button appears for 100÷3');
  h.clickAction('keypadKey', { key: '=' });
  assert(h.getEl('expAmount').value === '33.33', 'Step 4: tapping = applies truncated 33.33');

  h.getEl('expAmount').value = '2 / 3';
  h.getEl('expCategory').value = 'Food & Drink🍔';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  assert(h.Store.getExpenses().length === 2 && h.Store.getExpenses()[1].amount === 0.66, 'Step 4: submitting 2 / 3 saves truncated 0.66 without rounding up to 0.67');

  // Edit Expense accepts arithmetic expressions and saves final numeric value
  h.clickAction('nav', { view: 'expenseEdit', id: saved[0].id });
  h.getEl('editCategory').value = 'Food & Drink🍔';
  h.getEl('editAmount').value = '100 + 25.50';
  h.getEl('editAmount').dispatchEvent({ type: 'input' });
  assert(h.getEl('editAmountPreview').hidden === false && h.getEl('editAmountPreview').textContent.includes('125.50'), 'Step 4: Edit Expense shows live expression preview');
  h.getEl('expenseEditForm').dispatchEvent({ type: 'submit' });
  assert(h.Store.getExpenses()[0].amount === 125.5, 'Step 4: Edit Expense saves evaluated numeric amount');
  h.clearTimers();
}

// 18. Step 5: Undo toast, mutation safety, Save & Add Another, remembered category, double-tap guard, failed save, and startOnAddExpense
{
  const findUndoBtn = (toastEl) => (toastEl.children || []).find(c => c && c.id === 'toastUndoBtn') || null;
  const h = createHarness();

  // Normal Save shows Undo toast and updates lastCategory
  h.clickAction('nav', { view: 'addExpense' });
  h.getEl('expAmount').value = '55';
  h.getEl('expCategory').value = 'Food & Drink🍔';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  assert(h.titleEl.textContent === 'Expenses', 'Step 5: normal Save returns Home');
  assert(h.Store.getExpenses().length === 1, 'Step 5: normal Save creates expense');
  assert(h.Store.getPreferences().lastCategory === 'Food & Drink🍔', 'Step 5: normal Save remembers lastCategory');
  const undoBtn1 = findUndoBtn(h.toastEl);
  assert(Boolean(undoBtn1), 'Step 5: normal Save displays Undo button in toast');

  // Clicking Undo removes the exact saved expense
  undoBtn1.click();
  assert(h.Store.getExpenses().length === 0, 'Step 5: Undo deletes the just-saved expense');
  assert(h.toastEl.textContent.includes('undone'), 'Step 5: Undo confirms reversal');

  // Undo refuses to delete if another mutation occurred in between
  h.clickAction('nav', { view: 'addExpense' });
  h.getEl('expAmount').value = '100';
  h.getEl('expCategory').value = 'Transportation🚗';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  const undoBtnStale = findUndoBtn(h.toastEl);
  assert(Boolean(undoBtnStale), 'Step 5: stale Undo fixture displays Undo button');
  h.Store.addExpense({ date: h.Store.todayISO(), amount: 25, category: '7-11🏪' });
  undoBtnStale.click();
  assert(h.Store.getExpenses().length === 2, 'Step 5: stale Undo refuses to delete when another mutation occurred');
  assert(h.toastEl.textContent.includes('Undo unavailable'), 'Step 5: stale Undo shows unavailable message');

  // Remembered lastCategory pre-selects on Add Expense without overriding manual choice
  h.clickAction('nav', { view: 'addExpense' });
  assert(h.getEl('expCategory').value === 'Transportation🚗', 'Step 5: Add Expense pre-selects remembered lastCategory');
  h.clickAction('selectCategory', { category: 'Utilities💡' });
  assert(h.getEl('expCategory').value === 'Utilities💡', 'Step 5: manual category selection overrides remembered default');

  // Save & Add Another clears amount/note/merchant, retains date/category, and prevents double-tap
  const countBefore = h.Store.getExpenses().length;
  h.getEl('expAmount').value = '80';
  h.getEl('expMerchant').value = 'Shopee';
  h.getEl('expNote').value = 'Electric bill';
  const savedDate = h.getEl('expDate').value;
  h.getEl('addSaveAnotherBtn').click();
  h.getEl('addSaveAnotherBtn').click();
  // Lock unlocks synchronously after completion, so first click saves and second fails validation (empty amount)
  assert(h.Store.getExpenses().length === countBefore + 1, 'Step 5: Save & Add Another rapid double-tap creates only one expense');
  assert(h.titleEl.textContent === 'Add Expense', 'Step 5: Save & Add Another stays on Add Expense');
  assert(h.getEl('expAmount').value === '' && h.getEl('expNote').value === '' && h.getEl('expMerchant').value === '', 'Step 5: Save & Add Another clears amount, note, and merchant');
  assert(h.getEl('expDate').value === savedDate && h.getEl('expCategory').value === 'Utilities💡', 'Step 5: Save & Add Another retains date and category');
  assert(Boolean(findUndoBtn(h.toastEl)), 'Step 5: Save & Add Another shows Undo toast');

  // Failed save preserves all entered inputs
  h.getEl('expAmount').value = '0';
  h.getEl('expNote').value = 'Keep me';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  assert(h.getEl('formError').hidden === false && h.getEl('expAmount').value === '0' && h.getEl('expNote').value === 'Keep me', 'Step 5: failed save preserves entered inputs');

  // Home toggle persists startOnAddExpense and fresh launch opens straight on Add Expense with Home underneath
  h.homeBtn.click();
  const startToggle = h.getEl('toggleStartOnAdd');
  assert(Boolean(startToggle), 'Step 5: Home renders Open app on Add Expense toggle');
  startToggle.checked = true;
  startToggle.dispatchEvent({ type: 'change' });
  assert(h.Store.getPreferences().startOnAddExpense === true, 'Step 5: toggling Start-on-Add persists preference');

  const hLaunch = createHarness({
    initialStorage: {
      expenseApp_preferences_v1: JSON.stringify({ lastCategory: '', lastMerchant: '', startOnAddExpense: true })
    }
  });
  assert(hLaunch.titleEl.textContent === 'Add Expense', 'Step 5: fresh launch with startOnAddExpense opens on Add Expense');
  hLaunch.backBtn.click();
  assert(hLaunch.titleEl.textContent === 'Expenses', 'Step 5: Back from start-on-Add returns safely to Home');

  h.clearTimers();
  hLaunch.clearTimers();
}

// 19. Step 6: Category suggestion banner (non-overwriting, accept, dismiss, manual override), learning on save, and rule management
{
  const h = createHarness();
  h.Store.addMerchant('BTS');
  h.clickAction('nav', { view: 'addExpense' });
  assert(h.getEl('catSuggestion').hidden === true, 'Step 6: suggestion banner starts hidden when merchant and note are empty');

  // Selecting merchant shows suggestion without overwriting category
  h.getEl('expMerchant').value = 'BTS';
  h.getEl('expMerchant').dispatchEvent({ type: 'change' });
  assert(h.getEl('catSuggestion').hidden === false, 'Step 6: selecting BTS shows suggestion banner');
  assert(h.getEl('catSuggestionLabel').textContent.includes('Transportation🚗'), 'Step 6: banner suggests Transportation for BTS');
  assert(h.getEl('expCategory').value === '', 'Step 6: suggestion never silently overwrites category');

  // Dismiss hides banner
  h.clickAction('dismissCategorySuggestion');
  assert(h.getEl('catSuggestion').hidden === true, 'Step 6: dismissing hides suggestion banner');

  // Reopen & accept suggestion applies category
  h.clickAction('nav', { view: 'addExpense' });
  h.getEl('expMerchant').value = 'BTS';
  h.getEl('expMerchant').dispatchEvent({ type: 'change' });
  h.clickAction('acceptCategorySuggestion');
  assert(h.getEl('expCategory').value === 'Transportation🚗', 'Step 6: accepting suggestion sets category');
  assert(h.getEl('catSuggestion').hidden === true, 'Step 6: banner hides after accepting suggestion');

  // Saving expense with merchant learns rule without changing prior expenses
  h.getEl('expAmount').value = '45';
  h.getEl('expCategory').value = 'Other📦';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  assert(h.Store.getCategoryRules().some(r => r.merchant === 'BTS' && r.category === 'Other📦'), 'Step 6: saving expense learns merchant -> category rule');

  // Manual choice suppresses suggestion
  h.clickAction('nav', { view: 'addExpense' });
  h.clickAction('selectCategory', { category: '7-11🏪' });
  h.getEl('expMerchant').value = 'BTS';
  h.getEl('expMerchant').dispatchEvent({ type: 'change' });
  assert(h.getEl('catSuggestion').hidden === true, 'Step 6: manual category choice suppresses suggestion');

  // Manage screen deletes learned rule
  h.clickAction('nav', { view: 'categoryRulesManage' });
  assert(h.titleEl.textContent === 'Learned Category Rules', 'Step 6: Learned Category Rules screen opens');
  assert(h.appEl.innerHTML.includes('BTS'), 'Step 6: learned BTS rule is listed');
  h.clickAction('deleteCategoryRule', { merchant: 'BTS' });
  assert(h.Store.getCategoryRules().length === 0, 'Step 6: deleting rule removes it from Store');
  assert(h.Store.getExpenses().length === 1, 'Step 6: deleting rule never alters historical expenses');
  h.clearTimers();
}

// 20. Step 7: Natural-Language Quick Entry fills form without auto-saving, handles missing/ambiguous input, and clears cleanly
{
  const h = createHarness();
  h.clickAction('nav', { view: 'addExpense' });
  assert(h.appEl.innerHTML.includes('id="quickTypeSheet"') && h.appEl.innerHTML.includes('id="nlQuickInput"'), 'Step 7: Add Expense renders optional Quick Type bottom sheet');

  const today = h.Store.todayISO();
  const [ty, tm, td] = today.split('-').map(Number);
  const yDate = new Date(ty, tm - 1, td - 1);
  const yesterday = `${yDate.getFullYear()}-${String(yDate.getMonth() + 1).padStart(2, '0')}-${String(yDate.getDate()).padStart(2, '0')}`;

  h.getEl('nlQuickInput').value = 'แท็กซี่ 240 เมื่อวาน';
  h.clickAction('parseQuickEntry');
  assert(h.getEl('expAmount').value === '240' && h.getEl('expDate').value === yesterday && h.getEl('expCategory').value === 'Transportation🚗', 'Step 7: Thai NL phrase populates amount, yesterday, and category');
  assert(h.getEl('expNote').value === 'แท็กซี่', 'Step 7: Thai NL phrase preserves description as note');
  assert(h.getEl('nlQuickInput').value === 'แท็กซี่ 240 เมื่อวาน', 'Step 7: original quick text is preserved until cleared or saved');
  assert(h.getEl('nlParseFeedback').hidden === false && h.getEl('nlParseFeedback').textContent.includes('Filled:'), 'Step 7: feedback lists detected fields');
  assert(h.Store.getExpenses().length === 0, 'Step 7: parsing never auto-saves');

  // Edit parsed amount and save explicitly
  h.getEl('expAmount').value = '250';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  assert(h.Store.getExpenses().length === 1 && h.Store.getExpenses()[0].amount === 250 && h.Store.getExpenses()[0].date === yesterday, 'Step 7: user can edit parsed values before explicit Save');

  // Missing amount leaves amount blank with warning
  h.clickAction('nav', { view: 'addExpense' });
  h.getEl('nlQuickInput').value = 'coffee yesterday';
  h.clickAction('parseQuickEntry');
  assert(h.getEl('expAmount').value === '' && h.getEl('nlParseFeedback').textContent.includes('Missing: Amount'), 'Step 7: missing amount leaves amount blank and informs user');

  // Ambiguous numbers leave amount blank with warning
  h.getEl('nlQuickInput').value = 'lunch 100 200';
  h.clickAction('parseQuickEntry');
  assert(h.getEl('expAmount').value === '' && h.getEl('nlParseFeedback').textContent.includes('Multiple numbers'), 'Step 7: ambiguous numbers never guess amount');

  // Clear action empties input and hides feedback
  h.clickAction('clearQuickEntry');
  assert(h.getEl('nlQuickInput').value === '' && h.getEl('nlParseFeedback').hidden === true, 'Step 7: clearQuickEntry clears text and hides feedback');
  h.clearTimers();
}

// 21. Step 8: Recurring expense presets, Home due banner, prefilled recording (no auto-save), pause/resume, and delete safety
{
  const h = createHarness();
  const today = h.Store.todayISO();
  assert(!h.appEl.innerHTML.includes('id="homeDueBanner"'), 'Step 8: Home hides due banner when no recurring expenses are due');

  // Create a due recurring preset via recurringForm
  h.clickAction('nav', { view: 'recurringManage' });
  assert(h.titleEl.textContent === 'Recurring Expenses', 'Step 8: Recurring Expenses screen opens');
  h.clickAction('nav', { view: 'recurringForm' });
  h.getEl('recName').value = 'Phone Bill';
  h.getEl('recAmount').value = '599';
  h.getEl('recFrequency').value = 'monthly';
  h.getEl('recNextDue').value = today;
  h.getEl('recCategory').value = 'Utilities💡';
  h.getEl('recurringForm').dispatchEvent({ type: 'submit' });
  assert(h.Store.getRecurringPresets().length === 1, 'Step 8: recurringForm saves new preset');
  assert(h.appEl.innerHTML.includes('Due Now'), 'Step 8: due preset renders in Due Now section');

  const recId = h.Store.getRecurringPresets()[0].id;
  h.homeBtn.click();
  assert(h.appEl.innerHTML.includes('id="homeDueBanner"') && h.appEl.innerHTML.includes('1 recurring expense due'), 'Step 8: Home shows due recurring banner');

  // Pause hides due banner; resume restores it
  h.clickAction('nav', { view: 'recurringManage' });
  h.clickAction('toggleRecurringPause', { id: recId, paused: 'true' });
  h.homeBtn.click();
  assert(!h.appEl.innerHTML.includes('id="homeDueBanner"'), 'Step 8: pausing preset hides Home due banner');
  h.clickAction('nav', { view: 'recurringManage' });
  h.clickAction('toggleRecurringPause', { id: recId, paused: 'false' });

  // Record opens prefilled Add Expense without auto-saving
  h.clickAction('recordRecurring', { id: recId });
  assert(h.titleEl.textContent === 'Add Expense', 'Step 8: recordRecurring opens Add Expense');
  assert(h.getEl('expAmount').value === '599' && h.getEl('expCategory').value === 'Utilities💡' && h.getEl('expDate').value === today, 'Step 8: Add Expense prefills recurring values');
  assert(h.appEl.innerHTML.includes('Recording recurring: Phone Bill'), 'Step 8: Add Expense displays recurring context banner');
  assert(h.Store.getExpenses().length === 0, 'Step 8: opening prefilled recurring never auto-saves');

  // User adjusts variable bill amount and saves explicitly
  h.getEl('expAmount').value = '640.50';
  h.getEl('expenseForm').dispatchEvent({ type: 'submit' });
  assert(h.Store.getExpenses().length === 1 && h.Store.getExpenses()[0].amount === 640.5, 'Step 8: explicit Save records adjusted recurring amount');
  assert(h.Store.getRecurringPresets()[0].nextDueDate > today, 'Step 8: recording advances nextDueDate to next period');

  // Attempting to re-record the old due date is blocked
  const dup = h.Store.recordRecurringExpense(recId, {
    date: today, amount: '640.50', category: 'Utilities💡', merchant: '', note: '', expectedDueDate: today
  });
  assert(!dup.ok && dup.code === 'CONFLICT', 'Step 8: duplicate recording for same period blocked');

  // Deleting preset preserves historical expense
  h.Store.deleteRecurringPreset(recId);
  assert(h.Store.getExpenses().length === 1, 'Step 8: deleting recurring preset keeps recorded expense intact');
  h.clearTimers();
}

// 22. Step 10: Spending Insights and Calendar View integrated into Summary (CSP-safe, drill-down, month nav)
{
  const h = createHarness({
    initialStorage: {
      expenseApp_categories_v1: JSON.stringify(['Food', 'Utilities']),
      expenseApp_expenses_v1: JSON.stringify([
        { id: 'ins-p1', date: '2026-11-10', amount: 1000, category: 'Food', merchant: '', note: '' },
        { id: 'ins-c1', date: '2026-12-05', amount: 1800, category: 'Food', merchant: '', note: 'Big dinner' },
        { id: 'ins-c2', date: '2026-12-12', amount: 600, category: 'Utilities', merchant: '', note: 'Power' }
      ]),
      expenseApp_merchants_v1: JSON.stringify([]),
      expenseApp_showMerchants_v1: 'true',
      expenseApp_accentColor_v1: JSON.stringify('#0866CB')
    }
  });

  h.clickAction('nav', { view: 'summaryMenu' });
  const smHtml = h.appEl.innerHTML;
  const idxInsights = smHtml.indexOf('Spending Insights');
  const idxCalendar = smHtml.indexOf('Calendar View');
  const idxToday = smHtml.indexOf('Display Today');
  assert(idxInsights !== -1 && idxCalendar !== -1 && idxInsights < idxToday && idxCalendar < idxToday, 'Step 10: Spending Insights and Calendar View appear above Display Today');

  // Spending Insights
  h.clickAction('nav', { view: 'spendingInsights', month: '2026-12' });
  assert(h.titleEl.textContent === 'Spending Insights', 'Step 10: Spending Insights screen opens');
  assert(h.appEl.innerHTML.includes('<progress class="insight-bar"'), 'Step 10: Insights renders native CSP-safe progress bars');
  assert(!/\sstyle="/i.test(h.appEl.innerHTML), 'Step 10: Insights contains zero inline style attributes');
  assert(h.appEl.innerHTML.includes('Notable Changes') && h.appEl.innerHTML.includes('Largest Expenses'), 'Step 10: Insights renders Notable Changes and Largest Expenses');
  assert(h.appEl.innerHTML.includes('data-view="filteredExpenses"'), 'Step 10: Insights links categories to filteredExpenses drill-down');

  h.clickAction('shiftInsightsMonth', { month: '2026-11' });
  assert(h.getEl('insightsMonthPicker').value === '2026-11', 'Step 10: shiftInsightsMonth updates active month');

  h.clickAction('shiftInsightsMonth', { month: '2025-01' });
  assert(h.appEl.innerHTML.includes('No expenses recorded'), 'Step 10: empty Insights month shows clean empty state');

  // Calendar View
  h.clickAction('nav', { view: 'calendarView', month: '2026-12' });
  assert(h.titleEl.textContent === 'Calendar View', 'Step 10: Calendar View screen opens');
  assert(!/\sstyle="/i.test(h.appEl.innerHTML), 'Step 10: Calendar View contains zero inline style attributes');
  assert(h.appEl.innerHTML.includes('cal-day__meta'), 'Step 10: Calendar cells render non-color-only spend indicator');

  h.clickAction('selectCalendarDay', { date: '2026-12-05' });
  assert(h.appEl.innerHTML.includes('Big dinner') && h.appEl.innerHTML.includes('1,800.00'), 'Step 10: selecting day shows that day expenses and total');

  h.clickAction('shiftCalendarMonth', { month: '2027-01' });
  assert(h.appEl.innerHTML.includes('January 2027') && h.appEl.innerHTML.includes('No expenses on'), 'Step 10: Calendar navigates across year boundary and shows empty day state');
  h.clearTimers();
}

// 23. Step 11: Slip Image Picker validation, cancel safety, preview lifecycle cleanup, and form preservation
(async () => {
  const h = createHarness();
  h.clickAction('nav', { view: 'addExpense' });
  assert(Boolean(h.getEl('importSlipBtn')) && h.appEl.innerHTML.includes('id="slipFileInput"') && h.appEl.innerHTML.includes('accept="image/*"'), 'Step 11: Add Expense renders Import Bank Slip header button and gallery file input');
  assert(h.getEl('slipPrivacyHint').hidden === true, 'Slip privacy hint is hidden before import');

  // Preserve unsaved form data across validation errors and cancel
  h.getEl('expAmount').value = '120';
  h.getEl('expNote').value = 'Keep unsaved note';
  const fileInput = h.getEl('slipFileInput');

  fileInput.files = [{ name: 'doc.pdf', type: 'application/pdf', size: 1024 }];
  fileInput.dispatchEvent({ type: 'change' });
  assert(h.getEl('slipImportError').hidden === false && h.getEl('slipImportError').textContent.includes('Unsupported'), 'Step 11: invalid file type shows error');
  assert(h.getEl('expAmount').value === '120' && h.getEl('expNote').value === 'Keep unsaved note', 'Step 11: invalid file preserves unsaved form fields');

  fileInput.files = [{ name: 'huge.jpg', type: 'image/jpeg', size: 16 * 1024 * 1024 }];
  fileInput.dispatchEvent({ type: 'change' });
  assert(h.getEl('slipImportError').textContent.includes('too large'), 'Step 11: oversized image shows error');
  assert(h.getEl('expAmount').value === '120', 'Step 11: oversized image preserves amount');

  // Mock cancel (empty files)
  fileInput.files = [];
  fileInput.dispatchEvent({ type: 'change' });
  assert(h.getEl('expAmount').value === '120' && h.getEl('slipPreviewPanel').hidden === true, 'Step 11: cancelling picker leaves form and preview unchanged');

  // Valid image preview with cleanup spy
  let cleanups = 0;
  const origPreprocess = h.SlipOCR.preprocessImageForPreview;
  h.SlipOCR.preprocessImageForPreview = async () => ({
    ok: true,
    previewUrl: 'blob:mock-slip-1',
    ocrCanvas: null,
    width: 900,
    height: 1600,
    originalWidth: 1170,
    originalHeight: 2080,
    cleanup() { cleanups++; }
  });
  fileInput.files = [{ name: 'slip.jpg', type: 'image/jpeg', size: 102400 }];
  fileInput.dispatchEvent({ type: 'change' });
  await new Promise(r => setImmediate(r));
  assert(h.getEl('slipPreviewPanel').hidden === false && h.getEl('slipPreviewImg').src === 'blob:mock-slip-1', 'Step 11: valid slip shows preview image');
  assert(h.getEl('slipPrivacyHint').hidden === false, 'Slip privacy hint displays after import completes');
  assert(h.getEl('expAmount').value === '120' && h.getEl('expNote').value === 'Keep unsaved note', 'Step 11: loading preview preserves unsaved form fields');

  h.clickAction('clearSlipPreview');
  assert(cleanups === 1 && h.getEl('slipPreviewPanel').hidden === true, 'Step 11: Remove button cleans up object URL and hides preview');
  assert(h.getEl('slipPrivacyHint').hidden === true, 'Slip privacy hint hides again after Remove');

  // Route change while preview active must also invoke cleanup
  fileInput.files = [{ name: 'slip2.jpg', type: 'image/jpeg', size: 102400 }];
  fileInput.dispatchEvent({ type: 'change' });
  await new Promise(r => setImmediate(r));
  h.homeBtn.click();
  assert(cleanups === 2, 'Step 11: navigating away cleans up active slip preview resources');
  h.SlipOCR.preprocessImageForPreview = origPreprocess;
  h.clearTimers();
})();

// 24. Step 12: Local OCR prefill, partial detection, cancel/stale guard, and no auto-save
(async () => {
  const h = createHarness();
  h.clickAction('nav', { view: 'addExpense' });
  const initialCount = h.Store.getExpenses().length;
  const origPreprocess = h.SlipOCR.preprocessImageForPreview;
  const origExtract = h.SlipOCR.extractSlipData;
  const origCancel = h.SlipOCR.cancelActiveOcr;

  let ocrCleanups = 0;
  let cancelCalls = 0;
  h.SlipOCR.preprocessImageForPreview = async () => ({
    ok: true,
    previewUrl: 'blob:mock-ocr-slip',
    ocrCanvas: { fake: true },
    width: 900,
    height: 1600,
    originalWidth: 1170,
    originalHeight: 2080,
    cleanup() { ocrCleanups++; }
  });
  h.SlipOCR.cancelActiveOcr = () => { cancelCalls++; };

  // Full detection prefills date & amount without auto-saving
  h.SlipOCR.extractSlipData = async (_canvas, opts) => {
    if (opts && opts.onProgress) opts.onProgress({ percent: 80, label: 'Reading bank slip locally\u2026 80%' });
    return { ok: true, date: '2026-12-24', amount: '4720.28', amountValue: 4720.28, warnings: [] };
  };
  const fileInput = h.getEl('slipFileInput');
  fileInput.files = [{ name: 'ktb.jpg', type: 'image/jpeg', size: 102400 }];
  fileInput.dispatchEvent({ type: 'change' });
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert(h.getEl('expDate').value === '2026-12-24' && h.getEl('expAmount').value === '4720.28', 'Step 12: full OCR result prefills Date and Amount');
  assert(h.getEl('slipPrivacyHint').hidden === false, 'Step 12: privacy hint visible after OCR completes');
  assert(h.getEl('slipPreviewStatus').textContent.includes('please verify'), 'Step 12: OCR status asks user to verify');
  assert(h.getEl('slipOcrProgress').hidden === true && h.getEl('slipCancelOcrBtn').hidden === true, 'Step 12: progress and cancel hide after completion');
  assert(h.Store.getExpenses().length === initialCount, 'Step 12: OCR never auto-saves expense');

  // Partial detection leaves missing field untouched
  h.getEl('expDate').value = '2026-12-20';
  h.SlipOCR.extractSlipData = async () => ({
    ok: true,
    date: null,
    amount: '50.00',
    amountValue: 50,
    warnings: []
  });
  fileInput.files = [{ name: 'partial.jpg', type: 'image/jpeg', size: 102400 }];
  fileInput.dispatchEvent({ type: 'change' });
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert(h.getEl('expDate').value === '2026-12-20' && h.getEl('expAmount').value === '50.00', 'Step 12: partial OCR updates found field and keeps existing date');
  assert(h.getEl('slipPreviewStatus').textContent.includes('Date not found'), 'Step 12: partial OCR status reports missing date');

  // Cancel in-flight OCR ignores late result
  let resolvePending;
  let capturedSignal = null;
  h.SlipOCR.extractSlipData = (_canvas, opts) => new Promise((resolve) => {
    capturedSignal = opts ? opts.signal : null;
    resolvePending = resolve;
  });
  h.getEl('expAmount').value = '99';
  fileInput.files = [{ name: 'slow.jpg', type: 'image/jpeg', size: 102400 }];
  fileInput.dispatchEvent({ type: 'change' });
  await new Promise(r => setImmediate(r));
  assert(h.getEl('slipOcrProgress').hidden === false && h.getEl('slipCancelOcrBtn').hidden === false, 'Step 12: progress and cancel visible during OCR');
  h.clickAction('cancelSlipOcr');
  assert(capturedSignal && capturedSignal.aborted === true && cancelCalls >= 1, 'Step 12: Cancel button aborts signal and terminates worker');
  assert(h.getEl('slipOcrProgress').hidden === true && h.getEl('slipCancelOcrBtn').hidden === true, 'Step 12: Cancel hides progress and cancel buttons');
  resolvePending({ ok: true, date: '2026-01-01', amount: '9999.99', amountValue: 9999.99, warnings: [] });
  await new Promise(r => setImmediate(r));
  assert(h.getEl('expAmount').value === '99' && h.getEl('expDate').value === '2026-12-20', 'Step 12: late cancelled OCR result never overwrites form');

  // Remove during pending OCR aborts, hides privacy hint, and ignores late result
  let resolvePending2;
  h.SlipOCR.extractSlipData = () => new Promise((resolve) => { resolvePending2 = resolve; });
  fileInput.files = [{ name: 'slow2.jpg', type: 'image/jpeg', size: 102400 }];
  fileInput.dispatchEvent({ type: 'change' });
  await new Promise(r => setImmediate(r));
  h.clickAction('clearSlipPreview');
  assert(h.getEl('slipPrivacyHint').hidden === true && h.getEl('slipPreviewPanel').hidden === true, 'Step 12: Remove during OCR hides preview and privacy hint');
  resolvePending2({ ok: true, date: '2026-02-02', amount: '888.88', amountValue: 888.88, warnings: [] });
  await new Promise(r => setImmediate(r));
  assert(h.getEl('expAmount').value === '99', 'Step 12: late OCR after Remove never mutates form');

  h.SlipOCR.preprocessImageForPreview = origPreprocess;
  h.SlipOCR.extractSlipData = origExtract;
  h.SlipOCR.cancelActiveOcr = origCancel;
  h.clearTimers();

  // 25. Single-screen Add Expense layout, header swap, Save disable guard, leading-dot display, sheets & CSP
  {
    const h2 = createHarness();
    h2.Store.addCategory('.Coffee');
    h2.Store.setPreferences({ lastCategory: '.Coffee' });

    // On Home, standard header shown
    assert(!h2.document.body.classList.contains('is-add-expense-view'), 'Add UX: Home does not apply single-screen body class');
    assert(h2.headerAddActions.hidden === true && h2.searchBtn.hidden === false, 'Add UX: Home shows standard header controls');

    // Open Add Expense: header swap + single-screen classes + zero inline styles
    h2.clickAction('nav', { view: 'addExpense' });
    assert(h2.document.body.classList.contains('is-add-expense-view'), 'Add UX: Add Expense applies single-screen body class');
    assert(h2.headerEl.classList.contains('app-header--add-expense') && h2.appEl.classList.contains('app-main--add-expense'), 'Add UX: Add Expense applies compact header and main classes');
    assert(h2.headerAddActions.hidden === false && h2.searchBtn.hidden === true && h2.homeBtn.hidden === true, 'Add UX: Add Expense swaps header to Slip/Quick/More');
    assert(!/\bstyle\s*=/.test(h2.appEl.innerHTML), 'Add UX: Add Expense HTML has zero inline style attributes');

    // prefs.lastCategory pre-selected on open, leading dot stripped for display only
    assert(h2.getEl('expCategory').value === '.Coffee', 'Add UX: prefs.lastCategory is pre-selected on open');
    assert(h2.getEl('catMoreBtn').textContent === 'Coffee' && h2.getEl('catMoreBtn').classList.contains('cat-chip--selected'), 'Add UX: non-top-7 selected category shows stripped display label on More button');
    assert(h2.Store.getCategories().includes('.Coffee'), 'Add UX: stored category name keeps leading dot');

    // All Categories sheet sorts alphabetically top-to-bottom then left-to-right across 2 columns
    const sheetStart = h2.appEl.innerHTML.indexOf('id="categorySheet"');
    const sheetEnd = h2.appEl.innerHTML.indexOf('id="quickTypeSheet"');
    const sheetHtml = h2.appEl.innerHTML.slice(sheetStart, sheetEnd);
    const cols = sheetHtml.split('<div class="sheet-cat-col">').slice(1);
    assert(cols.length === 2, 'Add UX: All Categories renders two column containers');
    const extractCats = (html) => Array.from(html.matchAll(/data-category="([^"]+)"/g)).map(m => m[1]);
    const leftCats = extractCats(cols[0]);
    const rightCats = extractCats(cols[1]);
    const totalCats = h2.Store.getSelectableCategories().length;
    assert(leftCats.length === Math.ceil(totalCats / 2) && rightCats.length === Math.floor(totalCats / 2), 'Add UX: All Categories splits evenly into left-heavy columns');
    const stripDot = (s) => s.replace(/^\.+\s*/, '') || s;
    const combinedLabels = leftCats.concat(rightCats).map(stripDot);
    const sortedLabels = combinedLabels.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
    assert(JSON.stringify(combinedLabels) === JSON.stringify(sortedLabels), 'Add UX: All Categories sorts alphabetically top-to-bottom then left-to-right');
    assert(leftCats.includes('.Coffee'), 'Add UX: .Coffee sorts under C in the left column while keeping raw leading dot');

    // Save disabled when amount empty, incomplete, div-by-zero, or non-positive
    assert(h2.getEl('addSaveBtn').disabled === true && h2.getEl('addSaveAnotherBtn').disabled === true, 'Add UX: Save and + Another disabled when amount is empty');
    for (const k of ['2', '0', '0', '+']) h2.clickAction('keypadKey', { key: k });
    assert(h2.getEl('addSaveBtn').disabled === true && h2.getEl('addSaveAnotherBtn').disabled === true, 'Add UX: Save disabled for incomplete expression 200+');
    h2.clickAction('clearAmount');
    h2.getEl('expAmount').value = '100/0';
    h2.getEl('expAmount').dispatchEvent({ type: 'input' });
    assert(h2.getEl('addSaveBtn').disabled === true, 'Add UX: Save disabled for division by zero');
    h2.getEl('expAmount').value = '50-100';
    h2.getEl('expAmount').dispatchEvent({ type: 'input' });
    assert(h2.getEl('addSaveBtn').disabled === true, 'Add UX: Save disabled for non-positive result');

    // Valid expression with truncation: 140/3 -> 46.66
    h2.getEl('expAmount').value = '140/3';
    h2.getEl('expAmount').dispatchEvent({ type: 'input' });
    assert(h2.getEl('expAmountExpr').hidden === false && h2.getEl('expAmountExpr').textContent === '140/3', 'Add UX: expression line shows 140/3');
    assert(h2.getEl('expAmountDisplay').textContent === '46.66', 'Add UX: hero display truncates 140/3 to 46.66');
    assert(h2.getEl('addSaveBtn').disabled === false && h2.getEl('addSaveAnotherBtn').disabled === false, 'Add UX: Save and + Another enabled for valid expression + category');

    // Disabled when category empty
    h2.getEl('expCategory').value = '';
    h2.getEl('expCategory').dispatchEvent({ type: 'change' });
    assert(h2.getEl('addSaveBtn').disabled === true, 'Add UX: Save disabled when category is empty');
    h2.getEl('expCategory').value = '.Coffee';
    h2.getEl('expCategory').dispatchEvent({ type: 'change' });
    assert(h2.getEl('addSaveBtn').disabled === false, 'Add UX: Save re-enabled when category restored');

    // Bottom sheets open/close cleanly
    for (const [act, sheetId] of [
      ['openDateSheet', 'dateSheet'],
      ['openDetailsSheet', 'detailsSheet'],
      ['openCategorySheet', 'categorySheet'],
      ['openQuickTypeSheet', 'quickTypeSheet'],
      ['openAddMoreSheet', 'addMoreSheet']
    ]) {
      h2.clickAction(act);
      assert(h2.getEl(sheetId).hidden === false, `Add UX: ${act} opens #${sheetId}`);
      h2.clickAction('closeSheet');
      assert(h2.getEl(sheetId).hidden === true, `Add UX: closeSheet closes #${sheetId}`);
    }

    // + Another saves record, clears amount, and disables Save again
    h2.getEl('addSaveAnotherBtn').click();
    assert(h2.Store.getExpenses().length === 1 && h2.Store.getExpenses()[0].amount === 46.66, 'Add UX: + Another persists truncated 46.66 expense');
    assert(h2.getEl('expAmount').value === '' && h2.getEl('addSaveBtn').disabled === true && h2.getEl('addSaveAnotherBtn').disabled === true, 'Add UX: + Another clears amount and disables Save buttons');

    // Navigating away cleans up Add Expense classes and header swap
    h2.clickAction('goHome');
    assert(!h2.document.body.classList.contains('is-add-expense-view') && h2.headerAddActions.hidden === true && h2.searchBtn.hidden === false, 'Add UX: navigating Home restores standard layout and header');
    h2.clearTimers();
  }

  // 26. Themes screen (renamed from Change color), 10 presets (5 bright / 5 dark), live preview/cancel, and numpad press feedback
  {
    const h3 = createHarness();
    assert(h3.appEl.innerHTML.includes('<span>Themes</span>') && h3.appEl.innerHTML.includes('data-view="changeColor"'), 'Themes: Home menu shows Themes label');

    // Numpad press pulse adds and clears .numpad__key--pressed
    h3.clickAction('nav', { view: 'addExpense' });
    const fakeKey = new FakeElement('button');
    fakeKey.classList.add('numpad__key');
    fakeKey.dataset = { action: 'keypadKey', key: '7' };
    h3.appEl.dispatchEvent({ type: 'click', target: { closest: () => fakeKey } });
    assert(fakeKey.classList.contains('numpad__key--pressed'), 'Numpad: pressing key adds numpad__key--pressed feedback class');
    h3.flushTimers();
    assert(!fakeKey.classList.contains('numpad__key--pressed'), 'Numpad: pressed feedback class clears after pulse timer');

    // Open Themes screen
    h3.clickAction('goHome');
    h3.clickAction('nav', { view: 'changeColor' });
    assert(h3.titleEl.textContent === 'Themes', 'Themes: page title is Themes');
    assert(h3.appEl.innerHTML.includes('Theme Accent Color'), 'Themes: keeps Theme Accent Color section');
    assert(h3.appEl.innerHTML.includes('Bright Themes') && h3.appEl.innerHTML.includes('Dark Themes'), 'Themes: renders Bright and Dark theme headings');
    const presetMatches = h3.appEl.innerHTML.match(/data-theme-preset="/g) || [];
    assert(presetMatches.length === 10, 'Themes: renders 10 preset theme cards');
    assert(!/\bstyle\s*=/.test(h3.appEl.innerHTML), 'Themes: HTML contains zero inline style attributes');
    assert(h3.appEl.innerHTML.indexOf('Theme Accent Color') < h3.appEl.innerHTML.indexOf('Bright Themes'), 'Themes: presets appear below Theme Accent Color');

    // Select a dark preset, verify live preview, then Cancel reverts
    const darkCard = new FakeElement('button');
    darkCard.dataset = { themePreset: 'midnight-slate' };
    h3.getEl('changeColorForm').dispatchEvent({ type: 'click', target: { closest: () => darkCard } });
    assert(h3.document.documentElement.getAttribute('data-theme') === 'midnight-slate', 'Themes: clicking dark preset previews data-theme');
    assert(h3.getEl('colorHex').value === '#3B9EFF', 'Themes: clicking dark preset updates accent hex field');
    h3.getEl('colorCancelBtn').click();
    assert(h3.document.documentElement.getAttribute('data-theme') === 'classic-light', 'Themes: Cancel reverts data-theme to saved theme');
    assert(h3.Store.getTheme() === 'classic-light', 'Themes: Cancel does not persist previewed theme');

    // Select a dark preset and Save persists both theme and accent
    h3.clickAction('nav', { view: 'changeColor' });
    const obsidianCard = new FakeElement('button');
    obsidianCard.dataset = { themePreset: 'amoled-black' };
    h3.getEl('changeColorForm').dispatchEvent({ type: 'click', target: { closest: () => obsidianCard } });
    h3.getEl('changeColorForm').dispatchEvent({ type: 'submit' });
    assert(h3.Store.getTheme() === 'amoled-black' && h3.Store.getAccentColor() === '#0A84FF', 'Themes: Save persists selected dark preset and accent color');
    assert(h3.document.documentElement.getAttribute('data-theme') === 'amoled-black', 'Themes: saved dark theme remains active after navigating back');
    h3.clearTimers();
  }

  // 27. Toast sizing and dark-mode Undo contrast tokens
  {
    const css = fs.readFileSync(path.join(__dirname, '../css/style.css'), 'utf8');
    const getBlock = (selector) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
      return m ? m[1] : '';
    };
    const toastBlock = getBlock('.toast');
    assert(
      /left:\s*16px;/.test(toastBlock) &&
      /right:\s*16px;/.test(toastBlock) &&
      /width:\s*fit-content;/.test(toastBlock) &&
      /max-width:\s*min\(calc\(100% - 32px\),\s*448px\);/.test(toastBlock) &&
      !/left:\s*50%/.test(toastBlock),
      'Toast: uses full-width centering with fit-content instead of left: 50% shrink cap'
    );

    const undoBlock = getBlock('.toast__undo');
    const undoActiveBlock = getBlock('.toast__undo:active');
    assert(
      /color:\s*inherit;/.test(undoBlock) &&
      /background:\s*var\(--toast-action-bg\);/.test(undoBlock) &&
      /border:\s*1px solid var\(--toast-action-border\);/.test(undoBlock) &&
      !/#FFFFFF/i.test(undoBlock) &&
      /background:\s*var\(--toast-action-bg-active\);/.test(undoActiveBlock),
      'Toast: Undo button uses theme-aware action tokens and inherits toast text color'
    );

    for (const theme of ['midnight-slate', 'amoled-black', 'forest-night', 'nordic-dusk', 'espresso-dark']) {
      const block = getBlock(`[data-theme="${theme}"]`);
      assert(
        /--toast-action-bg:\s*rgba\(0,\s*0,\s*0,/.test(block) &&
        /--toast-action-bg-active:\s*rgba\(0,\s*0,\s*0,/.test(block) &&
        /--toast-action-border:\s*rgba\(0,\s*0,\s*0,/.test(block),
        `Toast: dark theme ${theme} defines dark-tinted action tokens`
      );
    }

    const errorBlock = getBlock('.toast--error');
    assert(
      /--toast-action-bg:\s*var\(--toast-error-action-bg/.test(errorBlock) &&
      /--toast-action-bg-active:\s*var\(--toast-error-action-bg-active/.test(errorBlock) &&
      /--toast-action-border:\s*var\(--toast-error-action-border/.test(errorBlock),
      'Toast: error toast delegates action tokens to theme-aware --toast-error-action-* vars'
    );
    for (const theme of ['midnight-slate', 'amoled-black', 'forest-night', 'nordic-dusk', 'espresso-dark']) {
      const block = getBlock(`[data-theme="${theme}"]`);
      assert(
        /--on-danger:\s*#1C1C1E;/.test(block) &&
        /--danger-text:\s*#FCA5A5;/.test(block) &&
        /--toast-error-action-bg:\s*rgba\(0,\s*0,\s*0,/.test(block),
        `Toast: dark theme ${theme} defines dark --on-danger and dark-alpha error action tokens`
      );
    }
  }

  // 28. Remediation regression tests: A-01/N-02, A-02, A-03/N-07, A-04, A-08, A-12, A-15, A-17, A-18, A-20, N-01, N-03, N-04, N-05
  {
    // A-02: Add Expense midnight rollover across 2 consecutive midnights + preserves manual date
    const hDate = createHarness();
    const realToday = hDate.Store.todayISO();
    const addDays = (iso, delta) => {
      const [y, m, d] = iso.split('-').map(Number);
      const dt = new Date(y, m - 1, d + delta);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };
    const day1 = addDays(realToday, 1);
    const day2 = addDays(realToday, 2);
    hDate.clickAction('nav', { view: 'addExpense' });
    hDate.Store.todayISO = () => day1;
    hDate.document.hidden = false;
    hDate.document.dispatchEvent({ type: 'visibilitychange' });
    assert(hDate.getEl('expDate').value === day1 && hDate.getEl('expDate').max === day1, 'A-02: date value and max roll forward after first midnight');
    hDate.Store.todayISO = () => day2;
    hDate.document.dispatchEvent({ type: 'visibilitychange' });
    assert(hDate.getEl('expDate').value === day2 && hDate.getEl('expDate').max === day2, 'A-02: date rolls forward again after second midnight');
    hDate.getEl('expDate').value = realToday;
    const day3 = addDays(realToday, 3);
    hDate.Store.todayISO = () => day3;
    hDate.document.dispatchEvent({ type: 'visibilitychange' });
    assert(hDate.getEl('expDate').value === realToday && hDate.getEl('expDate').max === day3, 'A-02: preserves user-chosen date while still advancing max');
    hDate.clearTimers();

    // A-03 & N-07: theme presets meet WCAG AA with computed --accent-contrast and dark theme-color uses --surface
    const lum = (hex) => {
      const c = hex.replace('#', '');
      const v = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const ratio = (a, b) => {
      const l1 = lum(a); const l2 = lum(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const allPresets = [
      ['classic-light', '#0866CB', 'light'], ['crisp-sky', '#0369A1', 'light'], ['matcha-mint', '#15803D', 'light'],
      ['warm-sand', '#B45309', 'light'], ['rose-quartz', '#BE185D', 'light'], ['midnight-slate', '#3B9EFF', 'dark'],
      ['amoled-black', '#0A84FF', 'dark'], ['forest-night', '#34D399', 'dark'], ['nordic-dusk', '#818CF8', 'dark'],
      ['espresso-dark', '#F59E0B', 'dark']
    ];
    for (const [id, hex, mode] of allPresets) {
      const fg = lum(hex) <= 0.2043 ? '#FFFFFF' : '#1C1C1E';
      assert(ratio(fg, hex) >= 4.5, `A-03: preset ${id} (${hex}) meets WCAG AA >= 4.5:1 with ${fg}`);
    }
    const hTheme = createHarness();
    hTheme.clickAction('nav', { view: 'changeColor' });
    const darkCard = new FakeElement('button');
    darkCard.dataset = { themePreset: 'amoled-black' };
    hTheme.getEl('changeColorForm').dispatchEvent({ type: 'click', target: { closest: () => darkCard } });
    assert(hTheme.themeMeta.getAttribute('content') === '#161618', 'N-07: dark theme sets meta theme-color to dark --surface');
    hTheme.clearTimers();

    // A-04: majority-safe rule learning & exact Undo rollback (prevRule + prevLastCategory)
    const hRule = createHarness();
    hRule.Store.addExpense({ date: hRule.Store.todayISO(), amount: 50, category: 'Groceries🛒', merchant: 'Villa', note: '' });
    hRule.Store.addExpense({ date: hRule.Store.todayISO(), amount: 60, category: 'Groceries🛒', merchant: 'Villa', note: '' });
    hRule.Store.setCategoryRule('Villa', 'Groceries🛒');
    hRule.Store.setPreferences({ lastCategory: 'Groceries🛒' });
    hRule.clickAction('nav', { view: 'addExpense' });
    hRule.getEl('expAmount').value = '40';
    hRule.getEl('expCategory').value = 'Transportation🚗';
    hRule.getEl('expMerchant').value = 'Villa';
    hRule.getEl('expenseForm').dispatchEvent({ type: 'submit' });
    assert(hRule.Store.getCategoryRules().find(r => r.merchant === 'Villa').category === 'Groceries🛒', 'A-04: one-off expense does not overwrite majority rule');
    const undoBtn = (hRule.toastEl.children || []).find(c => c && c.id === 'toastUndoBtn');
    undoBtn.click();
    assert(hRule.Store.getPreferences().lastCategory === 'Groceries🛒', 'A-04: Undo restores previous lastCategory preference');
    hRule.clearTimers();

    // A-08: IME Enter ignored on Quick Type
    const hIme = createHarness();
    hIme.clickAction('nav', { view: 'addExpense' });
    hIme.getEl('nlQuickInput').value = 'coffee 65';
    hIme.getEl('nlQuickInput').dispatchEvent({ type: 'keydown', key: 'Enter', isComposing: true });
    assert(hIme.getEl('expAmount').value === '', 'A-08: Enter during IME composition does not apply quick entry');
    hIme.clearTimers();

    // N-01: exportBackup during mid-session corruption blocks download and shows recovery
    const hExp = createHarness();
    hExp.clickAction('nav', { view: 'backup' });
    hExp.backing.expenseApp_expenses_v1 = '{bad';
    hExp.emitStorage('expenseApp_expenses_v1');
    hExp.clickAction('exportBackup');
    assert(hExp.downloads.length === 0 && hExp.titleEl.textContent === 'Data Recovery Required', 'N-01: exportBackup blocks empty download and shows recovery screen');
    hExp.clearTimers();

    // N-03: bottom sheet focus restore on close
    const hSheet = createHarness();
    hSheet.clickAction('nav', { view: 'addExpense' });
    const opener = hSheet.getEl('datePickerBtn');
    opener.focus();
    hSheet.clickAction('openDateSheet');
    assert(hSheet.getEl('dateSheet').hidden === false, 'N-03: date sheet opens');
    hSheet.clickAction('closeSheet');
    assert(hSheet.getEl('dateSheet').hidden === true && hSheet.document.activeElement === opener, 'N-03: closing sheet restores focus to opener');
    hSheet.clearTimers();

    // N-04: shorthand decimals "100." and ".5" save cleanly on Add Expense
    const hDec = createHarness();
    hDec.clickAction('nav', { view: 'addExpense' });
    hDec.getEl('expAmount').value = '100.';
    hDec.getEl('expCategory').value = 'Groceries🛒';
    hDec.getEl('expenseForm').dispatchEvent({ type: 'submit' });
    assert(hDec.Store.getExpenses().length === 1 && hDec.Store.getExpenses()[0].amount === 100, 'N-04: trailing decimal "100." normalizes and saves as 100');
    hDec.clickAction('nav', { view: 'addExpense' });
    hDec.getEl('expAmount').value = '.5';
    hDec.getEl('expCategory').value = 'Groceries🛒';
    hDec.getEl('expenseForm').dispatchEvent({ type: 'submit' });
    assert(hDec.Store.getExpenses().length === 2 && hDec.Store.getExpenses()[1].amount === 0.5, 'N-04: leading decimal ".5" normalizes and saves as 0.5');
    hDec.clearTimers();

    // A-12 & A-20: CSS hit areas unclipped and zero dead CSS classes
    const css = fs.readFileSync(path.join(__dirname, '../css/style.css'), 'utf8');
    const appSrc = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');
    const idxHtml = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    assert(/\.amount-hero__top\s*\{[^}]*overflow:\s*visible;/.test(css), 'A-12: .amount-hero__top uses overflow: visible so ::after hit areas are not clipped');
    assert(/\.amount-hero__clear::after/.test(css) && /\.amount-eval-btn::after/.test(css), 'A-12: hero clear and eval buttons define expanded ::after hit areas');
    const combined = appSrc + '\n' + idxHtml;
    const classes = new Set();
    for (const m of css.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_-]*)/g)) {
      if (!/^\d/.test(m[1])) classes.add(m[1]);
    }
    const unused = Array.from(classes).filter(cls => {
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?![a-zA-Z0-9_-])`);
      return !re.test(combined);
    });
    assert(unused.length === 0, `A-20: zero unused CSS classes remain (found: ${unused.join(', ')})`);

    // A-15: Edit Expense caps normal record at today, keeps imported tomorrow valid
    const hEdit = createHarness();
    const tdy = hEdit.Store.todayISO();
    const tmr = hEdit.Store.tomorrowISO();
    const addRes = hEdit.Store.addExpense({ date: tdy, amount: 10, category: 'Groceries🛒', merchant: '', note: '' });
    hEdit.clickAction('nav', { view: 'expenseEdit', id: addRes.record.id });
    assert(hEdit.getEl('editDate').getAttribute('max') === tdy, 'A-15: Edit Expense caps normal record maxDate at today');
    const tmrEnv = createHarness({
      initialStorage: {
        expenseApp_categories_v1: JSON.stringify(['Groceries🛒']),
        expenseApp_expenses_v1: JSON.stringify([{ id: 'imp-tmr', date: tmr, amount: 20, category: 'Groceries🛒', merchant: '', note: '' }])
      }
    });
    tmrEnv.clickAction('nav', { view: 'expenseEdit', id: 'imp-tmr' });
    assert(tmrEnv.getEl('editDate').getAttribute('max') === tmr, 'A-15: Edit Expense keeps imported tomorrow record editable');
    hEdit.clearTimers();
    tmrEnv.clearTimers();

    // A-17: navigate() strips action and duplicate view from history.state
    const hNav = createHarness();
    hNav.clickAction('nav', { view: 'expensesList', month: '2026-12' });
    const topState = hNav.historyEntries[hNav.historyEntries.length - 1].stack.slice(-1)[0];
    assert(!('action' in topState) && topState.view === 'expensesList' && topState.month === '2026-12', 'A-17: navigate strips action key from history.state');
    hNav.clearTimers();

    // A-18: sandboxed frame throws SecurityError -> blocks interactive UI mount
    const hFrame = createHarness({
      windowTop: {
        set location(_) { throw new Error('SecurityError'); }
      },
      windowSelf: { location: 'http://localhost:8000/' }
    });
    assert(hFrame.appEl.textContent.includes('open Expense Tracker directly'), 'A-18: sandboxed iframe blocks interactive mount');
    hFrame.clearTimers();

    // A-01 / N-02: Force Update rejects captive-portal HTTP 200 HTML and keeps offline cache intact
    let deletedAny = false;
    let probedUrl = '';
    const hFu = createHarness({
      navigator: {
        onLine: true,
        serviceWorker: { async getRegistration() { return { async unregister() { deletedAny = true; } }; } }
      },
      caches: {
        async keys() { return ['expense-tracker-v48']; },
        async delete() { deletedAny = true; return true; }
      },
      fetch: async (url) => {
        probedUrl = url;
        return {
          ok: true,
          headers: { get: () => 'text/html' },
          async json() { throw new SyntaxError('Unexpected token <'); }
        };
      }
    });
    hFu.clickAction('forceUpdate');
    hFu.getEl('modalYes').click();
    await new Promise(r => setImmediate(r));
    assert(probedUrl.includes('manifest.json?probe='), 'N-02: Force Update probe includes query-bust ?probe=');
    assert(!deletedAny && hFu.toastEl.textContent.includes('Offline cache was kept intact'), 'N-02: Force Update rejects captive-portal HTTP 200 HTML and keeps cache');
    hFu.clearTimers();
  }

  console.log('\n-----------------------------------');
  console.log(`Router Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
  if (failedTests > 0) process.exit(1);
  console.log('All router assertions PASSED successfully.');
})();
