/* ============================================================
   app.js — router + screens + event wiring (vanilla JS, no deps)
   ============================================================ */

(function () {

if (typeof window !== 'undefined' && window.top && window.self && window.top !== window.self) {
  try {
    window.top.location = window.self.location;
    return;
  } catch (error) {
    const mountEl = document.getElementById('app');
    if (mountEl) {
      mountEl.textContent = 'For your security, please open Expense Tracker directly in its own browser tab.';
    }
    return;
  }
}

Store.init();

// APP_VERSION is the user-facing release label; CACHE_NAME has an independent cache revision.
const APP_VERSION = 'v13.5';

const appEl = document.getElementById('app');
const titleEl = document.getElementById('pageTitle');
const headerEl = document.querySelector('.app-header');
const backBtn = document.getElementById('backBtn');
const searchBtn = document.getElementById('searchBtn');
const homeBtn = document.getElementById('homeBtn');
const headerAddActions = document.getElementById('headerAddActions');
const toastEl = document.getElementById('toast');
const modalRoot = document.getElementById('modalRoot');

let activeAddExpenseCleanup = null;
let addExpenseGuard = null;

let toastTimer = null;
let pendingUndo = null;
const TOAST_SUCCESS_MS = 2600;
const TOAST_ERROR_MS = 7000;
const TOAST_UNDO_MS = 7000;

function hideToast() {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  toastTimer = null;
  pendingUndo = null;
  toastEl.classList.remove('toast--visible', 'toast--has-action');
}

if (toastEl) {
  toastEl.setAttribute('aria-live', 'polite');
  toastEl.addEventListener('click', (e) => {
    if (e && e.target && typeof e.target.closest === 'function' && e.target.closest('#toastUndoBtn')) return;
    hideToast();
  });
}

function showToast(message, isError, durationMs) {
  if (!toastEl) return;
  pendingUndo = null;
  toastEl.classList.remove('toast--has-action');
  toastEl.textContent = message;
  toastEl.classList.toggle('toast--error', !!isError);
  toastEl.classList.add('toast--visible');
  clearTimeout(toastTimer);
  const timeout = typeof durationMs === 'number' && durationMs > 0
    ? durationMs
    : (isError ? TOAST_ERROR_MS : TOAST_SUCCESS_MS);
  toastTimer = setTimeout(hideToast, timeout);
}

function merchantTally(merchant) {
  const name = (merchant || '').trim();
  const key = name.toLowerCase();
  const tally = new Map();
  if (key) {
    const snapshot = typeof Store.getExpenseSnapshot === 'function' ? Store.getExpenseSnapshot() : Store.getExpenses();
    snapshot.forEach(e => {
      if ((e.merchant || '').trim().toLowerCase() === key) {
        tally.set(e.category, (tally.get(e.category) || 0) + 1);
      }
    });
  }
  return { name, tally };
}

function rememberMerchantCategory(merchant, category) {
  const { name, tally } = merchantTally(merchant);
  if (!name) return { ok: true, skipped: true };
  const ranked = Array.from(tally.entries()).sort((a, b) => b[1] - a[1]);
  const [top, topCount] = ranked[0] || [category, 0];
  if (top === category || topCount <= 1) {
    return Store.setCategoryRule(name, category);
  }
  return { ok: true, skipped: true };
}

function executePendingUndo() {
  if (!pendingUndo) return;
  const undo = pendingUndo;
  hideToast();
  if (Store.getMutationVersion() !== undo.expectedVersion) {
    showToast('Undo unavailable because another change occurred.', true);
    return;
  }
  const res = Store.deleteExpense(undo.id);
  if (!res.ok) {
    showToast(res.error, true);
    return;
  }
  const warnings = [];
  if (undo.hasPrevLastCategory) {
    const prefRes = Store.setPreferences({ lastCategory: undo.prevLastCategory || '' });
    if (!prefRes.ok) warnings.push('could not restore last category');
  }
  if (undo.merchant) {
    if (undo.prevRule && undo.prevRule.merchant && undo.prevRule.category) {
      const ruleRes = Store.setCategoryRule(undo.prevRule.merchant, undo.prevRule.category);
      if (!ruleRes.ok) warnings.push('could not restore merchant rule');
    } else if (undo.ruleChanged) {
      const delRuleRes = Store.deleteCategoryRule(undo.merchant);
      if (!delRuleRes.ok) warnings.push('could not remove learned merchant rule');
    }
  }
  if (warnings.length) {
    showToast(`Expense undone (${warnings.join(', ')}).`, true);
  } else {
    showToast(res.deleted ? 'Expense undone.' : 'Expense already removed.');
  }
  if (!hasTransientUi()) render();
}

function showUndoToast(message, expenseId, expectedVersion, isWarning, undoMeta) {
  if (!toastEl) return;
  clearTimeout(toastTimer);
  const meta = undoMeta || {};
  pendingUndo = {
    id: expenseId,
    expectedVersion,
    hasPrevLastCategory: Object.prototype.hasOwnProperty.call(meta, 'prevLastCategory'),
    prevLastCategory: meta.prevLastCategory || '',
    merchant: meta.merchant || '',
    prevRule: meta.prevRule || null,
    ruleChanged: !!meta.ruleChanged
  };
  toastEl.innerHTML = '';
  const msgSpan = document.createElement('span');
  msgSpan.className = 'toast__message';
  msgSpan.textContent = message;
  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.id = 'toastUndoBtn';
  undoBtn.className = 'toast__undo';
  undoBtn.textContent = 'Undo';
  undoBtn.addEventListener('click', (e) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    executePendingUndo();
  });
  toastEl.appendChild(msgSpan);
  toastEl.appendChild(undoBtn);
  toastEl.classList.add('toast--has-action');
  toastEl.classList.toggle('toast--error', !!isWarning);
  toastEl.classList.add('toast--visible');
  toastTimer = setTimeout(hideToast, TOAST_UNDO_MS);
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

const THEME_PRESETS = [
  { id: 'classic-light', name: 'Classic Paper', mode: 'light', accent: '#0866CB' },
  { id: 'crisp-sky', name: 'Crisp Sky', mode: 'light', accent: '#0369A1' },
  { id: 'matcha-mint', name: 'Matcha Mint', mode: 'light', accent: '#15803D' },
  { id: 'warm-sand', name: 'Warm Sand', mode: 'light', accent: '#B45309' },
  { id: 'rose-quartz', name: 'Rose Quartz', mode: 'light', accent: '#BE185D' },
  { id: 'midnight-slate', name: 'Midnight Slate', mode: 'dark', accent: '#3B9EFF', surface: '#1E293B' },
  { id: 'amoled-black', name: 'Pure Obsidian', mode: 'dark', accent: '#0A84FF', surface: '#161618' },
  { id: 'forest-night', name: 'Forest Night', mode: 'dark', accent: '#34D399', surface: '#18261E' },
  { id: 'nordic-dusk', name: 'Nordic Dusk', mode: 'dark', accent: '#818CF8', surface: '#222636' },
  { id: 'espresso-dark', name: 'Warm Espresso', mode: 'dark', accent: '#F59E0B', surface: '#261E1B' }
];

function relativeLuminance(rgb) {
  const channel = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

function getThemePreset(themeId) {
  return THEME_PRESETS.find(t => t.id === themeId) || THEME_PRESETS[0];
}

function applyAccentColor(hex, themeIdOverride) {
  const defaultColor = Store.DEFAULT_ACCENT_COLOR || '#0866CB';
  let color = hex || Store.getAccentColor() || defaultColor;
  let rgb = hexToRgb(color);
  if (!rgb) {
    color = defaultColor;
    rgb = hexToRgb(color);
  }
  const activeThemeId = themeIdOverride
    || (document.documentElement && typeof document.documentElement.getAttribute === 'function' ? document.documentElement.getAttribute('data-theme') : '')
    || Store.getTheme();
  const preset = getThemePreset(activeThemeId);
  const isDark = preset.mode === 'dark';
  const darkRgb = isDark
    ? {
        r: Math.min(255, Math.round(rgb.r + (255 - rgb.r) * 0.25)),
        g: Math.min(255, Math.round(rgb.g + (255 - rgb.g) * 0.25)),
        b: Math.min(255, Math.round(rgb.b + (255 - rgb.b) * 0.25))
      }
    : {
        r: Math.max(0, Math.floor(rgb.r * 0.8)),
        g: Math.max(0, Math.floor(rgb.g * 0.8)),
        b: Math.max(0, Math.floor(rgb.b * 0.8))
      };
  const darkHex = '#' + [darkRgb.r, darkRgb.g, darkRgb.b].map(x => x.toString(16).padStart(2, '0')).join('');
  const softRgb = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${isDark ? 0.22 : 0.12})`;
  const onAccent = relativeLuminance(rgb) <= 0.2043 ? '#FFFFFF' : '#1C1C1E';
  const onAccentDark = relativeLuminance(darkRgb) <= 0.2043 ? '#FFFFFF' : '#1C1C1E';

  document.documentElement.style.setProperty('--accent', color);
  document.documentElement.style.setProperty('--accent-dark', darkHex);
  document.documentElement.style.setProperty('--accent-soft', softRgb);
  document.documentElement.style.setProperty('--accent-contrast', onAccent);
  document.documentElement.style.setProperty('--accent-dark-contrast', onAccentDark);

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', (isDark && preset.surface) ? preset.surface : color);
  }
}

function applyTheme(themeId, accentHex) {
  const preset = getThemePreset(themeId || Store.getTheme());
  if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
    document.documentElement.setAttribute('data-theme', preset.id);
  }
  applyAccentColor(accentHex, preset.id);
}

applyTheme();

const numpadPulseTimers = new Map();

function clearNumpadPulseTimers() {
  numpadPulseTimers.forEach((timerId) => clearTimeout(timerId));
  numpadPulseTimers.clear();
}

function pulseNumpadKey(btn) {
  if (!btn || !btn.classList) return;
  const prev = numpadPulseTimers.get(btn);
  if (prev !== undefined) clearTimeout(prev);
  btn.classList.add('numpad__key--pressed');
  const timerId = setTimeout(() => {
    numpadPulseTimers.delete(btn);
    if (btn && btn.isConnected && btn.classList) {
      btn.classList.remove('numpad__key--pressed');
    }
  }, 130);
  numpadPulseTimers.set(btn, timerId);
}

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

function nextMonthISO(yyyyMm) {
  if (!isValidIsoMonthString(yyyyMm)) return Store.currentMonthISO();
  const [y, m] = yyyyMm.split('-').map(Number);
  if (m === 12) return `${String(y + 1).padStart(4, '0')}-01`;
  return `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}`;
}

function formatCompactTHB(n) {
  const val = Number(n) || 0;
  if (val >= 100000) return `${Math.floor(val / 1000)}k`;
  if (val >= 1000) return `${(val / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(val));
}

function formatSignedTHB(delta) {
  const val = Number(delta) || 0;
  const sign = val > 0 ? '+' : (val < 0 ? '\u2212' : '');
  return sign + formatTHB(Math.abs(val));
}

function recentMonthsRange(monthCount) {
  const count = Number.isInteger(monthCount) && monthCount >= 1 ? monthCount : 1;
  const month = Store.currentMonthISO();
  const [y, m] = month.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) - (count - 1);
  const startY = Math.floor(totalMonths / 12);
  const startM = (totalMonths % 12) + 1;
  const start = `${String(startY).padStart(4, '0')}-${String(startM).padStart(2, '0')}-01`;
  const monthEnd = lastDayOfMonthISO(month);
  const tomorrow = Store.tomorrowISO();
  const end = tomorrow < monthEnd ? tomorrow : monthEnd;
  return { start, end };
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

function yesterdayISO() {
  const today = Store.todayISO();
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(y, m - 1, d - 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function updateAmountPreview(inputEl, previewEl, evalBtn) {
  if (!previewEl) return;
  const raw = inputEl ? String(inputEl.value ?? '').trim() : '';
  if (!raw || !AmountCalc.hasOperator(raw)) {
    previewEl.hidden = true;
    previewEl.textContent = '';
    previewEl.classList.remove('amount-preview--error', 'amount-preview--pending');
    if (evalBtn) evalBtn.hidden = true;
    return;
  }
  const res = AmountCalc.evaluate(raw);
  previewEl.hidden = false;
  if (res.ok) {
    previewEl.classList.remove('amount-preview--error', 'amount-preview--pending');
    previewEl.textContent = '= ' + formatTHB(res.value);
    if (evalBtn) evalBtn.hidden = false;
  } else if (AmountCalc.isIncompleteExpression(raw)) {
    previewEl.classList.remove('amount-preview--error');
    previewEl.classList.add('amount-preview--pending');
    previewEl.textContent = 'Finish calculation\u2026';
    if (evalBtn) evalBtn.hidden = true;
  } else {
    previewEl.classList.remove('amount-preview--pending');
    previewEl.classList.add('amount-preview--error');
    previewEl.textContent = res.error;
    if (evalBtn) evalBtn.hidden = true;
  }
}

let activeSlipPreview = null;
let activeSlipJobId = 0;
let activeSlipAbort = null;

function createSlipAbortController() {
  const listeners = new Set();
  const ctrl = {
    aborted: false,
    addEventListener(type, fn) {
      if (type !== 'abort' || typeof fn !== 'function') return;
      if (ctrl.aborted) { fn(); return; }
      listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type !== 'abort') return;
      listeners.delete(fn);
    },
    abort() {
      if (ctrl.aborted) return;
      ctrl.aborted = true;
      listeners.forEach((fn) => {
        try { fn(); } catch (error) { /* ignore */ }
      });
      listeners.clear();
    }
  };
  return ctrl;
}

function cancelActiveSlipOcr() {
  activeSlipJobId++;
  if (activeSlipAbort) {
    const abortCtrl = activeSlipAbort;
    activeSlipAbort = null;
    try { abortCtrl.abort(); } catch (error) { /* ignore */ }
  }
  if (typeof SlipOCR !== 'undefined' && typeof SlipOCR.cancelActiveOcr === 'function') {
    try { SlipOCR.cancelActiveOcr(); } catch (error) { /* ignore */ }
  }
}

function releaseActiveSlipPreview() {
  cancelActiveSlipOcr();
  if (activeSlipPreview && typeof activeSlipPreview.cleanup === 'function') {
    try { activeSlipPreview.cleanup(); } catch (error) { /* ignore */ }
  }
  activeSlipPreview = null;
}

function clearSlipPreviewUI() {
  releaseActiveSlipPreview();
  const img = document.getElementById('slipPreviewImg');
  if (img && typeof img.removeAttribute === 'function') img.removeAttribute('src');
  else if (img) img.src = '';
  const panel = document.getElementById('slipPreviewPanel');
  if (panel) panel.hidden = true;
  const status = document.getElementById('slipPreviewStatus');
  if (status) status.textContent = '';
  const progress = document.getElementById('slipOcrProgress');
  if (progress) {
    progress.value = 0;
    progress.hidden = true;
  }
  const cancelBtn = document.getElementById('slipCancelOcrBtn');
  if (cancelBtn) cancelBtn.hidden = true;
  const hintEl = document.getElementById('slipPrivacyHint');
  if (hintEl) hintEl.hidden = true;
  const errEl = document.getElementById('slipImportError');
  if (errEl) {
    errEl.textContent = '';
    errEl.hidden = true;
  }
  updateSlipHeaderIndicator();
}

const ADD_EXPENSE_SHEET_IDS = ['dateSheet', 'detailsSheet', 'categorySheet', 'quickTypeSheet', 'slipSheet', 'addMoreSheet'];
const shortDateDisplayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

function formatCategoryChipLabel(name) {
  const raw = String(name || '');
  const stripped = raw.replace(/^\.+\s*/, '');
  return stripped || raw;
}

function formatCompactDateLabel(iso) {
  if (!isValidIsoDateString(iso)) return 'Date';
  if (iso === Store.todayISO()) return 'Today';
  if (iso === yesterdayISO()) return 'Yesterday';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(y, m - 1, d);
  if (!Number.isFinite(date.getTime())) return formatDateDisplay(iso) || iso;
  return shortDateDisplayFmt.format(date);
}

function isAddExpenseSubmittable() {
  const amtInput = document.getElementById('expAmount');
  const catSelect = document.getElementById('expCategory');
  const dateInput = document.getElementById('expDate');
  const rawAmount = amtInput ? String(amtInput.value ?? '').trim() : '';
  if (!rawAmount) return false;
  const calc = AmountCalc.evaluate(rawAmount);
  if (!calc.ok) return false;
  const category = catSelect ? catSelect.value : '';
  if (!category || !Store.getSelectableCategories().includes(category)) return false;
  const date = dateInput ? dateInput.value : '';
  if (!isValidIsoDateString(date) || date > Store.todayISO()) return false;
  return true;
}

let activeSheetId = null;
let activeSheetOpener = null;
let savedSheetInertState = null;

function getSheetFocusableElements(sheetEl) {
  if (!sheetEl || typeof sheetEl.querySelectorAll !== 'function') return [];
  return Array.from(sheetEl.querySelectorAll('button, input, select, textarea, [tabindex]')).filter(el => {
    if (!el || el.disabled || el.hidden) return false;
    const tabIdx = typeof el.getAttribute === 'function' ? el.getAttribute('tabindex') : null;
    if (tabIdx === '-1') return false;
    return true;
  });
}

function setSheetBackgroundInert(sheetEl, isInert) {
  if (isInert) {
    if (savedSheetInertState) return;
    const targets = [];
    if (headerEl) targets.push(headerEl);
    const formEl = document.getElementById('expenseForm');
    if (formEl && formEl.children) {
      Array.from(formEl.children).forEach(child => {
        if (child && child !== sheetEl) targets.push(child);
      });
    }
    savedSheetInertState = targets.map(el => ({
      el,
      inert: el.inert,
      ariaHidden: typeof el.getAttribute === 'function' ? el.getAttribute('aria-hidden') : null
    }));
    targets.forEach(el => {
      try { el.inert = true; } catch (error) { /* ignore */ }
      if (typeof el.setAttribute === 'function') el.setAttribute('aria-hidden', 'true');
    });
  } else {
    if (!savedSheetInertState) return;
    const prev = savedSheetInertState;
    savedSheetInertState = null;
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

function closeAllAddSheets(restoreFocus = true) {
  const opener = activeSheetOpener;
  const hadOpenSheet = Boolean(activeSheetId);
  ADD_EXPENSE_SHEET_IDS.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  });
  setSheetBackgroundInert(null, false);
  activeSheetId = null;
  activeSheetOpener = null;
  if (restoreFocus && hadOpenSheet && opener && opener.isConnected && !opener.disabled && typeof opener.focus === 'function') {
    try { opener.focus(); } catch (error) { /* ignore */ }
  }
}

function openAddSheet(sheetId, focusElId) {
  const opener = activeSheetId ? activeSheetOpener : document.activeElement;
  closeAllAddSheets(false);
  const sheet = document.getElementById(sheetId);
  if (!sheet) return;
  activeSheetId = sheetId;
  activeSheetOpener = opener || null;
  sheet.hidden = false;
  setSheetBackgroundInert(sheet, true);
  let target = focusElId ? document.getElementById(focusElId) : null;
  if (!target) {
    const focusables = getSheetFocusableElements(sheet);
    target = focusables.length ? focusables[0] : null;
  }
  if (target && typeof target.focus === 'function') {
    try { target.focus(); } catch (error) { /* ignore */ }
  }
}

function updateSlipHeaderIndicator() {
  const importBtn = document.getElementById('importSlipBtn');
  if (!importBtn) return;
  importBtn.classList.toggle('header-action-btn--active', Boolean(activeSlipPreview));
}

let addExpenseSuggestionState = {
  manualChosen: false,
  dismissedKey: '',
  suggestedCategory: ''
};

function refreshCategorySuggestion() {
  const banner = document.getElementById('catSuggestion');
  const labelEl = document.getElementById('catSuggestionLabel');
  const reasonEl = document.getElementById('catSuggestionReason');
  if (!banner || !labelEl || !reasonEl) return;
  if (addExpenseSuggestionState.manualChosen) {
    banner.hidden = true;
    addExpenseSuggestionState.suggestedCategory = '';
    return;
  }
  const merchEl = document.getElementById('expMerchant');
  const noteEl = document.getElementById('expNote');
  const catEl = document.getElementById('expCategory');
  const merchant = merchEl ? merchEl.value : '';
  const note = noteEl ? noteEl.value : '';
  const currentCat = catEl ? catEl.value : '';
  const suggestion = CategoryRules.suggest({
    merchant,
    note,
    categories: Store.getSelectableCategories(),
    expenses: Store.getExpenseSnapshot(),
    rules: Store.getCategoryRules(),
    favorites: Store.getFavorites()
  });
  if (!suggestion || suggestion.category === currentCat) {
    banner.hidden = true;
    addExpenseSuggestionState.suggestedCategory = '';
    return;
  }
  const key = `${merchant}|${note}|${suggestion.category}`;
  if (addExpenseSuggestionState.dismissedKey === key) {
    banner.hidden = true;
    addExpenseSuggestionState.suggestedCategory = '';
    return;
  }
  addExpenseSuggestionState.suggestedCategory = suggestion.category;
  labelEl.textContent = `Suggested: ${suggestion.category}`;
  reasonEl.textContent = suggestion.reason;
  banner.hidden = false;
}

function applyQuickEntryParse() {
  const nlInput = document.getElementById('nlQuickInput');
  const feedbackEl = document.getElementById('nlParseFeedback');
  if (!nlInput || !feedbackEl) return;
  const parsed = ExpenseParser.parse(nlInput.value, {
    categories: Store.getSelectableCategories(),
    merchants: Store.getMerchants(),
    expenses: Store.getExpenseSnapshot(),
    rules: Store.getCategoryRules(),
    favorites: Store.getFavorites()
  });
  const amtInput = document.getElementById('expAmount');
  const dateInput = document.getElementById('expDate');
  const catSelect = document.getElementById('expCategory');
  const merchSelect = document.getElementById('expMerchant');
  const noteInput = document.getElementById('expNote');

  if (parsed.ok) {
    if (amtInput && parsed.fields.amount !== null) {
      amtInput.value = parsed.fields.amount;
    }
    if (dateInput && parsed.fields.date) {
      dateInput.value = parsed.fields.date;
    }
    if (catSelect && parsed.fields.category && Store.getSelectableCategories().includes(parsed.fields.category)) {
      catSelect.value = parsed.fields.category;
      addExpenseSuggestionState.manualChosen = true;
    }
    if (merchSelect && parsed.fields.merchant) {
      if (!Store.merchantExists(parsed.fields.merchant)) {
        merchSelect.innerHTML = merchantOptionsHtml(parsed.fields.merchant, parsed.fields.merchant);
      }
      merchSelect.value = parsed.fields.merchant;
    }
    if (noteInput && parsed.fields.note) {
      noteInput.value = parsed.fields.note;
    }
    Array.from(appEl.querySelectorAll('.fav-chip')).forEach(btn => {
      btn.classList.remove('fav-chip--active');
      btn.setAttribute('aria-pressed', 'false');
    });
    clearFormError();
    syncAddExpenseControls();
    refreshCategorySuggestion();
  }

  const parts = [];
  if (parsed.error) parts.push(parsed.error);
  if (parsed.detected && parsed.detected.length) {
    parts.push(`Filled: ${parsed.detected.join(', ')}.`);
  }
  if (parsed.missing && parsed.missing.length && parsed.raw) {
    parts.push(`Missing: ${parsed.missing.join(', ')} — enter manually.`);
  }
  if (parsed.warnings && parsed.warnings.length) {
    parts.push(parsed.warnings.join(' '));
  }
  const hasWarn = Boolean(
    parsed.error ||
    (parsed.warnings && parsed.warnings.length) ||
    (parsed.missing && parsed.missing.includes('Amount'))
  );
  feedbackEl.textContent = parts.join(' ');
  feedbackEl.classList.toggle('nl-feedback--warn', hasWarn);
  feedbackEl.hidden = parts.length === 0;
  if (parsed.ok && !hasWarn && (!parsed.missing || parsed.missing.length === 0)) {
    closeAllAddSheets();
    showToast(parsed.detected && parsed.detected.length ? `Filled: ${parsed.detected.join(', ')}.` : 'Quick entry applied.');
  }
}

function clearFormError() {
  const el = document.getElementById('formError');
  if (!el) return;
  el.textContent = '';
  el.hidden = true;
}

function syncAddExpenseControls() {
  const amtInput = document.getElementById('expAmount');
  const clearBtn = document.getElementById('expAmountClear');
  const exprEl = document.getElementById('expAmountExpr');
  const displayEl = document.getElementById('expAmountDisplay');
  const previewEl = document.getElementById('expAmountPreview');
  const evalBtn = document.getElementById('expAmountEval');
  const rawAmt = amtInput ? String(amtInput.value ?? '').trim() : '';

  if (clearBtn) {
    clearBtn.hidden = !rawAmt;
  }
  if (!rawAmt) {
    if (exprEl) {
      exprEl.textContent = '';
      exprEl.hidden = true;
    }
    if (displayEl) {
      displayEl.textContent = '0.00';
      displayEl.classList.add('amount-hero__value--placeholder');
      displayEl.classList.remove('amount-hero__value--error');
    }
    if (previewEl) {
      previewEl.hidden = true;
      previewEl.textContent = '';
      previewEl.classList.remove('amount-preview--error', 'amount-preview--pending', 'amount-preview--sr');
    }
    if (evalBtn) evalBtn.hidden = true;
  } else if (!AmountCalc.hasOperator(rawAmt)) {
    if (exprEl) {
      exprEl.textContent = '';
      exprEl.hidden = true;
    }
    if (displayEl) {
      displayEl.textContent = rawAmt;
      displayEl.classList.remove('amount-hero__value--placeholder', 'amount-hero__value--error');
    }
    if (previewEl) {
      previewEl.hidden = true;
      previewEl.textContent = '';
      previewEl.classList.remove('amount-preview--error', 'amount-preview--pending', 'amount-preview--sr');
    }
    if (evalBtn) evalBtn.hidden = true;
  } else {
    const res = AmountCalc.evaluate(rawAmt);
    if (exprEl) {
      exprEl.textContent = rawAmt;
      exprEl.hidden = false;
    }
    if (previewEl) previewEl.hidden = false;
    if (res.ok) {
      if (displayEl) {
        displayEl.textContent = thb.format(res.value);
        displayEl.classList.remove('amount-hero__value--placeholder', 'amount-hero__value--error');
      }
      if (previewEl) {
        previewEl.classList.remove('amount-preview--error', 'amount-preview--pending');
        previewEl.classList.add('amount-preview--sr');
        previewEl.textContent = '= ' + formatTHB(res.value);
      }
      if (evalBtn) evalBtn.hidden = false;
    } else if (AmountCalc.isIncompleteExpression(rawAmt)) {
      if (displayEl) {
        displayEl.textContent = rawAmt;
        displayEl.classList.remove('amount-hero__value--error');
        displayEl.classList.add('amount-hero__value--placeholder');
      }
      if (previewEl) {
        previewEl.classList.remove('amount-preview--error', 'amount-preview--sr');
        previewEl.classList.add('amount-preview--pending');
        previewEl.textContent = 'Finish calculation\u2026';
      }
      if (evalBtn) evalBtn.hidden = true;
    } else {
      if (displayEl) {
        displayEl.textContent = '\u2014';
        displayEl.classList.remove('amount-hero__value--placeholder');
        displayEl.classList.add('amount-hero__value--error');
      }
      if (previewEl) {
        previewEl.classList.remove('amount-preview--pending', 'amount-preview--sr');
        previewEl.classList.add('amount-preview--error');
        previewEl.textContent = res.error;
      }
      if (evalBtn) evalBtn.hidden = true;
    }
  }

  const dateInput = document.getElementById('expDate');
  const dateLabelEl = document.getElementById('datePickerLabel');
  if (dateInput) {
    const selectedDate = dateInput.value;
    if (dateLabelEl) dateLabelEl.textContent = formatCompactDateLabel(selectedDate);
    Array.from(appEl.querySelectorAll('.date-pill')).forEach(btn => {
      const active = btn.dataset.date === selectedDate;
      btn.classList.toggle('date-pill--active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  const catSelect = document.getElementById('expCategory');
  const catMoreBtn = document.getElementById('catMoreBtn');
  if (catSelect) {
    const selectedCat = catSelect.value;
    let matchedQuickChip = false;
    Array.from(appEl.querySelectorAll('.cat-chip')).forEach(btn => {
      if (btn.id === 'catMoreBtn') return;
      const selected = btn.dataset.category === selectedCat && selectedCat !== '';
      if (selected) matchedQuickChip = true;
      btn.classList.toggle('cat-chip--selected', selected);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    Array.from(appEl.querySelectorAll('.sheet-cat-btn')).forEach(btn => {
      const selected = btn.dataset.category === selectedCat && selectedCat !== '';
      btn.classList.toggle('sheet-cat-btn--selected', selected);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    if (catMoreBtn) {
      const isHiddenSelected = Boolean(selectedCat && !matchedQuickChip && Store.getSelectableCategories().includes(selectedCat));
      catMoreBtn.textContent = isHiddenSelected ? formatCategoryChipLabel(selectedCat) : 'More\u2026';
      catMoreBtn.classList.toggle('cat-chip--selected', isHiddenSelected);
      catMoreBtn.setAttribute('aria-pressed', isHiddenSelected ? 'true' : 'false');
      catMoreBtn.setAttribute('aria-label', isHiddenSelected ? `Category ${selectedCat}. Open all categories` : 'More categories');
    }
  }

  const badgeEl = document.getElementById('moreDetailsBadge');
  const detailsBtn = document.getElementById('detailsSheetBtn');
  if (badgeEl) {
    const merchEl = document.getElementById('expMerchant');
    const noteEl = document.getElementById('expNote');
    const filled = [];
    if (merchEl && merchEl.value) filled.push(merchEl.value);
    if (noteEl && noteEl.value.trim()) filled.push(noteEl.value.trim());
    badgeEl.textContent = filled.length ? filled.join(' \u00B7 ') : '+ Merchant / Note';
    if (detailsBtn) detailsBtn.classList.toggle('meta-pill--filled', filled.length > 0);
  }

  if (!addExpenseGuard || !addExpenseGuard.isLocked()) {
    const canSave = isAddExpenseSubmittable();
    const saveBtn = document.getElementById('addSaveBtn');
    const saveAnotherBtn = document.getElementById('addSaveAnotherBtn');
    if (saveBtn) saveBtn.disabled = !canSave;
    if (saveAnotherBtn) saveAnotherBtn.disabled = !canSave;
  }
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
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        cleanup(null);
      } else if (e.key === 'Enter') {
        if (document.activeElement === noBtn) {
          e.preventDefault();
          cleanup(null);
          return;
        }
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
  if (view === 'spendingInsights') {
    const screen = { view };
    if (isValidIsoMonthString(raw.month)) screen.month = raw.month;
    return screen;
  }
  if (view === 'calendarView') {
    const screen = { view };
    if (isValidIsoMonthString(raw.month)) screen.month = raw.month;
    if (isValidIsoDateString(raw.selectedDate) && (!screen.month || raw.selectedDate.slice(0, 7) === screen.month)) {
      screen.selectedDate = raw.selectedDate;
    }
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
  if (view === 'favoriteForm') {
    const screen = { view };
    if (typeof raw.id === 'string' && raw.id.trim()) screen.id = raw.id;
    return screen;
  }
  if (view === 'recurringForm') {
    const screen = { view };
    if (typeof raw.id === 'string' && raw.id.trim()) screen.id = raw.id;
    return screen;
  }
  if (view === 'addExpense') {
    const screen = { view };
    if (typeof raw.recurringId === 'string' && raw.recurringId.trim()) screen.recurringId = raw.recurringId;
    if (isValidIsoDateString(raw.recurringDueDate)) screen.recurringDueDate = raw.recurringDueDate;
    return screen;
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
    if (!Store.getRecoveryState() && Store.getPreferences().startOnAddExpense) {
      state.stack = [{ view: 'home' }, { view: 'addExpense' }];
    }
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
    const prefs = Store.getPreferences();
    const dueRecurring = Store.getDueRecurringPresets();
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
        ${dueRecurring.length ? `
        <button type="button" class="due-banner" id="homeDueBanner" data-action="nav" data-view="recurringManage">
          <span class="due-banner__text">${dueRecurring.length} recurring expense${dueRecurring.length === 1 ? '' : 's'} due</span>
          <span class="chev">&#8250;</span>
        </button>` : ''}
        <button type="button" class="btn btn--primary home-add-cta" data-action="nav" data-view="addExpense">
          <span class="home-add-cta__plus" aria-hidden="true">+</span>
          <span>Add Expense</span>
        </button>
        <nav class="menu-list">
          <button class="menu-item" data-action="nav" data-view="expensesList" data-month="${escapeHtml(month)}">
            <span>View / Edit Expenses</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="summaryMenu">
            <span>Summary</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="categoriesMenu">
            <span>Categories, Merchants &amp; Favorites</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="recurringManage">
            <span>Recurring Expenses</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="changeColor">
            <span>Themes</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="backup">
            <span>Backup & Restore</span><span class="chev">&#8250;</span>
          </button>
        </nav>
        <div class="home-pref-card">
          <label class="toggle-control home-pref-toggle">
            <input type="checkbox" id="toggleStartOnAdd" ${prefs.startOnAddExpense ? 'checked' : ''}>
            <span class="toggle-switch"></span>
            <span class="toggle-label">Open app on Add Expense</span>
          </label>
        </div>`,
      afterRender() {
        const toggle = document.getElementById('toggleStartOnAdd');
        if (toggle) {
          toggle.addEventListener('change', (e) => {
            const enabled = !!e.target.checked;
            const res = Store.setPreferences({ startOnAddExpense: enabled });
            if (!res.ok) {
              e.target.checked = !enabled;
              showToast(res.error, true);
              return;
            }
            showToast(enabled ? 'App will open on Add Expense.' : 'App will open on Home.');
          });
        }
      }
    };
  },

  addExpense(p) {
    addExpenseSuggestionState = {
      manualChosen: false,
      dismissedKey: '',
      suggestedCategory: ''
    };
    const today = Store.todayISO();
    const yesterday = yesterdayISO();
    const selectableCategories = Store.getSelectableCategories();
    const selectableSet = new Set(selectableCategories);
    const quickLimit = selectableCategories.length <= 8 ? selectableCategories.length : 7;
    const quickCategories = Store.getFrequentCategories({ windowDays: 90, limit: quickLimit });
    const showMoreCategoryBtn = selectableCategories.length > quickCategories.length;
    const sortedSheetCategories = selectableCategories.slice().sort((a, b) =>
      formatCategoryChipLabel(a).localeCompare(formatCategoryChipLabel(b), undefined, { sensitivity: 'base', numeric: true })
      || a.localeCompare(b)
    );
    const catSplitIdx = Math.ceil(sortedSheetCategories.length / 2);
    const leftSheetCategories = sortedSheetCategories.slice(0, catSplitIdx);
    const rightSheetCategories = sortedSheetCategories.slice(catSplitIdx);
    const renderSheetCatBtn = (c) => `<button type="button" class="sheet-cat-btn" data-action="selectCategory" data-category="${escapeHtml(c)}" aria-pressed="false" title="${escapeHtml(c)}">${escapeHtml(formatCategoryChipLabel(c))}</button>`;
    const favorites = Store.getFavorites();
    const prefs = Store.getPreferences();
    const recurringPreset = (p && p.recurringId)
      ? Store.getRecurringPresets().find(r => r.id === p.recurringId) || null
      : null;
    const recurringDueDate = recurringPreset
      ? ((p && isValidIsoDateString(p.recurringDueDate)) ? p.recurringDueDate : recurringPreset.nextDueDate)
      : '';
    const initialAmount = recurringPreset
      ? (recurringPreset.amount % 1 === 0 ? String(recurringPreset.amount) : recurringPreset.amount.toFixed(2))
      : '';
    const initialDate = recurringPreset
      ? (recurringDueDate <= today ? recurringDueDate : today)
      : today;
    const initialCategory = recurringPreset
      ? (recurringPreset.category && selectableSet.has(recurringPreset.category) ? recurringPreset.category : '')
      : ((prefs.lastCategory && selectableSet.has(prefs.lastCategory)) ? prefs.lastCategory : '');
    const initialMerchant = recurringPreset ? (recurringPreset.merchant || '') : '';
    const initialNote = recurringPreset ? (recurringPreset.note || '') : '';
    if (recurringPreset && initialCategory) {
      addExpenseSuggestionState.manualChosen = true;
    }
    const favoritesHtml = favorites.length
      ? `<div class="fav-strip" role="group" aria-label="Favorite expense presets">
          ${favorites.map(f => {
            const hasActiveCat = Boolean(f.category && selectableSet.has(f.category));
            const ariaLabel = hasActiveCat
              ? f.name
              : `${f.name} (Pick category)`;
            return `<button type="button" class="fav-chip" data-action="applyFavorite" data-id="${escapeHtml(f.id)}" aria-pressed="false" aria-label="${escapeHtml(ariaLabel)}">${escapeHtml(f.name)}${hasActiveCat ? '' : '<span class="fav-chip__warn" aria-hidden="true"> !</span>'}</button>`;
          }).join('')}
        </div>`
      : '';
    return {
      title: 'Add Expense',
      back: true,
      html: `
        <form class="form add-expense-form" id="expenseForm" novalidate>
          ${renderFormErrorHtml()}
          ${recurringPreset ? `<div class="recurring-context-banner" role="note">Recording recurring: ${escapeHtml(recurringPreset.name)} (Due ${escapeHtml(formatDateDisplay(recurringDueDate))})</div>` : ''}
          <div class="amount-hero">
            <input type="text" id="expAmount" class="sr-only" inputmode="none" autocomplete="off" spellcheck="false" tabindex="-1" value="${escapeHtml(initialAmount)}" aria-label="Expense amount in THB" required>
            <div class="amount-hero__top">
              <div id="expAmountExpr" class="amount-hero__expr" hidden></div>
              <div id="expAmountPreview" class="amount-preview" aria-live="polite" hidden></div>
              <button type="button" id="expAmountEval" class="amount-eval-btn" data-action="keypadKey" data-key="=" aria-label="Apply calculated amount" hidden>=</button>
              <button type="button" id="expAmountClear" class="amount-hero__clear" data-action="clearAmount" aria-label="Clear amount" hidden>&times;</button>
            </div>
            <div class="amount-hero__main">
              <span class="amount-hero__currency" aria-hidden="true">&#3647;</span>
              <div id="expAmountDisplay" class="amount-hero__value amount-hero__value--placeholder" aria-live="polite">0.00</div>
            </div>
          </div>
          <div class="add-meta-row">
            <button type="button" id="datePickerBtn" class="meta-pill meta-pill--date" data-action="openDateSheet" aria-haspopup="dialog">
              <div id="datePickerLabel" class="meta-pill__text">${escapeHtml(formatCompactDateLabel(initialDate))}</div>
              <span class="meta-pill__caret" aria-hidden="true">&#9662;</span>
            </button>
            <button type="button" id="detailsSheetBtn" class="meta-pill meta-pill--details" data-action="openDetailsSheet" aria-haspopup="dialog">
              <div id="moreDetailsBadge" class="meta-pill__text">+ Merchant / Note</div>
            </button>
          </div>
          ${favoritesHtml}
          <div id="catSuggestion" class="cat-suggestion" role="status" aria-live="polite" hidden>
            <div class="cat-suggestion__text">
              <div class="cat-suggestion__label" id="catSuggestionLabel"></div>
              <div class="cat-suggestion__reason" id="catSuggestionReason"></div>
            </div>
            <div class="cat-suggestion__actions">
              <button type="button" class="btn btn--outline cat-suggestion__apply" id="catSuggestionApplyBtn" data-action="acceptCategorySuggestion">Use</button>
              <button type="button" class="cat-suggestion__dismiss" id="catSuggestionDismissBtn" data-action="dismissCategorySuggestion" aria-label="Dismiss suggestion">&times;</button>
            </div>
          </div>
          ${quickCategories.length ? `
          <div class="cat-chips" role="group" aria-label="Categories">
            ${quickCategories.map(c => `<button type="button" class="cat-chip" data-action="selectCategory" data-category="${escapeHtml(c)}" aria-pressed="false" title="${escapeHtml(c)}">${escapeHtml(formatCategoryChipLabel(c))}</button>`).join('')}
            ${showMoreCategoryBtn ? `<button type="button" id="catMoreBtn" class="cat-chip cat-chip--more" data-action="openCategorySheet" aria-haspopup="dialog" aria-pressed="false">More&hellip;</button>` : ''}
          </div>` : ''}
          <select id="expCategory" hidden aria-label="All categories" required>${categoryOptionsHtml(initialCategory)}</select>
          <div class="add-bottom-dock">
            <div class="numpad" id="amountNumpad" role="group" aria-label="Amount keypad">
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="7">7</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="8">8</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="9">9</button>
              <button type="button" class="numpad__key numpad__key--op" data-action="keypadKey" data-key="/" aria-label="Divide">&divide;</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="4">4</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="5">5</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="6">6</button>
              <button type="button" class="numpad__key numpad__key--op" data-action="keypadKey" data-key="*" aria-label="Multiply">&times;</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="1">1</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="2">2</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="3">3</button>
              <button type="button" class="numpad__key numpad__key--op" data-action="keypadKey" data-key="-" aria-label="Subtract">&minus;</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="." aria-label="Decimal point">.</button>
              <button type="button" class="numpad__key" data-action="keypadKey" data-key="0">0</button>
              <button type="button" id="keypadBackspaceBtn" class="numpad__key numpad__key--fn" data-action="keypadKey" data-key="backspace" aria-label="Backspace (hold to clear)">&#9003;</button>
              <button type="button" class="numpad__key numpad__key--op" data-action="keypadKey" data-key="+" aria-label="Add">+</button>
            </div>
            <div class="form-actions add-expense-actions">
              ${recurringPreset
                ? `<button type="button" class="btn btn--ghost add-action-secondary" data-action="goBack">Cancel</button>`
                : `<button type="button" class="btn btn--outline add-action-secondary" id="addSaveAnotherBtn">+ Another</button>`}
              <button type="submit" class="btn btn--primary add-action-primary" id="addSaveBtn">Save Expense</button>
            </div>
          </div>
          <input type="file" id="slipFileInput" accept="image/*" hidden>
          <div id="dateSheet" class="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="dateSheetTitle" hidden>
            <div class="sheet-card">
              <div class="sheet-header">
                <h2 id="dateSheetTitle" class="sheet-title">Expense Date</h2>
                <button type="button" class="sheet-close" data-action="closeSheet" aria-label="Close">&times;</button>
              </div>
              <div class="sheet-date-pills" role="group" aria-label="Quick dates">
                <button type="button" class="date-pill date-pill--active" id="dateTodayBtn" data-action="setAddDate" data-date="${escapeHtml(today)}" aria-pressed="true">Today</button>
                <button type="button" class="date-pill" id="dateYesterdayBtn" data-action="setAddDate" data-date="${escapeHtml(yesterday)}" aria-pressed="false">Yesterday</button>
              </div>
              <label class="field">
                <span class="field__label">Pick a date</span>
                <input type="date" id="expDate" value="${escapeHtml(initialDate)}" max="${escapeHtml(today)}" aria-label="Choose date" required>
              </label>
              <button type="button" class="btn btn--primary" data-action="closeSheet">Done</button>
            </div>
          </div>
          <div id="detailsSheet" class="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="detailsSheetTitle" hidden>
            <div class="sheet-card">
              <div class="sheet-header">
                <h2 id="detailsSheetTitle" class="sheet-title">Merchant &amp; Note</h2>
                <button type="button" class="btn btn--outline sheet-done-btn" data-action="closeSheet">Done</button>
              </div>
              <label class="field">
                <span class="field__label">Merchant (optional)</span>
                <div class="field__row">
                  <select id="expMerchant">${merchantOptionsHtml(initialMerchant, initialMerchant)}</select>
                  <button type="button" class="btn btn--outline merchant-add-btn" data-action="addMerchantInline" data-target="expMerchant" aria-label="Add new merchant">+</button>
                </div>
              </label>
              <label class="field">
                <span class="field__label">Note (optional)</span>
                <textarea id="expNote" rows="3" maxlength="500" placeholder="Add a note&hellip;">${escapeHtml(initialNote)}</textarea>
              </label>
            </div>
          </div>
          <div id="categorySheet" class="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="categorySheetTitle" hidden>
            <div class="sheet-card">
              <div class="sheet-header">
                <h2 id="categorySheetTitle" class="sheet-title">All Categories</h2>
                <button type="button" class="sheet-close" data-action="closeSheet" aria-label="Close">&times;</button>
              </div>
              <div class="sheet-cat-grid" role="group" aria-label="All categories">
                <div class="sheet-cat-col">${leftSheetCategories.map(renderSheetCatBtn).join('')}</div>
                ${rightSheetCategories.length ? `<div class="sheet-cat-col">${rightSheetCategories.map(renderSheetCatBtn).join('')}</div>` : ''}
              </div>
            </div>
          </div>
          <div id="quickTypeSheet" class="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="quickTypeSheetTitle" hidden>
            <div class="sheet-card">
              <div class="sheet-header">
                <h2 id="quickTypeSheetTitle" class="sheet-title">Quick Type</h2>
                <button type="button" class="sheet-close" data-action="closeSheet" aria-label="Close">&times;</button>
              </div>
              <div class="quick-nl__row">
                <input type="text" id="nlQuickInput" class="quick-nl__input" maxlength="200" placeholder="e.g. coffee 65, &#3585;&#3634;&#3649;&#3615; 65 &#3648;&#3617;&#3639;&#3656;&#3629;&#3623;&#3634;&#3609;" autocomplete="off">
                <button type="button" id="nlClearBtn" class="quick-nl__clear" data-action="clearQuickEntry" aria-label="Clear quick text" hidden>&times;</button>
                <button type="button" id="nlParseBtn" class="btn btn--primary quick-nl__btn" data-action="parseQuickEntry">Fill</button>
              </div>
              <div id="nlParseFeedback" class="nl-feedback" role="status" aria-live="polite" hidden></div>
            </div>
          </div>
          <div id="slipSheet" class="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="slipSheetTitle" hidden>
            <div class="sheet-card">
              <div class="sheet-header">
                <h2 id="slipSheetTitle" class="sheet-title">Bank Slip</h2>
                <button type="button" class="btn btn--outline sheet-done-btn" data-action="closeSheet">Done</button>
              </div>
              <div id="slipImportError" class="form-error" role="alert" hidden></div>
              <div id="slipPreviewPanel" class="slip-preview" hidden>
                <img id="slipPreviewImg" class="slip-preview__img" alt="Selected bank slip preview">
                <div class="slip-preview__body">
                  <div id="slipPreviewStatus" class="slip-preview__status" role="status" aria-live="polite"></div>
                  <progress id="slipOcrProgress" class="slip-preview__progress" value="0" max="100" hidden></progress>
                  <div class="slip-preview__actions">
                    <button type="button" class="btn btn--outline" id="slipCancelOcrBtn" data-action="cancelSlipOcr" hidden>Cancel</button>
                    <button type="button" class="btn btn--outline" data-action="chooseSlipFile">Replace</button>
                    <button type="button" class="btn btn--ghost" id="slipClearBtn" data-action="clearSlipPreview">Remove</button>
                  </div>
                </div>
              </div>
              <div id="slipPrivacyHint" class="slip-import-hint" hidden>Stays on your device &mdash; never uploaded.</div>
            </div>
          </div>
          <div id="addMoreSheet" class="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="addMoreSheetTitle" hidden>
            <div class="sheet-card">
              <div class="sheet-header">
                <h2 id="addMoreSheetTitle" class="sheet-title">Options</h2>
                <button type="button" class="sheet-close" data-action="closeSheet" aria-label="Close">&times;</button>
              </div>
              <div class="sheet-menu-list">
                <button type="button" class="sheet-menu-btn" data-action="nav" data-view="searchExpenses">Search expenses</button>
                <button type="button" class="sheet-menu-btn" data-action="goHome">Home</button>
                <button type="button" class="sheet-menu-btn" data-action="nav" data-view="favoritesManage">Manage favorites</button>
                <button type="button" class="sheet-menu-btn sheet-menu-btn--accent" data-action="nav" data-view="favoriteForm">+ Add favorite</button>
              </div>
            </div>
          </div>
        </form>`,
      afterRender() {
        const form = document.getElementById('expenseForm');
        const amtInput = document.getElementById('expAmount');
        const dateInput = document.getElementById('expDate');
        const catSelect = document.getElementById('expCategory');
        const merchSelect = document.getElementById('expMerchant');
        const noteInput = document.getElementById('expNote');
        const guard = createSubmitGuard(form);
        addExpenseGuard = guard;

        let longPressTimer = null;
        let longPressTriggered = false;
        const numpadEl = document.getElementById('amountNumpad');
        if (numpadEl) {
          numpadEl.addEventListener('pointerdown', (e) => {
            const keyBtn = e && e.target && typeof e.target.closest === 'function' ? e.target.closest('.numpad__key') : null;
            if (keyBtn) pulseNumpadKey(keyBtn);
          });
        }
        const backspaceBtn = document.getElementById('keypadBackspaceBtn');
        const clearLongPress = () => {
          if (longPressTimer !== null) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
          }
        };
        if (backspaceBtn) {
          backspaceBtn.addEventListener('pointerdown', () => {
            clearLongPress();
            longPressTriggered = false;
            longPressTimer = setTimeout(() => {
              longPressTimer = null;
              longPressTriggered = true;
              if (amtInput && !amtInput.disabled) {
                amtInput.value = '';
                clearFormError();
                syncAddExpenseControls();
              }
            }, 500);
          });
          backspaceBtn.addEventListener('pointerup', clearLongPress);
          backspaceBtn.addEventListener('pointerleave', clearLongPress);
          backspaceBtn.addEventListener('pointercancel', clearLongPress);
          backspaceBtn.addEventListener('click', (e) => {
            if (longPressTriggered) {
              longPressTriggered = false;
              if (e && typeof e.preventDefault === 'function') e.preventDefault();
              if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            }
          });
        }

        ADD_EXPENSE_SHEET_IDS.forEach((id) => {
          const backdrop = document.getElementById(id);
          if (backdrop) {
            backdrop.addEventListener('click', (e) => {
              if (e && e.target === backdrop) closeAllAddSheets();
            });
          }
        });

        const onSheetKeyDown = (e) => {
          if (!e) return;
          const openSheet = activeSheetId ? document.getElementById(activeSheetId) : null;
          if (!openSheet || openSheet.hidden) return;
          if (e.key === 'Escape') {
            if (typeof e.preventDefault === 'function') e.preventDefault();
            closeAllAddSheets(true);
            return;
          }
          if (e.key === 'Tab') {
            const focusables = getSheetFocusableElements(openSheet);
            if (!focusables.length) return;
            const idx = focusables.indexOf(document.activeElement);
            if (e.shiftKey) {
              if (idx <= 0) {
                if (typeof e.preventDefault === 'function') e.preventDefault();
                focusables[focusables.length - 1].focus();
              }
            } else if (idx === -1 || idx >= focusables.length - 1) {
              if (typeof e.preventDefault === 'function') e.preventDefault();
              focusables[0].focus();
            }
          }
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('keydown', onSheetKeyDown);
        }

        let trackedToday = today;
        const refreshStaleDate = () => {
          if (document.hidden) return;
          const now = Store.todayISO();
          if (now === trackedToday) return;
          const prevToday = trackedToday;
          trackedToday = now;
          const yest = yesterdayISO();
          if (dateInput) {
            dateInput.max = now;
            if (!recurringPreset && dateInput.value === prevToday) {
              dateInput.value = now;
            }
          }
          const todayBtn = document.getElementById('dateTodayBtn');
          const yesterdayBtn = document.getElementById('dateYesterdayBtn');
          if (todayBtn) todayBtn.dataset.date = now;
          if (yesterdayBtn) yesterdayBtn.dataset.date = yest;
          syncAddExpenseControls();
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', refreshStaleDate);
        }

        let suggestionTimer = null;
        const clearSuggestionTimer = () => {
          if (suggestionTimer !== null) {
            clearTimeout(suggestionTimer);
            suggestionTimer = null;
          }
        };
        const scheduleSuggestionRefresh = () => {
          clearSuggestionTimer();
          suggestionTimer = setTimeout(() => {
            suggestionTimer = null;
            refreshCategorySuggestion();
          }, 200);
        };

        const vv = typeof window !== 'undefined' ? window.visualViewport : null;
        const updateKbOffset = () => {
          if (!vv || !document.documentElement || !document.documentElement.style || typeof document.documentElement.style.setProperty !== 'function') return;
          const offset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
          document.documentElement.style.setProperty('--sheet-kb-offset', `${offset}px`);
        };
        if (vv && typeof vv.addEventListener === 'function') {
          vv.addEventListener('resize', updateKbOffset);
          vv.addEventListener('scroll', updateKbOffset);
          updateKbOffset();
        }

        activeAddExpenseCleanup = () => {
          clearLongPress();
          clearSuggestionTimer();
          clearNumpadPulseTimers();
          closeAllAddSheets(false);
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('keydown', onSheetKeyDown);
            document.removeEventListener('visibilitychange', refreshStaleDate);
          }
          if (vv && typeof vv.removeEventListener === 'function') {
            vv.removeEventListener('resize', updateKbOffset);
            vv.removeEventListener('scroll', updateKbOffset);
          }
          if (document.documentElement && document.documentElement.style && typeof document.documentElement.style.setProperty === 'function') {
            document.documentElement.style.setProperty('--sheet-kb-offset', '0px');
          }
          if (addExpenseGuard === guard) addExpenseGuard = null;
        };

        if (amtInput) {
          amtInput.addEventListener('input', () => {
            clearFormError();
            syncAddExpenseControls();
          });
        }
        if (dateInput) {
          dateInput.addEventListener('change', () => {
            clearFormError();
            syncAddExpenseControls();
            closeAllAddSheets();
          });
        }
        if (catSelect) {
          catSelect.addEventListener('change', () => {
            addExpenseSuggestionState.manualChosen = true;
            clearFormError();
            syncAddExpenseControls();
            refreshCategorySuggestion();
          });
        }
        if (merchSelect) {
          merchSelect.addEventListener('change', () => {
            clearSuggestionTimer();
            syncAddExpenseControls();
            refreshCategorySuggestion();
          });
        }
        if (noteInput) {
          noteInput.addEventListener('input', () => {
            syncAddExpenseControls();
            scheduleSuggestionRefresh();
          });
        }
        const nlInput = document.getElementById('nlQuickInput');
        const nlClearBtn = document.getElementById('nlClearBtn');
        if (nlInput) {
          nlInput.addEventListener('input', () => {
            if (nlClearBtn) nlClearBtn.hidden = !nlInput.value;
          });
          nlInput.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            applyQuickEntryParse();
          });
        }
        const slipFileInput = document.getElementById('slipFileInput');
        if (slipFileInput) {
          slipFileInput.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            e.target.value = '';
            if (!file) return;
            const errEl = document.getElementById('slipImportError');
            const importBtn = document.getElementById('importSlipBtn');
            const panel = document.getElementById('slipPreviewPanel');
            const img = document.getElementById('slipPreviewImg');
            const status = document.getElementById('slipPreviewStatus');
            const progress = document.getElementById('slipOcrProgress');
            const cancelBtn = document.getElementById('slipCancelOcrBtn');
            const hintEl = document.getElementById('slipPrivacyHint');
            if (errEl) {
              errEl.textContent = '';
              errEl.hidden = true;
            }
            const validation = SlipOCR.validateImageFile(file);
            if (!validation.ok) {
              if (errEl) {
                errEl.textContent = validation.error;
                errEl.hidden = false;
              }
              openAddSheet('slipSheet');
              return;
            }
            cancelActiveSlipOcr();
            const jobId = activeSlipJobId;
            if (importBtn) importBtn.disabled = true;
            if (panel) panel.hidden = false;
            if (progress) {
              progress.value = 0;
              progress.hidden = true;
            }
            if (cancelBtn) cancelBtn.hidden = true;
            if (status) status.textContent = 'Preparing image preview\u2026';
            openAddSheet('slipSheet');
            const res = await SlipOCR.preprocessImageForPreview(file);
            if (importBtn && importBtn.isConnected) importBtn.disabled = false;
            if (jobId !== activeSlipJobId || !panel || !panel.isConnected) {
              if (res && typeof res.cleanup === 'function') res.cleanup();
              return;
            }
            if (!res.ok) {
              if (!activeSlipPreview) panel.hidden = true;
              if (errEl) {
                errEl.textContent = res.error;
                errEl.hidden = false;
              }
              updateSlipHeaderIndicator();
              return;
            }
            releaseActiveSlipPreview();
            const ocrJobId = activeSlipJobId;
            activeSlipPreview = res;
            updateSlipHeaderIndicator();
            if (img) img.src = res.previewUrl;
            panel.hidden = false;

            if (res.ocrCanvas && typeof SlipOCR.extractSlipData === 'function') {
              const abortCtrl = createSlipAbortController();
              activeSlipAbort = abortCtrl;
              if (progress) {
                progress.value = 5;
                progress.hidden = false;
              }
              if (cancelBtn) cancelBtn.hidden = false;
              if (status) status.textContent = 'Reading bank slip locally\u2026';

              const ocrRes = await SlipOCR.extractSlipData(res.ocrCanvas, {
                todayISO: Store.todayISO(),
                signal: abortCtrl,
                onProgress: (info) => {
                  if (ocrJobId !== activeSlipJobId || !panel.isConnected) return;
                  if (progress && info && typeof info.percent === 'number') {
                    progress.value = Math.max(5, Math.min(100, Math.round(info.percent)));
                  }
                  if (status && info && info.label) {
                    status.textContent = info.label;
                  }
                }
              });

              if (ocrJobId !== activeSlipJobId || !panel.isConnected) return;
              if (activeSlipAbort === abortCtrl) activeSlipAbort = null;
              if (progress) {
                progress.value = 0;
                progress.hidden = true;
              }
              if (cancelBtn) cancelBtn.hidden = true;
              if (hintEl) hintEl.hidden = false;

              if (ocrRes && ocrRes.ok) {
                const dateEl = document.getElementById('expDate');
                const amountEl = document.getElementById('expAmount');
                if (ocrRes.date && dateEl) dateEl.value = ocrRes.date;
                if (ocrRes.amount && amountEl) amountEl.value = ocrRes.amount;
                if (ocrRes.date || ocrRes.amount) {
                  clearFormError();
                  syncAddExpenseControls();
                }
                const parts = [];
                if (ocrRes.date && ocrRes.amount) {
                  parts.push(`OCR result (please verify): Date ${formatDateDisplay(ocrRes.date)}, Amount ${formatTHB(ocrRes.amountValue)}.`);
                } else if (ocrRes.amount) {
                  parts.push(`OCR result (please verify): Amount ${formatTHB(ocrRes.amountValue)}. Date not found \u2014 enter manually.`);
                } else if (ocrRes.date) {
                  parts.push(`OCR result (please verify): Date ${formatDateDisplay(ocrRes.date)}. Amount not found \u2014 enter manually.`);
                } else {
                  parts.push('Could not read Date or Amount from this slip. Please enter them manually.');
                }
                if (Array.isArray(ocrRes.warnings) && ocrRes.warnings.length > 0) {
                  parts.push(ocrRes.warnings.join(' '));
                }
                if (status) status.textContent = parts.join(' ');
              } else if (ocrRes && ocrRes.code === 'CANCELLED') {
                if (status) status.textContent = 'Slip reading cancelled. Review the slip above and enter Date & Amount manually.';
              } else if (status) {
                status.textContent = (ocrRes && ocrRes.error) || 'Could not read slip automatically. Please enter Date & Amount manually.';
              }
            } else {
              if (hintEl) hintEl.hidden = false;
              if (status) {
                status.textContent = 'Local preview ready. Automatic reading unavailable \u2014 review the slip above and enter Date & Amount manually.';
              }
            }
          });
        }
        syncAddExpenseControls();
        refreshCategorySuggestion();

        const submitAddExpense = (addAnother) => {
          if (!guard.lock()) return;
          const date = document.getElementById('expDate').value;
          const rawAmount = document.getElementById('expAmount').value;
          let amount = rawAmount;
          if (String(rawAmount ?? '').trim()) {
            const calc = AmountCalc.evaluate(rawAmount);
            if (!calc.ok) { guard.unlock(); showFormError(calc.error); return; }
            amount = calc.formatted;
          }
          const category = document.getElementById('expCategory').value;
          const merchant = document.getElementById('expMerchant').value;
          const note = document.getElementById('expNote').value;
          const trimmedMerchant = (merchant || '').trim();
          const prevLastCategory = Store.getPreferences().lastCategory;
          const prevRule = trimmedMerchant
            ? Store.getCategoryRules().find(r => r.merchant.trim().toLowerCase() === trimmedMerchant.toLowerCase()) || null
            : null;
          const res = recurringPreset
            ? Store.recordRecurringExpense(recurringPreset.id, {
                date,
                amount,
                category,
                merchant,
                note,
                expectedDueDate: recurringDueDate
              })
            : Store.addExpense({ date, amount, category, merchant, note });
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          const warnings = [];
          if (res.warning) warnings.push(res.warning);
          const prefRes = Store.setPreferences({ lastCategory: category });
          if (!prefRes.ok) warnings.push('Could not save last used category.');
          let ruleChanged = false;
          if (trimmedMerchant) {
            const ruleRes = rememberMerchantCategory(trimmedMerchant, category);
            if (!ruleRes.ok) warnings.push(ruleRes.error || 'Could not update category rule.');
            else if (!ruleRes.skipped) ruleChanged = true;
          }
          const warningMessage = warnings.length ? warnings.join(' ') : '';
          const expectedVersion = Store.getMutationVersion();
          const undoMeta = {
            prevLastCategory,
            merchant: trimmedMerchant,
            prevRule,
            ruleChanged
          };
          if (recurringPreset) {
            showToast(warningMessage || 'Recurring expense recorded.', !!warningMessage);
            goBack();
            return;
          }
          if (addAnother) {
            if (amtInput) amtInput.value = '';
            if (noteInput) noteInput.value = '';
            if (merchSelect) merchSelect.value = '';
            if (nlInput) nlInput.value = '';
            if (nlClearBtn) nlClearBtn.hidden = true;
            const nlFeedback = document.getElementById('nlParseFeedback');
            if (nlFeedback) {
              nlFeedback.textContent = '';
              nlFeedback.classList.remove('nl-feedback--warn');
              nlFeedback.hidden = true;
            }
            closeAllAddSheets(false);
            clearSlipPreviewUI();
            addExpenseSuggestionState = {
              manualChosen: false,
              dismissedKey: '',
              suggestedCategory: ''
            };
            Array.from(appEl.querySelectorAll('.fav-chip')).forEach(btn => {
              btn.classList.remove('fav-chip--active');
              btn.setAttribute('aria-pressed', 'false');
            });
            clearFormError();
            guard.unlock();
            syncAddExpenseControls();
            refreshCategorySuggestion();
            showUndoToast(warningMessage || 'Expense saved. Ready for next.', res.record.id, expectedVersion, !!warningMessage, undoMeta);
            return;
          }
          showUndoToast(warningMessage || 'Expense saved.', res.record.id, expectedVersion, !!warningMessage, undoMeta);
          goHome();
        };

        form.addEventListener('submit', (e) => {
          e.preventDefault();
          submitAddExpense(false);
        });
        const saveAnotherBtn = document.getElementById('addSaveAnotherBtn');
        if (saveAnotherBtn) {
          saveAnotherBtn.addEventListener('click', () => submitAddExpense(true));
        }
      }
    };
  },

  favoritesManage() {
    const favorites = Store.getFavorites();
    const selectableSet = new Set(Store.getSelectableCategories());
    const suggestions = Store.getSuggestedFavorites({ minCount: 3, limit: 5 });
    return {
      title: 'Quick Favorites',
      back: true,
      html: `
        <button type="button" class="btn btn--primary home-add-cta" data-action="nav" data-view="favoriteForm">
          <span class="home-add-cta__plus" aria-hidden="true">+</span>
          <span>New Favorite</span>
        </button>
        ${favorites.length ? `
        <ul class="fav-manage-list">
          ${favorites.map((f, idx) => {
            const hasActiveCat = Boolean(f.category && selectableSet.has(f.category));
            const amtLabel = typeof f.amount === 'number' ? formatTHB(f.amount) : 'Variable amount';
            const catMeta = hasActiveCat
              ? escapeHtml(f.category)
              : '<span class="fav-manage-row__warn">Category removed &mdash; tap to update</span>';
            const merchMeta = f.merchant ? ` &middot; ${escapeHtml(f.merchant)}` : '';
            return `
            <li class="fav-manage-row">
              <button type="button" class="fav-manage-row__main" data-action="nav" data-view="favoriteForm" data-id="${escapeHtml(f.id)}">
                <span class="fav-manage-row__name">${escapeHtml(f.name)}</span>
                <span class="fav-manage-row__meta">${escapeHtml(amtLabel)} &middot; ${catMeta}${merchMeta}</span>
                ${f.note ? `<span class="fav-manage-row__note">${escapeHtml(f.note)}</span>` : ''}
              </button>
              <div class="fav-manage-row__order">
                <button type="button" class="fav-order-btn" data-action="moveFavorite" data-id="${escapeHtml(f.id)}" data-dir="up" aria-label="Move ${escapeHtml(f.name)} up" ${idx === 0 ? 'disabled' : ''}>&#8593;</button>
                <button type="button" class="fav-order-btn" data-action="moveFavorite" data-id="${escapeHtml(f.id)}" data-dir="down" aria-label="Move ${escapeHtml(f.name)} down" ${idx === favorites.length - 1 ? 'disabled' : ''}>&#8595;</button>
              </div>
            </li>`;
          }).join('')}
        </ul>` : `<div class="empty-state">No favorites yet. Create presets for expenses you enter often.</div>`}
        ${suggestions.length ? `
        <section class="backup-section fav-suggest-section">
          <h2 class="section-title">Suggested from your history</h2>
          <p class="section-hint">Repeated expenses you have logged 3 or more times.</p>
          <ul class="fav-suggest-list">
            ${suggestions.map(s => {
              const amtValue = s.amount % 1 === 0 ? String(s.amount) : s.amount.toFixed(2);
              const merchMeta = s.merchant ? ` &middot; ${escapeHtml(s.merchant)}` : '';
              return `
              <li class="fav-suggest-row">
                <div class="fav-suggest-row__info">
                  <span class="fav-manage-row__name">${escapeHtml(s.name)}</span>
                  <span class="fav-manage-row__meta">${escapeHtml(formatTHB(s.amount))} &middot; ${escapeHtml(s.category)}${merchMeta} &middot; Used ${s.count}&times;</span>
                </div>
                <button type="button" class="btn btn--outline fav-suggest-row__add" data-action="addSuggestedFavorite" data-name="${escapeHtml(s.name)}" data-amount="${escapeHtml(amtValue)}" data-category="${escapeHtml(s.category)}" data-merchant="${escapeHtml(s.merchant || '')}">Add</button>
              </li>`;
            }).join('')}
          </ul>
        </section>` : ''}`
    };
  },

  favoriteForm(p) {
    const isEdit = Boolean(p && p.id);
    const existing = isEdit ? Store.getFavorites().find(f => f.id === p.id) : null;
    if (isEdit && !existing) {
      return {
        title: 'Edit Favorite',
        back: true,
        html: `<div class="empty-state">This favorite no longer exists.</div>`
      };
    }
    const selectableCategories = Store.getSelectableCategories();
    const isMissingCat = Boolean(existing && (!existing.category || !selectableCategories.includes(existing.category)));
    const amountValue = existing && typeof existing.amount === 'number'
      ? (existing.amount % 1 === 0 ? String(existing.amount) : existing.amount.toFixed(2))
      : '';
    const existingMerchant = existing ? (existing.merchant || '') : '';
    return {
      title: isEdit ? 'Edit Favorite' : 'New Favorite',
      back: true,
      html: `
        <form class="form" id="favoriteForm" novalidate>
          ${renderFormErrorHtml()}
          ${isMissingCat ? `<div class="section-hint" role="note">This favorite's previous category was removed. Choose an active category before saving.</div>` : ''}
          <label class="field">
            <span class="field__label">Preset Name</span>
            <input type="text" id="favName" maxlength="100" value="${escapeHtml(existing ? existing.name : '')}" placeholder="e.g. Coffee, BTS" required>
          </label>
          <label class="field">
            <span class="field__label">Default Amount in THB (optional)</span>
            <input type="text" id="favAmount" inputmode="decimal" value="${escapeHtml(amountValue)}" placeholder="Leave blank for any amount" autocomplete="off">
          </label>
          <label class="field">
            <span class="field__label">Category</span>
            <select id="favCategory" required>${categoryOptionsHtml(isMissingCat ? '' : (existing ? existing.category : ''))}</select>
          </label>
          <label class="field">
            <span class="field__label">Merchant (optional)</span>
            <div class="field__row">
              <select id="favMerchant">${merchantOptionsHtml(existingMerchant, existingMerchant)}</select>
              <button type="button" class="btn btn--outline merchant-add-btn" data-action="addMerchantInline" data-target="favMerchant" aria-label="Add new merchant">+</button>
            </div>
          </label>
          <label class="field">
            <span class="field__label">Note (optional)</span>
            <textarea id="favNote" rows="2" maxlength="500" placeholder="Add a default note&hellip;">${escapeHtml(existing ? (existing.note || '') : '')}</textarea>
          </label>
          <div class="form-actions">
            ${isEdit ? `<button type="button" class="btn btn--danger" id="deleteFavBtn">Delete</button>` : ''}
            <button type="button" class="btn btn--ghost" id="cancelFavBtn">Cancel</button>
            <button type="submit" class="btn btn--primary">Save</button>
          </div>
        </form>`,
      afterRender() {
        const form = document.getElementById('favoriteForm');
        const guard = createSubmitGuard(form);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!guard.lock()) return;
          const payload = {
            name: document.getElementById('favName').value,
            amount: document.getElementById('favAmount').value,
            category: document.getElementById('favCategory').value,
            merchant: document.getElementById('favMerchant').value,
            note: document.getElementById('favNote').value
          };
          const res = isEdit ? Store.updateFavorite(existing.id, payload) : Store.addFavorite(payload);
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          showToast(res.warning || (isEdit ? 'Favorite updated.' : 'Favorite saved.'), !!res.warning);
          goBack();
        });
        document.getElementById('cancelFavBtn').addEventListener('click', () => {
          if (guard.isLocked()) return;
          goBack();
        });
        const delBtn = document.getElementById('deleteFavBtn');
        if (delBtn && existing) {
          delBtn.addEventListener('click', async () => {
            if (!guard.lock()) return;
            const confirmed = await showConfirm(
              `Delete favorite "${existing.name}"? Saved expenses will not be affected.`,
              { danger: true, yesLabel: 'Delete' }
            );
            if (!confirmed) { guard.unlock(); return; }
            const res = Store.deleteFavorite(existing.id);
            if (!res.ok) { guard.unlock(); showToast(res.error, true); return; }
            showToast(res.deleted === false ? 'Favorite already deleted.' : 'Favorite deleted.');
            goBack();
          });
        }
      }
    };
  },

  recurringManage() {
    const today = Store.todayISO();
    const presets = Store.getRecurringPresets();
    const dueItems = Store.getDueRecurringPresets(today);
    const dueIds = new Set(dueItems.map(r => r.id));
    const upcomingItems = presets.filter(r => !r.paused && !dueIds.has(r.id));
    const pausedItems = presets.filter(r => r.paused);
    const selectableSet = new Set(Store.getSelectableCategories());
    const freqLabel = (f) => f === 'weekly' ? 'Weekly' : (f === 'yearly' ? 'Yearly' : 'Monthly');

    const renderCard = (r, mode) => {
      const hasActiveCat = Boolean(r.category && selectableSet.has(r.category));
      const catMeta = hasActiveCat
        ? escapeHtml(r.category)
        : '<span class="fav-manage-row__warn">Category removed &mdash; tap to update</span>';
      const merchMeta = r.merchant ? ` &middot; ${escapeHtml(r.merchant)}` : '';
      const overdueCount = mode === 'due' ? Store.countOverduePeriods(r, today) : 0;
      const dueBadge = mode === 'due'
        ? `<span class="rec-card__badge rec-card__badge--due">Due ${escapeHtml(formatDateDisplay(r.nextDueDate))} &middot; ${freqLabel(r.frequency)}${overdueCount > 1 ? ` &middot; ${overdueCount} overdue` : ''}</span>`
        : `<span class="rec-card__badge">${mode === 'paused' ? 'Paused &middot; ' : ''}Next: ${escapeHtml(formatDateDisplay(r.nextDueDate))} &middot; ${freqLabel(r.frequency)}</span>`;
      const actionsHtml = mode === 'due'
        ? `<button type="button" class="btn btn--primary" data-action="recordRecurring" data-id="${escapeHtml(r.id)}">Record</button>
           <button type="button" class="btn btn--ghost" data-action="skipRecurring" data-id="${escapeHtml(r.id)}">Skip</button>
           ${overdueCount > 1 ? `<button type="button" class="btn btn--ghost" data-action="skipAllRecurring" data-id="${escapeHtml(r.id)}">Skip All</button>` : ''}`
        : (mode === 'paused'
          ? `<button type="button" class="btn btn--outline" data-action="toggleRecurringPause" data-id="${escapeHtml(r.id)}" data-paused="false">Resume</button>`
          : `<button type="button" class="btn btn--ghost" data-action="toggleRecurringPause" data-id="${escapeHtml(r.id)}" data-paused="true">Pause</button>`);
      return `
        <li class="rec-card${mode === 'due' ? ' rec-card--due' : ''}">
          <button type="button" class="rec-card__main" data-action="nav" data-view="recurringForm" data-id="${escapeHtml(r.id)}">
            <span class="rec-card__top">
              <span class="fav-manage-row__name">${escapeHtml(r.name)}</span>
              <span class="rec-card__amt">${formatTHB(r.amount)}</span>
            </span>
            <span class="fav-manage-row__meta">${catMeta}${merchMeta}</span>
            ${dueBadge}
          </button>
          <div class="rec-card__actions">${actionsHtml}</div>
        </li>`;
    };

    return {
      title: 'Recurring Expenses',
      back: true,
      html: `
        <button type="button" class="btn btn--primary home-add-cta" data-action="nav" data-view="recurringForm">
          <span class="home-add-cta__plus" aria-hidden="true">+</span>
          <span>New Recurring</span>
        </button>
        <p class="section-hint">Due bills are checked when you open the app (iOS PWAs cannot run background jobs while closed). Nothing is recorded automatically without your confirmation.</p>
        ${presets.length === 0 ? `<div class="empty-state">No recurring expense presets yet. Add rent, phone bills, or subscriptions to track due dates.</div>` : `
          ${dueItems.length ? `<section class="backup-section"><h2 class="section-title">Due Now</h2><ul class="rec-list">${dueItems.map(r => renderCard(r, 'due')).join('')}</ul></section>` : ''}
          ${upcomingItems.length ? `<section class="backup-section"><h2 class="section-title">Upcoming</h2><ul class="rec-list">${upcomingItems.map(r => renderCard(r, 'upcoming')).join('')}</ul></section>` : ''}
          ${pausedItems.length ? `<section class="backup-section"><h2 class="section-title">Paused</h2><ul class="rec-list">${pausedItems.map(r => renderCard(r, 'paused')).join('')}</ul></section>` : ''}
        `}`
    };
  },

  recurringForm(p) {
    const isEdit = Boolean(p && p.id);
    const existing = isEdit ? Store.getRecurringPresets().find(r => r.id === p.id) : null;
    if (isEdit && !existing) {
      return {
        title: 'Edit Recurring',
        back: true,
        html: `<div class="empty-state">This recurring preset no longer exists.</div>`
      };
    }
    const today = Store.todayISO();
    const selectableCategories = Store.getSelectableCategories();
    const isMissingCat = Boolean(existing && (!existing.category || !selectableCategories.includes(existing.category)));
    const amountValue = existing
      ? (existing.amount % 1 === 0 ? String(existing.amount) : existing.amount.toFixed(2))
      : '';
    const existingMerchant = existing ? (existing.merchant || '') : '';
    const freq = existing ? existing.frequency : 'monthly';
    const nextDue = existing ? existing.nextDueDate : today;
    return {
      title: isEdit ? 'Edit Recurring' : 'New Recurring',
      back: true,
      html: `
        <form class="form" id="recurringForm" novalidate>
          ${renderFormErrorHtml()}
          ${isMissingCat ? `<div class="section-hint" role="note">This preset's previous category was removed. Choose an active category before saving.</div>` : ''}
          <label class="field">
            <span class="field__label">Name</span>
            <input type="text" id="recName" maxlength="100" value="${escapeHtml(existing ? existing.name : '')}" placeholder="e.g. Internet, Rent, Spotify" required>
          </label>
          <label class="field">
            <span class="field__label">Expected Amount (THB)</span>
            <input type="text" id="recAmount" inputmode="decimal" value="${escapeHtml(amountValue)}" placeholder="0.00" autocomplete="off" required>
          </label>
          <label class="field">
            <span class="field__label">Frequency</span>
            <select id="recFrequency" required>
              <option value="weekly"${freq === 'weekly' ? ' selected' : ''}>Weekly</option>
              <option value="monthly"${freq === 'monthly' ? ' selected' : ''}>Monthly</option>
              <option value="yearly"${freq === 'yearly' ? ' selected' : ''}>Yearly</option>
            </select>
          </label>
          <label class="field">
            <span class="field__label">Next Due Date</span>
            <input type="date" id="recNextDue" value="${escapeHtml(nextDue)}" required>
          </label>
          <label class="field">
            <span class="field__label">Category</span>
            <select id="recCategory" required>${categoryOptionsHtml(isMissingCat ? '' : (existing ? existing.category : ''))}</select>
          </label>
          <label class="field">
            <span class="field__label">Merchant (optional)</span>
            <div class="field__row">
              <select id="recMerchant">${merchantOptionsHtml(existingMerchant, existingMerchant)}</select>
              <button type="button" class="btn btn--outline merchant-add-btn" data-action="addMerchantInline" data-target="recMerchant" aria-label="Add new merchant">+</button>
            </div>
          </label>
          <label class="field">
            <span class="field__label">Note (optional)</span>
            <textarea id="recNote" rows="2" maxlength="500" placeholder="Add a default note&hellip;">${escapeHtml(existing ? (existing.note || '') : '')}</textarea>
          </label>
          <div class="form-actions">
            ${isEdit ? `<button type="button" class="btn btn--danger" id="deleteRecBtn">Delete</button>` : ''}
            <button type="button" class="btn btn--ghost" id="cancelRecBtn">Cancel</button>
            <button type="submit" class="btn btn--primary">Save</button>
          </div>
        </form>`,
      afterRender() {
        const form = document.getElementById('recurringForm');
        const guard = createSubmitGuard(form);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!guard.lock()) return;
          const payload = {
            name: document.getElementById('recName').value,
            amount: document.getElementById('recAmount').value,
            frequency: document.getElementById('recFrequency').value,
            nextDueDate: document.getElementById('recNextDue').value,
            category: document.getElementById('recCategory').value,
            merchant: document.getElementById('recMerchant').value,
            note: document.getElementById('recNote').value
          };
          const res = isEdit ? Store.updateRecurringPreset(existing.id, payload) : Store.addRecurringPreset(payload);
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          showToast(res.warning || (isEdit ? 'Recurring preset updated.' : 'Recurring preset saved.'), !!res.warning);
          goBack();
        });
        document.getElementById('cancelRecBtn').addEventListener('click', () => {
          if (guard.isLocked()) return;
          goBack();
        });
        const delBtn = document.getElementById('deleteRecBtn');
        if (delBtn && existing) {
          delBtn.addEventListener('click', async () => {
            if (!guard.lock()) return;
            const confirmed = await showConfirm(
              `Delete recurring preset "${existing.name}"? Previously saved expenses will not be affected.`,
              { danger: true, yesLabel: 'Delete' }
            );
            if (!confirmed) { guard.unlock(); return; }
            const res = Store.deleteRecurringPreset(existing.id);
            if (!res.ok) { guard.unlock(); showToast(res.error, true); return; }
            showToast(res.deleted === false ? 'Recurring preset already deleted.' : 'Recurring preset deleted.');
            goBack();
          });
        }
      }
    };
  },

  categoriesMenu() {
    return {
      title: 'Categories, Merchants & Favorites',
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
        </section>
        <section class="backup-section">
          <h2 class="section-title">Favorites</h2>
          <nav class="menu-list">
            <button class="menu-item" data-action="nav" data-view="favoritesManage">
              <span>Quick Favorites</span><span class="chev">&#8250;</span>
            </button>
          </nav>
        </section>
        <section class="backup-section">
          <h2 class="section-title">Category Suggestions</h2>
          <nav class="menu-list">
            <button class="menu-item" data-action="nav" data-view="categoryRulesManage">
              <span>Learned Category Rules</span><span class="chev">&#8250;</span>
            </button>
          </nav>
        </section>`
    };
  },

  categoryRulesManage() {
    const rules = Store.getCategoryRules();
    return {
      title: 'Learned Category Rules',
      back: true,
      html: rules.length ? `
        <p class="section-hint">Saving an expense with a merchant remembers its category preference locally. Removing a rule does not change past expenses.</p>
        <ul class="fav-manage-list">
          ${rules.map(r => `
            <li class="rule-row">
              <div class="rule-row__info">
                <span class="fav-manage-row__name">${escapeHtml(r.merchant)}</span>
                <span class="fav-manage-row__meta">&rarr; ${escapeHtml(r.category)}</span>
              </div>
              <button type="button" class="btn btn--danger rule-row__remove" data-action="deleteCategoryRule" data-merchant="${escapeHtml(r.merchant)}" aria-label="Remove rule for ${escapeHtml(r.merchant)}">Remove</button>
            </li>`).join('')}
        </ul>
        <div class="form-actions rule-clear-actions">
          <button type="button" class="btn btn--danger" data-action="clearCategoryRules">Clear All Rules</button>
        </div>` : `<div class="empty-state">No learned category rules yet. Saving an expense with a merchant automatically remembers its category here.</div>`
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
            const rangeText = (sm && em) ? ` in ${escapeHtml(monthLabel(sm))} &ndash; ${escapeHtml(monthLabel(em))}` : '';
            resultsContainer.innerHTML = `<div class="empty-state">No matching expenses found${rangeText}.</div>`;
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
    const today = Store.todayISO();
    const maxDate = record.date > today ? record.date : today;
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
            <input type="text" id="editAmount" inputmode="decimal" autocomplete="off" spellcheck="false" value="${escapeHtml(record.amount)}" required>
            <div id="editAmountPreview" class="amount-preview" aria-live="polite" hidden></div>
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
        const editAmtInput = document.getElementById('editAmount');
        const editAmtPreview = document.getElementById('editAmountPreview');
        if (editAmtInput && editAmtPreview) {
          editAmtInput.addEventListener('input', () => {
            clearFormError();
            updateAmountPreview(editAmtInput, editAmtPreview, null);
          });
        }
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
          const rawAmount = document.getElementById('editAmount').value;
          let amount = rawAmount;
          if (String(rawAmount ?? '').trim()) {
            const calc = AmountCalc.evaluate(rawAmount);
            if (!calc.ok) { guard.unlock(); showFormError(calc.error); return; }
            amount = calc.formatted;
          }
          const category = document.getElementById('editCategory').value;
          const merchant = document.getElementById('editMerchant').value;
          const note = document.getElementById('editNote').value;
          const res = Store.updateExpense(record.id, { date, amount, category, merchant, note });
          if (!res.ok) { guard.unlock(); showFormError(res.error); return; }
          const warnings = [];
          if (res.warning) warnings.push(res.warning);
          if (merchant && merchant.trim()) {
            const ruleRes = rememberMerchantCategory(merchant.trim(), category);
            if (!ruleRes.ok) warnings.push(ruleRes.error || 'Could not update category rule.');
          }
          const warningMessage = warnings.length ? warnings.join(' ') : '';
          showToast(warningMessage || 'Expense updated.', !!warningMessage);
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
          <button class="menu-item" data-action="nav" data-view="spendingInsights">
            <span>Spending Insights</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="nav" data-view="calendarView">
            <span>Calendar View</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="displayToday" data-mode="display">
            <span>Display Today</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="currentMonth" data-mode="display">
            <span>Display Current Month</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="recentMonths" data-months="2" data-mode="display">
            <span>Display Previous 2 Months</span><span class="chev">&#8250;</span>
          </button>
          <button class="menu-item" data-action="recentMonths" data-months="3" data-mode="display">
            <span>Display Previous 3 Months</span><span class="chev">&#8250;</span>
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

  spendingInsights(p) {
    const month = isValidIsoMonthString(p && p.month) ? p.month : Store.currentMonthISO();
    const prevMonth = Store.getPreviousMonthISO(month);
    const nextMonth = nextMonthISO(month);
    const insights = Store.getSpendingInsights(month);
    const periodStart = `${month}-01`;
    const periodEnd = lastDayOfMonthISO(month);
    const maxCatTotal = insights.categories.length ? insights.categories[0].total : 1;

    const isMtd = insights.comparisonBasis === 'month-to-date' && insights.elapsedDay !== null;
    const prevBasisSuffix = isMtd
      ? ` (1&ndash;${escapeHtml(insights.elapsedDay)}, ${escapeHtml(formatTHB(insights.prevTotal))})`
      : ` (${escapeHtml(formatTHB(insights.prevTotal))})`;
    const prevBasisLabel = isMtd
      ? `${escapeHtml(monthLabel(prevMonth))} (days 1&ndash;${escapeHtml(insights.elapsedDay)})`
      : escapeHtml(monthLabel(prevMonth));

    const deltaHtml = insights.prevTotal > 0
      ? `<div class="insight-delta">
          ${escapeHtml(formatSignedTHB(insights.deltaAmount))}
          (${insights.deltaPercent > 0 ? '+' : ''}${escapeHtml(insights.deltaPercent)}%)
          vs ${escapeHtml(monthLabel(prevMonth))}${prevBasisSuffix}
        </div>`
      : `<div class="insight-delta">No expenses in ${prevBasisLabel}.</div>`;

    return {
      title: 'Spending Insights',
      back: true,
      html: `
        <div class="month-nav-bar">
          <button type="button" class="btn btn--ghost month-nav-btn" data-action="shiftInsightsMonth" data-month="${escapeHtml(prevMonth)}" aria-label="Previous month">&#8592;</button>
          <input type="month" id="insightsMonthPicker" class="month-nav-picker" value="${escapeHtml(month)}" aria-label="Select insights month">
          <button type="button" class="btn btn--ghost month-nav-btn" data-action="shiftInsightsMonth" data-month="${escapeHtml(nextMonth)}" aria-label="Next month">&#8594;</button>
        </div>
        <div class="period-label">${escapeHtml(monthLabel(month))} vs ${prevBasisLabel} &middot; THB</div>
        <button type="button" class="insight-summary-card" data-action="nav" data-view="expensesList" data-month="${escapeHtml(month)}">
          <div class="insight-summary-card__top">
            <span class="insight-summary-card__label">Total Spent (THB)</span>
            <span class="insight-summary-card__count">${insights.count} item${insights.count === 1 ? '' : 's'}</span>
          </div>
          <div class="insight-summary-card__value">${formatTHB(insights.currentTotal)}</div>
          ${deltaHtml}
        </button>
        ${insights.count === 0 ? `<div class="empty-state">No expenses recorded in ${escapeHtml(monthLabel(month))}.</div>` : `
          ${insights.notableChanges.length ? `
          <section class="backup-section">
            <h2 class="section-title">Notable Changes</h2>
            <p class="section-hint">Categories changing by at least &#3647;500 and 20% compared to ${prevBasisLabel}.</p>
            <ul class="insight-cat-list">
              ${insights.notableChanges.map(c => `
                <li>
                  <button type="button" class="insight-change-row" data-action="nav" data-view="filteredExpenses" data-start="${escapeHtml(periodStart)}" data-end="${escapeHtml(periodEnd)}" data-category="${escapeHtml(c.category)}">
                    <span class="insight-cat-row__name">${escapeHtml(c.category)}</span>
                    <span class="insight-change-row__delta">${escapeHtml(formatSignedTHB(c.deltaAmount))} (${c.deltaPercent > 0 ? '+' : ''}${escapeHtml(c.deltaPercent)}%)</span>
                  </button>
                </li>`).join('')}
            </ul>
          </section>` : ''}
          <section class="backup-section">
            <h2 class="section-title">By Category</h2>
            <ul class="insight-cat-list">
              ${insights.categories.map(r => `
                <li>
                  <button type="button" class="insight-cat-row" data-action="nav" data-view="filteredExpenses" data-start="${escapeHtml(periodStart)}" data-end="${escapeHtml(periodEnd)}" data-category="${escapeHtml(r.category)}">
                    <span class="insight-cat-row__top">
                      <span class="insight-cat-row__name">${escapeHtml(r.category)}</span>
                      <span class="insight-cat-row__amt">${formatTHB(r.total)} <span class="insight-cat-row__share">(${escapeHtml(r.sharePercent)}%)</span></span>
                    </span>
                    <progress class="insight-bar" value="${escapeHtml(r.total)}" max="${escapeHtml(maxCatTotal || 1)}" aria-hidden="true"></progress>
                  </button>
                </li>`).join('')}
            </ul>
          </section>
          <section class="backup-section">
            <h2 class="section-title">Largest Expenses</h2>
            <ul class="expense-list">
              ${insights.largestExpenses.map(e => `
                <li><button type="button" class="expense-row" data-action="nav" data-view="expenseEdit" data-id="${escapeHtml(e.id)}">
                  <span class="expense-row__main">
                    <span class="expense-row__cat">${escapeHtml(e.category)}${e.merchant ? ` <span class="expense-row__merchant">&middot; ${escapeHtml(e.merchant)}</span>` : ''}</span>
                    <span class="expense-row__date">${formatDateDisplay(e.date)}</span>
                    ${e.note ? `<span class="expense-row__note">${escapeHtml(e.note)}</span>` : ''}
                  </span>
                  <span class="expense-row__amt">${formatTHB(e.amount)}</span>
                </button></li>`).join('')}
            </ul>
          </section>
        `}`,
      afterRender() {
        const picker = document.getElementById('insightsMonthPicker');
        if (picker) {
          picker.addEventListener('change', (e) => {
            if (isValidIsoMonthString(e.target.value)) {
              replaceTop('spendingInsights', { month: e.target.value });
            }
          });
        }
      }
    };
  },

  calendarView(p) {
    const today = Store.todayISO();
    const month = isValidIsoMonthString(p && p.month) ? p.month : Store.currentMonthISO();
    const prevMonth = Store.getPreviousMonthISO(month);
    const nextMonth = nextMonthISO(month);
    const cal = Store.getCalendarMonthSummary(month);
    const activeDates = Object.keys(cal.days).sort();

    let selectedDate = '';
    if (p && isValidIsoDateString(p.selectedDate) && p.selectedDate.slice(0, 7) === month) {
      selectedDate = p.selectedDate;
    } else if (today.slice(0, 7) === month) {
      selectedDate = today;
    } else if (activeDates.length) {
      selectedDate = activeDates[activeDates.length - 1];
    } else {
      selectedDate = `${month}-01`;
    }

    const [y, m] = month.split('-').map(Number);
    const firstDate = new Date(0);
    firstDate.setHours(0, 0, 0, 0);
    firstDate.setFullYear(y, m - 1, 1);
    const firstWeekday = firstDate.getDay();
    const daysInMonth = Number(lastDayOfMonthISO(month).split('-')[2]);

    const spacers = Array.from({ length: firstWeekday }, () => '<div class="cal-spacer" aria-hidden="true"></div>').join('');
    const dayCells = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      const info = cal.days[iso];
      const isToday = iso === today;
      const isSelected = iso === selectedDate;
      const classes = ['cal-day'];
      if (info) classes.push('cal-day--has-spend');
      if (isToday) classes.push('cal-day--today');
      if (isSelected) classes.push('cal-day--selected');
      const aria = info
        ? `${formatDateDisplay(iso)}: ${formatTHB(info.total)}, ${info.count} expense${info.count === 1 ? '' : 's'}`
        : `${formatDateDisplay(iso)}: no expenses`;
      dayCells.push(
        `<button type="button" class="${classes.join(' ')}" data-action="selectCalendarDay" data-date="${escapeHtml(iso)}" aria-pressed="${isSelected ? 'true' : 'false'}" aria-label="${escapeHtml(aria)}">` +
          `<span class="cal-day__num">${d}</span>` +
          (info ? `<span class="cal-day__meta" aria-hidden="true">&bull;${escapeHtml(formatCompactTHB(info.total))}</span>` : '') +
        `</button>`
      );
    }

    const dayItems = Store.getExpensesForDate(selectedDate);
    const dayTotal = Store.grandTotal(dayItems);

    return {
      title: 'Calendar View',
      back: true,
      html: `
        <div class="month-nav-bar">
          <button type="button" class="btn btn--ghost month-nav-btn" data-action="shiftCalendarMonth" data-month="${escapeHtml(prevMonth)}" aria-label="Previous month">&#8592;</button>
          <div class="month-nav-title">
            <div class="month-nav-title__month">${escapeHtml(monthLabel(month))}</div>
            <div class="month-nav-title__total">${formatTHB(cal.monthTotal)} &middot; ${cal.count} item${cal.count === 1 ? '' : 's'}</div>
          </div>
          <button type="button" class="btn btn--ghost month-nav-btn" data-action="shiftCalendarMonth" data-month="${escapeHtml(nextMonth)}" aria-label="Next month">&#8594;</button>
        </div>
        <div class="cal-card">
          <div class="cal-weekdays" aria-hidden="true">
            <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
          </div>
          <div class="cal-grid" role="group" aria-label="${escapeHtml(monthLabel(month))} expenses calendar">
            ${spacers}${dayCells.join('')}
          </div>
        </div>
        <section class="cal-day-panel" id="calendarDayPanel" aria-labelledby="calendarDayTitle">
          <div class="cal-day-panel__header">
            <h2 class="section-title" id="calendarDayTitle">${escapeHtml(formatDateDisplay(selectedDate))}</h2>
            <span class="cal-day-panel__total">${formatTHB(dayTotal)}</span>
          </div>
          ${dayItems.length ? `
          <ul class="expense-list">
            ${dayItems.map(e => `
              <li><button type="button" class="expense-row ${e.date === today ? 'expense-row--today' : ''}" data-action="nav" data-view="expenseEdit" data-id="${escapeHtml(e.id)}">
                <span class="expense-row__main">
                  <span class="expense-row__cat">${escapeHtml(e.category)}${e.merchant ? ` <span class="expense-row__merchant">&middot; ${escapeHtml(e.merchant)}</span>` : ''}</span>
                  ${e.note ? `<span class="expense-row__note">${escapeHtml(e.note)}</span>` : ''}
                </span>
                <span class="expense-row__amt">${formatTHB(e.amount)}</span>
              </button></li>`).join('')}
          </ul>` : `<div class="empty-state">No expenses on ${escapeHtml(formatDateDisplay(selectedDate))}.</div>`}
        </section>`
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
    const currentTheme = Store.getTheme();
    const pickerValue = /^#[0-9A-Fa-f]{6}$/.test(currentColor)
      ? currentColor
      : (Store.DEFAULT_ACCENT_COLOR || '#0866CB');
    const renderThemeCards = (mode) => THEME_PRESETS
      .filter(t => t.mode === mode)
      .map(t => {
        const isSelected = t.id === currentTheme;
        return `<button type="button" class="theme-card${isSelected ? ' theme-card--selected' : ''}" data-theme-preset="${escapeHtml(t.id)}" aria-pressed="${isSelected ? 'true' : 'false'}">
          <span class="theme-card__preview" data-preview-theme="${escapeHtml(t.id)}" aria-hidden="true">
            <span class="theme-card__bar"></span>
            <span class="theme-card__dot"></span>
          </span>
          <span class="theme-card__name">${escapeHtml(t.name)}</span>
        </button>`;
      }).join('');
    return {
      title: 'Themes',
      back: true,
      html: `
        <form class="form" id="changeColorForm" novalidate>
          ${renderFormErrorHtml()}
          <label class="field">
            <span class="field__label">Theme Accent Color</span>
            <div class="color-picker-row">
              <input type="color" id="colorPicker" value="${escapeHtml(pickerValue)}">
              <input type="text" id="colorHex" value="${escapeHtml(currentColor)}" maxlength="7" placeholder="#0866CB" autocomplete="off" spellcheck="false">
            </div>
          </label>
          <section class="theme-group" aria-labelledby="brightThemesHeading">
            <h2 id="brightThemesHeading" class="field__label theme-group__title">Bright Themes</h2>
            <div class="theme-grid">
              ${renderThemeCards('light')}
            </div>
          </section>
          <section class="theme-group" aria-labelledby="darkThemesHeading">
            <h2 id="darkThemesHeading" class="field__label theme-group__title">Dark Themes</h2>
            <div class="theme-grid">
              ${renderThemeCards('dark')}
            </div>
          </section>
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
        const guard = createSubmitGuard(form);
        let selectedThemeId = currentTheme;

        const syncThemeSelectionUI = () => {
          Array.from(appEl.querySelectorAll('.theme-card')).forEach(btn => {
            const active = btn.dataset.themePreset === selectedThemeId;
            btn.classList.toggle('theme-card--selected', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
        };

        if (form) {
          form.addEventListener('click', (e) => {
            const card = e && e.target && typeof e.target.closest === 'function'
              ? e.target.closest('[data-theme-preset]')
              : null;
            if (!card) return;
            const preset = getThemePreset(card.dataset.themePreset);
            selectedThemeId = preset.id;
            picker.value = preset.accent;
            hexInput.value = preset.accent.toUpperCase();
            syncThemeSelectionUI();
            applyTheme(selectedThemeId, preset.accent);
          });
        }

        picker.addEventListener('input', (e) => {
          const val = e.target.value;
          hexInput.value = val.toUpperCase();
          applyTheme(selectedThemeId, val);
        });

        hexInput.addEventListener('input', (e) => {
          let val = e.target.value.trim();
          if (val && !val.startsWith('#')) val = '#' + val;
          if (/^#[0-9A-Fa-f]{6}$/.test(val)) {
            picker.value = val;
            applyTheme(selectedThemeId, val);
          }
        });

        cancelBtn.addEventListener('click', () => {
          if (guard.isLocked()) return;
          applyTheme(currentTheme, currentColor);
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
          const res = Store.commitTheme(selectedThemeId, val);
          if (!res.ok) {
            guard.unlock();
            showFormError(res.error);
            return;
          }
          applyTheme(selectedThemeId, val);
          showToast('Theme saved.');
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
            const maxMb = Store.MAX_BACKUP_MB || Math.round(Store.MAX_BACKUP_BYTES / (1024 * 1024));
            e.target.value = '';
            showToast(`Backup file is too large to restore (maximum ${maxMb} MB).`, true);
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
          applyTheme();
          showToast('Data restored.');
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
    const params = { ...actionEl.dataset };
    delete params.action;
    delete params.view;
    navigate(targetView, params);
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
      const probe = await fetch(`./manifest.json?probe=${Date.now()}`, {
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {})
      });
      if (probe && probe.ok) {
        const contentType = probe.headers && typeof probe.headers.get === 'function'
          ? (probe.headers.get('content-type') || '')
          : '';
        if (!contentType || /json/i.test(contentType)) {
          const manifestData = typeof probe.json === 'function' ? await probe.json() : null;
          probeOk = Boolean(manifestData && manifestData.name === 'Expense Tracker' && manifestData.start_url);
        }
      }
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
    const { start, end } = recentMonthsRange(1);
    if (actionEl.dataset.mode === 'csv') {
      navigate('csvTypeChoice', { start, end, returnTo: 'summaryMenu' });
    } else {
      navigate('summaryResult', { start, end });
    }
    return;
  }

  if (action === 'recentMonths') {
    const months = Number(actionEl.dataset.months);
    if (!Number.isInteger(months) || months < 1) return;
    const { start, end } = recentMonthsRange(months);
    if (actionEl.dataset.mode === 'csv') {
      navigate('csvTypeChoice', { start, end, returnTo: 'summaryMenu' });
    } else {
      navigate('summaryResult', { start, end });
    }
    return;
  }

  if (action === 'shiftInsightsMonth') {
    const targetMonth = actionEl.dataset.month;
    if (!isValidIsoMonthString(targetMonth)) return;
    replaceTop('spendingInsights', { month: targetMonth });
    return;
  }

  if (action === 'shiftCalendarMonth') {
    const targetMonth = actionEl.dataset.month;
    if (!isValidIsoMonthString(targetMonth)) return;
    replaceTop('calendarView', { month: targetMonth });
    return;
  }

  if (action === 'selectCalendarDay') {
    const targetDate = actionEl.dataset.date;
    if (!isValidIsoDateString(targetDate)) return;
    topScreen().selectedDate = targetDate;
    syncBrowserHistory(true);
    render();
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
    const res = Store.exportBackupSafe();
    if (!res.ok) {
      showToast(res.error || 'Storage needs recovery. Export raw recovery data instead.', true);
      render();
      return;
    }
    downloadTextFile(`expense_tracker_backup_${Store.todayISO()}.json`, 'application/json', res.content);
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

  if (action === 'applyFavorite') {
    const favId = actionEl.dataset.id;
    const fav = Store.getFavorites().find(f => f.id === favId);
    if (!fav) {
      showToast('Favorite preset not found.', true);
      return;
    }
    const amtInput = document.getElementById('expAmount');
    const catSelect = document.getElementById('expCategory');
    const merchSelect = document.getElementById('expMerchant');
    const noteInput = document.getElementById('expNote');
    if (amtInput) {
      amtInput.value = typeof fav.amount === 'number'
        ? (fav.amount % 1 === 0 ? String(fav.amount) : fav.amount.toFixed(2))
        : '';
    }
    let needsCategoryWarning = false;
    if (catSelect) {
      const hasActiveCat = Boolean(fav.category && Store.getSelectableCategories().includes(fav.category));
      if (hasActiveCat) {
        catSelect.value = fav.category;
        addExpenseSuggestionState.manualChosen = true;
      } else {
        catSelect.value = '';
        needsCategoryWarning = true;
      }
    }
    if (merchSelect) {
      const merchName = fav.merchant || '';
      if (merchName && !Store.merchantExists(merchName)) {
        merchSelect.innerHTML = merchantOptionsHtml(merchName, merchName);
      }
      merchSelect.value = merchName;
    }
    if (noteInput) {
      noteInput.value = fav.note || '';
    }
    Array.from(appEl.querySelectorAll('.fav-chip')).forEach(btn => {
      const active = btn.dataset.id === favId;
      btn.classList.toggle('fav-chip--active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    clearFormError();
    syncAddExpenseControls();
    refreshCategorySuggestion();
    if (needsCategoryWarning) {
      showToast('Favorite applied. Choose a category before saving.');
    }
    return;
  }

  if (action === 'moveFavorite') {
    const res = Store.moveFavorite(actionEl.dataset.id, actionEl.dataset.dir);
    if (!res.ok) { showToast(res.error, true); return; }
    if (res.moved) render();
    return;
  }

  if (action === 'addSuggestedFavorite') {
    const res = Store.addFavorite({
      name: actionEl.dataset.name,
      amount: actionEl.dataset.amount,
      category: actionEl.dataset.category,
      merchant: actionEl.dataset.merchant || '',
      note: ''
    });
    if (!res.ok) { showToast(res.error, true); return; }
    showToast(res.warning || 'Favorite added.', !!res.warning);
    render();
    return;
  }

  if (action === 'keypadKey') {
    const amtInput = document.getElementById('expAmount');
    if (!amtInput || amtInput.disabled) return;
    if (actionEl && actionEl.classList && actionEl.classList.contains('numpad__key')) {
      pulseNumpadKey(actionEl);
    }
    const key = actionEl.dataset.key;
    if (key === '=') {
      if (AmountCalc.hasOperator(amtInput.value)) {
        const calc = AmountCalc.evaluate(amtInput.value);
        if (!calc.ok) {
          showFormError(calc.error);
          syncAddExpenseControls();
          return;
        }
        amtInput.value = calc.formatted;
      }
      clearFormError();
      syncAddExpenseControls();
      return;
    }
    amtInput.value = AmountCalc.applyKeypadKey(amtInput.value, key);
    clearFormError();
    syncAddExpenseControls();
    return;
  }

  if (action === 'openDateSheet') {
    openAddSheet('dateSheet');
    return;
  }

  if (action === 'openDetailsSheet') {
    openAddSheet('detailsSheet');
    return;
  }

  if (action === 'openCategorySheet') {
    openAddSheet('categorySheet');
    return;
  }

  if (action === 'openQuickTypeSheet') {
    openAddSheet('quickTypeSheet', 'nlQuickInput');
    return;
  }

  if (action === 'openAddMoreSheet') {
    openAddSheet('addMoreSheet');
    return;
  }

  if (action === 'openSlipAction') {
    if (activeSlipPreview) {
      openAddSheet('slipSheet');
    } else {
      const input = document.getElementById('slipFileInput');
      if (input) input.click();
    }
    return;
  }

  if (action === 'closeSheet') {
    closeAllAddSheets();
    return;
  }

  if (action === 'goHome') {
    closeAllAddSheets();
    goHome();
    return;
  }

  if (action === 'chooseSlipFile') {
    const input = document.getElementById('slipFileInput');
    if (input) input.click();
    return;
  }

  if (action === 'cancelSlipOcr') {
    cancelActiveSlipOcr();
    const progress = document.getElementById('slipOcrProgress');
    if (progress) {
      progress.value = 0;
      progress.hidden = true;
    }
    const cancelBtn = document.getElementById('slipCancelOcrBtn');
    if (cancelBtn) cancelBtn.hidden = true;
    const panel = document.getElementById('slipPreviewPanel');
    const hintEl = document.getElementById('slipPrivacyHint');
    if (hintEl && panel && !panel.hidden) hintEl.hidden = false;
    const status = document.getElementById('slipPreviewStatus');
    if (status) status.textContent = 'Slip reading cancelled. Review the slip above and enter Date & Amount manually.';
    return;
  }

  if (action === 'clearSlipPreview') {
    clearSlipPreviewUI();
    closeAllAddSheets();
    return;
  }

  if (action === 'parseQuickEntry') {
    applyQuickEntryParse();
    return;
  }

  if (action === 'clearQuickEntry') {
    const nlInput = document.getElementById('nlQuickInput');
    const nlClearBtn = document.getElementById('nlClearBtn');
    const nlFeedback = document.getElementById('nlParseFeedback');
    if (nlInput) nlInput.value = '';
    if (nlClearBtn) nlClearBtn.hidden = true;
    if (nlFeedback) {
      nlFeedback.textContent = '';
      nlFeedback.classList.remove('nl-feedback--warn');
      nlFeedback.hidden = true;
    }
    return;
  }

  if (action === 'clearAmount') {
    const amtInput = document.getElementById('expAmount');
    if (!amtInput || amtInput.disabled) return;
    amtInput.value = '';
    clearFormError();
    syncAddExpenseControls();
    return;
  }

  if (action === 'setAddDate') {
    const dateInput = document.getElementById('expDate');
    const nextDate = actionEl.dataset.date;
    if (!dateInput || !isValidIsoDateString(nextDate)) return;
    dateInput.value = nextDate;
    clearFormError();
    syncAddExpenseControls();
    closeAllAddSheets();
    return;
  }

  if (action === 'selectCategory') {
    const catSelect = document.getElementById('expCategory');
    const category = actionEl.dataset.category;
    if (!catSelect || !category) return;
    catSelect.value = category;
    addExpenseSuggestionState.manualChosen = true;
    clearFormError();
    syncAddExpenseControls();
    refreshCategorySuggestion();
    closeAllAddSheets();
    return;
  }

  if (action === 'acceptCategorySuggestion') {
    const catSelect = document.getElementById('expCategory');
    const suggested = addExpenseSuggestionState.suggestedCategory;
    if (!catSelect || !suggested) return;
    if (!Store.getSelectableCategories().includes(suggested)) return;
    catSelect.value = suggested;
    addExpenseSuggestionState.manualChosen = true;
    clearFormError();
    syncAddExpenseControls();
    refreshCategorySuggestion();
    return;
  }

  if (action === 'dismissCategorySuggestion') {
    const merchEl = document.getElementById('expMerchant');
    const noteEl = document.getElementById('expNote');
    const suggested = addExpenseSuggestionState.suggestedCategory;
    if (suggested) {
      addExpenseSuggestionState.dismissedKey = `${merchEl ? merchEl.value : ''}|${noteEl ? noteEl.value : ''}|${suggested}`;
    }
    const banner = document.getElementById('catSuggestion');
    if (banner) banner.hidden = true;
    return;
  }

  if (action === 'deleteCategoryRule') {
    const merchant = actionEl.dataset.merchant;
    const res = Store.deleteCategoryRule(merchant);
    if (!res.ok) { showToast(res.error, true); return; }
    showToast(res.deleted ? 'Category rule removed.' : 'Rule already removed.');
    render();
    return;
  }

  if (action === 'clearCategoryRules') {
    if (asyncActionInFlight) return;
    asyncActionInFlight = true;
    const confirmed = await showConfirm('Clear all learned category rules? Past expenses will not be changed.', { danger: true, yesLabel: 'Clear all' });
    if (!confirmed) { asyncActionInFlight = false; return; }
    const res = Store.clearCategoryRules();
    asyncActionInFlight = false;
    if (!res.ok) { showToast(res.error, true); return; }
    showToast('Category rules cleared.');
    render();
    return;
  }

  if (action === 'recordRecurring') {
    const rec = Store.getRecurringPresets().find(r => r.id === actionEl.dataset.id);
    if (!rec) { showToast('Recurring preset not found.', true); return; }
    navigate('addExpense', { recurringId: rec.id, recurringDueDate: rec.nextDueDate });
    return;
  }

  if (action === 'skipRecurring') {
    if (asyncActionInFlight) return;
    const rec = Store.getRecurringPresets().find(r => r.id === actionEl.dataset.id);
    if (!rec) { showToast('Recurring preset not found.', true); return; }
    asyncActionInFlight = true;
    const confirmed = await showConfirm(
      `Skip "${rec.name}" due ${formatDateDisplay(rec.nextDueDate)} and move to the next period?`,
      { yesLabel: 'Skip' }
    );
    if (!confirmed) { asyncActionInFlight = false; return; }
    const res = Store.skipRecurringPeriod(rec.id);
    asyncActionInFlight = false;
    if (!res.ok) { showToast(res.error, true); return; }
    showToast(`Skipped to ${formatDateDisplay(res.record.nextDueDate)}.`);
    render();
    return;
  }

  if (action === 'skipAllRecurring') {
    if (asyncActionInFlight) return;
    const rec = Store.getRecurringPresets().find(r => r.id === actionEl.dataset.id);
    if (!rec) { showToast('Recurring preset not found.', true); return; }
    const count = Store.countOverduePeriods(rec);
    if (count <= 0) { render(); return; }
    asyncActionInFlight = true;
    const confirmed = await showConfirm(
      `Skip all ${count} overdue period${count === 1 ? '' : 's'} for "${rec.name}" and move to the next upcoming due date?`,
      { yesLabel: 'Skip all' }
    );
    if (!confirmed) { asyncActionInFlight = false; return; }
    const res = Store.skipAllOverdueRecurringPeriods(rec.id);
    asyncActionInFlight = false;
    if (!res.ok) { showToast(res.error, true); return; }
    showToast(`Skipped ${res.skippedCount} period${res.skippedCount === 1 ? '' : 's'} to ${formatDateDisplay(res.record.nextDueDate)}.`);
    render();
    return;
  }

  if (action === 'toggleRecurringPause') {
    const paused = actionEl.dataset.paused === 'true';
    const res = Store.setRecurringPaused(actionEl.dataset.id, paused);
    if (!res.ok) { showToast(res.error, true); return; }
    showToast(paused ? 'Recurring preset paused.' : 'Recurring preset resumed.');
    render();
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
        if (targetId === 'expMerchant') {
          syncAddExpenseControls();
          refreshCategorySuggestion();
        }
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
if (headerAddActions) {
  headerAddActions.addEventListener('click', (e) => {
    const actionEl = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-action]') : null;
    if (actionEl) handleAction(actionEl);
  });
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

let lastRenderedDate = Store.todayISO();

function renderUnbatched() {
  lastRenderedDate = Store.todayISO();
  cancelPendingSearchHistory();
  if (activeAddExpenseCleanup) {
    activeAddExpenseCleanup();
    activeAddExpenseCleanup = null;
  }
  releaseActiveSlipPreview();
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
    if (headerAddActions) headerAddActions.hidden = true;
    if (document.body && document.body.classList) document.body.classList.remove('is-add-expense-view');
    if (headerEl) headerEl.classList.remove('app-header--add-expense');
    if (appEl) appEl.classList.remove('app-main--add-expense');
    updateSlipHeaderIndicator();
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
    applyTheme();
  }
  const screen = Screens[screenState.view](screenState);
  if (Store.getRecoveryState()) return render();
  const isAdd = screenState.view === 'addExpense';
  if (document.body && document.body.classList) document.body.classList.toggle('is-add-expense-view', isAdd);
  if (headerEl) {
    headerEl.classList.toggle('app-header--expenses-list', screenState.view === 'expensesList');
    headerEl.classList.toggle('app-header--add-expense', isAdd);
  }
  if (appEl) appEl.classList.toggle('app-main--add-expense', isAdd);
  if (headerAddActions) headerAddActions.hidden = !isAdd;
  if (searchBtn) searchBtn.hidden = isAdd;
  if (homeBtn) homeBtn.hidden = isAdd || (screenState.view === 'home');
  updateSlipHeaderIndicator();
  titleEl.textContent = screen.title;
  document.title = screen.title ? `${screen.title} - Expense Tracker` : 'Expense Tracker';
  backBtn.hidden = !screen.back;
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

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || hasTransientUi()) return;
    const view = topScreen().view;
    if (view === 'home' || view === 'recurringManage') {
      render();
      return;
    }
    if (
      Store.todayISO() !== lastRenderedDate &&
      (view === 'expensesList' || view === 'calendarView' || view === 'spendingInsights')
    ) {
      render();
    }
  });
}

bootstrapRouterHistory();
render();

})();
