/* ============================================================
   app.js — router + screens + event wiring (vanilla JS, no deps)
   ============================================================ */

(function () {

Store.init();

// APP_VERSION is the user-facing release label; CACHE_NAME has an independent cache revision.
const APP_VERSION = 'v11.6';

const appEl = document.getElementById('app');
const titleEl = document.getElementById('pageTitle');
const headerEl = document.querySelector('.app-header');
const backBtn = document.getElementById('backBtn');
const searchBtn = document.getElementById('searchBtn');
const homeBtn = document.getElementById('homeBtn');
const toastEl = document.getElementById('toast');
const modalRoot = document.getElementById('modalRoot');

let toastTimer = null;
const TOAST_SUCCESS_MS = 2600;
const TOAST_ERROR_MS = 7000;

function hideToast() {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  toastTimer = null;
  toastEl.classList.remove('toast--visible');
}

if (toastEl) {
  toastEl.setAttribute('aria-live', 'polite');
  toastEl.addEventListener('click', hideToast);
}

function showToast(message, isError, durationMs) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.toggle('toast--error', !!isError);
  toastEl.classList.add('toast--visible');
  clearTimeout(toastTimer);
  const timeout = typeof durationMs === 'number' && durationMs > 0
    ? durationMs
    : (isError ? TOAST_ERROR_MS : TOAST_SUCCESS_MS);
  toastTimer = setTimeout(hideToast, timeout);
}
window.showToast = showToast;

function hexToRgb(hex) {
  if (typeof hex !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(hex)) return null;
  const c = hex.slice(1);
  return {
    r: parseInt(c.substring(0, 2), 16),
    g: parseInt(c.substring(2, 4), 16),
    b: parseInt(c.substring(4, 6), 16)
  };
}

let legacyAccentNoticeShown = false;

function applyAccentColor(hex, opts) {
  opts = opts || {};
  const isPreview = !!opts.preview;
  const defaultColor = Store.DEFAULT_ACCENT_COLOR || '#0866CB';
  let color = hex || Store.getAccentColor() || defaultColor;
  let rgb = hexToRgb(color);
  if (!rgb) {
    color = defaultColor;
    rgb = hexToRgb(color);
  }
  if (!isPreview && !Store.hasAccessibleAccentContrast(color)) {
    color = defaultColor;
    rgb = hexToRgb(color);
    if (!legacyAccentNoticeShown && !Store.getRecoveryState()) {
      legacyAccentNoticeShown = true;
      showToast('Your saved accent color has low contrast. Using the default blue until you pick a darker color in Change color.', false, TOAST_ERROR_MS);
    }
  }
  const darkRgb = {
    r: Math.max(0, Math.floor(rgb.r * 0.8)),
    g: Math.max(0, Math.floor(rgb.g * 0.8)),
    b: Math.max(0, Math.floor(rgb.b * 0.8))
  };
  const darkHex = '#' + [darkRgb.r, darkRgb.g, darkRgb.b].map(x => x.toString(16).padStart(2, '0')).join('');
  const softRgb = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.12)`;

  document.documentElement.style.setProperty('--accent', color);
  document.documentElement.style.setProperty('--accent-dark', darkHex);
  document.documentElement.style.setProperty('--accent-soft', softRgb);

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', color);
}

applyAccentColor();

/* ---------------- helpers ---------------- */

const thb = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function formatTHB(n) { return '\u0E3F' + thb.format(n); }

const dateDisplayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const monthDisplayFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH_RE = /^\d{4}-\d{2}$/;

function isValidIsoDateString(iso) {
  if (typeof iso !== 'string' || !ISO_DATE_RE.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const isLeap = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= daysInMonth[m - 1];
}

function isValidIsoMonthString(yyyyMm) {
  if (typeof yyyyMm !== 'string' || !ISO_MONTH_RE.test(yyyyMm)) return false;
  const m = Number(yyyyMm.split('-')[1]);
  return m >= 1 && m <= 12;
}

function lastDayOfMonthISO(yyyyMm) {
  if (!isValidIsoMonthString(yyyyMm)) return '';
  const [y, m] = yyyyMm.split('-').map(Number);
  const isLeap = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return `${yyyyMm}-${String(daysInMonth[m - 1]).padStart(2, '0')}`;
}

function formatDateDisplay(iso) {
  if (!isValidIsoDateString(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(y, m - 1, d);
  if (!Number.isFinite(date.getTime())) return '';
  return dateDisplayFmt.format(date);
}

function monthLabel(yyyyMm) {
  if (!isValidIsoMonthString(yyyyMm)) return '';
  const [y, m] = yyyyMm.split('-').map(Number);
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(y, m - 1, 1);
  if (!Number.isFinite(date.getTime())) return '';
  return monthDisplayFmt.format(date);
}

function renderFormErrorHtml() {
  return '<div id="formError" class="form-error" role="alert" tabindex="-1" hidden></div>';
}

function createSubmitGuard(containerEl) {
  let inFlight = false;
  let savedDisabled = [];
  const getButtons = () => containerEl ? Array.from(containerEl.querySelectorAll('button')) : [];
  return {
    isLocked() { return inFlight; },
    lock() {
      if (inFlight) return false;
      inFlight = true;
      savedDisabled = getButtons().map(btn => ({ btn, disabled: !!btn.disabled }));
      savedDisabled.forEach(({ btn }) => { btn.disabled = true; });
      return true;
    },
    unlock() {
      if (!inFlight) return;
      inFlight = false;
      savedDisabled.forEach(({ btn, disabled }) => {
        if (btn && btn.isConnected) btn.disabled = disabled;
      });
      savedDisabled = [];
    }
  };
}

let savedBackgroundState = null;
function setBackgroundInert(isInert) {
  const targets = [headerEl, appEl].filter(Boolean);
  if (isInert) {
    if (savedBackgroundState) return;
    savedBackgroundState = targets.map(el => ({
      el,
      inert: el.inert,
      ariaHidden: typeof el.getAttribute === 'function' ? el.getAttribute('aria-hidden') : null
    }));
    targets.forEach(el => {
      try { el.inert = true; } catch (error) { /* ignore */ }
      if (typeof el.setAttribute === 'function') el.setAttribute('aria-hidden', 'true');
    });
  } else {
    if (!savedBackgroundState) return;
    const prev = savedBackgroundState;
    savedBackgroundState = null;
    prev.forEach(({ el, inert, ariaHidden }) => {
      try { el.inert = inert; } catch (error) { /* ignore */ }
      if (ariaHidden === null) {
        if (typeof el.removeAttribute === 'function') el.removeAttribute('aria-hidden');
      } else {
        if (typeof el.setAttribute === 'function') el.setAttribute('aria-hidden', ariaHidden);
      }
    });
  }
}

let activeModalCleanup = null;

function closeActiveModal(cancelValue) {
  const cleanup = activeModalCleanup;
  if (!cleanup) return;
  activeModalCleanup = null;
  cleanup(cancelValue);
}

function showConfirm(message, opts) {
  opts = opts || {};
  return new Promise(resolve => {
    closeActiveModal(false);
    const previousFocus = document.activeElement;
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="modalBackdrop">
        <div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="modalMessage">
          <p class="modal-message" id="modalMessage">${escapeHtml(message)}</p>
          <div class="modal-actions">
            <button type="button" class="btn btn--ghost" id="modalNo" autofocus>${escapeHtml(opts.noLabel || 'Cancel')}</button>
            <button type="button" class="btn ${opts.danger ? 'btn--danger' : 'btn--primary'}" id="modalYes">${escapeHtml(opts.yesLabel || 'Yes')}</button>
          </div>
        </div>
      </div>`;
    setBackgroundInert(true);
    const noBtn = document.getElementById('modalNo');
    const yesBtn = document.getElementById('modalYes');
    const backdrop = document.getElementById('modalBackdrop');

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        cleanup(false);
      } else if (e.key === 'Tab') {
        const focusables = [noBtn, yesBtn].filter(Boolean);
        const idx = focusables.indexOf(document.activeElement);
        if (e.shiftKey) {
          if (idx <= 0) {
            e.preventDefault();
            focusables[focusables.length - 1].focus();
          }
        } else {
          if (idx === -1 || idx >= focusables.length - 1) {
            e.preventDefault();
            focusables[0].focus();
          }
        }
      }
    };

    const cleanup = (val) => {
      if (settled) return;
      settled = true;
      if (activeModalCleanup === cleanup) activeModalCleanup = null;
      window.removeEventListener('keydown', handleKeyDown);
      modalRoot.innerHTML = '';
      setBackgroundInert(false);
      if (previousFocus && previousFocus.isConnected && !previousFocus.disabled) previousFocus.focus();
      resolve(val);
    };
    let settled = false;
    activeModalCleanup = cleanup;

    window.addEventListener('keydown', handleKeyDown);
    yesBtn.addEventListener('click', () => cleanup(true));
    noBtn.addEventListener('click', () => cleanup(false));
    backdrop.addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') cleanup(false);
    });
    noBtn.focus();
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function downloadTextFile(filename, mime, content) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function showPrompt(title, placeholder) {
  return new Promise(resolve => {
    closeActiveModal(null);
    const previousFocus = document.activeElement;
    // Build modal using DOM APIs for synchronous focus (required for iOS keyboard)
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.id = 'modalBackdrop';

    const card = document.createElement('div');
    card.className = 'modal-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'modalMessage');

    const msg = document.createElement('p');
    msg.className = 'modal-message modal-message--prompt';
    msg.id = 'modalMessage';
    msg.textContent = title;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'modal-input';
    input.setAttribute('aria-labelledby', 'modalMessage');
    input.id = 'modalInput';
    input.maxLength = 100;
    input.placeholder = placeholder || '';
    input.autocomplete = 'off';

    const errorEl = document.createElement('div');
    errorEl.id = 'modalInputError';
    errorEl.className = 'form-error modal-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const noBtn = document.createElement('button');
    noBtn.type = 'button';
    noBtn.className = 'btn btn--ghost';
    noBtn.id = 'modalNo';
    noBtn.textContent = 'Cancel';

    const yesBtn = document.createElement('button');
    yesBtn.type = 'button';
    yesBtn.className = 'btn btn--primary';
    yesBtn.id = 'modalYes';
    yesBtn.textContent = 'Save';

    actions.appendChild(noBtn);
    actions.appendChild(yesBtn);
    card.appendChild(msg);
    card.appendChild(input);
    card.appendChild(errorEl);
    card.appendChild(actions);
    backdrop.appendChild(card);

    modalRoot.innerHTML = '';
    modalRoot.appendChild(backdrop);
    setBackgroundInert(true);

    // Synchronous focus — preserves iOS user-gesture chain for keyboard activation
    input.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        cleanup(null);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      } else if (e.key === 'Tab') {
        const focusables = [input, noBtn, yesBtn].filter(Boolean);
        const idx = focusables.indexOf(document.activeElement);
        if (e.shiftKey) {
          if (idx <= 0) {
            e.preventDefault();
            focusables[focusables.length - 1].focus();
          }
        } else {
          if (idx === -1 || idx >= focusables.length - 1) {
            e.preventDefault();
            focusables[0].focus();
          }
        }
      }
    };

    const submit = () => {
      const val = input.value.trim();
      if (!val) {
        errorEl.textContent = 'Please enter a name.';
        errorEl.hidden = false;
        return;
      }
      cleanup(val);
    };

    const cleanup = (val) => {
      if (settled) return;
      settled = true;
      if (activeModalCleanup === cleanup) activeModalCleanup = null;
      window.removeEventListener('keydown', handleKeyDown);
      modalRoot.innerHTML = '';
      setBackgroundInert(false);
      if (previousFocus && previousFocus.isConnected && !previousFocus.disabled) previousFocus.focus();
      resolve(val);
    };
    let settled = false;
    activeModalCleanup = cleanup;

    window.addEventListener('keydown', handleKeyDown);
    yesBtn.addEventListener('click', submit);
    noBtn.addEventListener('click', () => cleanup(null));
    backdrop.addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') cleanup(null);
    });
    setTimeout(() => {
      if (!input.isConnected) return;
      input.focus();
      input.select();
    }, 50);
  });
}

function categoryOptionsHtml(selected, includeExtra) {
  let cats = Store.getSelectableCategories();
  if (includeExtra && !cats.includes(includeExtra) && includeExtra !== '') {
    cats = [includeExtra, ...cats].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }
  const opts = ['<option value="" disabled' + (selected ? '' : ' selected') + '>-- Select Category --</option>'];
  cats.forEach(c => {
    opts.push(`<option value="${escapeHtml(c)}" ${c === selected ? 'selected' : ''}>${escapeHtml(c)}</option>`);
  });
  return opts.join('');
}

function merchantOptionsHtml(selected, includeExtra) {
  let merchants = Store.getMerchants();
  if (includeExtra && !merchants.includes(includeExtra) && includeExtra !== '') {
    merchants = [includeExtra, ...merchants].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }
  const opts = [
    `<option value="" ${!selected ? 'selected' : ''}>-- Optional --</option>`
  ];
  merchants.forEach(m => {
    opts.push(`<option value="${escapeHtml(m)}" ${m === selected ? 'selected' : ''}>${escapeHtml(m)}</option>`);
  });
  return opts.join('');
}

function renderSummaryTable(rows, total, showMerchants = true, periodStart = '', periodEnd = '') {
  if (rows.length === 0) {
    return `<div class="empty-state">No expenses in this period.</div>`;
  }
  const body = rows.map(r => {
    const catContent = (periodStart && periodEnd)
      ? `<button type="button" class="summary-table__link" data-action="nav" data-view="filteredExpenses" data-start="${escapeHtml(periodStart)}" data-end="${escapeHtml(periodEnd)}" data-category="${escapeHtml(r.category)}">${escapeHtml(r.category)}</button>`
      : escapeHtml(r.category);

    const catRow = `
    <tr class="summary-table__cat-row">
      <td>${catContent}</td>
      <td class="num">${formatTHB(r.total)}</td>
    </tr>`;

    const merchantRows = r.merchants.map(m => {
      const merchantContent = (periodStart && periodEnd)
        ? `<button type="button" class="summary-table__link" data-action="nav" data-view="filteredExpenses" data-start="${escapeHtml(periodStart)}" data-end="${escapeHtml(periodEnd)}" data-category="${escapeHtml(r.category)}" data-merchant="${escapeHtml(m.merchant)}">&nbsp;&nbsp;&nbsp;${escapeHtml(m.merchant)}</button>`
        : `&nbsp;&nbsp;&nbsp;${escapeHtml(m.merchant)}`;

      return `
    <tr class="summary-table__merchant-row">
      <td class="summary-table__merchant-name ${m.merchant === Store.NO_MERCHANT_LABEL ? 'summary-table__merchant-name--empty' : ''}">${merchantContent}</td>
      <td class="num summary-table__merchant-num">${formatTHB(m.total)}&nbsp;&nbsp;&nbsp;</td>
    </tr>`;
    }).join('');

    return catRow + merchantRows;
  }).join('');
  const hideClass = !showMerchants ? ' hide-merchants' : '';
  return `
    <div class="summary-grand-total" role="group" aria-label="Grand Total">
      <span class="summary-grand-total__label">Grand Total</span>
      <span class="summary-grand-total__value">${formatTHB(total)}</span>
    </div>
    <table class="summary-table${hideClass}">
      <thead><tr><th>Category</th><th class="num">Total</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><th>Grand Total</th><th class="num">${formatTHB(total)}</th></tr></tfoot>
    </table>`;
}

/* ---------------- router ---------------- */

const HISTORY_STATE_KEY = 'expenseTrackerRouter';
const ROUTER_SESSION_ID = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
  ? crypto.randomUUID()
  : (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
const state = { stack: [{ view: 'home' }] };
let routerEntryIndex = 0;
let minVerifiedEntryIndex = 0;
let focusOnRender = false;
let pendingSearchHistoryFlush = null;
let pendingSearchHistoryCancel = null;
let asyncActionInFlight = false;
let forceUpdateInFlight = false;

function flushPendingSearchHistory() {
  if (typeof pendingSearchHistoryFlush === 'function') {
    const fn = pendingSearchHistoryFlush;
    pendingSearchHistoryFlush = null;
    pendingSearchHistoryCancel = null;
    fn();
  }
}

function cancelPendingSearchHistory() {
  if (typeof pendingSearchHistoryCancel === 'function') {
    pendingSearchHistoryCancel();
  }
  pendingSearchHistoryFlush = null;
  pendingSearchHistoryCancel = null;
}

function topScreen() { return state.stack[state.stack.length - 1]; }

function sanitizeScreenState(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.view !== 'string') return null;
  const view = raw.view;
  if (!Screens || !Object.prototype.hasOwnProperty.call(Screens, view) || typeof Screens[view] !== 'function') {
    return null;
  }
  if (view === 'expensesList') {
    const screen = { view };
    if (isValidIsoMonthString(raw.month)) screen.month = raw.month;
    return screen;
  }
  if (view === 'searchExpenses') {
    const screen = { view };
    if (isValidIsoMonthString(raw.startMonth)) screen.startMonth = raw.startMonth;
    if (isValidIsoMonthString(raw.endMonth)) screen.endMonth = raw.endMonth;
    if (typeof raw.query === 'string') screen.query = raw.query.slice(0, 100);
    return screen;
  }
  if (view === 'expenseEdit') {
    if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
    return { view, id: raw.id };
  }
  if (view === 'categoryRenameForm' || view === 'merchantRenameForm') {
    if (typeof raw.oldname !== 'string' || !raw.oldname.trim()) return null;
    return { view, oldname: raw.oldname };
  }
  if (view === 'periodChoice' || view === 'rangePicker') {
    return { view, mode: raw.mode === 'csv' ? 'csv' : 'display' };
  }
  if (view === 'summaryResult') {
    if (!isValidIsoDateString(raw.start) || !isValidIsoDateString(raw.end)) return null;
    return { view, start: raw.start, end: raw.end };
  }
  if (view === 'filteredExpenses') {
    if (!isValidIsoDateString(raw.start) || !isValidIsoDateString(raw.end)) return null;
    const screen = { view, start: raw.start, end: raw.end };
    if (typeof raw.category === 'string') screen.category = raw.category;
    if (typeof raw.merchant === 'string') screen.merchant = raw.merchant;
    return screen;
  }
  if (view === 'csvTypeChoice' || view === 'csvBothDownload') {
    if (!isValidIsoDateString(raw.start) || !isValidIsoDateString(raw.end)) return null;
    const screen = { view, start: raw.start, end: raw.end };
    if (typeof raw.returnTo === 'string' && Object.prototype.hasOwnProperty.call(Screens, raw.returnTo)) {
      screen.returnTo = raw.returnTo;
    }
    return screen;
  }
  return { view };
}

function sanitizeStack(rawStack) {
  if (!Array.isArray(rawStack)) return [{ view: 'home' }];
  const clean = [];
  for (const item of rawStack) {
    const sanitized = sanitizeScreenState(item);
    if (sanitized) clean.push(sanitized);
  }
  return clean.length ? clean : [{ view: 'home' }];
}

function syncBrowserHistory(replace) {
  if (!window.history || typeof window.history.pushState !== 'function') return;
  try {
    if (!replace) routerEntryIndex += 1;
    const payload = {
      [HISTORY_STATE_KEY]: true,
      sessionId: ROUTER_SESSION_ID,
      entryIndex: routerEntryIndex,
      stack: state.stack.map(screen => ({ ...screen }))
    };
    if (replace) window.history.replaceState(payload, '', window.location.href);
    else window.history.pushState(payload, '', window.location.href);
  } catch (error) {
    console.warn('Browser history synchronization unavailable:', error);
  }
}

function canUseHistoryGo(stepsBack) {
  const historyState = window.history && window.history.state;
  return Boolean(
    historyState &&
    historyState[HISTORY_STATE_KEY] === true &&
    historyState.sessionId === ROUTER_SESSION_ID &&
    typeof historyState.entryIndex === 'number' &&
    historyState.entryIndex === routerEntryIndex &&
    JSON.stringify(historyState.stack) === JSON.stringify(state.stack) &&
    stepsBack > 0 &&
    stepsBack <= (routerEntryIndex - minVerifiedEntryIndex)
  );
}

function bootstrapRouterHistory() {
  if (!(window.history && typeof window.history.replaceState === 'function')) return;
  const existing = window.history.state;
  if (existing && existing[HISTORY_STATE_KEY] === true && Array.isArray(existing.stack) && existing.stack.length) {
    state.stack = sanitizeStack(existing.stack);
    // Treat restored/duplicated-tab history entries prior to this load as unverified.
    routerEntryIndex = 0;
    minVerifiedEntryIndex = 0;
    syncBrowserHistory(true);
  } else {
    syncBrowserHistory(true);
  }
  window.addEventListener('popstate', event => {
    cancelPendingSearchHistory();
    const next = event.state;
    if (next && next[HISTORY_STATE_KEY] === true && Array.isArray(next.stack)) {
      state.stack = sanitizeStack(next.stack);
      if (next.sessionId === ROUTER_SESSION_ID && typeof next.entryIndex === 'number' && Number.isInteger(next.entryIndex)) {
        routerEntryIndex = next.entryIndex;
        if (routerEntryIndex < minVerifiedEntryIndex) minVerifiedEntryIndex = routerEntryIndex;
      } else {
        routerEntryIndex += 1;
        minVerifiedEntryIndex = routerEntryIndex;
      }
    } else {
      state.stack = [{ view: 'home' }];
      minVerifiedEntryIndex = routerEntryIndex;
    }
    focusOnRender = true;
    render();
  });
}

function navigate(view, params) {
  flushPendingSearchHistory();
  state.stack.push(Object.assign({ view }, params));
  syncBrowserHistory(false);
  focusOnRender = true;
  render();
}
function goBack() {
  flushPendingSearchHistory();
  if (state.stack.length <= 1) return;
  focusOnRender = true;
  if (canUseHistoryGo(1)) {
    window.history.back();
    return;
  }
  state.stack.pop();
  syncBrowserHistory(true);
  render();
}
function goHome() {
  popToView('home');
}
function replaceTop(view, params) {
  flushPendingSearchHistory();
  state.stack[state.stack.length - 1] = Object.assign({ view }, params);
  syncBrowserHistory(true);
  focusOnRender = true;
  render();
}

function popToView(view) {
  flushPendingSearchHistory();
  const foundIdx = state.stack.map(screen => screen.view).lastIndexOf(view);
  if (foundIdx === -1) {
    navigate(view);
    return;
  }
  const targetStack = state.stack.slice(0, foundIdx + 1);
  const stepsBack = state.stack.length - targetStack.length;
  focusOnRender = true;
  if (canUseHistoryGo(stepsBack)) {
    window.history.go(-stepsBack);
    return;
  }
  state.stack = targetStack;
  syncBrowserHistory(true);
  render();
}

/* ---------------- screens ---------------- */

const Screens = {

  home(p) {
    const today = Store.todayISO();
    const month = Store.currentMonthISO();
    const todayTotal = Store.grandTotal(Store.getExpensesForDate(today));
    const monthTotal = Store.grandTotal(Store.getExpensesForMonth(month));
    return {
      title: 'Expenses',
      back: false,
      html: `
        <div class="home-version-bar">
          <button type="button" class="home-version" data-action="forceUpdate" title="Tap to force update" aria-label="Force app update, version ${APP_VERSION}">${APP_VERSION}</button>
        </div>
        <button type="button" class="month-glance" data-action="nav" data-view="expensesList" data-month="${escapeHtml(month)}" aria-label="View expenses for ${monthLabel(month)}">
          <span class="month-glance__row">
            <span class="month-glance__label">This month - ${monthLabel(month)}</span>
            <span class="month-glance__value">${formatTHB(monthTotal)}</span>
          </span>
          <span class="month-glance__divider"></span>
          <span class="month-glance__row">
            <span class="month-glance__label">Today</span>
            <span class="month-glance__value">${formatTHB(todayTotal)}</span>
          </span>
        </button>
        <nav class="menu-list">
          <button class="menu-item" data-action="nav" data-view="addExpense">
            <span>Add Expense</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="expensesList" data-month="${escapeHtml(month)}">
            <span>View / Edit Expenses</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="summaryMenu">
            <span>Summary</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="categoriesMenu">
            <span>Edit Category / Merchant</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="changeColor">
            <span>Change color</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="backup">
            <span>Backup & Restore</span><span class="chev">&#8250;</span>
          </button>
        </nav>`
    };
  },

  addExpense(p) {
    const today = Store.todayISO();
    return {
      title: 'Add Expense',
      back: true,
      html: `
        <form class="form" id="expenseForm">
          ${renderFormErrorHtml()}
          <label class="field">
            <span class="field__label">Date</span>
            <input type="date" id="expDate" value="${escapeHtml(today)}" max="${escapeHtml(today)}" required>
          </label>
          <label class="field">
            <span class="field__label">Expense (THB)</span>
            <input type="number" id="expAmount" inputmode="decimal" step="0.01" min="0.01" placeholder="0.00" required autofocus>
          </label>
          <label class="field">
            <span class="field__label">Category</span>
            <select id="expCategory" required>${categoryOptionsHtml('')}</select>
          </label>
          <label class="field">
            <span class="field__label">Merchant (optional)</span>
            <div class="field__row">
              <select id="expMerchant">${merchantOptionsHtml('', '')}</select>
              <button type="button" class="btn btn--outline merchant-add-btn" data-action="addMerchantInline" data-target="expMerchant" aria-label="Add new merchant">+</button>
            </div>
          </label>
          <label class="field">
            <span class="field__label">Note (optional)</span>
            <textarea id="expNote" rows="2" maxlength="500" placeholder="Add a note&hellip;"></textarea>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn--ghost" data-action="goBack">Cancel</button>
            <button type="submit" class="btn btn--primary">Save</button>
          </div>
        </form>`,
      afterRender() {
        const amtInput = document.getElementById('expAmount');
        if (amtInput) {
          amtInput.focus();
          amtInput.select();
        }
        const form = document.getElementById('expenseForm');
        const guard = createSubmitGuard(form);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!guard.lock()) return;
          const date = document.getElementById('expDate').value;
          const amount = document.getElementById('expAmount').value;
          const category = document.getElementById('expCategory').value;
          const merchant = document.getElementById('expMerchant').value;
          const note = document.getElementById('expNote').value;
          const res = Store.addExpense({ date, amount, category, merchant, note });
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          showToast(res.warning || 'Expense saved.', !!res.warning);
          goHome();
        });
      }
    };
  },

  categoriesMenu() {
    return {
      title: 'Edit Category / Merchant',
      back: true,
      html: `
        <section class="backup-section">
          <h2 class="section-title">Category</h2>
          <nav class="menu-list">
            <button class="menu-item" data-action="nav" data-view="categoryAdd">
              <span>Add Category</span><span class="chev">&#8250;</span>
            </button>
            <button class="menu-item" data-action="nav" data-view="categoryRenameList">
              <span>Rename Category</span><span class="chev">&#8250;</span>
            </button>
            <button class="menu-item" data-action="nav" data-view="categoryDeleteList">
              <span>Delete Category</span><span class="chev">&#8250;</span>
            </button>
          </nav>
        </section>
        <section class="backup-section">
          <h2 class="section-title">Merchant</h2>
          <nav class="menu-list">
            <button class="menu-item" data-action="nav" data-view="merchantAdd">
              <span>Add Merchant</span><span class="chev">&#8250;</span>
            </button>
            <button class="menu-item" data-action="nav" data-view="merchantRenameList">
              <span>Rename Merchant</span><span class="chev">&#8250;</span>
            </button>
            <button class="menu-item" data-action="nav" data-view="merchantDeleteList">
              <span>Delete Merchant</span><span class="chev">&#8250;</span>
            </button>
          </nav>
        </section>`
    };
  },

  categoryAdd() {
    return {
      title: 'Add Category',
      back: true,
      html: `
        <form class="form" id="catAddForm">
          ${renderFormErrorHtml()}
          <label class="field">
            <span class="field__label">Category Name</span>
            <input type="text" id="catName" maxlength="100" placeholder="e.g. Pets" required autofocus>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn--ghost" data-action="goBack">Cancel</button>
            <button type="submit" class="btn btn--primary">Save</button>
          </div>
        </form>`,
      afterRender() {
        const form = document.getElementById('catAddForm');
        const guard = createSubmitGuard(form);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!guard.lock()) return;
          const name = document.getElementById('catName').value;
          const res = Store.addCategory(name);
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          showToast('Category added.');
          popToView('categoriesMenu');
        });
      }
    };
  },

  categoryRenameList() {
    const cats = Store.getCategories();
    return {
      title: 'Rename Category',
      back: true,
      html: cats.length ? `
        <nav class="menu-list">
          ${cats.map(c => `
            <button class="menu-item" data-action="nav" data-view="categoryRenameForm" data-oldname="${escapeHtml(c)}">
              <span>${escapeHtml(c)}</span><span class="chev">&#8250;</span>
            </button>`).join('')}
        </nav>` : `<div class="empty-state">No categories yet.</div>`
    };
  },

  categoryRenameForm(p) {
    return {
      title: 'Rename Category',
      back: true,
      html: `
        <form class="form" id="catRenameForm">
          ${renderFormErrorHtml()}
          <label class="field">
            <span class="field__label">New name for "${escapeHtml(p.oldname)}"</span>
            <input type="text" id="catNewName" maxlength="100" value="${escapeHtml(p.oldname)}" required autofocus>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn--ghost" data-action="goBack">Cancel</button>
            <button type="submit" class="btn btn--primary">Save</button>
          </div>
        </form>`,
      afterRender() {
        const form = document.getElementById('catRenameForm');
        const guard = createSubmitGuard(form);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (guard.isLocked()) return;
          const rawNewName = document.getElementById('catNewName').value;
          const newName = (rawNewName || '').trim();
          if (!newName) { showFormError('Please enter a new name.'); return; }
          if (newName.length > 100) { showFormError('Category names must be 100 characters or fewer.'); return; }
          if (newName === p.oldname) { showFormError('New name must be different from current name.'); return; }
          const otherCategories = Store.getCategories().filter(c => c !== p.oldname);
          if (Store.categoryExists(newName, otherCategories)) {
            showFormError(`Category "${newName}" is reserved or already exists. Please choose a different name.`);
            return;
          }
          if (!guard.lock()) return;
          const confirmed = await showConfirm(`Rename "${p.oldname}" to "${newName}"? This updates all past expenses.`);
          if (!confirmed) { guard.unlock(); return; }
          const res = Store.renameCategory(p.oldname, newName);
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          showToast('Category renamed.');
          popToView('categoriesMenu');
        });
      }
    };
  },

  categoryDeleteList() {
    const cats = Store.getCategories();
    return {
      title: 'Delete Category',
      back: true,
      html: cats.length ? `
        <nav class="menu-list">
          ${cats.map(c => c === Store.RESERVED_CATEGORY ? `
            <div class="menu-item menu-item--disabled" aria-disabled="true">
              <span>${escapeHtml(c)}</span>
            </div>` : `
            <button class="menu-item menu-item--danger" data-action="deleteCategory" data-name="${escapeHtml(c)}">
              <span>${escapeHtml(c)}</span><span class="chev">&#8250;</span>
            </button>`).join('')}
        </nav>` : `<div class="empty-state">No categories yet.</div>`
    };
  },

  merchantAdd() {
    return {
      title: 'Add Merchant',
      back: true,
      html: `
        <form class="form" id="merchAddForm">
          ${renderFormErrorHtml()}
          <label class="field">
            <span class="field__label">Merchant Name</span>
            <input type="text" id="merchName" maxlength="100" placeholder="e.g. Central" required autofocus>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn--ghost" data-action="goBack">Cancel</button>
            <button type="submit" class="btn btn--primary">Save</button>
          </div>
        </form>`,
      afterRender() {
        const form = document.getElementById('merchAddForm');
        const guard = createSubmitGuard(form);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!guard.lock()) return;
          const name = document.getElementById('merchName').value;
          const res = Store.addMerchant(name);
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          showToast('Merchant added.');
          popToView('categoriesMenu');
        });
      }
    };
  },

  merchantRenameList() {
    const merchants = Store.getMerchants();
    return {
      title: 'Rename Merchant',
      back: true,
      html: merchants.length ? `
        <nav class="menu-list">
          ${merchants.map(m => `
            <button class="menu-item" data-action="nav" data-view="merchantRenameForm" data-oldname="${escapeHtml(m)}">
              <span>${escapeHtml(m)}</span><span class="chev">&#8250;</span>
            </button>`).join('')}
        </nav>` : `<div class="empty-state">No merchants yet.</div>`
    };
  },

  merchantRenameForm(p) {
    return {
      title: 'Rename Merchant',
      back: true,
      html: `
        <form class="form" id="merchRenameForm">
          ${renderFormErrorHtml()}
          <label class="field">
            <span class="field__label">New name for "${escapeHtml(p.oldname)}"</span>
            <input type="text" id="merchNewName" maxlength="100" value="${escapeHtml(p.oldname)}" required autofocus>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn--ghost" data-action="goBack">Cancel</button>
            <button type="submit" class="btn btn--primary">Save</button>
          </div>
        </form>`,
      afterRender() {
        const form = document.getElementById('merchRenameForm');
        const guard = createSubmitGuard(form);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (guard.isLocked()) return;
          const rawNewName = document.getElementById('merchNewName').value;
          const newName = (rawNewName || '').trim();
          if (!newName) { showFormError('Please enter a new name.'); return; }
          if (newName.length > 100) { showFormError('Merchant names must be 100 characters or fewer.'); return; }
          if (newName === p.oldname) { showFormError('New name must be different from current name.'); return; }
          const otherMerchants = Store.getMerchants().filter(m => m !== p.oldname);
          if (Store.merchantExists(newName, otherMerchants)) {
            showFormError(`Merchant "${newName}" already exists. Please choose a different name.`);
            return;
          }
          if (!guard.lock()) return;
          const confirmed = await showConfirm(`Rename "${p.oldname}" to "${newName}"? This updates all past expenses.`);
          if (!confirmed) { guard.unlock(); return; }
          const res = Store.renameMerchant(p.oldname, newName);
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          showToast('Merchant renamed.');
          popToView('categoriesMenu');
        });
      }
    };
  },

  merchantDeleteList() {
    const merchants = Store.getMerchants();
    return {
      title: 'Delete Merchant',
      back: true,
      html: merchants.length ? `
        <nav class="menu-list">
          ${merchants.map(m => `
            <button class="menu-item menu-item--danger" data-action="deleteMerchant" data-name="${escapeHtml(m)}">
              <span>${escapeHtml(m)}</span><span class="chev">&#8250;</span>
            </button>`).join('')}
        </nav>` : `<div class="empty-state">No merchants yet.</div>`
    };
  },

  expensesList(p) {
    const month = p.month || Store.currentMonthISO();
    const items = Store.getExpensesForMonth(month);
    const today = Store.todayISO();
    const todayTotal = Store.grandTotal(Store.getExpensesForDate(today));
    return {
      title: 'View / Edit Expenses',
      back: true,
      html: `
        <div class="toolbar">
          <input type="month" id="monthPicker" value="${escapeHtml(month)}">
        </div>
        <div class="today-summary-bar">
          <span class="today-summary-bar__label">Today's Expenses</span>
          <span class="today-summary-bar__value">${formatTHB(todayTotal)}</span>
        </div>
        ${items.length === 0 ? `<div class="empty-state">No expenses in ${monthLabel(month)}.</div>` : `
        <ul class="expense-list">
          ${items.map(e => `
            <li><button type="button" class="expense-row ${e.date === today ? 'expense-row--today' : ''}" data-action="nav" data-view="expenseEdit" data-id="${escapeHtml(e.id)}">
              <span class="expense-row__main">
                <span class="expense-row__cat">${escapeHtml(e.category)}${e.merchant ? ` <span class="expense-row__merchant">&middot; ${escapeHtml(e.merchant)}</span>` : ''}</span>
                <span class="expense-row__date">${formatDateDisplay(e.date)}</span>
                ${e.note ? `<span class="expense-row__note">${escapeHtml(e.note)}</span>` : ''}
              </span>
              <span class="expense-row__amt">${formatTHB(e.amount)}</span>
            </button></li>`).join('')}
        </ul>`}`,
      afterRender() {
        document.getElementById('monthPicker').addEventListener('change', (e) => {
          replaceTop('expensesList', { month: e.target.value });
        });
      }
    };
  },

  searchExpenses(p) {
    const curr = Store.currentMonthISO();
    const [y, m] = curr.split('-').map(Number);
    const startDate = new Date(y, m - 1 - 5, 1);
    const defaultStart = `${startDate.getFullYear()}-${String(startDate.getMonth() + 1).padStart(2, '0')}`;

    const startMonth = p.startMonth || defaultStart;
    const endMonth = p.endMonth || curr;
    const query = p.query || '';

    return {
      title: 'Search Expenses',
      back: true,
      html: `
        <div class="search-panel">
          <div class="search-range">
            <label class="field">
              <span class="field__label">From Month</span>
              <input type="month" id="searchStartMonth" value="${escapeHtml(startMonth)}">
            </label>
            <label class="field">
              <span class="field__label">To Month</span>
              <input type="month" id="searchEndMonth" value="${escapeHtml(endMonth)}">
            </label>
          </div>
          <label class="field">
            <span class="field__label">Search Text</span>
            <input type="text" id="searchInput" maxlength="100" value="${escapeHtml(query)}" placeholder="Category, merchant, note, amount&hellip;" autofocus autocomplete="off">
          </label>
        </div>
        <div id="searchStatus" class="sr-only" role="status" aria-live="polite"></div>
        <div id="searchResultsContainer"></div>`,
      afterRender() {
        const startInput = document.getElementById('searchStartMonth');
        const endInput = document.getElementById('searchEndMonth');
        const qInput = document.getElementById('searchInput');
        const resultsContainer = document.getElementById('searchResultsContainer');

        if (qInput) {
          qInput.focus();
          qInput.select();
          setTimeout(() => {
            if (qInput.isConnected && document.activeElement !== qInput) {
              qInput.focus();
              qInput.select();
            }
          }, 50);
        }

        const SEARCH_PAGE_SIZE = 200;
        const allExpensesSnapshot = Store.getExpenses();
        let searchDisplayLimit = SEARCH_PAGE_SIZE;
        let historyDebounceTimer = null;

        const commitHistoryNow = () => {
          if (historyDebounceTimer !== null) {
            clearTimeout(historyDebounceTimer);
            historyDebounceTimer = null;
          }
          if (topScreen().view !== 'searchExpenses') return;
          syncBrowserHistory(true);
        };

        const cancelHistoryTimer = () => {
          if (historyDebounceTimer !== null) {
            clearTimeout(historyDebounceTimer);
            historyDebounceTimer = null;
          }
        };

        const scheduleHistorySync = () => {
          cancelHistoryTimer();
          pendingSearchHistoryFlush = commitHistoryNow;
          pendingSearchHistoryCancel = cancelHistoryTimer;
          historyDebounceTimer = setTimeout(() => {
            historyDebounceTimer = null;
            if (pendingSearchHistoryFlush === commitHistoryNow) {
              pendingSearchHistoryFlush = null;
              pendingSearchHistoryCancel = null;
            }
            if (topScreen().view !== 'searchExpenses') return;
            syncBrowserHistory(true);
          }, 300);
        };

        function renderResults(opts) {
          opts = opts || {};
          const sm = startInput.value;
          const em = endInput.value;
          const q = qInput.value;
          if (opts.resetLimit) searchDisplayLimit = SEARCH_PAGE_SIZE;
          topScreen().startMonth = sm;
          topScreen().endMonth = em;
          topScreen().query = q;
          if (opts.syncNow) {
            commitHistoryNow();
          } else if (opts.debounceHistory) {
            scheduleHistorySync();
          }
          const statusEl = document.getElementById('searchStatus');
          const setStatus = (message) => {
            if (statusEl) statusEl.textContent = message;
          };

          if (!q.trim()) {
            resultsContainer.innerHTML = `<div class="empty-state">Enter text to search expenses.</div>`;
            setStatus('Enter text to search expenses.');
            return;
          }

          if (sm && em && sm > em) {
            resultsContainer.innerHTML = `<div class="form-error">"From Month" must be before or equal to "To Month".</div>`;
            setStatus('"From Month" must be before or equal to "To Month".');
            return;
          }

          const results = Store.searchExpenses(sm, em, q, allExpensesSnapshot);
          if (results.length === 0) {
            resultsContainer.innerHTML = `<div class="empty-state">No matching expenses found.</div>`;
            setStatus('No matching expenses found.');
            return;
          }

          const visible = results.slice(0, searchDisplayLimit);
          const remaining = results.length - visible.length;
          const infoText = remaining > 0
            ? `Showing ${visible.length} of ${results.length} item${results.length === 1 ? '' : 's'}`
            : `Found ${results.length} item${results.length === 1 ? '' : 's'}`;

          resultsContainer.innerHTML = `
            <div class="search-results-info">${infoText}</div>
            <ul class="expense-list">
              ${visible.map(e => `
                <li><button type="button" class="expense-row" data-action="nav" data-view="expenseEdit" data-id="${escapeHtml(e.id)}">
                  <span class="expense-row__main">
                    <span class="expense-row__cat">${escapeHtml(e.category)}${e.merchant ? ` <span class="expense-row__merchant">&middot; ${escapeHtml(e.merchant)}</span>` : ''}</span>
                    <span class="expense-row__date">${formatDateDisplay(e.date)}</span>
                    ${e.note ? `<span class="expense-row__note">${escapeHtml(e.note)}</span>` : ''}
                  </span>
                  <span class="expense-row__amt">${formatTHB(e.amount)}</span>
                </button></li>`).join('')}
            </ul>
            ${remaining > 0 ? `<div class="form-actions"><button type="button" class="btn btn--ghost" id="searchShowMore">Show more (${remaining} remaining)</button></div>` : ''}`;
          const showMoreBtn = document.getElementById('searchShowMore');
          if (showMoreBtn) {
            showMoreBtn.addEventListener('click', () => {
              searchDisplayLimit += SEARCH_PAGE_SIZE;
              renderResults({ syncNow: false });
            });
          }
          setStatus(`Found ${results.length} item${results.length === 1 ? '' : 's'}.`);
        }

        startInput.addEventListener('change', () => renderResults({ resetLimit: true, syncNow: true }));
        endInput.addEventListener('change', () => renderResults({ resetLimit: true, syncNow: true }));
        qInput.addEventListener('input', () => renderResults({ resetLimit: true, debounceHistory: true }));
        qInput.addEventListener('blur', commitHistoryNow);

        renderResults({ syncNow: false });
      }
    };
  },

  expenseEdit(p) {
    const record = Store.getExpenses().find(e => e.id === p.id);
    if (!record) {
      return { title: 'Edit Expense', back: true, html: `<div class="empty-state">This expense no longer exists.</div>` };
    }
    const selectableCategories = Store.getSelectableCategories();
    const isOrphan = record.category === Store.RESERVED_CATEGORY || !selectableCategories.includes(record.category);
    const tomorrow = Store.tomorrowISO();
    const maxDate = record.date > tomorrow ? record.date : tomorrow;
    return {
      title: 'Edit Expense',
      back: true,
      html: `
        <form class="form" id="expenseEditForm">
          ${renderFormErrorHtml()}
          ${isOrphan ? `<div class="section-hint" role="note">The category "${escapeHtml(record.category)}" is no longer active. Choose an active category before saving changes.</div>` : ''}
          <label class="field">
            <span class="field__label">Date</span>
            <input type="date" id="editDate" value="${escapeHtml(record.date)}" max="${escapeHtml(maxDate)}" required>
          </label>
          <label class="field">
            <span class="field__label">Expense (THB)</span>
            <input type="number" id="editAmount" inputmode="decimal" step="0.01" min="0.01" value="${escapeHtml(record.amount)}" required>
          </label>
          <label class="field">
            <span class="field__label">Category</span>
            <select id="editCategory" required>${categoryOptionsHtml(isOrphan ? '' : record.category, '')}</select>
          </label>
          <label class="field">
            <span class="field__label">Merchant (optional)</span>
            <div class="field__row">
              <select id="editMerchant">${merchantOptionsHtml(record.merchant || '', record.merchant || '')}</select>
              <button type="button" class="btn btn--outline merchant-add-btn" data-action="addMerchantInline" data-target="editMerchant" aria-label="Add new merchant">+</button>
            </div>
          </label>
          <label class="field">
            <span class="field__label">Note (optional)</span>
            <textarea id="editNote" rows="2" maxlength="500" placeholder="Add a note&hellip;">${escapeHtml(record.note || '')}</textarea>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn--danger" id="deleteExpBtn">Delete</button>
            <button type="button" class="btn btn--ghost" id="cancelExpBtn">Cancel</button>
            <button type="submit" class="btn btn--primary" id="editSaveBtn" ${isOrphan ? 'disabled' : ''}>Save</button>
          </div>
        </form>`,
      afterRender() {
        const form = document.getElementById('expenseEditForm');
        const guard = createSubmitGuard(form);
        const catSelect = document.getElementById('editCategory');
        const saveBtn = document.getElementById('editSaveBtn');
        if (isOrphan && catSelect && saveBtn) {
          const syncSaveState = () => {
            saveBtn.disabled = !catSelect.value;
          };
          catSelect.addEventListener('change', syncSaveState);
          syncSaveState();
        }
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!guard.lock()) return;
          const date = document.getElementById('editDate').value;
          const amount = document.getElementById('editAmount').value;
          const category = document.getElementById('editCategory').value;
          const merchant = document.getElementById('editMerchant').value;
          const note = document.getElementById('editNote').value;
          const res = Store.updateExpense(record.id, { date, amount, category, merchant, note });
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          showToast(res.warning || 'Expense updated.', !!res.warning);
          goBack();
        });
        document.getElementById('cancelExpBtn').addEventListener('click', () => {
          if (guard.isLocked()) return;
          goBack();
        });
        document.getElementById('deleteExpBtn').addEventListener('click', async () => {
          if (!guard.lock()) return;
          const confirmed = await showConfirm('Delete this expense? This cannot be undone.', { danger: true, yesLabel: 'Delete' });
          if (!confirmed) { guard.unlock(); return; }
          const res = Store.deleteExpense(record.id);
          if (!res.ok) { guard.unlock(); showToast(res.error, true); return; }
          showToast(res.deleted === false ? 'Expense already deleted.' : 'Expense deleted.');
          goBack();
        });
      }
    };
  },

  summaryMenu() {
    return {
      title: 'Summary',
      back: true,
      html: `
        <nav class="menu-list">
          <button class="menu-item" data-action="displayToday" data-mode="display">
            <span>Display Today</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="currentMonth" data-mode="display">
            <span>Display Current Month</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="rangePicker" data-mode="display">
            <span>Display Period&hellip;</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="periodChoice" data-mode="csv">
            <span>Save to CSV</span><span class="chev">&#8250;</span>
          </button>
        </nav>`
    };
  },

  periodChoice(p) {
    return {
      title: 'Save to CSV',
      back: true,
      html: `
        <nav class="menu-list">
          <button class="menu-item" data-action="currentMonth" data-mode="${escapeHtml(p.mode)}">
            <span>Current Month</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="rangePicker" data-mode="${escapeHtml(p.mode)}">
            <span>Choose Period</span><span class="chev">&#8250;</span>
          </button>
        </nav>`
    };
  },

  rangePicker(p) {
    const today = Store.todayISO();
    const tomorrow = Store.tomorrowISO();
    const firstOfMonth = today.slice(0, 8) + '01';
    return {
      title: 'Choose Period',
      back: true,
      html: `
        <form class="form" id="rangeForm">
          ${renderFormErrorHtml()}
          <label class="field">
            <span class="field__label">From</span>
            <input type="date" id="rangeStart" value="${escapeHtml(firstOfMonth)}" max="${escapeHtml(tomorrow)}" required>
          </label>
          <label class="field">
            <span class="field__label">To</span>
            <input type="date" id="rangeEnd" value="${escapeHtml(today)}" max="${escapeHtml(tomorrow)}" required>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn--ghost" data-action="goBack">Cancel</button>
            <button type="submit" class="btn btn--primary">${p.mode === 'csv' ? 'Export CSV' : 'Show'}</button>
          </div>
        </form>`,
      afterRender() {
        document.getElementById('rangeForm').addEventListener('submit', (e) => {
          e.preventDefault();
          const start = document.getElementById('rangeStart').value;
          const end = document.getElementById('rangeEnd').value;
          if (!isValidIsoDateString(start) || !isValidIsoDateString(end)) {
            showFormError('Please enter valid dates.');
            return;
          }
          if (start > end) { showFormError('"From" date must be before or equal to "To" date.'); return; }
          if (end > tomorrow) { showFormError('"To" date cannot be after tomorrow.'); return; }
          if (p.mode === 'csv') {
            navigate('csvTypeChoice', { start, end, returnTo: 'summaryMenu' });
          } else {
            navigate('summaryResult', { start, end });
          }
        });
      }
    };
  },

  summaryResult(p) {
    const items = Store.getExpensesInRange(p.start, p.end);
    const rows = Store.summarizeByCategoryAndMerchant(items);
    const total = Store.grandTotal(items);
    const showMerchants = Store.getShowMerchants();
    return {
      title: 'Summary',
      back: true,
      html: `
        <div class="summary-toolbar">
          <div class="period-label">${formatDateDisplay(p.start)} &ndash; ${formatDateDisplay(p.end)}</div>
          <label class="toggle-control">
            <input type="checkbox" id="toggleMerchants" ${showMerchants ? 'checked' : ''}>
            <span class="toggle-switch"></span>
            <span class="toggle-label">Show Merchant</span>
          </label>
        </div>
        ${renderSummaryTable(rows, total, showMerchants, p.start, p.end)}
        ${rows.length ? `<div class="form-actions"><button class="btn btn--primary" data-action="nav" data-view="csvTypeChoice" data-start="${escapeHtml(p.start)}" data-end="${escapeHtml(p.end)}">Save to CSV</button></div>` : ''}`,
      afterRender() {
        const toggle = document.getElementById('toggleMerchants');
        if (toggle) {
          toggle.addEventListener('change', (e) => {
            const show = e.target.checked;
            const result = Store.setShowMerchants(show);
            if (!result.ok) {
              e.target.checked = !show;
              showToast(result.error, true);
              return;
            }
            const table = document.querySelector('.summary-table');
            if (table) {
              table.classList.toggle('hide-merchants', !show);
            }
          });
        }
      }
    };
  },

  filteredExpenses(p) {
    const start = p.start;
    const end = p.end;
    const category = p.category || '';
    const merchant = p.merchant;
    const items = Store.getExpensesInRangeFiltered(start, end, category, merchant);
    const today = Store.todayISO();
    const isMerchantSpecified = (merchant !== undefined && merchant !== null);
    const subTitle = isMerchantSpecified ? `${escapeHtml(category)} &middot; ${escapeHtml(merchant)}` : escapeHtml(category);

    return {
      title: 'Expenses',
      back: true,
      html: `
        <div class="period-label filtered-header">
          <div class="filtered-header__title">${subTitle}</div>
          <div>${formatDateDisplay(start)} &ndash; ${formatDateDisplay(end)}</div>
        </div>
        ${items.length === 0 ? `<div class="empty-state">No expenses found for this selection.</div>` : `
        <div class="month-glance month-glance--subtotal">
          <span class="month-glance__label">Subtotal</span>
          <span class="month-glance__value">${formatTHB(Store.grandTotal(items))}</span>
        </div>
        <ul class="expense-list">
          ${items.map(e => `
            <li><button type="button" class="expense-row ${e.date === today ? 'expense-row--today' : ''}" data-action="nav" data-view="expenseEdit" data-id="${escapeHtml(e.id)}">
              <span class="expense-row__main">
                <span class="expense-row__cat">${escapeHtml(e.category)}${e.merchant ? ` <span class="expense-row__merchant">&middot; ${escapeHtml(e.merchant)}</span>` : ''}</span>
                <span class="expense-row__date">${formatDateDisplay(e.date)}</span>
                ${e.note ? `<span class="expense-row__note">${escapeHtml(e.note)}</span>` : ''}
              </span>
              <span class="expense-row__amt">${formatTHB(e.amount)}</span>
            </button></li>`).join('')}
        </ul>`}`
    };
  },

  changeColor(p) {
    const currentColor = Store.getAccentColor();
    const initialDisplayColor = Store.hasAccessibleAccentContrast(currentColor)
      ? currentColor
      : (Store.DEFAULT_ACCENT_COLOR || '#0866CB');
    const initialLowContrast = !Store.hasAccessibleAccentContrast(currentColor);
    return {
      title: 'Change color',
      back: true,
      html: `
        <form class="form" id="changeColorForm" novalidate>
          ${renderFormErrorHtml()}
          <div id="colorContrastWarn" class="form-warning" role="status" aria-live="polite" ${initialLowContrast ? '' : 'hidden'}>White text on this color is below the 4.5:1 accessibility contrast minimum. Choose a darker color to save.</div>
          <label class="field">
            <span class="field__label">Theme Accent Color</span>
            <div class="color-picker-row">
              <input type="color" id="colorPicker" value="${escapeHtml(initialDisplayColor)}">
              <input type="text" id="colorHex" value="${escapeHtml(currentColor)}" maxlength="7" placeholder="#0866CB" autocomplete="off" spellcheck="false">
            </div>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn--ghost" id="colorCancelBtn">Cancel</button>
            <button type="submit" class="btn btn--primary">Save</button>
          </div>
        </form>`,
      afterRender() {
        const picker = document.getElementById('colorPicker');
        const hexInput = document.getElementById('colorHex');
        const form = document.getElementById('changeColorForm');
        const cancelBtn = document.getElementById('colorCancelBtn');
        const warnEl = document.getElementById('colorContrastWarn');
        const guard = createSubmitGuard(form);

        const updateContrastWarning = (hex) => {
          if (!warnEl) return;
          if (/^#[0-9A-Fa-f]{6}$/.test(hex) && !Store.hasAccessibleAccentContrast(hex)) {
            warnEl.hidden = false;
          } else {
            warnEl.hidden = true;
          }
        };

        picker.addEventListener('input', (e) => {
          const val = e.target.value;
          hexInput.value = val.toUpperCase();
          applyAccentColor(val, { preview: true });
          updateContrastWarning(val);
        });

        hexInput.addEventListener('input', (e) => {
          let val = e.target.value.trim();
          if (val && !val.startsWith('#')) val = '#' + val;
          if (/^#[0-9A-Fa-f]{6}$/.test(val)) {
            picker.value = val;
            applyAccentColor(val, { preview: true });
            updateContrastWarning(val);
          } else {
            updateContrastWarning('');
          }
        });

        cancelBtn.addEventListener('click', () => {
          if (guard.isLocked()) return;
          applyAccentColor(currentColor);
          goBack();
        });

        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!guard.lock()) return;
          let val = hexInput.value.trim();
          if (val && !val.startsWith('#')) val = '#' + val;
          if (!/^#[0-9A-Fa-f]{6}$/.test(val)) {
            guard.unlock();
            showFormError('Enter a color in #RRGGBB format.');
            return;
          }
          if (!Store.hasAccessibleAccentContrast(val)) {
            guard.unlock();
            showFormError('Choose a darker accent color. White text on this color is below the 4.5:1 accessibility contrast minimum.');
            return;
          }
          const res = Store.setAccentColor(val);
          if (!res.ok) {
            guard.unlock();
            showFormError(res.error);
            return;
          }
          legacyAccentNoticeShown = false;
          applyAccentColor(val);
          showToast('Color saved.');
          goBack();
        });
      }
    };
  },

  csvTypeChoice(p) {
    return {
      title: 'Save to CSV',
      back: true,
      html: `
        <div class="period-label">${formatDateDisplay(p.start)} &ndash; ${formatDateDisplay(p.end)}</div>
        <nav class="menu-list">
          <button class="menu-item" data-action="exportCSVChoice" data-start="${escapeHtml(p.start)}" data-end="${escapeHtml(p.end)}" data-csvtype="summary" data-returnto="${escapeHtml(p.returnTo || '')}">
            <span>Summary</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="exportCSVChoice" data-start="${escapeHtml(p.start)}" data-end="${escapeHtml(p.end)}" data-csvtype="detailed" data-returnto="${escapeHtml(p.returnTo || '')}">
            <span>Detailed Expense List</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="exportCSVChoice" data-start="${escapeHtml(p.start)}" data-end="${escapeHtml(p.end)}" data-csvtype="both" data-returnto="${escapeHtml(p.returnTo || '')}">
            <span>Both</span><span class="chev">&#8250;</span>
          </button>
        </nav>`
    };
  },

  csvBothDownload(p) {
    return {
      title: 'Download CSV Files',
      back: true,
      html: `
        <section class="backup-section">
          <div class="period-label">${formatDateDisplay(p.start)} &ndash; ${formatDateDisplay(p.end)}</div>
          <p class="section-hint">Tap each button separately so Safari and mobile browsers save both files reliably.</p>
          <div class="form-actions form-actions--stacked">
            <button type="button" class="btn btn--primary" data-action="downloadSingleCSV" data-start="${escapeHtml(p.start)}" data-end="${escapeHtml(p.end)}" data-csvtype="summary">Download Summary CSV</button>
            <button type="button" class="btn btn--primary" data-action="downloadSingleCSV" data-start="${escapeHtml(p.start)}" data-end="${escapeHtml(p.end)}" data-csvtype="detailed">Download Detailed CSV</button>
            <button type="button" class="btn btn--ghost" data-action="finishCSVBoth" data-returnto="${escapeHtml(p.returnTo || '')}">Done</button>
          </div>
        </section>`
    };
  },

  backup() {
    return {
      title: 'Backup & Restore',
      back: true,
      html: `
        <section class="backup-section">
          <h2 class="section-title">Export</h2>
          <p class="section-hint">Saves all categories and expenses to one JSON file. Keep it somewhere safe &mdash; this is your only way to recover data if it's ever cleared from this iPhone.</p>
          <button type="button" class="btn btn--primary" data-action="exportBackup">Export All Data (JSON)</button>
        </section>
        <section class="backup-section">
          <h2 class="section-title">Restore</h2>
          <p class="section-hint">Restoring will overwrite everything currently on this device.</p>
          <button type="button" class="btn btn--ghost file-btn" id="chooseBackupBtn" data-action="chooseBackupFile">Choose Backup File</button>
          <input type="file" id="restoreFile" accept="application/json,.json" hidden>
        </section>`,
      afterRender() {
        const chooseBtn = document.getElementById('chooseBackupBtn');
        const restoreInput = document.getElementById('restoreFile');
        let restoreInFlight = false;
        restoreInput.addEventListener('change', async (e) => {
          if (restoreInFlight) { e.target.value = ''; return; }
          const file = e.target.files[0];
          if (!file) return;
          if (file.size > Store.MAX_BACKUP_BYTES) {
            e.target.value = '';
            showToast('Backup file is too large to restore (maximum 5 MB).', true);
            return;
          }
          restoreInFlight = true;
          if (chooseBtn) chooseBtn.disabled = true;
          let text;
          try {
            text = await file.text();
          } catch (error) {
            e.target.value = '';
            restoreInFlight = false;
            if (chooseBtn) chooseBtn.disabled = false;
            showToast('Unable to read the selected backup file.', true);
            return;
          }
          const confirmed = await showConfirm('This will overwrite all current data with the backup file. Continue?', { danger: true, yesLabel: 'Restore' });
          if (!confirmed) {
            e.target.value = '';
            restoreInFlight = false;
            if (chooseBtn) chooseBtn.disabled = false;
            return;
          }
          const res = Store.importBackup(text);
          e.target.value = '';
          if (!res.ok) {
            restoreInFlight = false;
            if (chooseBtn) chooseBtn.disabled = false;
            showToast(res.error, true);
            return;
          }
          legacyAccentNoticeShown = false;
          applyAccentColor();
          if (!Store.hasAccessibleAccentContrast(Store.getAccentColor())) {
            showToast('Data restored. Your backup accent color has low contrast; using the default blue.', false, TOAST_ERROR_MS);
          } else {
            showToast('Data restored.');
          }
          goHome();
        });
      }
    };
  }
};

/* ---------------- actions used from data-action delegation ---------------- */

function showFormError(msg) {
  const el = document.getElementById('formError');
  if (!el) { showToast(msg, true); return; }
  el.textContent = '';
  el.hidden = false;
  el.textContent = msg;
  if (typeof el.focus === 'function') {
    try { el.focus({ preventScroll: true }); }
    catch (error) { try { el.focus(); } catch (focusError) { /* ignore */ } }
  }
}

function exportCSVForRange(start, end, csvType) {
  const items = Store.getExpensesInRange(start, end);
  const label = `${start}_to_${end}`;
  if (csvType === 'summary') {
    const rows = Store.summarizeByCategoryAndMerchant(items);
    downloadTextFile(`expenses_summary_${label}.csv`, 'text/csv', Store.summaryToCSV(rows));
  } else if (csvType === 'detailed') {
    downloadTextFile(`expenses_detailed_${label}.csv`, 'text/csv', Store.expensesToCSV(items));
  }
}

async function handleAction(actionEl) {
  const action = actionEl.dataset.action;

  if (action === 'recoveryExport') {
    const result = Store.exportRecoveryData();
    if (!result.ok) { showToast(result.error, true); return; }
    downloadTextFile(`expense_tracker_recovery_${Store.todayISO()}.json`, 'application/json', result.content);
    showToast('Raw recovery data exported. Keep this file safe.');
    return;
  }
  if (action === 'recoveryReload') {
    window.location.reload();
    return;
  }
  if (action === 'recoveryRestoreOriginal') {
    if (asyncActionInFlight) return;
    asyncActionInFlight = true;
    const confirmed = await showConfirm('Restore the original storage snapshot captured before the failed operation? This will replace the partial transaction values.', { yesLabel: 'Restore snapshot' });
    if (!confirmed) { asyncActionInFlight = false; return; }
    const result = Store.restoreRecoverySnapshot();
    asyncActionInFlight = false;
    if (!result.ok) { showToast(result.error, true); render(); return; }
    showToast('Original storage snapshot restored.');
    goHome();
    return;
  }
  if (action === 'recoveryReset') {
    if (asyncActionInFlight) return;
    asyncActionInFlight = true;
    const confirmed = await showConfirm('Reset the invalid storage entries to defaults? Export the raw recovery data first. Valid entries will be kept.', { danger: true, yesLabel: 'Reset invalid entries' });
    if (!confirmed) { asyncActionInFlight = false; return; }
    const result = Store.resetRecoveryData();
    asyncActionInFlight = false;
    if (!result.ok) { showToast(result.error, true); return; }
    if (searchBtn) searchBtn.hidden = false;
    showToast('Invalid entries reset.');
    goHome();
    return;
  }

  if (action === 'chooseBackupFile') {
    const input = document.getElementById('restoreFile');
    if (input) input.click();
    return;
  }

  if (action === 'nav') {
    const targetView = actionEl.dataset.view;
    if (!Screens[targetView]) {
      console.warn('Unknown navigation view target:', targetView);
      return;
    }
    navigate(targetView, { ...actionEl.dataset });
    return;
  }
  if (action === 'goBack') { goBack(); return; }

  if (action === 'forceUpdate') {
    if (forceUpdateInFlight) return;
    if (navigator.onLine === false) {
      showToast('You are offline. Connect to the internet before forcing an update.', true);
      return;
    }
    const confirmed = await showConfirm('Reset the offline cache and reload the latest version? Requires an internet connection.', { yesLabel: 'Update now' });
    if (!confirmed) return;
    if (forceUpdateInFlight) return;
    if (navigator.onLine === false) {
      showToast('You are offline. Connect to the internet before forcing an update.', true);
      return;
    }
    forceUpdateInFlight = true;
    const originalText = actionEl.textContent;
    actionEl.disabled = true;
    actionEl.classList.add('updating');
    actionEl.textContent = 'Updating...';
    const restoreButton = () => {
      forceUpdateInFlight = false;
      actionEl.disabled = false;
      actionEl.classList.remove('updating');
      actionEl.textContent = originalText;
    };
    let probeOk = false;
    let probeTimer = null;
    try {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      if (controller) {
        probeTimer = setTimeout(() => controller.abort(), 4000);
      }
      const probe = await fetch('./manifest.json', {
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {})
      });
      probeOk = !!(probe && probe.ok);
    } catch (err) {
      console.warn('Force update connectivity check failed:', err);
      probeOk = false;
    } finally {
      if (probeTimer !== null) clearTimeout(probeTimer);
    }
    if (!probeOk) {
      restoreButton();
      showToast('Unable to reach the server. Offline cache was kept intact.', true);
      return;
    }
    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) await registration.unregister();
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith('expense-tracker-')).map(key => caches.delete(key)));
      }
    } catch (err) {
      console.error('Force update failed:', err);
      restoreButton();
      showToast('Force update failed. Please try again.', true);
      return;
    }
    window.location.reload();
    return;
  }

  if (action === 'displayToday') {
    const today = Store.todayISO();
    if (actionEl.dataset.mode === 'csv') {
      navigate('csvTypeChoice', { start: today, end: today, returnTo: 'summaryMenu' });
    } else {
      navigate('summaryResult', { start: today, end: today });
    }
    return;
  }

  if (action === 'currentMonth') {
    const month = Store.currentMonthISO();
    const [y, m] = month.split('-');
    const start = `${y}-${m}-01`;
    const monthEnd = lastDayOfMonthISO(month);
    const tomorrow = Store.tomorrowISO();
    const end = tomorrow < monthEnd ? tomorrow : monthEnd;
    if (actionEl.dataset.mode === 'csv') {
      navigate('csvTypeChoice', { start, end, returnTo: 'summaryMenu' });
    } else {
      navigate('summaryResult', { start, end });
    }
    return;
  }

  if (action === 'exportCSVChoice') {
    const { start, end, csvtype, returnto } = actionEl.dataset;
    if (csvtype === 'both') {
      navigate('csvBothDownload', { start, end, returnTo: returnto || '' });
      return;
    }
    exportCSVForRange(start, end, csvtype);
    showToast('CSV downloaded.');
    if (returnto) popToView(returnto); else goBack();
    return;
  }

  if (action === 'downloadSingleCSV') {
    const { start, end, csvtype } = actionEl.dataset;
    exportCSVForRange(start, end, csvtype);
    showToast(csvtype === 'summary' ? 'Summary CSV downloaded.' : 'Detailed CSV downloaded.');
    return;
  }

  if (action === 'finishCSVBoth') {
    const returnto = actionEl.dataset.returnto;
    if (returnto) popToView(returnto); else goBack();
    return;
  }

  if (action === 'exportBackup') {
    const json = Store.exportBackup();
    downloadTextFile(`expense_tracker_backup_${Store.todayISO()}.json`, 'application/json', json);
    showToast('Backup downloaded.');
    return;
  }

  if (action === 'deleteCategory') {
    if (asyncActionInFlight) return;
    asyncActionInFlight = true;
    const name = actionEl.dataset.name;
    const confirmed = await showConfirm(
      `Delete category "${name}"? Past expenses in this category will be moved to "${Store.RESERVED_CATEGORY}".`,
      { danger: true, yesLabel: 'Delete' }
    );
    if (!confirmed) { asyncActionInFlight = false; return; }
    const res = Store.deleteCategory(name);
    asyncActionInFlight = false;
    if (!res.ok) { showToast(res.error, true); return; }
    showToast('Category deleted.');
    popToView('categoriesMenu');
    return;
  }

  if (action === 'deleteMerchant') {
    if (asyncActionInFlight) return;
    asyncActionInFlight = true;
    const name = actionEl.dataset.name;
    const confirmed = await showConfirm(
      `Delete merchant "${name}"? This will remove this merchant from all past expenses.`,
      { danger: true, yesLabel: 'Delete' }
    );
    if (!confirmed) { asyncActionInFlight = false; return; }
    const res = Store.deleteMerchant(name);
    asyncActionInFlight = false;
    if (!res.ok) { showToast(res.error, true); return; }
    showToast('Merchant deleted.');
    popToView('categoriesMenu');
    return;
  }

  if (action === 'addMerchantInline') {
    const targetId = actionEl.dataset.target;
    const selectEl = document.getElementById(targetId);
    const newName = await showPrompt('Add Merchant', 'e.g. Shopee, Lazada\u2026');
    if (newName && selectEl) {
      const res = Store.addMerchant(newName);
      if (res.ok) {
        showToast('Merchant added.');
        selectEl.innerHTML = merchantOptionsHtml(newName, newName);
        selectEl.value = newName;
      } else {
        showToast(res.error, true);
      }
    }
    return;
  }
}

appEl.addEventListener('click', (e) => {
  const actionEl = e.target.closest('[data-action]');
  if (actionEl) handleAction(actionEl);
});

backBtn.addEventListener('click', goBack);
if (searchBtn) {
  searchBtn.addEventListener('click', () => {
    const currentScreen = topScreen();
    if (currentScreen.view === 'searchExpenses') {
      const qInput = document.getElementById('searchInput');
      if (qInput) {
        qInput.focus();
        qInput.select();
      }
      return;
    }
    const currMonth = Store.currentMonthISO();
    if (currentScreen.view === 'expensesList' && isValidIsoMonthString(currentScreen.month) && currentScreen.month <= currMonth) {
      navigate('searchExpenses', { startMonth: currentScreen.month, endMonth: currMonth });
    } else {
      navigate('searchExpenses', {});
    }
  });
}
if (homeBtn) {
  homeBtn.addEventListener('click', goHome);
}

/* ---------------- render loop ---------------- */

function resetScrollPosition() {
  try {
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  } catch (error) {
    // Scroll reset is best-effort in embedded/test environments.
  }
  if (appEl) {
    try { appEl.scrollTop = 0; } catch (error) { /* ignore */ }
  }
}

function focusAfterNavigation() {
  if (!focusOnRender) return;
  focusOnRender = false;
  const active = document.activeElement;
  if (active && active !== document.body && appEl.contains(active)) return;
  if (!titleEl || typeof titleEl.focus !== 'function') return;
  try { titleEl.focus({ preventScroll: true }); }
  catch (error) { try { titleEl.focus(); } catch (focusError) { /* ignore */ } }
}

function hasTransientUi() {
  if (modalRoot && modalRoot.childElementCount) return true;
  if (appEl.querySelector('form')) return true;
  const active = document.activeElement;
  return !!(active && appEl.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
}

function renderUnbatched() {
  cancelPendingSearchHistory();
  asyncActionInFlight = false;
  // A route change must not leave a modal promise pending or its key listener attached.
  closeActiveModal(false);
  if (Store.getRecoveryState()) {
    const recovery = Store.getRecoveryState();
    titleEl.textContent = 'Data Recovery Required';
    document.title = 'Data Recovery Required - Expense Tracker';
    backBtn.hidden = true;
    if (searchBtn) searchBtn.hidden = true;
    if (homeBtn) homeBtn.hidden = true;
    appEl.innerHTML = `
      <section class="recovery-screen" aria-labelledby="recoveryTitle">
        <h2 id="recoveryTitle">Your stored data needs attention</h2>
        <p>${escapeHtml(recovery.message)}</p>
        <p class="section-hint">The app has stopped normal operations to avoid overwriting or changing stored data. Export the raw recovery values before taking a recovery action.</p>
        <div class="form-actions">
          <button type="button" class="btn btn--primary" data-action="recoveryExport">Export raw recovery data</button>
        </div>
        ${recovery.code === 'STORAGE_ACCESS' ? '<p class="section-hint">Browser storage access is currently blocked. Allow site storage in your browser settings, then reload the app before retrying recovery.</p>' : ''}
        ${recovery.code === 'MIGRATION_FAILED' ? `
          <div class="form-actions">
            <button type="button" class="btn btn--primary" data-action="recoveryReload">Reload and retry migration</button>
          </div>
          <p class="section-hint">No stored values were changed by the failed migration. The app is paused until migration can be saved safely.</p>` : ''}
        ${recovery.code === 'ROLLBACK_FAILED' && recovery.originalRawValues ? `
          <div class="form-actions">
            <button type="button" class="btn btn--primary" data-action="recoveryRestoreOriginal">Restore original storage snapshot</button>
          </div>
          <p class="section-hint">A previous multi-key operation could not fully roll back. Restore the captured original values; do not reset these keys to defaults.</p>` : ''}
        ${recovery.code !== 'STORAGE_ACCESS' && recovery.code !== 'ROLLBACK_FAILED' && recovery.code !== 'MIGRATION_FAILED' && recovery.keys.length > 0 ? `
          <div class="form-actions">
            <button type="button" class="btn btn--danger" data-action="recoveryReset">Reset invalid entries to defaults</button>
          </div>
          <p class="section-hint">Only entries identified as invalid will be reset. Valid stored entries are retained.</p>` : ''}
      </section>`;
    resetScrollPosition();
    return;
  }
  if (searchBtn) searchBtn.hidden = false;
  const screenState = topScreen();
  if (!screenState || !Screens[screenState.view] || typeof Screens[screenState.view] !== 'function') {
    console.error('Unknown screen view:', screenState ? screenState.view : screenState);
    state.stack = [{ view: 'home' }];
    return render();
  }
  if (screenState.view !== 'changeColor') {
    applyAccentColor();
  }
  const screen = Screens[screenState.view](screenState);
  if (Store.getRecoveryState()) return render();
  if (headerEl) headerEl.classList.toggle('app-header--expenses-list', screenState.view === 'expensesList');
  titleEl.textContent = screen.title;
  document.title = screen.title ? `${screen.title} - Expense Tracker` : 'Expense Tracker';
  backBtn.hidden = !screen.back;
  if (homeBtn) homeBtn.hidden = (screenState.view === 'home');
  appEl.innerHTML = screen.html;
  if (screen.afterRender) screen.afterRender();
  resetScrollPosition();
  focusAfterNavigation();
}

function render() {
  Store.beginReadBatch();
  try {
    renderUnbatched();
  } finally {
    Store.endReadBatch();
  }
}

window.onStoreUpdated = function () {
  if (hasTransientUi()) {
    showToast('Data changed in another tab. Finish or cancel this screen to refresh.');
    return;
  }
  render();
};

bootstrapRouterHistory();
render();

})();
