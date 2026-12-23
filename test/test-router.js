// Zero-dependency Router & UI behavior tests for js/app.js.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const storeCode = fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8');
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

  const document = {
    body: new FakeElement('body'),
    documentElement: new FakeElement('html'),
    activeElement: null,
    title: '',
    createElement(tag) {
      const el = new FakeElement(tag);
      el._doc = document;
      return el;
    },
    getElementById(id) {
      return elements.get(id) || null;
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
  const toastEl = reg('toast', 'div');
  const modalRoot = reg('modalRoot', 'div');
  const headerEl = new FakeElement('header');
  headerEl._doc = document;
  const themeMeta = new FakeElement('meta');
  themeMeta.setAttribute('content', '#0866CB');

  // Dynamic elements synced whenever appEl.innerHTML is rendered.
  let formButtons = [];
  const origInnerSetter = Object.getOwnPropertyDescriptor(FakeElement.prototype, 'innerHTML').set;
  const syncAppDom = () => {
    formButtons = [];
    // Clear previous screen-local IDs (keep shell IDs).
    const keep = new Set(['app', 'pageTitle', 'backBtn', 'searchBtn', 'homeBtn', 'toast', 'modalRoot']);
    for (const k of Array.from(elements.keys())) {
      if (!keep.has(k)) elements.delete(k);
    }
    const html = appEl._innerHTML;
    const idRe = /<(input|select|textarea|button|div|form|ul)\b[^>]*\bid="([^"]+)"[^>]*>/g;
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
      elements.set(id, el);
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
      elements.get('changeColorForm');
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
    navigator: { onLine: options.onLine !== false },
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
  vm.runInContext(appCode, context);

  const clickAction = (action, dataset = {}) => {
    const el = new FakeElement('button');
    el.dataset = { action, ...dataset };
    appEl.dispatchEvent({ type: 'click', target: { closest: () => el } });
  };
  appEl.listeners.click = appEl.listeners.click.map(orig => orig);

  return {
    Store,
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
    downloads,
    getEl: (id) => elements.get(id) || null,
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

console.log('\n-----------------------------------');
console.log(`Router Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
if (failedTests > 0) process.exit(1);
console.log('All router assertions PASSED successfully.');
