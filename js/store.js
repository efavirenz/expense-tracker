/* ============================================================
   store.js — data layer (localStorage). No UI code lives here.
   ============================================================ */

const Store = (function () {
  const STORAGE_KEYS = {
    categories:    'expenseApp_categories_v1',
    expenses:      'expenseApp_expenses_v1',
    merchants:     'expenseApp_merchants_v1',
    showMerchants: 'expenseApp_showMerchants_v1',
    accentColor:   'expenseApp_accentColor_v1',
    theme:         'expenseApp_theme_v1',
    favorites:     'expenseApp_favorites_v1',
    preferences:   'expenseApp_preferences_v1',
    categoryRules: 'expenseApp_categoryRules_v1',
    recurring:     'expenseApp_recurring_v1'
  };

  const RESERVED_CATEGORY = '[Removed]';
  const LEGACY_RESERVED_CATEGORY = 'Removed';
  const NO_MERCHANT_LABEL = '(No merchant)';

  const DEFAULT_CATEGORIES = [
    '7-11🏪', 'Clothing🧥', 'Dining out🍽️', 'Education📚', 'Entertainment🎬',
    'Food & Drink🍔', 'Gifts & Donations🎁', 'Groceries🛒', 'Healthcare🩺',
    'Household🏠', 'Investment💰', 'Other📦', 'Personal care🧴', 'Shopping🛍️',
    'Skincare🌟', 'Supplements💊', 'Transportation🚗', 'Travel✈️', 'Utilities💡'
  ];

  const DEFAULT_MERCHANTS = ['Lazada', 'Shopee'];

  const DEFAULT_ACCENT_COLOR = '#0866CB';
  const DEFAULT_THEME = 'classic-light';
  const VALID_THEME_IDS = [
    'classic-light', 'crisp-sky', 'matcha-mint', 'warm-sand', 'rose-quartz',
    'midnight-slate', 'amoled-black', 'forest-night', 'nordic-dusk', 'espresso-dark'
  ];
  const DEFAULT_PREFERENCES = {
    lastCategory: '',
    lastMerchant: '',
    startOnAddExpense: false
  };

  const cache = {};
  const KNOWN_KEYS = Object.values(STORAGE_KEYS);
  const DEFAULT_VALUES = {
    [STORAGE_KEYS.categories]: DEFAULT_CATEGORIES.slice(),
    [STORAGE_KEYS.expenses]: [],
    [STORAGE_KEYS.merchants]: DEFAULT_MERCHANTS.slice(),
    [STORAGE_KEYS.showMerchants]: true,
    [STORAGE_KEYS.accentColor]: DEFAULT_ACCENT_COLOR,
    [STORAGE_KEYS.theme]: DEFAULT_THEME,
    [STORAGE_KEYS.favorites]: [],
    [STORAGE_KEYS.preferences]: { ...DEFAULT_PREFERENCES },
    [STORAGE_KEYS.categoryRules]: [],
    [STORAGE_KEYS.recurring]: []
  };
  // Extension keys remain absent from storage until first written so legacy migrations stay non-destructive.
  const LAZY_STORAGE_KEYS = new Set([STORAGE_KEYS.theme, STORAGE_KEYS.favorites, STORAGE_KEYS.preferences, STORAGE_KEYS.categoryRules, STORAGE_KEYS.recurring]);
  let mutationVersion = 0;
  const MAX_EXPENSES = 50000;
  const MAX_LABELS = 500;
  const MAX_FAVORITES = 100;
  const MAX_RECURRING = 100;
  const VALID_RECURRING_FREQUENCIES = ['weekly', 'monthly', 'yearly'];
  const MAX_CATEGORY_RULES = MAX_LABELS;
  const MAX_TEXT_LENGTH = 500;
  const MAX_AMOUNT = Number.MAX_SAFE_INTEGER / 100;
  const MAX_BACKUP_BYTES = 16 * 1024 * 1024;
  const MAX_BACKUP_MB = Math.round(MAX_BACKUP_BYTES / (1024 * 1024));
  const COMPACT_BACKUP_THRESHOLD_BYTES = 1024 * 1024;
  const REVALIDATABLE_CODES = new Set(['INVALID_STORED_DATA', 'INVALID_JSON', 'INVALID_DATA_SHAPE', 'MIGRATION_FAILED']);
  const SAFE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
  const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
  const RESERVED_CATEGORY_LOWER = RESERVED_CATEGORY.toLowerCase();
  const LEGACY_RESERVED_CATEGORY_LOWER = LEGACY_RESERVED_CATEGORY.toLowerCase();
  let recoveryState = null;

  function isReservedCategoryName(name) {
    if (typeof name !== 'string') return false;
    const target = name.trim().toLowerCase();
    return target === RESERVED_CATEGORY_LOWER || target === LEGACY_RESERVED_CATEGORY_LOWER;
  }

  function utf8ByteLength(str) {
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(str).length;
    }
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code < 0x80) {
        bytes += 1;
      } else if (code < 0x800) {
        bytes += 2;
      } else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) {
          bytes += 4;
          i++;
        } else {
          bytes += 3;
        }
      } else {
        bytes += 3;
      }
    }
    return bytes;
  }

  function validateLabelName(rawName, kind, emptyMessage) {
    if (typeof rawName !== 'string') {
      return { ok: false, code: 'VALIDATION', error: emptyMessage || `Please enter a ${kind} name.` };
    }
    const name = rawName.trim();
    if (!name) {
      return { ok: false, code: 'VALIDATION', error: emptyMessage || `Please enter a ${kind} name.` };
    }
    if (name.length > 100) {
      const label = kind.charAt(0).toUpperCase() + kind.slice(1);
      return { ok: false, code: 'VALIDATION', error: `${label} names must be 100 characters or fewer.` };
    }
    return { ok: true, value: name };
  }

  function deepClone(val) {
    if (val === undefined || val === null) return val;
    return JSON.parse(JSON.stringify(val));
  }

  function storageError(error, operation) {
    const name = error && error.name ? error.name : 'Error';
    const quota = name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || (error && error.code === 22);
    return {
      ok: false,
      code: quota ? 'STORAGE_QUOTA' : 'STORAGE_ACCESS',
      error: quota ? 'Storage is full. Free up device storage and try again.' : `Unable to ${operation} browser storage. Check browser privacy settings and try again.`
    };
  }

  function safeGetItem(key) {
    try { return { ok: true, value: localStorage.getItem(key) }; }
    catch (error) { return storageError(error, 'read'); }
  }

  function safeSetItem(key, value) {
    try { localStorage.setItem(key, value); return { ok: true }; }
    catch (error) { return storageError(error, 'write'); }
  }

  function safeRemoveItem(key) {
    try { localStorage.removeItem(key); return { ok: true }; }
    catch (error) { return storageError(error, 'update'); }
  }

  function isSatangAmount(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_AMOUNT) return false;
    const satang = Math.round(value * 100);
    if (!Number.isSafeInteger(satang) || satang < 1) return false;
    return Math.abs(value * 100 - satang) <= 1e-7;
  }

  function isValidExpenseRecord(expense) {
    if (!expense || typeof expense !== 'object' || Array.isArray(expense)) return false;
    if (typeof expense.id !== 'string' || !expense.id.trim() || expense.id.length > 128) return false;
    if (!isValidCalendarDate(expense.date)) return false;
    if (!isSatangAmount(expense.amount)) return false;
    if (typeof expense.category !== 'string' || !expense.category.trim() || expense.category.length > 100) return false;
    if (expense.merchant !== undefined && expense.merchant !== null && (typeof expense.merchant !== 'string' || expense.merchant.length > 100)) return false;
    if (expense.note !== undefined && expense.note !== null && (typeof expense.note !== 'string' || expense.note.length > MAX_TEXT_LENGTH)) return false;
    if (expense.createdAt !== undefined && (typeof expense.createdAt !== 'string' || !Number.isFinite(Date.parse(expense.createdAt)))) return false;
    if (expense.updatedAt !== undefined && (typeof expense.updatedAt !== 'string' || !Number.isFinite(Date.parse(expense.updatedAt)))) return false;
    return true;
  }

  function isValidFavoriteRecord(fav) {
    if (!fav || typeof fav !== 'object' || Array.isArray(fav)) return false;
    if (typeof fav.id !== 'string' || !fav.id.trim() || fav.id.length > 128) return false;
    if (typeof fav.name !== 'string' || !fav.name.trim() || fav.name.length > 100) return false;
    if (fav.amount !== undefined && fav.amount !== null && !isSatangAmount(fav.amount)) return false;
    if (typeof fav.category !== 'string' || fav.category.length > 100 || isReservedCategoryName(fav.category)) return false;
    if (fav.merchant !== undefined && fav.merchant !== null && (typeof fav.merchant !== 'string' || fav.merchant.length > 100)) return false;
    if (fav.note !== undefined && fav.note !== null && (typeof fav.note !== 'string' || fav.note.length > MAX_TEXT_LENGTH)) return false;
    return true;
  }

  function isValidPreferences(val) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
    if (typeof val.lastCategory !== 'string' || val.lastCategory.length > 100 || isReservedCategoryName(val.lastCategory)) return false;
    if (typeof val.lastMerchant !== 'string' || val.lastMerchant.length > 100) return false;
    if (typeof val.startOnAddExpense !== 'boolean') return false;
    return true;
  }

  function isValidCategoryRuleRecord(rule) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return false;
    if (typeof rule.merchant !== 'string' || !rule.merchant.trim() || rule.merchant.length > 100) return false;
    if (typeof rule.category !== 'string' || !rule.category.trim() || rule.category.length > 100 || isReservedCategoryName(rule.category)) return false;
    if (rule.updatedAt !== undefined && (typeof rule.updatedAt !== 'string' || !Number.isFinite(Date.parse(rule.updatedAt)))) return false;
    return true;
  }

  function isValidRecurringRecord(rec) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return false;
    if (typeof rec.id !== 'string' || !rec.id.trim() || rec.id.length > 128) return false;
    if (typeof rec.name !== 'string' || !rec.name.trim() || rec.name.length > 100) return false;
    if (!isSatangAmount(rec.amount)) return false;
    if (typeof rec.category !== 'string' || rec.category.length > 100 || isReservedCategoryName(rec.category)) return false;
    if (rec.merchant !== undefined && rec.merchant !== null && (typeof rec.merchant !== 'string' || rec.merchant.length > 100)) return false;
    if (rec.note !== undefined && rec.note !== null && (typeof rec.note !== 'string' || rec.note.length > MAX_TEXT_LENGTH)) return false;
    if (!VALID_RECURRING_FREQUENCIES.includes(rec.frequency)) return false;
    if (!Number.isInteger(rec.anchorDay) || rec.anchorDay < 1 || rec.anchorDay > 31) return false;
    if (!isValidCalendarDate(rec.nextDueDate)) return false;
    if (typeof rec.paused !== 'boolean') return false;
    if (rec.lastRecordedDueDate !== undefined && rec.lastRecordedDueDate !== '' && !isValidCalendarDate(rec.lastRecordedDueDate)) return false;
    return true;
  }

  function validateStoredValue(key, value, allowLegacyCategories = false) {
    if (key === STORAGE_KEYS.categories) {
      return Array.isArray(value) && value.length <= MAX_LABELS && value.every(v => typeof v === 'string' && v.trim() && v.length <= 100 && (allowLegacyCategories || !isReservedCategoryName(v)));
    }
    if (key === STORAGE_KEYS.merchants) {
      return Array.isArray(value) && value.length <= MAX_LABELS && value.every(v => typeof v === 'string' && v.trim() && v.length <= 100);
    }
    if (key === STORAGE_KEYS.expenses) {
      if (!Array.isArray(value) || value.length > MAX_EXPENSES || !value.every(isValidExpenseRecord)) return false;
      const ids = value.map(e => e.id);
      return new Set(ids).size === ids.length;
    }
    if (key === STORAGE_KEYS.favorites) {
      if (!Array.isArray(value) || value.length > MAX_FAVORITES || !value.every(isValidFavoriteRecord)) return false;
      const ids = value.map(f => f.id);
      return new Set(ids).size === ids.length;
    }
    if (key === STORAGE_KEYS.categoryRules) {
      if (!Array.isArray(value) || value.length > MAX_CATEGORY_RULES || !value.every(isValidCategoryRuleRecord)) return false;
      const keys = value.map(r => r.merchant.trim().toLowerCase());
      return new Set(keys).size === keys.length;
    }
    if (key === STORAGE_KEYS.recurring) {
      if (!Array.isArray(value) || value.length > MAX_RECURRING || !value.every(isValidRecurringRecord)) return false;
      const ids = value.map(r => r.id);
      return new Set(ids).size === ids.length;
    }
    if (key === STORAGE_KEYS.preferences) return isValidPreferences(value);
    if (key === STORAGE_KEYS.showMerchants) return typeof value === 'boolean';
    // Accept any valid #RRGGBB hex string.
    if (key === STORAGE_KEYS.accentColor) return typeof value === 'string' && HEX_COLOR_PATTERN.test(value);
    if (key === STORAGE_KEYS.theme) return typeof value === 'string' && VALID_THEME_IDS.includes(value);
    return false;
  }

  function setRecovery(code, message, keys, originalRawValues) {
    recoveryState = {
      code,
      message,
      keys: Array.from(new Set(keys || [])),
      ...(originalRawValues ? { originalRawValues: deepClone(originalRawValues) } : {})
    };
  }

  function readJSON(key, fallback) {
    if (readBatchSnapshot) {
      if (Object.prototype.hasOwnProperty.call(readBatchSnapshot, key)) {
        return readBatchSnapshot[key];
      }
      const value = readJSONDirect(key, fallback);
      if (!recoveryState && readBatchSnapshot) readBatchSnapshot[key] = value;
      return value;
    }
    return readJSONDirect(key, fallback);
  }

  function readJSONDirect(key, fallback) {
    if (recoveryState) return deepClone(fallback);
    if (Object.prototype.hasOwnProperty.call(cache, key)) return deepClone(cache[key]);
    const read = safeGetItem(key);
    if (!read.ok) {
      setRecovery(read.code, read.error, [key]);
      return deepClone(fallback);
    }
    if (read.value === null) {
      cache[key] = deepClone(fallback);
      return deepClone(fallback);
    }
    let parsed;
    try { parsed = JSON.parse(read.value); }
    catch (error) {
      setRecovery('INVALID_JSON', `Stored data for ${key} is not valid JSON. Export the raw data before resetting it.`, [key]);
      return deepClone(fallback);
    }
    if (!validateStoredValue(key, parsed)) {
      setRecovery('INVALID_DATA_SHAPE', `Stored data for ${key} has an unsupported or invalid structure. Export the raw data before resetting it.`, [key]);
      return deepClone(fallback);
    }
    cache[key] = parsed;
    return deepClone(parsed);
  }

  // Read batches lazily populate one consistent snapshot per accessed key
  // so static screens never deep-clone unused keys.
  let readBatchDepth = 0;
  let readBatchSnapshot = null;

  function beginReadBatch() {
    if (readBatchDepth === 0) {
      readBatchSnapshot = Object.create(null);
    }
    readBatchDepth++;
  }

  function endReadBatch() {
    if (readBatchDepth === 0) return;
    readBatchDepth--;
    if (readBatchDepth === 0) readBatchSnapshot = null;
  }

  function writeJSON(key, value) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    let clonedValue;
    let serialized;
    try {
      clonedValue = deepClone(value);
      if (!validateStoredValue(key, clonedValue)) {
        return { ok: false, code: 'INVALID_DATA', error: `Invalid data structure for ${key}.` };
      }
      serialized = JSON.stringify(clonedValue);
      if (typeof serialized !== 'string') throw new TypeError('Value could not be serialized.');
    } catch (error) {
      return { ok: false, code: 'SERIALIZATION_ERROR', error: 'Unable to serialize data for saving.' };
    }
    const result = safeSetItem(key, serialized);
    if (!result.ok) return result;
    cache[key] = clonedValue;
    if (readBatchSnapshot) delete readBatchSnapshot[key];
    mutationVersion += 1;
    return { ok: true };
  }

  function commitTransaction(updates) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before changing stored data.' };
    // Phase 1: prepare (clone, validate, serialize) every update before touching storage.
    const prepared = [];
    for (const update of updates) {
      let clonedValue;
      let serialized;
      try {
        clonedValue = deepClone(update.value);
      } catch (error) {
        return { ok: false, code: 'SERIALIZATION_ERROR', error: `Unable to save ${update.key}.` };
      }
      if (!validateStoredValue(update.key, clonedValue)) {
        return { ok: false, code: 'INVALID_DATA', error: `Invalid data structure for ${update.key}.` };
      }
      try {
        serialized = JSON.stringify(clonedValue);
        if (typeof serialized !== 'string') throw new TypeError('Serialization failed');
      } catch (error) {
        return { ok: false, code: 'SERIALIZATION_ERROR', error: `Unable to save ${update.key}.` };
      }
      prepared.push({ key: update.key, value: clonedValue, serialized });
    }
    // Phase 2: snapshot current raw storage values.
    const snapshots = {};
    for (const item of prepared) {
      const current = safeGetItem(item.key);
      if (!current.ok) return current;
      snapshots[item.key] = current.value;
    }
    // Phase 3: write prepared strings with rollback on failure.
    const written = [];
    for (const item of prepared) {
      const result = safeSetItem(item.key, item.serialized);
      if (!result.ok) {
        let rollbackFailed = false;
        const rollbackErrors = [];
        for (const key of written.concat(item.key).reverse()) {
          const original = snapshots[key];
          const rollback = original === null ? safeRemoveItem(key) : safeSetItem(key, original);
          if (!rollback.ok) { rollbackFailed = true; rollbackErrors.push({ key, error: rollback.error }); }
        }
        Object.keys(snapshots).forEach(key => {
          delete cache[key];
          if (readBatchSnapshot) delete readBatchSnapshot[key];
        });
        if (rollbackFailed) {
          setRecovery('ROLLBACK_FAILED', 'Restore failed and one or more original storage values could not be restored. Do not continue using the app until the data has been recovered.', Object.keys(snapshots), snapshots);
          return { ok: false, code: 'ROLLBACK_FAILED', error: 'Restore failed, and rollback was incomplete. Stop using the app and preserve the exported backup and recovery data.', rollbackErrors };
        }
        return result;
      }
      written.push(item.key);
    }
    prepared.forEach(item => {
      cache[item.key] = item.value;
      if (readBatchSnapshot) delete readBatchSnapshot[item.key];
    });
    mutationVersion += 1;
    return { ok: true };
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === null) {
        Object.keys(cache).forEach(key => delete cache[key]);
        if (recoveryState && REVALIDATABLE_CODES.has(recoveryState.code)) {
          recoveryState = null;
          init();
        }
        mutationVersion += 1;
        if (typeof window.onStoreUpdated === 'function') window.onStoreUpdated();
        return;
      }
      if (KNOWN_KEYS.includes(event.key)) {
        delete cache[event.key];
        if (
          recoveryState &&
          REVALIDATABLE_CODES.has(recoveryState.code) &&
          (recoveryState.code === 'MIGRATION_FAILED' || recoveryState.keys.includes(event.key))
        ) {
          recoveryState = null;
          init();
        }
        mutationVersion += 1;
        if (typeof window.onStoreUpdated === 'function') window.onStoreUpdated();
      }
    });
  }

  function init() {
    const pendingDefaults = [];
    const invalidKeys = [];
    for (const key of KNOWN_KEYS) {
      const read = safeGetItem(key);
      if (!read.ok) {
        setRecovery(read.code, read.error, [key]);
        return read;
      }
      if (read.value === null) {
        if (LAZY_STORAGE_KEYS.has(key)) {
          cache[key] = deepClone(DEFAULT_VALUES[key]);
        } else {
          pendingDefaults.push({ key, value: DEFAULT_VALUES[key] });
        }
        continue;
      }
      let parsed;
      try { parsed = JSON.parse(read.value); }
      catch (error) { invalidKeys.push(key); continue; }
      if (!validateStoredValue(key, parsed, key === STORAGE_KEYS.categories)) invalidKeys.push(key);
      else cache[key] = parsed;
    }
    if (invalidKeys.length) {
      setRecovery('INVALID_STORED_DATA', `Stored data needs recovery for: ${invalidKeys.join(', ')}. Export the raw data before resetting invalid entries.`, invalidKeys);
      return { ok: false, code: recoveryState.code, error: recoveryState.message };
    }
    for (const item of pendingDefaults) {
      const result = writeJSON(item.key, item.value);
      if (!result.ok) {
        setRecovery(result.code, result.error, [item.key]);
        return result;
      }
    }
    migrateLegacyRemovedCategory();
    if (recoveryState) return { ok: false, code: recoveryState.code, error: recoveryState.message };
    return { ok: true };
  }

  function migrateLegacyRemovedCategory() {
    const categories = readJSON(STORAGE_KEYS.categories, DEFAULT_CATEGORIES.slice());
    const cleanCategories = categories.filter(category => !isReservedCategoryName(category));
    const expenses = getExpenses();
    let expensesChanged = false;
    expenses.forEach(expense => {
      if (isReservedCategoryName(expense.category) && expense.category !== RESERVED_CATEGORY) {
        expense.category = RESERVED_CATEGORY;
        expensesChanged = true;
      }
    });
    const updates = [];
    if (cleanCategories.length !== categories.length) updates.push({ key: STORAGE_KEYS.categories, value: cleanCategories });
    if (expensesChanged) updates.push({ key: STORAGE_KEYS.expenses, value: expenses });
    if (updates.length) {
      const result = commitTransaction(updates);
      if (!result.ok && !recoveryState) {
        setRecovery('MIGRATION_FAILED', 'Legacy category migration could not be saved. Your original stored values remain unchanged. Export a recovery copy, free storage if necessary, then reload to retry migration.', []);
      }
    }
  }

  function makeId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      return Date.now().toString(36) + '-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function daysInMonthFor(y, m) {
    const isLeap = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
    const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return daysInMonth[m - 1];
  }

  function isValidCalendarDate(dateStr) {
    if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
    const [y, m, d] = dateStr.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1) return false;
    return d <= daysInMonthFor(y, m);
  }

  function advanceRecurringDate(dateISO, frequency, anchorDay) {
    if (!isValidCalendarDate(dateISO) || !VALID_RECURRING_FREQUENCIES.includes(frequency)) return '';
    const [y, m, d] = dateISO.split('-').map(Number);
    if (frequency === 'weekly') {
      const next = new Date(0);
      next.setHours(0, 0, 0, 0);
      next.setFullYear(y, m - 1, d + 7);
      return `${String(next.getFullYear()).padStart(4, '0')}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
    }
    const targetDay = Number.isInteger(anchorDay) && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : d;
    if (frequency === 'monthly') {
      const nextY = m === 12 ? y + 1 : y;
      const nextM = m === 12 ? 1 : m + 1;
      const clamped = Math.min(targetDay, daysInMonthFor(nextY, nextM));
      return `${String(nextY).padStart(4, '0')}-${String(nextM).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
    }
    const nextY = y + 1;
    const clamped = Math.min(targetDay, daysInMonthFor(nextY, m));
    return `${String(nextY).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
  }

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function tomorrowISO() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function currentMonthISO() {
    return todayISO().slice(0, 7);
  }

  // ---------- Categories ----------

  let cachedSortedCategories = null;
  let cachedRawCategoriesRef = null;
  let cachedExpensesRef = null;

  function getCategories() {
    const cats = readJSON(STORAGE_KEYS.categories, DEFAULT_CATEGORIES.slice());
    if (cachedSortedCategories && 
        cachedRawCategoriesRef === cache[STORAGE_KEYS.categories] &&
        cachedExpensesRef === cache[STORAGE_KEYS.expenses]) {
      return cachedSortedCategories.slice();
    }
    const sorted = cats.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    if (!sorted.includes(RESERVED_CATEGORY)) {
      const expenses = readJSON(STORAGE_KEYS.expenses, []);
      if (expenses.some(e => e.category === RESERVED_CATEGORY)) {
        sorted.push(RESERVED_CATEGORY);
      }
    }
    cachedRawCategoriesRef = cache[STORAGE_KEYS.categories];
    cachedExpensesRef = cache[STORAGE_KEYS.expenses];
    cachedSortedCategories = sorted;
    return sorted.slice();
  }

  function categoryExists(name, categories) {
    if (typeof name !== 'string') return false;
    const list = categories || getCategories();
    const target = name.trim().toLowerCase();
    if (target === RESERVED_CATEGORY.toLowerCase() || target === LEGACY_RESERVED_CATEGORY.toLowerCase()) return true;
    return list.some(c => c.toLowerCase() === target);
  }

  function addCategory(rawName) {
    const validated = validateLabelName(rawName, 'category', 'Please enter a category name.');
    if (!validated.ok) return validated;
    const name = validated.value;
    if (isReservedCategoryName(name)) {
      return { ok: false, code: 'RESERVED_CATEGORY', error: `Category "${name}" is reserved or already exists.` };
    }
    if (categoryExists(name)) {
      return { ok: false, code: 'CONFLICT', error: `Category "${name}" is reserved or already exists.` };
    }
    const categories = readJSON(STORAGE_KEYS.categories, DEFAULT_CATEGORIES.slice());
    if (categories.length >= MAX_LABELS) {
      return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_LABELS} categories reached.` };
    }
    categories.push(name);
    return writeJSON(STORAGE_KEYS.categories, categories);
  }

  function renameCategory(oldName, rawNewName) {
    const validated = validateLabelName(rawNewName, 'category', 'Please enter a new name.');
    if (!validated.ok) return validated;
    const newName = validated.value;
    if (newName === oldName) {
      return { ok: false, code: 'VALIDATION', error: 'New name must be different from current name.' };
    }
    const oldCategories = readJSON(STORAGE_KEYS.categories, DEFAULT_CATEGORIES.slice());
    const otherCategories = oldCategories.filter(category => category !== oldName);
    if (isReservedCategoryName(newName)) {
      return { ok: false, code: 'RESERVED_CATEGORY', error: `Category "${newName}" is reserved. Please choose a different name.` };
    }
    if (categoryExists(newName, otherCategories)) {
      return { ok: false, code: 'CONFLICT', error: `Category "${newName}" already exists. Please choose a different name.` };
    }
    const expensesBefore = getExpenses();
    if (oldName === RESERVED_CATEGORY) {
      if (!expensesBefore.some(expense => expense.category === RESERVED_CATEGORY)) {
        return { ok: false, code: 'NOT_FOUND', error: 'Category not found.' };
      }
      if (oldCategories.length >= MAX_LABELS) {
        return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_LABELS} categories reached.` };
      }
      const categories = oldCategories.concat(newName);
      const expenses = expensesBefore.map(expense => expense.category === RESERVED_CATEGORY ? { ...expense, category: newName } : expense);
      return commitTransaction([
        { key: STORAGE_KEYS.categories, value: categories },
        { key: STORAGE_KEYS.expenses, value: expenses }
      ]);
    }
    const idx = oldCategories.findIndex(category => category === oldName);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Category not found.' };
    const categories = oldCategories.slice();
    categories[idx] = newName;
    const expenses = expensesBefore.map(expense => expense.category === oldName ? { ...expense, category: newName } : expense);
    const updates = [
      { key: STORAGE_KEYS.categories, value: categories },
      { key: STORAGE_KEYS.expenses, value: expenses }
    ];
    const favoritesBefore = getFavorites();
    if (favoritesBefore.some(fav => fav.category === oldName)) {
      updates.push({
        key: STORAGE_KEYS.favorites,
        value: favoritesBefore.map(fav => fav.category === oldName ? { ...fav, category: newName } : fav)
      });
    }
    const prefsBefore = getPreferences();
    if (prefsBefore.lastCategory === oldName) {
      updates.push({
        key: STORAGE_KEYS.preferences,
        value: { ...prefsBefore, lastCategory: newName }
      });
    }
    const rulesBefore = readJSON(STORAGE_KEYS.categoryRules, []);
    if (rulesBefore.some(r => r.category === oldName)) {
      updates.push({
        key: STORAGE_KEYS.categoryRules,
        value: rulesBefore.map(r => r.category === oldName ? { ...r, category: newName } : r)
      });
    }
    const recurringBefore = readJSON(STORAGE_KEYS.recurring, []);
    if (recurringBefore.some(r => r.category === oldName)) {
      updates.push({
        key: STORAGE_KEYS.recurring,
        value: recurringBefore.map(r => r.category === oldName ? { ...r, category: newName } : r)
      });
    }
    return commitTransaction(updates);
  }

  function deleteCategory(name) {
    if (name === RESERVED_CATEGORY) return { ok: false, code: 'RESERVED_CATEGORY', error: 'Cannot delete reserved category.' };
    const oldCategories = readJSON(STORAGE_KEYS.categories, DEFAULT_CATEGORIES.slice());
    if (!oldCategories.includes(name)) return { ok: false, code: 'NOT_FOUND', error: 'Category not found.' };
    const categories = oldCategories.filter(category => category !== name);
    const expenses = getExpenses().map(expense => expense.category === name ? { ...expense, category: RESERVED_CATEGORY } : expense);
    const updates = [
      { key: STORAGE_KEYS.categories, value: categories },
      { key: STORAGE_KEYS.expenses, value: expenses }
    ];
    const favoritesBefore = getFavorites();
    if (favoritesBefore.some(fav => fav.category === name)) {
      updates.push({
        key: STORAGE_KEYS.favorites,
        value: favoritesBefore.map(fav => fav.category === name ? { ...fav, category: '' } : fav)
      });
    }
    const prefsBefore = getPreferences();
    if (prefsBefore.lastCategory === name) {
      updates.push({
        key: STORAGE_KEYS.preferences,
        value: { ...prefsBefore, lastCategory: '' }
      });
    }
    const rulesBefore = readJSON(STORAGE_KEYS.categoryRules, []);
    const remainingRules = rulesBefore.filter(r => r.category !== name);
    if (remainingRules.length !== rulesBefore.length) {
      updates.push({ key: STORAGE_KEYS.categoryRules, value: remainingRules });
    }
    const recurringBefore = readJSON(STORAGE_KEYS.recurring, []);
    if (recurringBefore.some(r => r.category === name)) {
      updates.push({
        key: STORAGE_KEYS.recurring,
        value: recurringBefore.map(r => r.category === name ? { ...r, category: '' } : r)
      });
    }
    return commitTransaction(updates);
  }

  function getSelectableCategories() {
    return getCategories().filter(c => c !== RESERVED_CATEGORY);
  }

  function getTimeOfDayBucket(hour) {
    if (hour >= 5 && hour <= 10) return 'morning';
    if (hour >= 11 && hour <= 14) return 'midday';
    if (hour >= 15 && hour <= 17) return 'afternoon';
    if (hour >= 18 && hour <= 22) return 'evening';
    return 'night';
  }

  function getFrequentCategories(opts) {
    const options = opts || {};
    const windowDays = Number.isInteger(options.windowDays) && options.windowDays >= 1 ? options.windowDays : 90;
    const limit = Number.isInteger(options.limit) && options.limit >= 1 ? options.limit : 6;
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const selectable = getSelectableCategories();
    if (!selectable.length) return [];
    const targetLen = Math.min(limit, selectable.length);
    const selectableSet = new Set(selectable);
    const fallbackIndex = new Map(selectable.map((c, idx) => [c, idx]));

    const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (windowDays - 1));
    const cutoffISO = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;
    const currentBucket = getTimeOfDayBucket(now.getHours());

    const stats = new Map();
    getExpenses().forEach(e => {
      if (!selectableSet.has(e.category)) return;
      if (!e.date || e.date < cutoffISO) return;
      let entry = stats.get(e.category);
      const stamp = `${e.date}|${e.updatedAt || e.createdAt || ''}`;
      if (!entry) {
        entry = { category: e.category, count: 0, bucketCount: 0, lastUsed: stamp };
        stats.set(e.category, entry);
      }
      entry.count += 1;
      if (e.createdAt) {
        const created = new Date(e.createdAt);
        if (Number.isFinite(created.getTime()) && getTimeOfDayBucket(created.getHours()) === currentBucket) {
          entry.bucketCount += 1;
        }
      }
      if (stamp > entry.lastUsed) entry.lastUsed = stamp;
    });

    const ranked = Array.from(stats.values()).sort((a, b) => {
      const aScore = a.count + a.bucketCount * 0.5;
      const bScore = b.count + b.bucketCount * 0.5;
      if (bScore !== aScore) return bScore - aScore;
      if (b.count !== a.count) return b.count - a.count;
      if (b.lastUsed !== a.lastUsed) return b.lastUsed.localeCompare(a.lastUsed);
      return fallbackIndex.get(a.category) - fallbackIndex.get(b.category);
    });

    const result = ranked.map(r => r.category);
    if (result.length < targetLen) {
      const used = new Set(result);
      for (const cat of selectable) {
        if (result.length >= targetLen) break;
        if (!used.has(cat)) {
          result.push(cat);
          used.add(cat);
        }
      }
    }
    return result.slice(0, targetLen);
  }

  // ---------- Merchants ----------

  function getMerchants() {
    const list = readJSON(STORAGE_KEYS.merchants, DEFAULT_MERCHANTS.slice());
    return list.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }

  function merchantExists(name, merchants) {
    if (typeof name !== 'string') return false;
    const list = merchants || getMerchants();
    const target = name.trim().toLowerCase();
    return list.some(m => m.toLowerCase() === target);
  }

  function rememberMerchant(rawName) {
    if (rawName === undefined || rawName === null) return { ok: true };
    if (typeof rawName !== 'string') {
      return { ok: false, code: 'VALIDATION', error: 'Merchant names must be text up to 100 characters.' };
    }
    const name = rawName.trim();
    if (!name) return { ok: true };
    if (name.length > 100) {
      return { ok: false, code: 'VALIDATION', error: 'Merchant names must be 100 characters or fewer.' };
    }
    const merchants = readJSON(STORAGE_KEYS.merchants, DEFAULT_MERCHANTS.slice());
    const exists = merchants.some(m => m.toLowerCase() === name.toLowerCase());
    if (!exists) {
      if (merchants.length >= MAX_LABELS) {
        return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_LABELS} merchants reached.` };
      }
      merchants.push(name);
      return writeJSON(STORAGE_KEYS.merchants, merchants);
    }
    return { ok: true };
  }

  function addMerchant(rawName) {
    const validated = validateLabelName(rawName, 'merchant', 'Please enter a merchant name.');
    if (!validated.ok) return validated;
    const name = validated.value;
    if (merchantExists(name)) {
      return { ok: false, code: 'CONFLICT', error: `Merchant "${name}" already exists.` };
    }
    const merchants = getMerchants();
    if (merchants.length >= MAX_LABELS) {
      return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_LABELS} merchants reached.` };
    }
    merchants.push(name);
    return writeJSON(STORAGE_KEYS.merchants, merchants);
  }

  function renameMerchant(oldName, rawNewName) {
    const validated = validateLabelName(rawNewName, 'merchant', 'Please enter a new name.');
    if (!validated.ok) return validated;
    const newName = validated.value;
    if (newName === oldName) {
      return { ok: false, code: 'VALIDATION', error: 'New name must be different from current name.' };
    }
    const oldMerchants = getMerchants();
    const otherMerchants = oldMerchants.filter(merchant => merchant !== oldName);
    if (merchantExists(newName, otherMerchants)) {
      return { ok: false, code: 'CONFLICT', error: `Merchant "${newName}" already exists. Please choose a different name.` };
    }
    const idx = oldMerchants.findIndex(merchant => merchant === oldName);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Merchant not found.' };
    const merchants = oldMerchants.slice();
    merchants[idx] = newName;
    const expenses = getExpenses().map(expense => expense.merchant === oldName ? { ...expense, merchant: newName } : expense);
    const updates = [
      { key: STORAGE_KEYS.merchants, value: merchants },
      { key: STORAGE_KEYS.expenses, value: expenses }
    ];
    const favoritesBefore = getFavorites();
    if (favoritesBefore.some(fav => fav.merchant === oldName)) {
      updates.push({
        key: STORAGE_KEYS.favorites,
        value: favoritesBefore.map(fav => fav.merchant === oldName ? { ...fav, merchant: newName } : fav)
      });
    }
    const prefsBefore = getPreferences();
    if (prefsBefore.lastMerchant === oldName) {
      updates.push({
        key: STORAGE_KEYS.preferences,
        value: { ...prefsBefore, lastMerchant: newName }
      });
    }
    const rulesBefore = readJSON(STORAGE_KEYS.categoryRules, []);
    const oldKey = oldName.trim().toLowerCase();
    const newKey = newName.trim().toLowerCase();
    if (rulesBefore.some(r => r.merchant.trim().toLowerCase() === oldKey)) {
      const deduped = new Map();
      rulesBefore.forEach(r => {
        const key = r.merchant.trim().toLowerCase();
        const nextRule = key === oldKey ? { ...r, merchant: newName } : r;
        const targetKey = key === oldKey ? newKey : key;
        const prev = deduped.get(targetKey);
        if (!prev || (nextRule.updatedAt || '') >= (prev.updatedAt || '')) {
          deduped.set(targetKey, nextRule);
        }
      });
      updates.push({ key: STORAGE_KEYS.categoryRules, value: Array.from(deduped.values()) });
    }
    const recurringBefore = readJSON(STORAGE_KEYS.recurring, []);
    if (recurringBefore.some(r => r.merchant === oldName)) {
      updates.push({
        key: STORAGE_KEYS.recurring,
        value: recurringBefore.map(r => r.merchant === oldName ? { ...r, merchant: newName } : r)
      });
    }
    return commitTransaction(updates);
  }

  function deleteMerchant(name) {
    const oldMerchants = getMerchants();
    if (!oldMerchants.includes(name)) return { ok: false, code: 'NOT_FOUND', error: 'Merchant not found.' };
    const merchants = oldMerchants.filter(merchant => merchant !== name);
    const expenses = getExpenses().map(expense => expense.merchant === name ? { ...expense, merchant: '' } : expense);
    const updates = [
      { key: STORAGE_KEYS.merchants, value: merchants },
      { key: STORAGE_KEYS.expenses, value: expenses }
    ];
    const favoritesBefore = getFavorites();
    if (favoritesBefore.some(fav => fav.merchant === name)) {
      updates.push({
        key: STORAGE_KEYS.favorites,
        value: favoritesBefore.map(fav => fav.merchant === name ? { ...fav, merchant: '' } : fav)
      });
    }
    const prefsBefore = getPreferences();
    if (prefsBefore.lastMerchant === name) {
      updates.push({
        key: STORAGE_KEYS.preferences,
        value: { ...prefsBefore, lastMerchant: '' }
      });
    }
    const rulesBefore = readJSON(STORAGE_KEYS.categoryRules, []);
    const targetKey = name.trim().toLowerCase();
    const remainingRules = rulesBefore.filter(r => r.merchant.trim().toLowerCase() !== targetKey);
    if (remainingRules.length !== rulesBefore.length) {
      updates.push({ key: STORAGE_KEYS.categoryRules, value: remainingRules });
    }
    const recurringBefore = readJSON(STORAGE_KEYS.recurring, []);
    if (recurringBefore.some(r => r.merchant === name)) {
      updates.push({
        key: STORAGE_KEYS.recurring,
        value: recurringBefore.map(r => r.merchant === name ? { ...r, merchant: '' } : r)
      });
    }
    return commitTransaction(updates);
  }

  // ---------- Recurring Expense Presets ----------

  function getRecurringPresets() {
    const list = readJSON(STORAGE_KEYS.recurring, []);
    return list.slice().sort((a, b) => {
      if (a.paused !== b.paused) return a.paused ? 1 : -1;
      if (a.nextDueDate !== b.nextDueDate) return a.nextDueDate.localeCompare(b.nextDueDate);
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }

  function getDueRecurringPresets(asOfDateISO) {
    const cutoff = isValidCalendarDate(asOfDateISO) ? asOfDateISO : todayISO();
    return getRecurringPresets().filter(r => !r.paused && r.nextDueDate <= cutoff && r.lastRecordedDueDate !== r.nextDueDate);
  }

  function countOverduePeriods(rec, asOfDateISO) {
    if (!rec || rec.paused || !isValidCalendarDate(rec.nextDueDate) || !VALID_RECURRING_FREQUENCIES.includes(rec.frequency)) return 0;
    const cutoff = isValidCalendarDate(asOfDateISO) ? asOfDateISO : todayISO();
    let date = rec.nextDueDate;
    let count = 0;
    while (count < 120 && date && date <= cutoff) {
      count += 1;
      date = advanceRecurringDate(date, rec.frequency, rec.anchorDay);
    }
    return count;
  }

  function validateRecurringInput(input, excludeId) {
    const src = input || {};
    const validatedName = validateLabelName(src.name, 'recurring preset', 'Please enter a preset name.');
    if (!validatedName.ok) return validatedName;
    const name = validatedName.value;
    const existingList = readJSON(STORAGE_KEYS.recurring, []);
    if (existingList.some(r => r.id !== excludeId && r.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, code: 'CONFLICT', error: `Recurring preset "${name}" already exists.` };
    }
    const amt = validateAmount(src.amount);
    if (!amt.ok) return amt;
    if (typeof src.category !== 'string' || !src.category.trim() || src.category.length > 100 || !getSelectableCategories().includes(src.category)) {
      return { ok: false, code: 'VALIDATION', error: 'Please select an active category.' };
    }
    if (src.merchant !== undefined && src.merchant !== null && (typeof src.merchant !== 'string' || src.merchant.length > 100)) {
      return { ok: false, code: 'VALIDATION', error: 'Merchant must be text up to 100 characters.' };
    }
    if (src.note !== undefined && src.note !== null && (typeof src.note !== 'string' || src.note.length > MAX_TEXT_LENGTH)) {
      return { ok: false, code: 'VALIDATION', error: 'Note must be text up to 500 characters.' };
    }
    if (!VALID_RECURRING_FREQUENCIES.includes(src.frequency)) {
      return { ok: false, code: 'VALIDATION', error: 'Frequency must be weekly, monthly, or yearly.' };
    }
    if (!isValidCalendarDate(src.nextDueDate)) {
      return { ok: false, code: 'VALIDATION', error: 'Please choose a valid next due date.' };
    }
    if (src.paused !== undefined && typeof src.paused !== 'boolean') {
      return { ok: false, code: 'VALIDATION', error: 'Paused state must be a boolean.' };
    }
    return {
      ok: true,
      value: {
        name,
        amount: amt.value,
        category: src.category,
        merchant: (src.merchant || '').trim(),
        note: (src.note || '').trim(),
        frequency: src.frequency,
        nextDueDate: src.nextDueDate,
        paused: Boolean(src.paused)
      }
    };
  }

  function addRecurringPreset(input) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const validated = validateRecurringInput(input, null);
    if (!validated.ok) return validated;
    const list = readJSON(STORAGE_KEYS.recurring, []);
    if (list.length >= MAX_RECURRING) {
      return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_RECURRING} recurring presets reached.` };
    }
    const anchorDay = Number(validated.value.nextDueDate.split('-')[2]);
    const record = {
      id: makeId(),
      ...validated.value,
      anchorDay,
      lastRecordedDueDate: ''
    };
    list.push(record);
    const res = writeJSON(STORAGE_KEYS.recurring, list);
    if (!res.ok) return res;
    let warning;
    if (record.merchant) {
      const merchantResult = rememberMerchant(record.merchant);
      if (!merchantResult.ok) warning = 'Recurring preset saved, but the merchant could not be added to suggestions.';
    }
    return { ok: true, record, ...(warning ? { warning } : {}) };
  }

  function updateRecurringPreset(id, input) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const list = readJSON(STORAGE_KEYS.recurring, []);
    const idx = list.findIndex(r => r.id === id);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Recurring preset not found.' };
    const prev = list[idx];
    const merged = { ...input, paused: input && input.paused !== undefined ? input.paused : prev.paused };
    const validated = validateRecurringInput(merged, id);
    if (!validated.ok) return validated;
    const dateChanged = validated.value.nextDueDate !== prev.nextDueDate;
    const record = {
      id,
      ...validated.value,
      anchorDay: dateChanged ? Number(validated.value.nextDueDate.split('-')[2]) : prev.anchorDay,
      lastRecordedDueDate: dateChanged ? '' : (prev.lastRecordedDueDate || '')
    };
    list[idx] = record;
    const res = writeJSON(STORAGE_KEYS.recurring, list);
    if (!res.ok) return res;
    let warning;
    if (record.merchant) {
      const merchantResult = rememberMerchant(record.merchant);
      if (!merchantResult.ok) warning = 'Recurring preset updated, but the merchant could not be added to suggestions.';
    }
    return { ok: true, record, ...(warning ? { warning } : {}) };
  }

  function setRecurringPaused(id, paused) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const list = readJSON(STORAGE_KEYS.recurring, []);
    const idx = list.findIndex(r => r.id === id);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Recurring preset not found.' };
    const record = { ...list[idx], paused: Boolean(paused) };
    list[idx] = record;
    const res = writeJSON(STORAGE_KEYS.recurring, list);
    if (!res.ok) return res;
    return { ok: true, record };
  }

  function deleteRecurringPreset(id) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const current = readJSON(STORAGE_KEYS.recurring, []);
    const next = current.filter(r => r.id !== id);
    if (next.length === current.length) return { ok: true, deleted: false };
    const res = writeJSON(STORAGE_KEYS.recurring, next);
    if (!res.ok) return res;
    return { ok: true, deleted: true };
  }

  function skipRecurringPeriod(id) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const list = readJSON(STORAGE_KEYS.recurring, []);
    const idx = list.findIndex(r => r.id === id);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Recurring preset not found.' };
    const rec = list[idx];
    const nextDueDate = advanceRecurringDate(rec.nextDueDate, rec.frequency, rec.anchorDay);
    const record = { ...rec, nextDueDate };
    list[idx] = record;
    const res = writeJSON(STORAGE_KEYS.recurring, list);
    if (!res.ok) return res;
    return { ok: true, record };
  }

  function skipAllOverdueRecurringPeriods(id, asOfDateISO) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const list = readJSON(STORAGE_KEYS.recurring, []);
    const idx = list.findIndex(r => r.id === id);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Recurring preset not found.' };
    const rec = list[idx];
    const cutoff = isValidCalendarDate(asOfDateISO) ? asOfDateISO : todayISO();
    let nextDueDate = rec.nextDueDate;
    let skippedCount = 0;
    while (skippedCount < 120 && nextDueDate && nextDueDate <= cutoff) {
      nextDueDate = advanceRecurringDate(nextDueDate, rec.frequency, rec.anchorDay);
      skippedCount += 1;
    }
    if (skippedCount === 0) return { ok: true, record: rec, skippedCount: 0 };
    const record = { ...rec, nextDueDate };
    list[idx] = record;
    const res = writeJSON(STORAGE_KEYS.recurring, list);
    if (!res.ok) return res;
    return { ok: true, record, skippedCount };
  }

  function recordRecurringExpense(id, { date, amount, category, merchant, note, expectedDueDate }) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const list = readJSON(STORAGE_KEYS.recurring, []);
    const idx = list.findIndex(r => r.id === id);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Recurring preset not found.' };
    const rec = list[idx];
    if ((expectedDueDate && rec.nextDueDate !== expectedDueDate) || rec.lastRecordedDueDate === rec.nextDueDate) {
      return { ok: false, code: 'CONFLICT', error: 'This recurring due period was already recorded.' };
    }
    const amt = validateAmount(amount);
    if (!amt.ok) return amt;
    if (!date || !isValidCalendarDate(date)) return { ok: false, code: 'VALIDATION', error: 'Please select a valid date.' };
    if (date > todayISO()) return { ok: false, code: 'VALIDATION', error: 'Date cannot be in the future.' };
    if (typeof category !== 'string' || !category.trim() || category.length > 100 || !getSelectableCategories().includes(category)) {
      return { ok: false, code: 'VALIDATION', error: 'Please select an active category.' };
    }
    if (merchant !== undefined && merchant !== null && (typeof merchant !== 'string' || merchant.length > 100)) {
      return { ok: false, code: 'VALIDATION', error: 'Merchant must be text up to 100 characters.' };
    }
    if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > MAX_TEXT_LENGTH)) {
      return { ok: false, code: 'VALIDATION', error: 'Note must be text up to 500 characters.' };
    }
    const expenses = getExpenses();
    if (expenses.length >= MAX_EXPENSES) {
      return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_EXPENSES} expenses reached.` };
    }
    const merchantName = (merchant || '').trim();
    const expenseRecord = {
      id: makeId(),
      date,
      amount: amt.value,
      category,
      merchant: merchantName,
      note: (note || '').trim(),
      createdAt: new Date().toISOString()
    };
    const updatedPreset = {
      ...rec,
      lastRecordedDueDate: rec.nextDueDate,
      nextDueDate: advanceRecurringDate(rec.nextDueDate, rec.frequency, rec.anchorDay)
    };
    const nextRecurring = list.slice();
    nextRecurring[idx] = updatedPreset;
    const res = commitTransaction([
      { key: STORAGE_KEYS.expenses, value: expenses.concat(expenseRecord) },
      { key: STORAGE_KEYS.recurring, value: nextRecurring }
    ]);
    if (!res.ok) return res;
    let warning;
    if (merchantName) {
      const merchantResult = rememberMerchant(merchantName);
      if (!merchantResult.ok) warning = 'Expense saved, but the merchant could not be added to suggestions.';
    }
    return { ok: true, record: expenseRecord, preset: updatedPreset, ...(warning ? { warning } : {}) };
  }

  // ---------- Learned Category Rules ----------

  function getCategoryRules() {
    const list = readJSON(STORAGE_KEYS.categoryRules, []);
    return list.slice().sort((a, b) => a.merchant.localeCompare(b.merchant, undefined, { sensitivity: 'base' }));
  }

  function setCategoryRule(rawMerchant, category) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const validatedMerchant = validateLabelName(rawMerchant, 'merchant', 'Please enter a merchant name.');
    if (!validatedMerchant.ok) return validatedMerchant;
    const merchant = validatedMerchant.value;
    if (typeof category !== 'string' || !category.trim() || category.length > 100) {
      return { ok: false, code: 'VALIDATION', error: 'Please select an active category.' };
    }
    if (isReservedCategoryName(category)) {
      return { ok: false, code: 'RESERVED_CATEGORY', error: 'Reserved category cannot be used in category rules.' };
    }
    if (!getSelectableCategories().includes(category)) {
      return { ok: false, code: 'VALIDATION', error: 'Please select an active category.' };
    }
    const rules = readJSON(STORAGE_KEYS.categoryRules, []);
    const key = merchant.toLowerCase();
    const idx = rules.findIndex(r => r.merchant.trim().toLowerCase() === key);
    const rule = { merchant, category, updatedAt: new Date().toISOString() };
    if (idx >= 0) {
      rules[idx] = rule;
    } else {
      if (rules.length >= MAX_CATEGORY_RULES) {
        return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_CATEGORY_RULES} category rules reached.` };
      }
      rules.push(rule);
    }
    const res = writeJSON(STORAGE_KEYS.categoryRules, rules);
    if (!res.ok) return res;
    return { ok: true, rule };
  }

  function deleteCategoryRule(rawMerchant) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    if (typeof rawMerchant !== 'string' || !rawMerchant.trim()) return { ok: true, deleted: false };
    const targetKey = rawMerchant.trim().toLowerCase();
    const current = readJSON(STORAGE_KEYS.categoryRules, []);
    const next = current.filter(r => r.merchant.trim().toLowerCase() !== targetKey);
    if (next.length === current.length) return { ok: true, deleted: false };
    const res = writeJSON(STORAGE_KEYS.categoryRules, next);
    if (!res.ok) return res;
    return { ok: true, deleted: true };
  }

  function clearCategoryRules() {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    return writeJSON(STORAGE_KEYS.categoryRules, []);
  }

  // ---------- Favorites ----------

  function getFavorites() {
    return readJSON(STORAGE_KEYS.favorites, []);
  }

  function validateFavoriteInput({ name, amount, category, merchant, note }, excludeId) {
    const validatedName = validateLabelName(name, 'favorite', 'Please enter a favorite name.');
    if (!validatedName.ok) return validatedName;
    const cleanName = validatedName.value;
    const favorites = getFavorites();
    const conflict = favorites.some(f => f.id !== excludeId && f.name.toLowerCase() === cleanName.toLowerCase());
    if (conflict) {
      return { ok: false, code: 'CONFLICT', error: `Favorite "${cleanName}" already exists.` };
    }
    let cleanAmount = null;
    if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
      const amt = validateAmount(amount);
      if (!amt.ok) return amt;
      cleanAmount = amt.value;
    }
    if (typeof category !== 'string' || !category.trim() || category.length > 100 || !getSelectableCategories().includes(category)) {
      return { ok: false, code: 'VALIDATION', error: 'Please select an active category.' };
    }
    if (merchant !== undefined && merchant !== null && (typeof merchant !== 'string' || merchant.length > 100)) {
      return { ok: false, code: 'VALIDATION', error: 'Merchant must be text up to 100 characters.' };
    }
    if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > MAX_TEXT_LENGTH)) {
      return { ok: false, code: 'VALIDATION', error: 'Note must be text up to 500 characters.' };
    }
    return {
      ok: true,
      value: {
        name: cleanName,
        amount: cleanAmount,
        category,
        merchant: (merchant || '').trim(),
        note: (note || '').trim()
      }
    };
  }

  function addFavorite(input) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const validated = validateFavoriteInput(input || {}, null);
    if (!validated.ok) return validated;
    const favorites = getFavorites();
    if (favorites.length >= MAX_FAVORITES) {
      return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_FAVORITES} favorites reached.` };
    }
    const record = { id: makeId(), ...validated.value };
    favorites.push(record);
    const res = writeJSON(STORAGE_KEYS.favorites, favorites);
    if (!res.ok) return res;
    let warning;
    if (record.merchant) {
      const merchantResult = rememberMerchant(record.merchant);
      if (!merchantResult.ok) warning = 'Favorite saved, but the merchant could not be added to suggestions.';
    }
    return { ok: true, record, ...(warning ? { warning } : {}) };
  }

  function updateFavorite(id, input) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const favorites = getFavorites();
    const idx = favorites.findIndex(f => f.id === id);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Favorite preset not found.' };
    const validated = validateFavoriteInput(input || {}, id);
    if (!validated.ok) return validated;
    const record = { id, ...validated.value };
    favorites[idx] = record;
    const res = writeJSON(STORAGE_KEYS.favorites, favorites);
    if (!res.ok) return res;
    let warning;
    if (record.merchant) {
      const merchantResult = rememberMerchant(record.merchant);
      if (!merchantResult.ok) warning = 'Favorite updated, but the merchant could not be added to suggestions.';
    }
    return { ok: true, record, ...(warning ? { warning } : {}) };
  }

  function deleteFavorite(id) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const current = getFavorites();
    const favorites = current.filter(f => f.id !== id);
    if (favorites.length === current.length) return { ok: true, deleted: false };
    const res = writeJSON(STORAGE_KEYS.favorites, favorites);
    if (!res.ok) return res;
    return { ok: true, deleted: true };
  }

  function moveFavorite(id, direction) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    if (direction !== 'up' && direction !== 'down') {
      return { ok: false, code: 'VALIDATION', error: 'Direction must be "up" or "down".' };
    }
    const favorites = getFavorites();
    const idx = favorites.findIndex(f => f.id === id);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Favorite preset not found.' };
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= favorites.length) return { ok: true, moved: false };
    const tmp = favorites[idx];
    favorites[idx] = favorites[targetIdx];
    favorites[targetIdx] = tmp;
    const res = writeJSON(STORAGE_KEYS.favorites, favorites);
    if (!res.ok) return res;
    return { ok: true, moved: true };
  }

  function getSuggestedFavorites(opts) {
    const options = opts || {};
    const minCount = Number.isInteger(options.minCount) && options.minCount >= 1 ? options.minCount : 3;
    const limit = Number.isInteger(options.limit) && options.limit >= 1 ? options.limit : 5;
    const selectable = new Set(getSelectableCategories());
    const favorites = getFavorites();
    const existingKeys = new Set(favorites.map(f => {
      const amtKey = typeof f.amount === 'number' ? f.amount.toFixed(2) : '';
      return `${f.category}\0${amtKey}\0${(f.merchant || '').trim().toLowerCase()}`;
    }));
    const usedNames = new Set(favorites.map(f => f.name.trim().toLowerCase()));
    const groups = new Map();
    getExpenses().forEach(e => {
      if (!selectable.has(e.category)) return;
      const merchant = (e.merchant || '').trim();
      const amtKey = (e.amount || 0).toFixed(2);
      const key = `${e.category}\0${amtKey}\0${merchant.toLowerCase()}`;
      if (existingKeys.has(key)) return;
      let entry = groups.get(key);
      const stamp = `${e.date || ''}|${e.updatedAt || e.createdAt || ''}`;
      if (!entry) {
        entry = { category: e.category, amount: Math.round(e.amount * 100) / 100, merchant, count: 0, latest: stamp };
        groups.set(key, entry);
      }
      entry.count += 1;
      if (stamp > entry.latest) {
        entry.latest = stamp;
        if (merchant) entry.merchant = merchant;
      }
    });
    const ranked = Array.from(groups.values())
      .filter(g => g.count >= minCount)
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (b.latest !== a.latest) return b.latest.localeCompare(a.latest);
        return a.category.localeCompare(b.category, undefined, { sensitivity: 'base' });
      })
      .slice(0, limit);
    return ranked.map(g => {
      const baseName = g.merchant || g.category;
      const amtLabel = g.amount % 1 === 0 ? String(g.amount) : g.amount.toFixed(2);
      let candidate = baseName.slice(0, 100);
      if (usedNames.has(candidate.toLowerCase())) {
        const suffix = ` \u0E3F${amtLabel}`;
        candidate = baseName.slice(0, Math.max(1, 100 - suffix.length)) + suffix;
      }
      let counter = 2;
      while (usedNames.has(candidate.toLowerCase())) {
        const suffix = ` (${counter++})`;
        candidate = baseName.slice(0, Math.max(1, 100 - suffix.length)) + suffix;
      }
      usedNames.add(candidate.toLowerCase());
      return {
        name: candidate,
        amount: g.amount,
        category: g.category,
        merchant: g.merchant,
        count: g.count
      };
    });
  }

  // ---------- Expenses ----------

  let snapshotVersion = -1;
  let snapshotExpenses = null;

  function getExpenses() {
    return readJSON(STORAGE_KEYS.expenses, []);
  }

  function getExpenseSnapshot() {
    if (recoveryState) return Object.freeze([]);
    if (snapshotVersion !== mutationVersion || !snapshotExpenses) {
      snapshotExpenses = Object.freeze(getExpenses().map(e => Object.freeze(e)));
      snapshotVersion = mutationVersion;
    }
    return snapshotExpenses;
  }

  function validateAmount(rawAmount) {
    const input = String(rawAmount ?? '').trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(input)) {
      return { ok: false, code: 'VALIDATION', error: 'Amount must be a positive THB value with no more than 2 decimal places.' };
    }
    const amount = Number(input);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
      return { ok: false, code: 'VALIDATION', error: 'Amount is outside the supported THB range.' };
    }
    const satang = Math.round(amount * 100);
    if (!Number.isSafeInteger(satang) || satang < 1) {
      return { ok: false, code: 'VALIDATION', error: 'Amount must be at least 0.01 THB.' };
    }
    return { ok: true, value: satang / 100 };
  }

  function addExpense({ date, amount, category, merchant, note }) {
    const amt = validateAmount(amount);
    if (!amt.ok) return amt;
    if (!date || !isValidCalendarDate(date)) return { ok: false, code: 'VALIDATION', error: 'Please select a valid date.' };
    if (date > todayISO()) return { ok: false, code: 'VALIDATION', error: 'Date cannot be in the future.' };
    if (typeof category !== 'string' || !category.trim() || category.length > 100 || !getSelectableCategories().includes(category)) {
      return { ok: false, code: 'VALIDATION', error: 'Please select an active category.' };
    }
    if (merchant !== undefined && merchant !== null && (typeof merchant !== 'string' || merchant.length > 100)) return { ok: false, code: 'VALIDATION', error: 'Merchant must be text up to 100 characters.' };
    if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > MAX_TEXT_LENGTH)) return { ok: false, code: 'VALIDATION', error: 'Note must be text up to 500 characters.' };
    const expenses = getExpenses();
    if (expenses.length >= MAX_EXPENSES) {
      return { ok: false, code: 'LIMIT', error: `Maximum of ${MAX_EXPENSES} expenses reached.` };
    }
    const merchantName = (merchant || '').trim();
    const record = {
      id: makeId(),
      date,
      amount: amt.value,
      category,
      merchant: merchantName,
      note: (note || '').trim(),
      createdAt: new Date().toISOString()
    };
    expenses.push(record);
    const res = writeJSON(STORAGE_KEYS.expenses, expenses);
    if (!res.ok) return res;
    let warning;
    if (merchantName) {
      const merchantResult = rememberMerchant(merchantName);
      if (!merchantResult.ok) warning = 'Expense saved, but the merchant could not be added to suggestions.';
    }
    return { ok: true, record, ...(warning ? { warning } : {}) };
  }

  function updateExpense(id, { date, amount, category, merchant, note }) {
    const amt = validateAmount(amount);
    if (!amt.ok) return amt;
    if (!date || !isValidCalendarDate(date)) return { ok: false, code: 'VALIDATION', error: 'Please select a valid date.' };
    if (date > tomorrowISO()) return { ok: false, code: 'VALIDATION', error: 'Date cannot be in the future.' };
    if (typeof category !== 'string' || !category.trim() || category.length > 100 || !getSelectableCategories().includes(category)) {
      return { ok: false, code: 'VALIDATION', error: 'Please select an active category.' };
    }
    if (merchant !== undefined && merchant !== null && (typeof merchant !== 'string' || merchant.length > 100)) return { ok: false, code: 'VALIDATION', error: 'Merchant must be text up to 100 characters.' };
    if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > MAX_TEXT_LENGTH)) return { ok: false, code: 'VALIDATION', error: 'Note must be text up to 500 characters.' };
    const expenses = getExpenses();
    const idx = expenses.findIndex(e => e.id === id);
    if (idx === -1) return { ok: false, code: 'NOT_FOUND', error: 'Expense record not found.' };
    const merchantName = (merchant || '').trim();
    expenses[idx] = {
      ...expenses[idx],
      date,
      amount: amt.value,
      category,
      merchant: merchantName,
      note: (note || '').trim(),
      updatedAt: new Date().toISOString()
    };
    const res = writeJSON(STORAGE_KEYS.expenses, expenses);
    if (!res.ok) return res;
    let warning;
    if (merchantName) {
      const merchantResult = rememberMerchant(merchantName);
      if (!merchantResult.ok) warning = 'Expense updated, but the merchant could not be added to suggestions.';
    }
    return { ok: true, ...(warning ? { warning } : {}) };
  }

  function deleteExpense(id) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    const current = getExpenses();
    const expenses = current.filter(e => e.id !== id);
    if (expenses.length === current.length) return { ok: true, deleted: false };
    const res = writeJSON(STORAGE_KEYS.expenses, expenses);
    if (!res.ok) return res;
    return { ok: true, deleted: true };
  }

  function compareExpenseSort(a, b) {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    const aTime = a.updatedAt || a.createdAt || '';
    const bTime = b.updatedAt || b.createdAt || '';
    return bTime.localeCompare(aTime);
  }

  function getExpensesForDate(yyyyMmDd) {
    return getExpenses()
      .filter(e => e.date === yyyyMmDd)
      .sort(compareExpenseSort);
  }

  function getExpensesForMonth(yyyyMm) {
    return getExpenses()
      .filter(e => e.date.slice(0, 7) === yyyyMm)
      .sort(compareExpenseSort);
  }

  function getExpensesInRange(startDate, endDate) {
    return getExpenses()
      .filter(e => e.date >= startDate && e.date <= endDate)
      .sort(compareExpenseSort);
  }

  function getExpensesInRangeFiltered(startDate, endDate, category, merchant) {
    return getExpenses()
      .filter(e => {
        if (e.date < startDate || e.date > endDate) return false;
        if (category && e.category !== category) return false;
        if (merchant !== undefined && merchant !== null) {
          const m = (e.merchant || '').trim() || NO_MERCHANT_LABEL;
          if (m !== merchant) return false;
        }
        return true;
      })
      .sort(compareExpenseSort);
  }

  function searchExpenses(startMonth, endMonth, query, sourceExpenses) {
    const terms = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    const list = Array.isArray(sourceExpenses) ? sourceExpenses : getExpenses();
    return list
      .filter(e => {
        const month = (e.date || '').slice(0, 7);
        if (startMonth && month < startMonth) return false;
        if (endMonth && month > endMonth) return false;
        const amount = Number(e.amount) || 0;
        const haystack = `${e.category || ''}\n${e.merchant || ''}\n${e.note || ''}\n${amount}\n${amount.toFixed(2)}`.toLowerCase();
        return terms.every(term => haystack.includes(term));
      })
      .sort(compareExpenseSort);
  }

  // ---------- Summaries ----------

  function summarizeByCategory(expenseList) {
    const totals = new Map();
    expenseList.forEach(e => {
      const cat = e.category || RESERVED_CATEGORY;
      totals.set(cat, (totals.get(cat) || 0) + (e.amount || 0));
    });
    return Array.from(totals.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([category, total]) => ({ category, total: Math.round(total * 100) / 100 }));
  }

  function summarizeByCategoryAndMerchant(expenseList) {
    const catRows = summarizeByCategory(expenseList);
    const merchantTotalsByCat = new Map();
    expenseList.forEach(e => {
      const cat = e.category || RESERVED_CATEGORY;
      const merchantKey = (e.merchant || '').trim() || NO_MERCHANT_LABEL;
      let merchantMap = merchantTotalsByCat.get(cat);
      if (!merchantMap) {
        merchantMap = new Map();
        merchantTotalsByCat.set(cat, merchantMap);
      }
      merchantMap.set(merchantKey, (merchantMap.get(merchantKey) || 0) + (e.amount || 0));
    });
    return catRows.map(catRow => {
      const merchantTotals = merchantTotalsByCat.get(catRow.category);
      const merchants = merchantTotals
        ? Array.from(merchantTotals.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([merchant, total]) => ({ merchant, total: Math.round(total * 100) / 100 }))
        : [];
      return { category: catRow.category, total: catRow.total, merchants };
    });
  }

  function grandTotal(expenseList) {
    return Math.round(expenseList.reduce((s, e) => s + (e.amount || 0), 0) * 100) / 100;
  }

  function getPreviousMonthISO(yyyyMm) {
    const valid = typeof yyyyMm === 'string' && /^\d{4}-\d{2}$/.test(yyyyMm) && (() => {
      const m = Number(yyyyMm.split('-')[1]);
      return m >= 1 && m <= 12;
    })();
    const base = valid ? yyyyMm : currentMonthISO();
    const [y, m] = base.split('-').map(Number);
    if (m === 1) return `${String(y - 1).padStart(4, '0')}-12`;
    return `${String(y).padStart(4, '0')}-${String(m - 1).padStart(2, '0')}`;
  }

  function getSpendingInsights(yyyyMm, opts) {
    const valid = typeof yyyyMm === 'string' && /^\d{4}-\d{2}$/.test(yyyyMm) && (() => {
      const m = Number(yyyyMm.split('-')[1]);
      return m >= 1 && m <= 12;
    })();
    const asOf = (opts && isValidCalendarDate(opts.asOfDateISO)) ? opts.asOfDateISO : todayISO();
    const month = valid ? yyyyMm : asOf.slice(0, 7);
    const prevMonth = getPreviousMonthISO(month);
    const isCurrentMonth = month === asOf.slice(0, 7);
    const [py, pm] = prevMonth.split('-').map(Number);
    const elapsedDay = isCurrentMonth ? Math.min(Number(asOf.slice(8, 10)), daysInMonthFor(py, pm)) : null;
    const currentItems = getExpensesForMonth(month);
    const prevItems = getExpensesForMonth(prevMonth)
      .filter(e => !isCurrentMonth || Number(e.date.slice(8, 10)) <= elapsedDay);
    const currentTotal = grandTotal(currentItems);
    const prevTotal = grandTotal(prevItems);
    const deltaAmount = Math.round((currentTotal - prevTotal) * 100) / 100;
    const deltaPercent = prevTotal > 0
      ? Math.round(((currentTotal - prevTotal) / prevTotal) * 1000) / 10
      : null;

    const currentCats = summarizeByCategory(currentItems);
    const prevCatMap = new Map(summarizeByCategory(prevItems).map(r => [r.category, r.total]));
    const categories = currentCats.map(r => {
      const prevCatTotal = prevCatMap.get(r.category) || 0;
      const catDelta = Math.round((r.total - prevCatTotal) * 100) / 100;
      const catDeltaPct = prevCatTotal > 0
        ? Math.round(((r.total - prevCatTotal) / prevCatTotal) * 1000) / 10
        : null;
      const sharePercent = currentTotal > 0
        ? Math.round((r.total / currentTotal) * 1000) / 10
        : 0;
      const isNotableChange = prevCatTotal > 0 && Math.abs(catDelta) >= 500 && Math.abs(catDeltaPct) >= 20;
      return {
        category: r.category,
        total: r.total,
        prevTotal: prevCatTotal,
        deltaAmount: catDelta,
        deltaPercent: catDeltaPct,
        sharePercent,
        isNotableChange
      };
    });

    const curCatMap = new Map(currentCats.map(r => [r.category, r.total]));
    const allCats = new Set([...curCatMap.keys(), ...prevCatMap.keys()]);
    const notableChanges = [];
    allCats.forEach(cat => {
      const cTot = curCatMap.get(cat) || 0;
      const pTot = prevCatMap.get(cat) || 0;
      if (pTot <= 0) return;
      const diff = Math.round((cTot - pTot) * 100) / 100;
      const pct = Math.round(((cTot - pTot) / pTot) * 1000) / 10;
      if (Math.abs(diff) >= 500 && Math.abs(pct) >= 20) {
        notableChanges.push({
          category: cat,
          currentTotal: cTot,
          prevTotal: pTot,
          deltaAmount: diff,
          deltaPercent: pct
        });
      }
    });
    notableChanges.sort((a, b) => Math.abs(b.deltaAmount) - Math.abs(a.deltaAmount));

    const largestExpenses = currentItems
      .slice()
      .sort((a, b) => (b.amount - a.amount) || compareExpenseSort(a, b))
      .slice(0, 5);

    return {
      month,
      prevMonth,
      comparisonBasis: isCurrentMonth ? 'month-to-date' : 'full-month',
      elapsedDay,
      currency: 'THB',
      currentTotal,
      prevTotal,
      deltaAmount,
      deltaPercent,
      count: currentItems.length,
      prevCount: prevItems.length,
      categories,
      notableChanges: notableChanges.slice(0, 5),
      largestExpenses
    };
  }

  function getCalendarMonthSummary(yyyyMm) {
    const valid = typeof yyyyMm === 'string' && /^\d{4}-\d{2}$/.test(yyyyMm) && (() => {
      const m = Number(yyyyMm.split('-')[1]);
      return m >= 1 && m <= 12;
    })();
    const month = valid ? yyyyMm : currentMonthISO();
    const items = getExpensesForMonth(month);
    const byDate = new Map();
    items.forEach(e => {
      let entry = byDate.get(e.date);
      if (!entry) {
        entry = { date: e.date, total: 0, count: 0 };
        byDate.set(e.date, entry);
      }
      entry.total += e.amount || 0;
      entry.count += 1;
    });
    const days = Object.create(null);
    byDate.forEach((entry, dateKey) => {
      days[dateKey] = {
        date: entry.date,
        total: Math.round(entry.total * 100) / 100,
        count: entry.count
      };
    });
    return {
      month,
      currency: 'THB',
      monthTotal: grandTotal(items),
      count: items.length,
      activeDays: byDate.size,
      days
    };
  }

  // ---------- CSV export ----------

  function csvEscape(value) {
    let s = String(value ?? '');
    const formulaAfterLeadingWhitespace = /^[\u0000-\u0020\u00A0\u1680\u2000-\u200B\u2028\u2029\u202F\u205F\u3000\uFEFF]*[=+\-@]/.test(s);
    if (formulaAfterLeadingWhitespace || /^[\t\r\n]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function summaryToCSV(summaryRows) {
    const lines = ['Category,Merchant,Total (THB)'];
    summaryRows.forEach(r => {
      lines.push(`${csvEscape(r.category)},,${r.total.toFixed(2)}`);
      r.merchants.forEach(m => {
        lines.push(`,${csvEscape(m.merchant)},${m.total.toFixed(2)}`);
      });
    });
    return '\uFEFF' + lines.join('\n');
  }

  function expensesToCSV(expenseList) {
    const lines = ['Date,Category,Merchant,Amount (THB),Note'];
    const sorted = expenseList.slice().sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      const aTime = a.updatedAt || a.createdAt || '';
      const bTime = b.updatedAt || b.createdAt || '';
      return aTime.localeCompare(bTime);
    });
    sorted.forEach(e => {
      lines.push([
        csvEscape(e.date),
        csvEscape(e.category),
        csvEscape(e.merchant || ''),
        (e.amount || 0).toFixed(2),
        csvEscape(e.note || '')
      ].join(','));
    });
    return '\uFEFF' + lines.join('\n');
  }

  // ---------- JSON backup / restore ----------

  function exportBackupSafe() {
    if (recoveryState) {
      return {
        ok: false,
        code: 'RECOVERY_REQUIRED',
        error: 'Storage needs recovery. Export raw recovery data instead.'
      };
    }
    beginReadBatch();
    try {
      const payload = {
        app: 'expense-tracker-pwa',
        version: 4,
        removedCategoryPolicy: 'virtual-orphan-v1',
        removedExpenseIds: getExpenses().filter(expense => expense.category === RESERVED_CATEGORY).map(expense => expense.id),
        exportedAt: new Date().toISOString(),
        categories: getCategories().filter(category => category !== RESERVED_CATEGORY),
        merchants: getMerchants(),
        expenses: getExpenses(),
        favorites: getFavorites(),
        preferences: getPreferences(),
        categoryRules: getCategoryRules(),
        recurringPresets: getRecurringPresets(),
        accentColor: getAccentColor(),
        theme: getTheme()
      };
      if (recoveryState) {
        return {
          ok: false,
          code: recoveryState.code || 'RECOVERY_REQUIRED',
          error: recoveryState.message || 'Storage needs recovery. Export raw recovery data instead.'
        };
      }
      const pretty = JSON.stringify(payload, null, 2);
      const content = utf8ByteLength(pretty) > COMPACT_BACKUP_THRESHOLD_BYTES ? JSON.stringify(payload) : pretty;
      return { ok: true, content };
    } finally {
      endReadBatch();
    }
  }

  function exportBackup() {
    const res = exportBackupSafe();
    return res.ok ? res.content : null;
  }

  function importBackup(jsonString) {
    if (typeof jsonString !== 'string' || utf8ByteLength(jsonString) > MAX_BACKUP_BYTES) {
      return { ok: false, code: 'BACKUP_TOO_LARGE', error: `Backup file is too large to restore (maximum ${MAX_BACKUP_MB} MB).` };
    }
    let data;
    try { data = JSON.parse(jsonString); }
    catch (error) { return { ok: false, code: 'INVALID_JSON', error: 'File is not valid JSON.' }; }

    if (!data || data.app !== 'expense-tracker-pwa' || ![1, 2, 3, 4].includes(data.version)) {
      return { ok: false, code: 'INVALID_BACKUP', error: 'Invalid backup file or unsupported backup version.' };
    }
    if (!Array.isArray(data.categories) || !Array.isArray(data.expenses)) {
      return { ok: false, code: 'INVALID_BACKUP', error: 'Invalid file structure (must contain categories and expenses).' };
    }
    if (data.expenses.length > MAX_EXPENSES || data.categories.length > MAX_LABELS || (data.merchants !== undefined && (!Array.isArray(data.merchants) || data.merchants.length > MAX_LABELS))) {
      return { ok: false, code: 'BACKUP_LIMIT', error: 'Backup exceeds the supported number of expenses, categories, or merchants.' };
    }
    if (data.favorites !== undefined) {
      if (!Array.isArray(data.favorites)) {
        return { ok: false, code: 'INVALID_FAVORITE', error: 'Backup contains an invalid favorites list.' };
      }
      if (data.favorites.length > MAX_FAVORITES) {
        return { ok: false, code: 'BACKUP_LIMIT', error: `Backup exceeds the maximum of ${MAX_FAVORITES} favorites.` };
      }
    }
    if (data.accentColor !== undefined) {
      if (typeof data.accentColor !== 'string' || !HEX_COLOR_PATTERN.test(data.accentColor)) {
        return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid accent color.' };
      }
    }
    if (data.theme !== undefined) {
      if (typeof data.theme !== 'string' || !VALID_THEME_IDS.includes(data.theme.trim())) {
        return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid theme.' };
      }
    }

    const cleanCategories = [];
    const categoryMap = new Map();
    for (const rawCategory of data.categories) {
      if (typeof rawCategory !== 'string' || !rawCategory.trim() || rawCategory.length > 100) {
        return { ok: false, code: 'INVALID_CATEGORY', error: 'Backup contains an invalid category name.' };
      }
      const name = rawCategory.trim();
      if (isReservedCategoryName(name)) {
        if (data.version >= 3) return { ok: false, code: 'RESERVED_CATEGORY', error: 'The [Removed] category is reserved and must not be stored in the category list.' };
        continue;
      }
      const key = name.toLowerCase();
      if (!categoryMap.has(key)) { categoryMap.set(key, name); cleanCategories.push(name); }
    }

    const allowedRemovedIds = new Set();
    if (Array.isArray(data.removedExpenseIds)) {
      for (const rawId of data.removedExpenseIds) {
        if (typeof rawId === 'string' && rawId.trim()) allowedRemovedIds.add(rawId);
      }
    }
    const usedRemovedIds = new Set();

    const seenIds = new Set();
    const expenses = [];
    for (const source of data.expenses) {
      if (!source || typeof source !== 'object' || Array.isArray(source) ||
          (source.id !== undefined && (typeof source.id !== 'string' || !SAFE_ID_PATTERN.test(source.id))) ||
          typeof source.date !== 'string' || !isValidCalendarDate(source.date) || source.date > tomorrowISO() ||
          !isSatangAmount(source.amount) ||
          typeof source.category !== 'string' || !source.category.trim() || source.category.length > 100 ||
          (source.merchant !== undefined && source.merchant !== null && (typeof source.merchant !== 'string' || source.merchant.length > 100)) ||
          (source.note !== undefined && source.note !== null && (typeof source.note !== 'string' || source.note.length > MAX_TEXT_LENGTH)) ||
          (source.createdAt !== undefined && (typeof source.createdAt !== 'string' || !Number.isFinite(Date.parse(source.createdAt)))) ||
          (source.updatedAt !== undefined && (typeof source.updatedAt !== 'string' || !Number.isFinite(Date.parse(source.updatedAt))))) {
        return { ok: false, code: 'INVALID_EXPENSE', error: 'Backup contains an invalid expense (check id, date, amount, category, merchant, note, and timestamps).' };
      }
      let category = source.category.trim();
      if (isReservedCategoryName(category)) {
        category = RESERVED_CATEGORY;
      } else {
        const canonicalCategory = categoryMap.get(category.toLowerCase());
        if (canonicalCategory) category = canonicalCategory;
      }
      if (category === RESERVED_CATEGORY) {
        if (data.version >= 3 && (data.removedCategoryPolicy !== 'virtual-orphan-v1' || !source.id || !allowedRemovedIds.has(source.id) || usedRemovedIds.has(source.id))) {
          return { ok: false, code: 'RESERVED_CATEGORY', error: 'Backup v3 can only restore [Removed] expenses whose unique IDs are listed in its exported virtual-orphan metadata.' };
        }
        if (data.version >= 3) usedRemovedIds.add(source.id);
      } else if (!categoryMap.has(category.toLowerCase())) {
        if (data.version >= 3) return { ok: false, code: 'UNKNOWN_CATEGORY', error: `Expense category "${category}" is not present in the backup category list.` };
        if (cleanCategories.length >= MAX_LABELS) {
          return { ok: false, code: 'BACKUP_LIMIT', error: `Backup exceeds the maximum of ${MAX_LABELS} categories after migrating orphan expense categories.` };
        }
        // Legacy backups could contain orphaned category names. Keep the name as an active category rather than losing it.
        categoryMap.set(category.toLowerCase(), category);
        cleanCategories.push(category);
      }
      let id = typeof source.id === 'string' && source.id.trim() ? source.id : makeId();
      while (seenIds.has(id)) id = makeId();
      seenIds.add(id);
      expenses.push({
        id,
        date: source.date,
        amount: Math.round(source.amount * 100) / 100,
        category,
        merchant: typeof source.merchant === 'string' ? source.merchant.trim() : '',
        note: typeof source.note === 'string' ? source.note.trim() : '',
        createdAt: source.createdAt || new Date().toISOString(),
        ...(source.updatedAt ? { updatedAt: source.updatedAt } : {})
      });
    }

    const seenMerchants = new Set();
    const restoredMerchants = [];
    const candidateMerchants = (data.merchants || []).concat(expenses.map(expense => expense.merchant));
    for (const rawMerchant of candidateMerchants) {
      if (typeof rawMerchant !== 'string' || rawMerchant.length > 100) {
        return { ok: false, code: 'INVALID_MERCHANT', error: 'Backup contains an invalid merchant name.' };
      }
      const name = rawMerchant.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!seenMerchants.has(key)) { seenMerchants.add(key); restoredMerchants.push(name); }
    }
    if (restoredMerchants.length > MAX_LABELS) {
      return { ok: false, code: 'BACKUP_LIMIT', error: `Backup exceeds the maximum of ${MAX_LABELS} merchants.` };
    }

    const restoredFavorites = [];
    if (Array.isArray(data.favorites)) {
      const seenFavIds = new Set();
      const seenFavNames = new Set();
      for (const source of data.favorites) {
        if (!source || typeof source !== 'object' || Array.isArray(source) ||
            (source.id !== undefined && (typeof source.id !== 'string' || !SAFE_ID_PATTERN.test(source.id))) ||
            typeof source.name !== 'string' || !source.name.trim() || source.name.length > 100 ||
            (source.amount !== undefined && source.amount !== null && !isSatangAmount(source.amount)) ||
            typeof source.category !== 'string' || source.category.length > 100 ||
            (source.merchant !== undefined && source.merchant !== null && (typeof source.merchant !== 'string' || source.merchant.length > 100)) ||
            (source.note !== undefined && source.note !== null && (typeof source.note !== 'string' || source.note.length > MAX_TEXT_LENGTH))) {
          return { ok: false, code: 'INVALID_FAVORITE', error: 'Backup contains an invalid favorite preset.' };
        }
        const favName = source.name.trim();
        const favNameKey = favName.toLowerCase();
        if (seenFavNames.has(favNameKey)) {
          return { ok: false, code: 'INVALID_FAVORITE', error: `Backup contains duplicate favorite "${favName}".` };
        }
        seenFavNames.add(favNameKey);
        let favCat = source.category.trim();
        if (isReservedCategoryName(favCat)) {
          return { ok: false, code: 'RESERVED_CATEGORY', error: 'Favorite presets cannot use the reserved [Removed] category.' };
        }
        if (favCat !== '') {
          const canonicalFavCat = categoryMap.get(favCat.toLowerCase());
          if (!canonicalFavCat) {
            return { ok: false, code: 'UNKNOWN_CATEGORY', error: `Favorite category "${favCat}" is not present in the backup category list.` };
          }
          favCat = canonicalFavCat;
        }
        let favId = typeof source.id === 'string' && source.id.trim() ? source.id : makeId();
        while (seenFavIds.has(favId)) favId = makeId();
        seenFavIds.add(favId);
        restoredFavorites.push({
          id: favId,
          name: favName,
          amount: typeof source.amount === 'number' ? Math.round(source.amount * 100) / 100 : null,
          category: favCat,
          merchant: typeof source.merchant === 'string' ? source.merchant.trim() : '',
          note: typeof source.note === 'string' ? source.note.trim() : ''
        });
      }
    }

    let restoredPreferences = { ...DEFAULT_PREFERENCES };
    if (data.preferences !== undefined) {
      if (!data.preferences || typeof data.preferences !== 'object' || Array.isArray(data.preferences)) {
        return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains invalid preferences.' };
      }
      const p = data.preferences;
      if (p.lastCategory !== undefined) {
        if (typeof p.lastCategory !== 'string' || p.lastCategory.length > 100) {
          return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid default category preference.' };
        }
        const rawCat = p.lastCategory.trim();
        if (isReservedCategoryName(rawCat)) {
          return { ok: false, code: 'RESERVED_CATEGORY', error: 'Preferences cannot use the reserved [Removed] category.' };
        }
        if (rawCat !== '') {
          const canonical = categoryMap.get(rawCat.toLowerCase());
          if (!canonical) {
            return { ok: false, code: 'UNKNOWN_CATEGORY', error: `Preference category "${rawCat}" is not present in the backup category list.` };
          }
          restoredPreferences.lastCategory = canonical;
        }
      }
      if (p.lastMerchant !== undefined) {
        if (typeof p.lastMerchant !== 'string' || p.lastMerchant.length > 100) {
          return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid default merchant preference.' };
        }
        restoredPreferences.lastMerchant = p.lastMerchant.trim();
      }
      if (p.startOnAddExpense !== undefined) {
        if (typeof p.startOnAddExpense !== 'boolean') {
          return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid start-screen preference.' };
        }
        restoredPreferences.startOnAddExpense = p.startOnAddExpense;
      }
    }

    const restoredCategoryRules = [];
    if (data.categoryRules !== undefined) {
      if (!Array.isArray(data.categoryRules)) {
        return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains invalid category rules.' };
      }
      if (data.categoryRules.length > MAX_CATEGORY_RULES) {
        return { ok: false, code: 'BACKUP_LIMIT', error: `Backup exceeds the maximum of ${MAX_CATEGORY_RULES} category rules.` };
      }
      const seenRuleKeys = new Set();
      for (const source of data.categoryRules) {
        if (!source || typeof source !== 'object' || Array.isArray(source) ||
            typeof source.merchant !== 'string' || !source.merchant.trim() || source.merchant.length > 100 ||
            typeof source.category !== 'string' || !source.category.trim() || source.category.length > 100 ||
            (source.updatedAt !== undefined && (typeof source.updatedAt !== 'string' || !Number.isFinite(Date.parse(source.updatedAt))))) {
          return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid category rule.' };
        }
        const merchant = source.merchant.trim();
        const key = merchant.toLowerCase();
        if (seenRuleKeys.has(key)) {
          return { ok: false, code: 'INVALID_BACKUP', error: `Backup contains duplicate category rule for "${merchant}".` };
        }
        seenRuleKeys.add(key);
        const rawCat = source.category.trim();
        if (isReservedCategoryName(rawCat)) {
          return { ok: false, code: 'RESERVED_CATEGORY', error: 'Category rules cannot use the reserved [Removed] category.' };
        }
        const canonicalCat = categoryMap.get(rawCat.toLowerCase());
        if (!canonicalCat) {
          return { ok: false, code: 'UNKNOWN_CATEGORY', error: `Category rule category "${rawCat}" is not present in the backup category list.` };
        }
        restoredCategoryRules.push({
          merchant,
          category: canonicalCat,
          ...(source.updatedAt ? { updatedAt: source.updatedAt } : {})
        });
      }
    }

    const restoredRecurring = [];
    if (data.recurringPresets !== undefined) {
      if (!Array.isArray(data.recurringPresets)) {
        return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid recurring presets list.' };
      }
      if (data.recurringPresets.length > MAX_RECURRING) {
        return { ok: false, code: 'BACKUP_LIMIT', error: `Backup exceeds the maximum of ${MAX_RECURRING} recurring presets.` };
      }
      const seenRecIds = new Set();
      const seenRecNames = new Set();
      for (const source of data.recurringPresets) {
        if (!source || typeof source !== 'object' || Array.isArray(source) ||
            (source.id !== undefined && (typeof source.id !== 'string' || !SAFE_ID_PATTERN.test(source.id))) ||
            typeof source.name !== 'string' || !source.name.trim() || source.name.length > 100 ||
            !isSatangAmount(source.amount) ||
            typeof source.category !== 'string' || source.category.length > 100 ||
            (source.merchant !== undefined && source.merchant !== null && (typeof source.merchant !== 'string' || source.merchant.length > 100)) ||
            (source.note !== undefined && source.note !== null && (typeof source.note !== 'string' || source.note.length > MAX_TEXT_LENGTH)) ||
            !VALID_RECURRING_FREQUENCIES.includes(source.frequency) ||
            !isValidCalendarDate(source.nextDueDate) ||
            (source.anchorDay !== undefined && (!Number.isInteger(source.anchorDay) || source.anchorDay < 1 || source.anchorDay > 31)) ||
            (source.paused !== undefined && typeof source.paused !== 'boolean') ||
            (source.lastRecordedDueDate !== undefined && source.lastRecordedDueDate !== '' && !isValidCalendarDate(source.lastRecordedDueDate))) {
          return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid recurring preset.' };
        }
        const recName = source.name.trim();
        const recNameKey = recName.toLowerCase();
        if (seenRecNames.has(recNameKey)) {
          return { ok: false, code: 'INVALID_BACKUP', error: `Backup contains duplicate recurring preset "${recName}".` };
        }
        seenRecNames.add(recNameKey);
        let recCat = source.category.trim();
        if (isReservedCategoryName(recCat)) {
          return { ok: false, code: 'RESERVED_CATEGORY', error: 'Recurring presets cannot use the reserved [Removed] category.' };
        }
        if (recCat !== '') {
          const canonicalRecCat = categoryMap.get(recCat.toLowerCase());
          if (!canonicalRecCat) {
            return { ok: false, code: 'UNKNOWN_CATEGORY', error: `Recurring preset category "${recCat}" is not present in the backup category list.` };
          }
          recCat = canonicalRecCat;
        }
        let recId = typeof source.id === 'string' && source.id.trim() ? source.id : makeId();
        while (seenRecIds.has(recId)) recId = makeId();
        seenRecIds.add(recId);
        restoredRecurring.push({
          id: recId,
          name: recName,
          amount: Math.round(source.amount * 100) / 100,
          category: recCat,
          merchant: typeof source.merchant === 'string' ? source.merchant.trim() : '',
          note: typeof source.note === 'string' ? source.note.trim() : '',
          frequency: source.frequency,
          anchorDay: Number.isInteger(source.anchorDay) ? source.anchorDay : Number(source.nextDueDate.split('-')[2]),
          nextDueDate: source.nextDueDate,
          paused: Boolean(source.paused),
          lastRecordedDueDate: source.lastRecordedDueDate || ''
        });
      }
    }

    const updates = [
      { key: STORAGE_KEYS.categories, value: cleanCategories },
      { key: STORAGE_KEYS.expenses, value: expenses },
      { key: STORAGE_KEYS.merchants, value: restoredMerchants },
      { key: STORAGE_KEYS.favorites, value: restoredFavorites },
      { key: STORAGE_KEYS.preferences, value: restoredPreferences },
      { key: STORAGE_KEYS.categoryRules, value: restoredCategoryRules },
      { key: STORAGE_KEYS.recurring, value: restoredRecurring }
    ];
    if (data.accentColor !== undefined) updates.push({ key: STORAGE_KEYS.accentColor, value: data.accentColor });
    if (data.theme !== undefined) updates.push({ key: STORAGE_KEYS.theme, value: data.theme.trim() });
    return commitTransaction(updates);
  }

  function getMutationVersion() {
    return mutationVersion;
  }

  function getPreferences() {
    return readJSON(STORAGE_KEYS.preferences, DEFAULT_PREFERENCES);
  }

  function setPreferences(partial) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    if (!partial || typeof partial !== 'object' || Array.isArray(partial)) {
      return { ok: false, code: 'VALIDATION', error: 'Invalid preferences update.' };
    }
    const next = getPreferences();
    if (Object.prototype.hasOwnProperty.call(partial, 'lastCategory')) {
      if (typeof partial.lastCategory !== 'string' || partial.lastCategory.length > 100) {
        return { ok: false, code: 'VALIDATION', error: 'Category preference must be text up to 100 characters.' };
      }
      const val = partial.lastCategory.trim();
      if (isReservedCategoryName(val)) {
        return { ok: false, code: 'RESERVED_CATEGORY', error: 'Reserved category cannot be set as default.' };
      }
      if (val && !getSelectableCategories().includes(val)) {
        return { ok: false, code: 'VALIDATION', error: 'Please select an active category.' };
      }
      next.lastCategory = val;
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'lastMerchant')) {
      if (typeof partial.lastMerchant !== 'string' || partial.lastMerchant.length > 100) {
        return { ok: false, code: 'VALIDATION', error: 'Merchant preference must be text up to 100 characters.' };
      }
      next.lastMerchant = partial.lastMerchant.trim();
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'startOnAddExpense')) {
      if (typeof partial.startOnAddExpense !== 'boolean') {
        return { ok: false, code: 'VALIDATION', error: 'Start-screen preference must be a boolean.' };
      }
      next.startOnAddExpense = partial.startOnAddExpense;
    }
    const res = writeJSON(STORAGE_KEYS.preferences, next);
    if (!res.ok) return res;
    return { ok: true, preferences: next };
  }

  function getShowMerchants() {
    return readJSON(STORAGE_KEYS.showMerchants, true);
  }

  function setShowMerchants(val) {
    return writeJSON(STORAGE_KEYS.showMerchants, Boolean(val));
  }

  function getAccentColor() {
    return readJSON(STORAGE_KEYS.accentColor, DEFAULT_ACCENT_COLOR);
  }

  function setAccentColor(hex) {
    if (typeof hex !== 'string') {
      return { ok: false, code: 'VALIDATION', error: 'Invalid color code (must be in format #RRGGBB).' };
    }
    const cleanHex = hex.trim();
    if (!HEX_COLOR_PATTERN.test(cleanHex)) {
      return { ok: false, code: 'VALIDATION', error: 'Invalid color code (must be in format #RRGGBB).' };
    }
    return writeJSON(STORAGE_KEYS.accentColor, cleanHex);
  }

  function getTheme() {
    return readJSON(STORAGE_KEYS.theme, DEFAULT_THEME);
  }

  function setTheme(themeId) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    if (typeof themeId !== 'string') {
      return { ok: false, code: 'VALIDATION', error: 'Invalid theme selection.' };
    }
    const cleanId = themeId.trim();
    if (!VALID_THEME_IDS.includes(cleanId)) {
      return { ok: false, code: 'VALIDATION', error: 'Invalid theme selection.' };
    }
    return writeJSON(STORAGE_KEYS.theme, cleanId);
  }

  function commitTheme(themeId, hex) {
    if (recoveryState) return { ok: false, code: 'RECOVERY_REQUIRED', error: 'Resolve the storage recovery state before saving data.' };
    if (typeof themeId !== 'string') {
      return { ok: false, code: 'VALIDATION', error: 'Invalid theme selection.' };
    }
    const cleanId = themeId.trim();
    if (!VALID_THEME_IDS.includes(cleanId)) {
      return { ok: false, code: 'VALIDATION', error: 'Invalid theme selection.' };
    }
    if (typeof hex !== 'string') {
      return { ok: false, code: 'VALIDATION', error: 'Invalid color code (must be in format #RRGGBB).' };
    }
    const cleanHex = hex.trim();
    if (!HEX_COLOR_PATTERN.test(cleanHex)) {
      return { ok: false, code: 'VALIDATION', error: 'Invalid color code (must be in format #RRGGBB).' };
    }
    return commitTransaction([
      { key: STORAGE_KEYS.theme, value: cleanId },
      { key: STORAGE_KEYS.accentColor, value: cleanHex }
    ]);
  }

  function getRecoveryState() {
    return recoveryState ? deepClone(recoveryState) : null;
  }

  function exportRecoveryData() {
    const rawValues = {};
    for (const key of KNOWN_KEYS) {
      const result = safeGetItem(key);
      if (!result.ok) return result;
      rawValues[key] = result.value;
    }
    const payload = { app: 'expense-tracker-raw-recovery', exportedAt: new Date().toISOString(), recovery: getRecoveryState(), rawValues };
    if (recoveryState && recoveryState.originalRawValues) payload.originalRawValues = deepClone(recoveryState.originalRawValues);
    return { ok: true, content: JSON.stringify(payload, null, 2) };
  }

  function restoreRecoverySnapshot() {
    if (!recoveryState || !recoveryState.originalRawValues) return { ok: false, code: 'NO_SNAPSHOT', error: 'No original storage snapshot is available to restore.' };
    const originalRawValues = deepClone(recoveryState.originalRawValues);
    const keys = Object.keys(originalRawValues);
    const currentValues = {};
    for (const key of keys) {
      const current = safeGetItem(key);
      if (!current.ok) return current;
      currentValues[key] = current.value;
    }
    const written = [];
    for (const key of keys) {
      const original = originalRawValues[key];
      const result = original === null ? safeRemoveItem(key) : safeSetItem(key, original);
      if (!result.ok) {
        const rollbackErrors = [];
        for (const changedKey of written.concat(key).reverse()) {
          const current = currentValues[changedKey];
          const rollback = current === null ? safeRemoveItem(changedKey) : safeSetItem(changedKey, current);
          if (!rollback.ok) rollbackErrors.push({ key: changedKey, error: rollback.error });
        }
        Object.keys(cache).forEach(cacheKey => delete cache[cacheKey]);
        if (rollbackErrors.length) {
          setRecovery('ROLLBACK_FAILED', 'Original snapshot restore failed and the current storage values could not all be restored.', keys, originalRawValues);
          return { ok: false, code: 'ROLLBACK_FAILED', error: 'Snapshot restore failed and its rollback was incomplete. Export the current recovery state before retrying.', rollbackErrors };
        }
        return result;
      }
      written.push(key);
    }
    Object.keys(cache).forEach(key => delete cache[key]);
    recoveryState = null;
    return init();
  }

  function resetRecoveryData() {
    if (!recoveryState || !recoveryState.keys.length) return { ok: false, code: 'NO_RECOVERY', error: 'There is no recoverable invalid storage entry to reset.' };
    if (recoveryState.code === 'ROLLBACK_FAILED' || recoveryState.code === 'STORAGE_ACCESS') {
      return { ok: false, code: 'RECOVERY_REQUIRED', error: 'A full snapshot restore or restored storage access is required before resetting data.' };
    }
    const snapshots = {};
    for (const key of recoveryState.keys) {
      const current = safeGetItem(key);
      if (!current.ok) return current;
      snapshots[key] = current.value;
    }
    const written = [];
    for (const key of recoveryState.keys) {
      const result = safeSetItem(key, JSON.stringify(DEFAULT_VALUES[key]));
      if (!result.ok) {
        const rollbackErrors = [];
        for (const changedKey of written.concat(key).reverse()) {
          const original = snapshots[changedKey];
          const rollback = original === null ? safeRemoveItem(changedKey) : safeSetItem(changedKey, original);
          if (!rollback.ok) rollbackErrors.push({ key: changedKey, error: rollback.error });
        }
        Object.keys(cache).forEach(cacheKey => delete cache[cacheKey]);
        if (rollbackErrors.length) {
          setRecovery('ROLLBACK_FAILED', 'Recovery reset failed and original storage values could not all be restored. Preserve the raw recovery export.', recoveryState.keys, snapshots);
          return { ok: false, code: 'ROLLBACK_FAILED', error: 'Recovery reset failed and rollback was incomplete. Preserve the raw recovery export.', rollbackErrors };
        }
        return result;
      }
      written.push(key);
    }
    Object.keys(cache).forEach(key => delete cache[key]);
    recoveryState = null;
    return init();
  }

  return {
    init,
    todayISO, tomorrowISO, currentMonthISO,
    getCategories, addCategory, renameCategory, deleteCategory, getSelectableCategories, getFrequentCategories, categoryExists,
    getMerchants, rememberMerchant, merchantExists, addMerchant, renameMerchant, deleteMerchant,
    getCategoryRules, setCategoryRule, deleteCategoryRule, clearCategoryRules,
    getFavorites, addFavorite, updateFavorite, deleteFavorite, moveFavorite, getSuggestedFavorites,
    advanceRecurringDate, getRecurringPresets, getDueRecurringPresets, countOverduePeriods, addRecurringPreset, updateRecurringPreset, setRecurringPaused, deleteRecurringPreset, skipRecurringPeriod, skipAllOverdueRecurringPeriods, recordRecurringExpense,
    getExpenses, getExpenseSnapshot, addExpense, updateExpense, deleteExpense, getExpensesForDate, getExpensesForMonth, getExpensesInRange, getExpensesInRangeFiltered, searchExpenses,
    summarizeByCategory, summarizeByCategoryAndMerchant, grandTotal, getPreviousMonthISO, getSpendingInsights, getCalendarMonthSummary, summaryToCSV, expensesToCSV,
    exportBackup, exportBackupSafe, importBackup, getShowMerchants, setShowMerchants, getAccentColor, setAccentColor, getTheme, setTheme, commitTheme,
    getPreferences, setPreferences, getMutationVersion,
    getRecoveryState, exportRecoveryData, restoreRecoverySnapshot, resetRecoveryData,
    beginReadBatch, endReadBatch,
    RESERVED_CATEGORY, NO_MERCHANT_LABEL, MAX_BACKUP_BYTES, MAX_BACKUP_MB, DEFAULT_ACCENT_COLOR, DEFAULT_THEME, VALID_THEME_IDS
  };
})();
