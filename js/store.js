/* ============================================================
   store.js — data layer (localStorage). No UI code lives here.
   ============================================================ */

const Store = (function () {
  const STORAGE_KEYS = {
    categories:    'expenseApp_categories_v1',
    expenses:      'expenseApp_expenses_v1',
    merchants:     'expenseApp_merchants_v1',
    showMerchants: 'expenseApp_showMerchants_v1',
    accentColor:   'expenseApp_accentColor_v1'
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
  const MIN_ACCENT_CONTRAST = 4.5;

  const cache = {};
  const KNOWN_KEYS = Object.values(STORAGE_KEYS);
  const DEFAULT_VALUES = {
    [STORAGE_KEYS.categories]: DEFAULT_CATEGORIES.slice(),
    [STORAGE_KEYS.expenses]: [],
    [STORAGE_KEYS.merchants]: DEFAULT_MERCHANTS.slice(),
    [STORAGE_KEYS.showMerchants]: true,
    [STORAGE_KEYS.accentColor]: DEFAULT_ACCENT_COLOR
  };
  const MAX_EXPENSES = 50000;
  const MAX_LABELS = 500;
  const MAX_TEXT_LENGTH = 500;
  const MAX_AMOUNT = Number.MAX_SAFE_INTEGER / 100;
  const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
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

  function hexToRgb(hex) {
    if (typeof hex !== 'string' || !HEX_COLOR_PATTERN.test(hex)) return null;
    const c = hex.slice(1);
    return {
      r: parseInt(c.substring(0, 2), 16),
      g: parseInt(c.substring(2, 4), 16),
      b: parseInt(c.substring(4, 6), 16)
    };
  }

  function relativeLuminance(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return NaN;
    const channels = [rgb.r, rgb.g, rgb.b].map(value => {
      const channel = value / 255;
      return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  function contrastRatio(backgroundHex, foregroundHex) {
    const background = relativeLuminance(backgroundHex);
    const foreground = relativeLuminance(foregroundHex);
    if (!Number.isFinite(background) || !Number.isFinite(foreground)) return NaN;
    const lighter = Math.max(background, foreground);
    const darker = Math.min(background, foreground);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function hasAccessibleAccentContrast(hex) {
    if (typeof hex !== 'string' || !HEX_COLOR_PATTERN.test(hex)) return false;
    return contrastRatio(hex, '#FFFFFF') >= MIN_ACCENT_CONTRAST;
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

  function isValidExpenseRecord(expense) {
    if (!expense || typeof expense !== 'object' || Array.isArray(expense)) return false;
    if (typeof expense.id !== 'string' || !expense.id.trim() || expense.id.length > 128) return false;
    if (!isValidCalendarDate(expense.date)) return false;
    if (typeof expense.amount !== 'number' || !Number.isFinite(expense.amount) || expense.amount <= 0 || expense.amount > MAX_AMOUNT) return false;
    if (!Number.isSafeInteger(Math.round(expense.amount * 100)) || Math.round(expense.amount * 100) < 1) return false;
    if (Math.abs(expense.amount * 100 - Math.round(expense.amount * 100)) > 1e-7) return false;
    if (typeof expense.category !== 'string' || !expense.category.trim() || expense.category.length > 100) return false;
    if (expense.merchant !== undefined && expense.merchant !== null && (typeof expense.merchant !== 'string' || expense.merchant.length > 100)) return false;
    if (expense.note !== undefined && expense.note !== null && (typeof expense.note !== 'string' || expense.note.length > MAX_TEXT_LENGTH)) return false;
    if (expense.createdAt !== undefined && (typeof expense.createdAt !== 'string' || !Number.isFinite(Date.parse(expense.createdAt)))) return false;
    if (expense.updatedAt !== undefined && (typeof expense.updatedAt !== 'string' || !Number.isFinite(Date.parse(expense.updatedAt)))) return false;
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
    if (key === STORAGE_KEYS.showMerchants) return typeof value === 'boolean';
    // Keep shape-only validation at startup so legacy stored accents (e.g. #0B81FE) never trigger Data Recovery.
    if (key === STORAGE_KEYS.accentColor) return typeof value === 'string' && HEX_COLOR_PATTERN.test(value);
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
    return { ok: true };
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === null) {
        Object.keys(cache).forEach(key => delete cache[key]);
        if (typeof window.onStoreUpdated === 'function') window.onStoreUpdated();
        return;
      }
      if (KNOWN_KEYS.includes(event.key)) {
        delete cache[event.key];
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
        pendingDefaults.push({ key, value: DEFAULT_VALUES[key] });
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

  function isValidCalendarDate(dateStr) {
    if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
    const [y, m, d] = dateStr.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1) return false;
    const isLeap = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
    const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return d <= daysInMonth[m - 1];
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
    return commitTransaction([
      { key: STORAGE_KEYS.categories, value: categories },
      { key: STORAGE_KEYS.expenses, value: expenses }
    ]);
  }

  function deleteCategory(name) {
    if (name === RESERVED_CATEGORY) return { ok: false, code: 'RESERVED_CATEGORY', error: 'Cannot delete reserved category.' };
    const oldCategories = readJSON(STORAGE_KEYS.categories, DEFAULT_CATEGORIES.slice());
    if (!oldCategories.includes(name)) return { ok: false, code: 'NOT_FOUND', error: 'Category not found.' };
    const categories = oldCategories.filter(category => category !== name);
    const expenses = getExpenses().map(expense => expense.category === name ? { ...expense, category: RESERVED_CATEGORY } : expense);
    return commitTransaction([
      { key: STORAGE_KEYS.categories, value: categories },
      { key: STORAGE_KEYS.expenses, value: expenses }
    ]);
  }

  function getSelectableCategories() {
    return getCategories().filter(c => c !== RESERVED_CATEGORY);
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
    return commitTransaction([
      { key: STORAGE_KEYS.merchants, value: merchants },
      { key: STORAGE_KEYS.expenses, value: expenses }
    ]);
  }

  function deleteMerchant(name) {
    const oldMerchants = getMerchants();
    if (!oldMerchants.includes(name)) return { ok: false, code: 'NOT_FOUND', error: 'Merchant not found.' };
    const merchants = oldMerchants.filter(merchant => merchant !== name);
    const expenses = getExpenses().map(expense => expense.merchant === name ? { ...expense, merchant: '' } : expense);
    return commitTransaction([
      { key: STORAGE_KEYS.merchants, value: merchants },
      { key: STORAGE_KEYS.expenses, value: expenses }
    ]);
  }

  // ---------- Expenses ----------

  function getExpenses() {
    return readJSON(STORAGE_KEYS.expenses, []);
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
    const q = (query || '').trim().toLowerCase();
    if (!q) return [];
    const list = Array.isArray(sourceExpenses) ? sourceExpenses : getExpenses();
    return list
      .filter(e => {
        const month = (e.date || '').slice(0, 7);
        if (startMonth && month < startMonth) return false;
        if (endMonth && month > endMonth) return false;
        return (e.category || '').toLowerCase().includes(q)
            || (e.merchant || '').toLowerCase().includes(q)
            || (e.note || '').toLowerCase().includes(q)
            || String(e.amount || 0).includes(q)
            || (e.amount || 0).toFixed(2).includes(q);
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

  function exportBackup() {
    beginReadBatch();
    try {
      const payload = {
        app: 'expense-tracker-pwa',
        version: 3,
        removedCategoryPolicy: 'virtual-orphan-v1',
        removedExpenseIds: getExpenses().filter(expense => expense.category === RESERVED_CATEGORY).map(expense => expense.id),
        exportedAt: new Date().toISOString(),
        categories: getCategories().filter(category => category !== RESERVED_CATEGORY),
        merchants: getMerchants(),
        expenses: getExpenses(),
        accentColor: getAccentColor()
      };
      return JSON.stringify(payload, null, 2);
    } finally {
      endReadBatch();
    }
  }

  function importBackup(jsonString) {
    if (typeof jsonString !== 'string' || utf8ByteLength(jsonString) > MAX_BACKUP_BYTES) {
      return { ok: false, code: 'BACKUP_TOO_LARGE', error: 'Backup file is too large to restore (maximum 5 MB).' };
    }
    let data;
    try { data = JSON.parse(jsonString); }
    catch (error) { return { ok: false, code: 'INVALID_JSON', error: 'File is not valid JSON.' }; }

    if (!data || data.app !== 'expense-tracker-pwa' || ![1, 2, 3].includes(data.version)) {
      return { ok: false, code: 'INVALID_BACKUP', error: 'Invalid backup file or unsupported backup version.' };
    }
    if (!Array.isArray(data.categories) || !Array.isArray(data.expenses)) {
      return { ok: false, code: 'INVALID_BACKUP', error: 'Invalid file structure (must contain categories and expenses).' };
    }
    if (data.expenses.length > MAX_EXPENSES || data.categories.length > MAX_LABELS || (data.merchants !== undefined && (!Array.isArray(data.merchants) || data.merchants.length > MAX_LABELS))) {
      return { ok: false, code: 'BACKUP_LIMIT', error: 'Backup exceeds the supported number of expenses, categories, or merchants.' };
    }
    if (data.accentColor !== undefined) {
      if (typeof data.accentColor !== 'string' || !HEX_COLOR_PATTERN.test(data.accentColor)) {
        return { ok: false, code: 'INVALID_BACKUP', error: 'Backup contains an invalid accent color.' };
      }
      if (data.version >= 3 && !hasAccessibleAccentContrast(data.accentColor)) {
        return { ok: false, code: 'INVALID_BACKUP', error: 'Backup accent color is below the 4.5:1 white-text contrast minimum.' };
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
          typeof source.amount !== 'number' || !Number.isFinite(source.amount) || source.amount <= 0 || source.amount > MAX_AMOUNT ||
          !Number.isSafeInteger(Math.round(source.amount * 100)) || Math.round(source.amount * 100) < 1 ||
          Math.abs(source.amount * 100 - Math.round(source.amount * 100)) > 1e-7 ||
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

    const updates = [
      { key: STORAGE_KEYS.categories, value: cleanCategories },
      { key: STORAGE_KEYS.expenses, value: expenses },
      { key: STORAGE_KEYS.merchants, value: restoredMerchants }
    ];
    if (data.accentColor !== undefined) updates.push({ key: STORAGE_KEYS.accentColor, value: data.accentColor });
    return commitTransaction(updates);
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
    if (!hasAccessibleAccentContrast(cleanHex)) {
      return { ok: false, code: 'VALIDATION', error: 'Choose a darker accent color. White text on this color is below the 4.5:1 accessibility contrast minimum.' };
    }
    return writeJSON(STORAGE_KEYS.accentColor, cleanHex);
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
    getCategories, addCategory, renameCategory, deleteCategory, getSelectableCategories, categoryExists,
    getMerchants, rememberMerchant, merchantExists, addMerchant, renameMerchant, deleteMerchant,
    getExpenses, addExpense, updateExpense, deleteExpense, getExpensesForDate, getExpensesForMonth, getExpensesInRange, getExpensesInRangeFiltered, searchExpenses,
    summarizeByCategory, summarizeByCategoryAndMerchant, grandTotal, summaryToCSV, expensesToCSV,
    exportBackup, importBackup, getShowMerchants, setShowMerchants, getAccentColor, setAccentColor, hasAccessibleAccentContrast,
    getRecoveryState, exportRecoveryData, restoreRecoverySnapshot, resetRecoveryData,
    beginReadBatch, endReadBatch,
    RESERVED_CATEGORY, NO_MERCHANT_LABEL, MAX_BACKUP_BYTES, DEFAULT_ACCENT_COLOR
  };
})();
