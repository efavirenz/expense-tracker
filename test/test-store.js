// Zero-dependency Store tests: data integrity, validation, restore rollback and storage events.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const storeCode = fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8');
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

function assertEqual(actual, expected, name) {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  assert(same, `${name} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function createEnvironment(initialStorage = {}) {
  const backing = { ...initialStorage };
  const listeners = {};
  const failures = [];
  let nextId = 0;
  function maybeFail(operation, key) {
    const index = failures.findIndex(rule => rule.operation === operation && rule.key === key);
    if (index === -1) return;
    const rule = failures[index];
    if (rule.once) failures.splice(index, 1);
    const error = new Error(rule.name || 'Mock storage failure');
    error.name = rule.name || 'Error';
    if (rule.code !== undefined) error.code = rule.code;
    throw error;
  }
  const localStorage = {
    getItem(key) {
      maybeFail('getItem', key);
      return Object.prototype.hasOwnProperty.call(backing, key) ? backing[key] : null;
    },
    setItem(key, value) {
      maybeFail('setItem', key);
      backing[key] = String(value);
    },
    removeItem(key) {
      maybeFail('removeItem', key);
      delete backing[key];
    },
    clear() { Object.keys(backing).forEach(key => delete backing[key]); },
    _dump() { return { ...backing }; },
    _fail(operation, key, name = 'Error', options = {}) {
      failures.push({ operation, key, name, once: options.once !== false, code: options.code });
    },
    _clearFailures() { failures.splice(0, failures.length); }
  };
  const window = {
    onStoreUpdated: null,
    addEventListener(event, handler) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(handler);
    },
    _trigger(event, value) { (listeners[event] || []).forEach(handler => handler(value)); }
  };
  const context = {
    console,
    localStorage,
    window,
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
    isNaN,
    ...(typeof TextEncoder === 'function' ? { TextEncoder } : {}),
    crypto: {
      randomUUID: () => `test-uuid-${++nextId}`,
      getRandomValues: buffer => buffer.fill(1)
    }
  };
  vm.createContext(context);
  const Store = vm.runInContext(`${storeCode}; Store;`, context);
  return { Store, localStorage, window, context };
}

console.log('--- Running Store Tests ---');

// Initialization and CRUD invariants.
{
  const { Store, localStorage } = createEnvironment();
  const init = Store.init();
  assert(init.ok, 'Store.init initializes a clean storage area');
  assert(Store.getCategories().length > 0, 'Default categories are initialized');
  assert(Store.getMerchants().length > 0, 'Default merchants are initialized');
  assertEqual(Store.getExpenses(), [], 'Default expense list is empty');

  assert(Store.addCategory('Groceries Test').ok, 'addCategory accepts a new category');
  assert(!Store.addCategory('Groceries Test').ok, 'addCategory rejects duplicates');
  const added = Store.addExpense({ date: Store.todayISO(), amount: '150.00', category: 'Groceries Test', merchant: 'BigC', note: 'Weekly shopping' });
  assert(added.ok && added.record.amount === 150, 'addExpense saves a valid expense');
  assert(Store.deleteCategory('Groceries Test').ok, 'deleteCategory succeeds');
  assert(Store.getExpenses()[0].category === Store.RESERVED_CATEGORY, 'Deleting a category moves its expenses to virtual [Removed]');
  const rawCategories = JSON.parse(localStorage.getItem('expenseApp_categories_v1'));
  assert(!rawCategories.includes(Store.RESERVED_CATEGORY), 'Reserved category is never persisted in the categories key');
  assert(Store.getCategories().includes(Store.RESERVED_CATEGORY), 'Virtual [Removed] appears while orphaned expenses exist');
  assert(!Store.getSelectableCategories().includes(Store.RESERVED_CATEGORY), 'Virtual [Removed] is not selectable for new expenses');
  assert(Store.addCategory('New Category While Orphans Exist').ok, 'Adding a category works while virtual [Removed] expenses exist');
  assert(Store.renameCategory(Store.RESERVED_CATEGORY, 'Legacy Orphans').ok, 'The virtual [Removed] category can still be renamed');
  assert(Store.getExpenses()[0].category === 'Legacy Orphans', 'Renaming virtual [Removed] migrates all orphan expenses');
  assert(!Store.getCategories().includes(Store.RESERVED_CATEGORY), 'Renamed orphan expenses no longer synthesize [Removed]');
  assert(!Store.addExpense({ date: Store.todayISO(), amount: 10, category: Store.RESERVED_CATEGORY }).ok, 'addExpense blocks the reserved category');
  assert(!Store.updateExpense(added.record.id, { date: Store.todayISO(), amount: 10, category: Store.RESERVED_CATEGORY }).ok, 'updateExpense blocks the reserved category');
  assert(Store.grandTotal(Store.getExpenses()) === 150, 'grandTotal reconciles expense amounts');
  assert(Store.summarizeByCategory(Store.getExpenses())[0].total === 150, 'Category summary reconciles to stored expenses');
}

// Failed legacy migration pauses the app without resetting valid financial data.
{
  const legacyStorage = {
    expenseApp_categories_v1: JSON.stringify(['Food', 'Removed']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'legacy-migration-fail', date: '2026-11-07', amount: 10, category: 'Removed', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0B81FE')
  };
  const { Store, localStorage } = createEnvironment(legacyStorage);
  localStorage._fail('setItem', 'expenseApp_categories_v1', 'QuotaExceededError');
  const init = Store.init();
  assert(!init.ok && init.code === 'MIGRATION_FAILED', 'Failed legacy migration enters a controlled migration state');
  assertEqual(localStorage._dump(), legacyStorage, 'Failed migration leaves every original storage value unchanged');
  assert(!Store.resetRecoveryData().ok, 'Default reset is unavailable for a migration-only failure');
  const retry = createEnvironment(localStorage._dump());
  assert(retry.Store.init().ok, 'Migration succeeds after storage becomes writable on a fresh app load');
  assert(retry.Store.getExpenses()[0].category === '[Removed]', 'Retried migration preserves the legacy expense');
}

// Legacy localStorage values using the old Removed label migrate at startup.
{
  const date = '2026-11-07';
  const { Store, localStorage } = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food', 'Removed', '[Removed]']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'legacy-local', date, amount: 10, category: 'Removed', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0B81FE')
  });
  assert(Store.init().ok, 'Legacy localStorage with Removed category initializes');
  assert(Store.getExpenses()[0].category === '[Removed]', 'Legacy Removed expense migrates to virtual [Removed]');
  assert(!JSON.parse(localStorage.getItem('expenseApp_categories_v1')).includes('Removed') && !JSON.parse(localStorage.getItem('expenseApp_categories_v1')).includes('[Removed]'), 'Legacy reserved labels are removed from active stored categories');
}

// Strict THB amount policy.
{
  const { Store } = createEnvironment();
  Store.init();
  const invalidAmounts = ['12abc', '0.004', '0.005', '0', '-1', '1e2', 'Infinity', 'NaN', '1.000', '1.234', ''];
  invalidAmounts.forEach(amount => {
    assert(!Store.addExpense({ date: Store.todayISO(), amount, category: 'Food & Drink🍔' }).ok, `Amount ${JSON.stringify(amount)} is rejected`);
  });
  ['0.01', '1', '100.50', 200].forEach(amount => {
    assert(Store.addExpense({ date: Store.todayISO(), amount, category: 'Food & Drink🍔' }).ok, `Amount ${JSON.stringify(amount)} is accepted`);
  });
}

// Legacy backup migration and v3 round-trip semantics for virtual orphan expenses.
{
  const versionOne = createEnvironment();
  versionOne.Store.init();
  const v1Backup = {
    app: 'expense-tracker-pwa', version: 1, categories: ['Old Food'],
    expenses: [{ id: 'legacy-v1', date: versionOne.Store.todayISO(), amount: 5, category: 'Old Food' }]
  };
  assert(versionOne.Store.importBackup(JSON.stringify(v1Backup)).ok, 'Version 1 backup without merchant fields still restores');
  assert(versionOne.Store.getExpenses()[0].merchant === '', 'Version 1 expenses restore with a blank merchant');

  const { Store, localStorage } = createEnvironment();
  Store.init();
  const legacy = {
    app: 'expense-tracker-pwa', version: 2,
    categories: ['Food', '[Removed]'], merchants: ['Shop'],
    expenses: [{ id: 'legacy-1', date: Store.todayISO(), amount: 25.5, category: '[Removed]', merchant: 'Shop', note: 'legacy row' }]
  };
  assert(Store.importBackup(JSON.stringify(legacy)).ok, 'Version 2 backup with [Removed] expense is migrated');
  assert(!JSON.parse(localStorage.getItem('expenseApp_categories_v1')).includes('[Removed]'), 'Legacy migration keeps [Removed] out of active categories');
  assert(Store.getExpenses()[0].category === '[Removed]', 'Legacy orphan expense is preserved');
  const exported = JSON.parse(Store.exportBackup());
  assert(exported.version === 4 && exported.removedCategoryPolicy === 'virtual-orphan-v1', 'New backups use v4 with explicit virtual-orphan policy');
  assert(exported.removedExpenseIds.includes('legacy-1'), 'v4 export records the IDs of existing virtual orphan expenses');
  assert(!exported.categories.includes('[Removed]'), 'New v4 category list excludes [Removed]');
  const roundTrip = createEnvironment();
  roundTrip.Store.init();
  assert(roundTrip.Store.importBackup(JSON.stringify(exported)).ok, 'A v4 backup from this app can be restored');
  assert(roundTrip.Store.getExpenses()[0].category === '[Removed]', 'v4 restore preserves an existing virtual orphan');

  const forgedV3 = { ...exported, removedCategoryPolicy: undefined };
  assert(!roundTrip.Store.importBackup(JSON.stringify(forgedV3)).ok, 'v3 backup cannot introduce [Removed] expenses without the explicit orphan marker');
  const forgedNewOrphan = {
    ...exported,
    expenses: exported.expenses.concat({ id: 'new-orphan-id', date: Store.todayISO(), amount: 1, category: '[Removed]' })
  };
  assert(!roundTrip.Store.importBackup(JSON.stringify(forgedNewOrphan)).ok, 'v3 backup cannot add an unlisted new [Removed] expense even when the policy marker exists');
  const mismatched = { app: 'expense-tracker-pwa', version: 3, categories: ['Food'], expenses: [{ id: 'x', date: Store.todayISO(), amount: 10, category: 'Unknown' }] };
  assert(!Store.importBackup(JSON.stringify(mismatched)).ok, 'v3 import rejects expenses whose category is missing from the category list');
  const invalidPrecision = { app: 'expense-tracker-pwa', version: 3, categories: ['Food'], expenses: [{ id: 'x2', date: Store.todayISO(), amount: 10.001, category: 'Food' }] };
  assert(!Store.importBackup(JSON.stringify(invalidPrecision)).ok, 'v3 backup import rejects amounts with more than two decimal places');
}

// Restore is atomic across categories, expenses, merchants and accent color.
{
  const { Store, localStorage } = createEnvironment();
  Store.init();
  Store.addCategory('Original Category');
  Store.addExpense({ date: Store.todayISO(), amount: 12.34, category: 'Original Category', merchant: 'Original Shop' });
  Store.setAccentColor('#123456');
  const baseline = localStorage._dump();
  const restore = {
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['Replacement'], merchants: ['Replacement Shop'],
    expenses: [{ id: 'replacement-1', date: Store.todayISO(), amount: 99.99, category: 'Replacement', merchant: 'Replacement Shop' }],
    accentColor: '#1B4F72'
  };
  localStorage._fail('setItem', 'expenseApp_categories_v1', 'QuotaExceededError');
  assert(!Store.importBackup(JSON.stringify(restore)).ok, 'Restore reports a category write failure');
  assertEqual(localStorage._dump(), baseline, 'Category write failure leaves all original keys unchanged');

  localStorage._fail('setItem', 'expenseApp_expenses_v1', 'QuotaExceededError');
  assert(!Store.importBackup(JSON.stringify(restore)).ok, 'Restore reports an expense write failure');
  assertEqual(localStorage._dump(), baseline, 'Expense write failure rolls the category update back');

  localStorage._fail('setItem', 'expenseApp_merchants_v1', 'QuotaExceededError');
  const failedAtMerchant = Store.importBackup(JSON.stringify(restore));
  assert(!failedAtMerchant.ok && failedAtMerchant.code === 'STORAGE_QUOTA', 'Restore reports a merchant write failure');
  assertEqual(localStorage._dump(), baseline, 'Failed restore rolls all previously written keys back');

  localStorage._fail('setItem', 'expenseApp_accentColor_v1', 'QuotaExceededError');
  const failedAtColor = Store.importBackup(JSON.stringify(restore));
  assert(!failedAtColor.ok, 'Restore reports an accent-color write failure');
  assertEqual(localStorage._dump(), baseline, 'Accent-color failure rolls categories, expenses and merchants back too');

  assert(Store.importBackup(JSON.stringify(restore)).ok, 'Restore succeeds when all storage writes succeed');
  assert(Store.getAccentColor() === '#1B4F72', 'Successful restore includes accent color');
  assert(Store.getExpenses()[0].amount === 99.99, 'Successful restore replaces the expense dataset');
}

// A failed rollback preserves its snapshot and offers an explicit restore path.
{
  const { Store, localStorage } = createEnvironment();
  Store.init();
  Store.addCategory('Before Failed Rollback');
  Store.addExpense({ date: Store.todayISO(), amount: 8.5, category: 'Before Failed Rollback' });
  const baseline = localStorage._dump();
  const restore = {
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['Replacement'], merchants: ['Replacement Shop'],
    expenses: [{ id: 'rollback-fail-id', date: Store.todayISO(), amount: 99, category: 'Replacement' }],
    accentColor: '#1B4F72'
  };
  localStorage._fail('setItem', 'expenseApp_merchants_v1', 'QuotaExceededError', { once: false });
  const result = Store.importBackup(JSON.stringify(restore));
  assert(!result.ok && result.code === 'ROLLBACK_FAILED', 'A rollback write failure is surfaced distinctly');
  assert(Store.getRecoveryState().originalRawValues.expenseApp_categories_v1 === baseline.expenseApp_categories_v1, 'Recovery state retains the original raw snapshot');
  assert(!Store.resetRecoveryData().ok, 'Default reset is blocked after a failed transaction rollback');
  const recoveryExport = JSON.parse(Store.exportRecoveryData().content);
  assert(recoveryExport.originalRawValues.expenseApp_expenses_v1 === baseline.expenseApp_expenses_v1, 'Recovery export includes the original raw snapshot');
  localStorage._clearFailures();
  assert(Store.restoreRecoverySnapshot().ok, 'Original storage snapshot can be restored explicitly');
  assertEqual(localStorage._dump(), baseline, 'Restoring the snapshot returns every key to its original value');
}

// Invalid persisted data is preserved and puts the app into an explicit recovery state.
{
  const categories = JSON.stringify(['Preserved Category']);
  const { Store, localStorage } = createEnvironment({
    expenseApp_categories_v1: categories,
    expenseApp_expenses_v1: '{}'
  });
  const init = Store.init();
  assert(!init.ok && init.code === 'INVALID_STORED_DATA', 'Wrong-shaped persisted JSON blocks normal initialization');
  assert(Store.getRecoveryState() !== null, 'Invalid storage exposes a recovery state');
  const raw = Store.exportRecoveryData();
  assert(raw.ok && JSON.parse(raw.content).rawValues.expenseApp_expenses_v1 === '{}', 'Raw invalid storage can be exported without modification');
  const reset = Store.resetRecoveryData();
  assert(reset.ok, 'Explicit recovery reset initializes the invalid key');
  assertEqual(JSON.parse(localStorage.getItem('expenseApp_categories_v1')), ['Preserved Category'], 'Recovery reset preserves valid stored categories');
  assertEqual(JSON.parse(localStorage.getItem('expenseApp_expenses_v1')), [], 'Recovery reset replaces only the invalid expense key with an empty list');
}

// Recovery reset also rolls back partially written defaults on a storage failure.
{
  const { Store, localStorage } = createEnvironment({
    expenseApp_categories_v1: 'not-json',
    expenseApp_expenses_v1: '{}'
  });
  Store.init();
  const baseline = localStorage._dump();
  localStorage._fail('setItem', 'expenseApp_expenses_v1', 'QuotaExceededError');
  const failedReset = Store.resetRecoveryData();
  assert(!failedReset.ok && failedReset.code === 'STORAGE_QUOTA', 'Recovery reset reports a storage write failure');
  assertEqual(localStorage._dump(), baseline, 'Failed recovery reset preserves all original raw values');
  assert(Store.resetRecoveryData().ok, 'Recovery reset can be retried after storage recovers');
}

// Storage access exceptions are classified rather than thrown through app startup.
{
  const { Store, localStorage } = createEnvironment();
  localStorage._fail('getItem', 'expenseApp_categories_v1', 'SecurityError');
  const init = Store.init();
  assert(!init.ok && init.code === 'STORAGE_ACCESS', 'Blocked localStorage access returns a controlled error');
  assert(Store.getRecoveryState() !== null, 'Storage access failure exposes recovery state');
  const raw = Store.exportRecoveryData();
  assert(raw.ok, 'Raw values can be exported once storage access is available again');
}

// CSV formula mitigation, quoting and UTF-8 BOM.
{
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const storedExpense = { id: 'csv-test', date, amount: 50, category: 'Other📦', merchant: ' =SUM(A1:A10)', note: '\t+cmd|calc!A0' };
  const { Store } = createEnvironment({ expenseApp_expenses_v1: JSON.stringify([storedExpense]) });
  Store.init();
  const csv = Store.expensesToCSV(Store.getExpenses());
  assert(csv.charCodeAt(0) === 0xFEFF, 'CSV export includes a UTF-8 BOM');
  assert(csv.includes("' =SUM(A1:A10)"), 'CSV export escapes formulas after leading spaces');
  assert(csv.includes("'\t+cmd|calc!A0"), 'CSV export escapes formulas after leading control characters');
  assert(Store.csvEscapeForTests === undefined, 'CSV internals are not exposed as public API');
  const summary = Store.summarizeByCategoryAndMerchant(Store.getExpenses());
  assert(Store.summaryToCSV(summary).includes('Total (THB)'), 'Summary CSV contains its documented header');
}

// Known-key storage events refresh other tabs even before that key was read into cache.
{
  const { Store, window } = createEnvironment();
  let refreshes = 0;
  window.onStoreUpdated = () => { refreshes++; };
  window._trigger('storage', { key: 'expenseApp_showMerchants_v1' });
  assert(refreshes === 1, 'Known-key storage event triggers refresh even when its cache entry is absent');
  window._trigger('storage', { key: 'unrelated_app_key' });
  assert(refreshes === 1, 'Unrelated storage keys do not trigger refresh');
  window._trigger('storage', { key: null });
  assert(refreshes === 2, 'Storage clear event triggers refresh');
}

// Preference writes return results so the UI can keep state consistent.
{
  const { Store, localStorage } = createEnvironment();
  Store.init();
  assert(Store.setShowMerchants(false).ok && Store.getShowMerchants() === false, 'Show-merchant preference persists and returns a result');
  localStorage._fail('setItem', 'expenseApp_showMerchants_v1', 'QuotaExceededError');
  const failed = Store.setShowMerchants(true);
  assert(!failed.ok && failed.code === 'STORAGE_QUOTA', 'Preference write failure is returned to the caller');
  assert(Store.getShowMerchants() === false, 'Failed preference write does not alter the in-memory preference');
}

// Search, update, delete and range accessors.
{
  const { Store } = createEnvironment();
  Store.init();
  const today = Store.todayISO();
  const month = Store.currentMonthISO();
  const first = Store.addExpense({ date: today, amount: '12.50', category: 'Food & Drink🍔', merchant: 'Shopee', note: 'Lunch' });
  const second = Store.addExpense({ date: today, amount: '20.00', category: 'Food & Drink🍔', merchant: '', note: 'Snack' });
  assert(first.ok && second.ok, 'Search fixtures are created');

  assertEqual(Store.searchExpenses(month, month, 'shopee').map(e => e.id), [first.record.id], 'searchExpenses matches merchant case-insensitively');
  assert(Store.searchExpenses(month, month, 'FOOD').length === 2, 'searchExpenses matches category text');
  assertEqual(Store.searchExpenses(month, month, '12.5').map(e => e.id), [first.record.id], 'searchExpenses matches a raw amount substring');
  assertEqual(Store.searchExpenses(month, month, '20.00').map(e => e.id), [second.record.id], 'searchExpenses matches a fixed-precision amount');
  assertEqual(Store.searchExpenses(month, month, 'zzz'), [], 'searchExpenses returns no matches for unknown text');
  assertEqual(Store.searchExpenses(month, month, ''), [], 'searchExpenses returns nothing for an empty query');

  assert(Store.updateExpense(first.record.id, { date: today, amount: '15.75', category: 'Food & Drink🍔', merchant: 'Shopee', note: 'Updated' }).ok, 'updateExpense saves valid changes');
  assert(Store.getExpenses().find(e => e.id === first.record.id).amount === 15.75, 'updateExpense persists the new amount');
  assert(!Store.updateExpense('missing-id', { date: today, amount: 1, category: 'Food & Drink🍔' }).ok, 'updateExpense reports a missing record');

  assert(Store.getExpensesForDate(today).length === 2, 'getExpensesForDate returns matching records');
  assert(Store.getExpensesForMonth(month).length === 2, 'getExpensesForMonth returns matching records');
  assert(Store.getExpensesInRange(today, today).length === 2, 'getExpensesInRange includes both endpoints');
  assert(Store.getExpensesInRangeFiltered(today, today, 'Food & Drink🍔', 'Shopee').length === 1, 'getExpensesInRangeFiltered filters by merchant');
  assert(Store.getExpensesInRangeFiltered(today, today, 'Food & Drink🍔', Store.NO_MERCHANT_LABEL).length === 1, 'getExpensesInRangeFiltered filters the no-merchant label');

  const deletedExisting = Store.deleteExpense(first.record.id);
  assert(deletedExisting.ok && deletedExisting.deleted === true && Store.getExpenses().length === 1, 'deleteExpense removes a record and reports deleted: true');
  const beforeMissingDelete = Store.getExpenses().length;
  const deletedMissing = Store.deleteExpense('missing-id');
  assert(deletedMissing.ok && deletedMissing.deleted === false && Store.getExpenses().length === beforeMissingDelete, 'deleteExpense is a safe no-op for a missing record and reports deleted: false');
}

// Merchant lifecycle, length boundary and read-time validation.
{
  const { Store } = createEnvironment();
  Store.init();
  const today = Store.todayISO();
  assert(Store.addMerchant('Zed').ok, 'addMerchant accepts a new merchant');
  assert(!Store.addMerchant('zed').ok, 'addMerchant rejects case-insensitive duplicates');
  assert(!Store.addMerchant('x'.repeat(101)).ok, 'addMerchant rejects names longer than 100 characters');
  assert(Store.addMerchant('y'.repeat(100)).ok, 'addMerchant accepts exactly 100 characters');
  assert(Store.addExpense({ date: today, amount: 5, category: 'Food & Drink🍔', merchant: 'Zed' }).ok, 'Expense with a remembered merchant saves');
  assert(Store.rememberMerchant('ZED').ok, 'rememberMerchant is safe for an existing name');
  assert(Store.getMerchants().filter(m => m.toLowerCase() === 'zed').length === 1, 'rememberMerchant does not duplicate case variants');
  assert(Store.renameMerchant('Zed', 'Zed Two').ok, 'renameMerchant updates the merchant list');
  assert(Store.getExpenses()[0].merchant === 'Zed Two', 'renameMerchant updates past expenses');
  assert(!Store.renameMerchant('Missing', 'Other').ok, 'renameMerchant reports a missing merchant');
  assert(Store.deleteMerchant('Zed Two').ok, 'deleteMerchant removes the merchant');
  assert(Store.getExpenses()[0].merchant === '', 'deleteMerchant clears the merchant from past expenses');
  assert(!Store.deleteMerchant('Zed Two').ok, 'deleteMerchant reports a missing merchant');
}

// Date ceilings: add is today-only, update and legacy import tolerate tomorrow.
{
  const { Store } = createEnvironment();
  Store.init();
  const today = Store.todayISO();
  const tomorrow = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const dayAfterTomorrow = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 2);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const added = Store.addExpense({ date: today, amount: 10, category: 'Food & Drink🍔' });
  assert(!Store.addExpense({ date: tomorrow, amount: 10, category: 'Food & Drink🍔' }).ok, 'addExpense rejects a tomorrow date');
  assert(Store.updateExpense(added.record.id, { date: tomorrow, amount: 10, category: 'Food & Drink🍔' }).ok, 'updateExpense accepts an imported tomorrow record');

  const v3Future = { app: 'expense-tracker-pwa', version: 3, categories: ['Food & Drink🍔'], expenses: [{ id: 'future-v3', date: tomorrow, amount: 1, category: 'Food & Drink🍔' }] };
  assert(Store.importBackup(JSON.stringify(v3Future)).ok, 'v3 import accepts tomorrow so its own exports remain restorable');
  const v3FarFuture = { ...v3Future, expenses: [{ ...v3Future.expenses[0], id: 'far-future-v3', date: dayAfterTomorrow }] };
  assert(!Store.importBackup(JSON.stringify(v3FarFuture)).ok, 'v3 import rejects dates beyond tomorrow');
  const v1Future = { ...v3Future, version: 1 };
  assert(Store.importBackup(JSON.stringify(v1Future)).ok, 'legacy v1 import still tolerates a tomorrow date');
  const v2Future = { ...v3Future, version: 2 };
  assert(Store.importBackup(JSON.stringify(v2Future)).ok, 'legacy v2 import still tolerates a tomorrow date');

  const leapDay = { app: 'expense-tracker-pwa', version: 3, categories: ['Food & Drink🍔'], expenses: [{ id: 'leap-day', date: '2024-02-29', amount: 1, category: 'Food & Drink🍔' }] };
  assert(Store.importBackup(JSON.stringify(leapDay)).ok, 'A valid leap day imports');
  const invalidLeapDay = { ...leapDay, expenses: [{ ...leapDay.expenses[0], id: 'bad-leap', date: '2023-02-29' }] };
  assert(!Store.importBackup(JSON.stringify(invalidLeapDay)).ok, 'An invalid leap day is rejected');

  const december = createEnvironment({
    expenseApp_expenses_v1: JSON.stringify([{ id: 'dec-31', date: '2026-12-31', amount: 1, category: 'Food & Drink🍔', merchant: '', note: '' }])
  });
  december.Store.init();
  assert(december.Store.getExpensesForMonth('2026-12').length === 1 && december.Store.getExpensesForMonth('2027-01').length === 0, 'Month filtering handles a December to January boundary');
}

// Expense IDs are charset-restricted on import but existing stored IDs stay readable.
{
  const { Store } = createEnvironment();
  Store.init();
  const today = Store.todayISO();
  const unsafe = { app: 'expense-tracker-pwa', version: 3, categories: ['Food & Drink🍔'], expenses: [{ id: 'bad"id', date: today, amount: 1, category: 'Food & Drink🍔' }] };
  const unsafeResult = Store.importBackup(JSON.stringify(unsafe));
  assert(!unsafeResult.ok && unsafeResult.code === 'INVALID_EXPENSE', 'Import rejects an expense ID with unsafe characters');
  const safe = { app: 'expense-tracker-pwa', version: 3, categories: ['Food & Drink🍔'], expenses: [{ id: 'abc_DEF-123:x.y', date: today, amount: 1, category: 'Food & Drink🍔' }] };
  assert(Store.importBackup(JSON.stringify(safe)).ok, 'Import accepts the documented safe ID charset');
  const omitted = { app: 'expense-tracker-pwa', version: 3, categories: ['Food & Drink🍔'], expenses: [{ date: today, amount: 1, category: 'Food & Drink🍔' }] };
  assert(Store.importBackup(JSON.stringify(omitted)).ok && Store.getExpenses()[0].id.length > 0, 'Import generates an ID when one is omitted');
  const duplicate = { app: 'expense-tracker-pwa', version: 3, categories: ['Food & Drink🍔'], expenses: [{ id: 'same', date: today, amount: 1, category: 'Food & Drink🍔' }, { id: 'same', date: today, amount: 2, category: 'Food & Drink🍔' }] };
  assert(Store.importBackup(JSON.stringify(duplicate)).ok && new Set(Store.getExpenses().map(e => e.id)).size === 2, 'Import regenerates duplicate IDs');

  const storedUnsafe = createEnvironment({
    expenseApp_expenses_v1: JSON.stringify([{ id: 'bad"id', date: today, amount: 1, category: 'Food & Drink🍔', merchant: '', note: '' }])
  });
  assert(storedUnsafe.Store.init().ok && storedUnsafe.Store.getExpenses().length === 1, 'Existing stored IDs are not retroactively invalidated');
}

// Accent default and validation.
{
  const { Store } = createEnvironment();
  Store.init();
  assert(Store.getAccentColor() === '#0866CB', 'Default accent uses the accessible contrast-safe color');
  ['', 'red', '#12345', '#GGGGGG', '#1234567'].forEach(value => {
    assert(!Store.setAccentColor(value).ok, `setAccentColor rejects ${JSON.stringify(value)}`);
  });
  assert(Store.setAccentColor('#123456').ok && Store.getAccentColor() === '#123456', 'setAccentColor saves a valid color');
}

// Backup size guard and tolerant orphan metadata handling.
{
  const { Store } = createEnvironment();
  Store.init();
  const today = Store.todayISO();
  const oversized = 'x'.repeat(Store.MAX_BACKUP_BYTES + 1);
  const sizeResult = Store.importBackup(oversized);
  assert(!sizeResult.ok && sizeResult.code === 'BACKUP_TOO_LARGE', 'importBackup rejects an oversized payload before parsing');
  const thaiOversized = 'ก'.repeat(Math.floor(Store.MAX_BACKUP_BYTES / 3) + 1);
  assert(thaiOversized.length < Store.MAX_BACKUP_BYTES, 'Multi-byte fixture has char length below byte limit');
  const thaiSizeResult = Store.importBackup(thaiOversized);
  assert(!thaiSizeResult.ok && thaiSizeResult.code === 'BACKUP_TOO_LARGE', 'importBackup enforces the 5 MB limit in UTF-8 bytes');
  const weirdMetadata = {
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1', removedExpenseIds: [1, 2],
    categories: ['Food & Drink🍔'], expenses: [{ id: 'normal-row', date: today, amount: 1, category: 'Food & Drink🍔' }]
  };
  assert(Store.importBackup(JSON.stringify(weirdMetadata)).ok, 'Non-string orphan metadata does not block a normal restore');
}

// Read batches share one snapshot and never write through to the cache.
{
  const { Store } = createEnvironment();
  Store.init();
  Store.addExpense({ date: Store.todayISO(), amount: 10, category: 'Food & Drink🍔' });
  const originalCount = Store.getExpenses().length;
  Store.beginReadBatch();
  const snapshotA = Store.getExpenses();
  const snapshotB = Store.getExpenses();
  assert(snapshotA === snapshotB, 'A read batch returns one shared snapshot');
  snapshotA.push({ id: 'mutated-in-batch', date: Store.todayISO(), amount: 1, category: 'Food & Drink🍔' });
  assert(Store.getExpenses().length === originalCount + 1, 'The active batch reflects its own in-memory snapshot');
  Store.endReadBatch();
  assert(Store.getExpenses().length === originalCount, 'Mutating a batched snapshot never changes the stored cache');

  Store.beginReadBatch();
  Store.beginReadBatch();
  Store.getExpenses().push({ id: 'nested-mutation', date: Store.todayISO(), amount: 1, category: 'Food & Drink🍔' });
  Store.endReadBatch();
  assert(Store.getExpenses().length === originalCount + 1, 'Nested batches remain active until the outermost end');
  Store.endReadBatch();
  assert(Store.getExpenses().length === originalCount, 'Ending the outer batch releases the shared snapshot');
  Store.endReadBatch();
  assert(true, 'endReadBatch is safe without an active batch');

  // Lazy read batch does not read unaccessed keys.
  const lazyEnv = createEnvironment();
  lazyEnv.Store.init();
  let expensesReadCount = 0;
  const origGetItem = lazyEnv.localStorage.getItem.bind(lazyEnv.localStorage);
  const freshEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'lazy-1', date: '2026-11-01', amount: 10, category: 'Food', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0866CB')
  });
  const realGet = freshEnv.localStorage.getItem.bind(freshEnv.localStorage);
  freshEnv.localStorage.getItem = (k) => {
    if (k === 'expenseApp_expenses_v1') expensesReadCount++;
    return realGet(k);
  };
  freshEnv.Store.beginReadBatch();
  freshEnv.Store.getShowMerchants();
  assert(expensesReadCount === 0, 'beginReadBatch is lazy and does not read unaccessed keys');
  freshEnv.Store.endReadBatch();
}

// F-01 & N-07: Derived merchants / legacy orphan categories exceeding MAX_LABELS fail atomically.
{
  const { Store, localStorage } = createEnvironment();
  Store.init();
  Store.addCategory('KeepMe');
  const baseline = localStorage._dump();
  const manyMerchants = {
    app: 'expense-tracker-pwa',
    version: 3,
    removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['Food'],
    merchants: [],
    expenses: Array.from({ length: 501 }, (_, i) => ({
      id: `m-${i}`,
      date: Store.todayISO(),
      amount: 1,
      category: 'Food',
      merchant: `M${i}`
    }))
  };
  const res501 = Store.importBackup(JSON.stringify(manyMerchants));
  assert(!res501.ok && res501.code === 'BACKUP_LIMIT', 'F-01: 501 derived merchants return BACKUP_LIMIT');
  assertEqual(localStorage._dump(), baseline, 'F-01: 501 derived merchants leave localStorage completely unchanged');

  const manyCatsV2 = {
    app: 'expense-tracker-pwa',
    version: 2,
    categories: Array.from({ length: 500 }, (_, i) => `Cat${i}`),
    merchants: [],
    expenses: [{ id: 'orph-501', date: Store.todayISO(), amount: 1, category: 'Orphan501' }]
  };
  const resOrphan = Store.importBackup(JSON.stringify(manyCatsV2));
  assert(!resOrphan.ok && resOrphan.code === 'BACKUP_LIMIT', 'N-07: v2 orphan category exceeding 500 returns BACKUP_LIMIT');
  assertEqual(localStorage._dump(), baseline, 'N-07: failed v2 import leaves localStorage unchanged');
}

// F-02: Prototype-key names do not corrupt summary aggregations.
{
  const { Store } = createEnvironment();
  Store.init();
  Store.addCategory('constructor');
  Store.addCategory('__proto__');
  Store.addCategory('toString');
  Store.addExpense({ date: Store.todayISO(), amount: 10, category: 'constructor', merchant: 'toString' });
  Store.addExpense({ date: Store.todayISO(), amount: 25, category: '__proto__', merchant: '__proto__' });
  Store.addExpense({ date: Store.todayISO(), amount: 5, category: 'toString', merchant: 'valueOf' });
  const expenses = Store.getExpenses();
  const byCat = Store.summarizeByCategory(expenses);
  const byCatMerch = Store.summarizeByCategoryAndMerchant(expenses);
  const total = Store.grandTotal(expenses);
  assert(total === 40, 'F-02: grandTotal sums prototype-named categories accurately');
  assert(byCat.length === 3 && Math.round(byCat.reduce((s, r) => s + r.total, 0) * 100) / 100 === 40, 'F-02: summarizeByCategory preserves constructor, __proto__, and toString');
  assert(byCatMerch.length === 3 && byCatMerch.every(r => Number.isFinite(r.total) && r.merchants.every(m => Number.isFinite(m.total))), 'F-02: summarizeByCategoryAndMerchant returns finite totals for prototype-key names');
}

// F-03: Any valid #RRGGBB accent color is accepted freely (no 4.5:1 contrast restriction).
{
  const { Store } = createEnvironment({
    expenseApp_accentColor_v1: JSON.stringify('#0B81FE')
  });
  assert(Store.init().ok && Store.getRecoveryState() === null, 'F-03: stored #0B81FE initializes without triggering Data Recovery');
  assert(Store.hasAccessibleAccentContrast === undefined, 'F-03: hasAccessibleAccentContrast is no longer exported');
  assert(Store.getAccentColor() === '#0B81FE', 'F-03: stored #0B81FE is preserved as-is');
  const brightSave = Store.setAccentColor('#FFFF00');
  assert(brightSave.ok && Store.getAccentColor() === '#FFFF00', 'F-03: setAccentColor accepts #FFFF00 freely');
  const oldDefaultSave = Store.setAccentColor('#0B81FE');
  assert(oldDefaultSave.ok && Store.getAccentColor() === '#0B81FE', 'F-03: setAccentColor accepts #0B81FE freely');
  const v3Bright = {
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['Food'], merchants: [], expenses: [], accentColor: '#00FF00'
  };
  assert(Store.importBackup(JSON.stringify(v3Bright)).ok && Store.getAccentColor() === '#00FF00', 'F-03: v3 backup accepts any valid #RRGGBB accent color');
  const v3Invalid = { ...v3Bright, accentColor: 'not-a-color' };
  const v3InvalidRes = Store.importBackup(JSON.stringify(v3Invalid));
  assert(!v3InvalidRes.ok && v3InvalidRes.code === 'INVALID_BACKUP', 'F-03: v3 backup still rejects malformed accent color');
  const v2Low = { ...v3Bright, version: 2, accentColor: '#0B81FE' };
  assert(Store.importBackup(JSON.stringify(v2Low)).ok, 'F-03: legacy v2 backup with #0B81FE still restores');
}

// F-04 & N-05: Single-use v3 orphan IDs, case-variant reserved checks, and O(n) scaling.
{
  const { Store } = createEnvironment();
  Store.init();
  const today = Store.todayISO();
  const dupOrphan = {
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    removedExpenseIds: ['orph-1'], categories: ['Food'], merchants: [],
    expenses: [
      { id: 'orph-1', date: today, amount: 1, category: '[Removed]' },
      { id: 'orph-1', date: today, amount: 2, category: '[Removed]' }
    ]
  };
  const dupRes = Store.importBackup(JSON.stringify(dupOrphan));
  assert(!dupRes.ok && dupRes.code === 'RESERVED_CATEGORY', 'N-05: duplicate [Removed] expense ID cloning is rejected on v3 import');

  const caseCatV3 = {
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['[removed]', 'REMOVED'], merchants: [], expenses: []
  };
  const caseRes = Store.importBackup(JSON.stringify(caseCatV3));
  assert(!caseRes.ok && caseRes.code === 'RESERVED_CATEGORY', 'N-05: case-variant reserved category names are rejected on v3 import');

  const caseLocal = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food', 'REMOVED', '[removed]']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'case-exp', date: today, amount: 5, category: 'removed', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0866CB')
  });
  assert(caseLocal.Store.init().ok, 'N-05: legacy localStorage with case-variant reserved labels migrates safely');
  assertEqual(JSON.parse(caseLocal.localStorage.getItem('expenseApp_categories_v1')), ['Food'], 'N-05: case-variant reserved labels stripped from active categories');
  assert(caseLocal.Store.getExpenses()[0].category === '[Removed]', 'N-05: case-variant reserved expense migrated to [Removed]');

  const orphanCount = 5000;
  const ids = Array.from({ length: orphanCount }, (_, i) => `big-orph-${i}`);
  const bigBackup = {
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    removedExpenseIds: ids, categories: ['Food'], merchants: [],
    expenses: ids.map(id => ({ id, date: today, amount: 1, category: '[Removed]' }))
  };
  const startMs = Date.now();
  const bigRes = Store.importBackup(JSON.stringify(bigBackup));
  const elapsedMs = Date.now() - startMs;
  assert(bigRes.ok && elapsedMs < 2000, `F-04: restoring ${orphanCount} orphan expenses completes quickly (${elapsedMs}ms)`);
}

// F-06 & F-07: Label length/cap guards, non-string safety, and error codes.
{
  const cats500 = Array.from({ length: 500 }, (_, i) => `C${i}`);
  const merch500 = Array.from({ length: 500 }, (_, i) => `M${i}`);
  const { Store } = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(cats500),
    expenseApp_merchants_v1: JSON.stringify(merch500),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'orph-cap', date: '2026-11-01', amount: 1, category: '[Removed]', merchant: '', note: '' }])
  });
  Store.init();
  assert(Store.addCategory('C500').code === 'LIMIT', 'F-06: 501st category returns LIMIT');
  assert(Store.renameCategory(Store.RESERVED_CATEGORY, 'NewOrphan').code === 'LIMIT', 'F-06: renaming [Removed] at 500 categories returns LIMIT');
  assert(Store.addMerchant('M500').code === 'LIMIT', 'F-06: 501st merchant returns LIMIT');
  assert(Store.rememberMerchant('M500').code === 'LIMIT', 'F-06: rememberMerchant at 500 returns LIMIT');
  assert(Store.renameCategory('C0', 'x'.repeat(101)).code === 'VALIDATION', 'F-06: 101-char category rename returns VALIDATION');
  assert(Store.renameMerchant('M0', 'x'.repeat(101)).code === 'VALIDATION', 'F-06: 101-char merchant rename returns VALIDATION');
  assert(Store.renameMerchant('M0', 12345).code === 'VALIDATION', 'F-06: non-string renameMerchant does not throw');
  assert(Store.rememberMerchant(12345).code === 'VALIDATION', 'F-06: non-string rememberMerchant does not throw');
  assert(Store.merchantExists(12345) === false, 'F-06: non-string merchantExists returns false');

  const failingResults = [
    Store.addCategory(''),
    Store.addCategory('C0'),
    Store.deleteCategory(Store.RESERVED_CATEGORY),
    Store.deleteCategory('NoSuch'),
    Store.renameCategory('NoSuch', 'Valid'),
    Store.addMerchant(''),
    Store.addMerchant('M0'),
    Store.deleteMerchant('NoSuch'),
    Store.renameMerchant('NoSuch', 'Valid'),
    Store.addExpense({ date: Store.todayISO(), amount: -5, category: 'C0' }),
    Store.updateExpense('missing', { date: Store.todayISO(), amount: 5, category: 'C0' }),
    Store.setAccentColor('#GGGGGG')
  ];
  assert(failingResults.every(r => !r.ok && typeof r.code === 'string' && r.code.length > 0 && typeof r.error === 'string' && r.error.length > 0), 'F-07: all Store failure results include non-empty code and error');
}

// F-15 & F-17: Year 0000-0099 dates and public tomorrowISO().
{
  const { Store } = createEnvironment();
  Store.init();
  const makeBackup = (date) => JSON.stringify({
    app: 'expense-tracker-pwa', version: 3, categories: ['Food'],
    expenses: [{ id: `d-${date}`, date, amount: 1, category: 'Food' }]
  });
  assert(Store.importBackup(makeBackup('0050-01-01')).ok, 'F-15: year 0050-01-01 is accepted');
  assert(Store.importBackup(makeBackup('0004-02-29')).ok, 'F-15: leap year 0004-02-29 is accepted');
  assert(!Store.importBackup(makeBackup('0003-02-29')).ok, 'F-15: non-leap year 0003-02-29 is rejected');
  assert(typeof Store.tomorrowISO === 'function' && Store.tomorrowISO() > Store.todayISO(), 'F-17: Store.tomorrowISO is exposed');
}

// F-18: Startup tolerates duplicate case-variant categories and non-[Removed] orphan expenses.
{
  const { Store } = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food', 'food']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'ghost-1', date: '2026-11-01', amount: 10, category: 'GhostCat', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0866CB')
  });
  assert(Store.init().ok && Store.getRecoveryState() === null, 'F-18: legacy duplicates and non-[Removed] orphans do not trigger Data Recovery');
}

// Step 2: Quick Expense Favorites CRUD, reorder, cascades, suggestions, Backup v4, and recovery.
{
  const { Store, localStorage } = createEnvironment();
  assert(Store.init().ok, 'Step 2: clean init succeeds');
  assert(localStorage.getItem('expenseApp_favorites_v1') === null, 'Step 2: favorites key is lazily omitted until first write');
  assertEqual(Store.getFavorites(), [], 'Step 2: default favorites list is empty');

  const coffee = Store.addFavorite({ name: 'Coffee', amount: '65', category: 'Food & Drink🍔', merchant: 'Amazon', note: 'Iced latte' });
  assert(coffee.ok && coffee.record.amount === 65 && coffee.record.merchant === 'Amazon', 'Step 2: addFavorite saves preset with amount and merchant');
  const bts = Store.addFavorite({ name: 'BTS', amount: '', category: 'Transportation🚗', merchant: '', note: 'Commute' });
  assert(bts.ok && bts.record.amount === null, 'Step 2: addFavorite supports amount-less preset (null)');
  assert(Store.addFavorite({ name: 'coffee', amount: 70, category: 'Food & Drink🍔' }).code === 'CONFLICT', 'Step 2: duplicate favorite name (case-insensitive) returns CONFLICT');
  assert(Store.addFavorite({ name: 'BadCat', amount: 10, category: Store.RESERVED_CATEGORY }).code === 'VALIDATION', 'Step 2: addFavorite rejects reserved [Removed] category');
  assert(Store.addFavorite({ name: 'BadAmt', amount: '10.123', category: 'Food & Drink🍔' }).code === 'VALIDATION', 'Step 2: addFavorite rejects >2 decimal THB amount');

  const exp = Store.addExpense({ date: Store.todayISO(), amount: 65, category: 'Food & Drink🍔', merchant: 'Amazon', note: 'Original' });
  assert(exp.ok, 'Step 2: fixture expense saved');
  assert(Store.updateFavorite(coffee.record.id, { name: 'Morning Coffee', amount: '75.50', category: 'Food & Drink🍔', merchant: 'Amazon', note: 'Updated note' }).ok, 'Step 2: updateFavorite succeeds');
  assert(Store.getExpenses()[0].amount === 65 && Store.getExpenses()[0].note === 'Original', 'Step 2: updating a favorite never modifies saved expenses');

  // Reordering and boundary no-ops
  assert(Store.moveFavorite(coffee.record.id, 'up').moved === false, 'Step 2: moveFavorite up at index 0 is a no-op');
  assert(Store.moveFavorite(bts.record.id, 'down').moved === false, 'Step 2: moveFavorite down at last index is a no-op');
  assert(Store.moveFavorite(bts.record.id, 'up').moved === true, 'Step 2: moveFavorite swaps adjacent favorites');
  assertEqual(Store.getFavorites().map(f => f.name), ['BTS', 'Morning Coffee'], 'Step 2: favorite order persists after move');
  assert(Store.moveFavorite(bts.record.id, 'sideways').code === 'VALIDATION', 'Step 2: moveFavorite rejects invalid direction');
  assert(Store.moveFavorite('missing-id', 'up').code === 'NOT_FOUND', 'Step 2: moveFavorite reports missing ID');

  // Max 100 favorites limit
  const capEnv = createEnvironment({
    expenseApp_favorites_v1: JSON.stringify(Array.from({ length: 100 }, (_, i) => ({
      id: `fav-${i}`, name: `Fav ${i}`, amount: 10, category: 'Food & Drink🍔', merchant: '', note: ''
    })))
  });
  capEnv.Store.init();
  assert(capEnv.Store.addFavorite({ name: 'Fav 100', amount: 10, category: 'Food & Drink🍔' }).code === 'LIMIT', 'Step 2: 101st favorite returns LIMIT');

  // Atomic category & merchant rename/delete cascades
  assert(Store.addCategory('Snacks').ok, 'Step 2: temp category added');
  const snackFav = Store.addFavorite({ name: 'Afternoon Snack', amount: 40, category: 'Snacks', merchant: 'Shopee', note: '' });
  assert(snackFav.ok, 'Step 2: snack favorite added');
  assert(Store.renameCategory('Snacks', 'Treats').ok, 'Step 2: renameCategory succeeds');
  assert(Store.getFavorites().find(f => f.id === snackFav.record.id).category === 'Treats', 'Step 2: renameCategory cascades to favorites');
  assert(Store.renameMerchant('Shopee', 'ShopeeTH').ok, 'Step 2: renameMerchant succeeds');
  assert(Store.getFavorites().find(f => f.id === snackFav.record.id).merchant === 'ShopeeTH', 'Step 2: renameMerchant cascades to favorites');
  assert(Store.deleteMerchant('ShopeeTH').ok, 'Step 2: deleteMerchant succeeds');
  assert(Store.getFavorites().find(f => f.id === snackFav.record.id).merchant === '', 'Step 2: deleteMerchant clears favorite merchant');
  assert(Store.deleteCategory('Treats').ok, 'Step 2: deleteCategory succeeds');
  assert(Store.getFavorites().find(f => f.id === snackFav.record.id).category === '', 'Step 2: deleteCategory clears favorite category instead of persisting [Removed]');
  assert(Store.getRecoveryState() === null, 'Step 2: cleared favorite category remains valid on recovery checks');

  // Delete favorite is idempotent and never touches expenses
  const expCountBeforeDel = Store.getExpenses().length;
  const delFav = Store.deleteFavorite(snackFav.record.id);
  assert(delFav.ok && delFav.deleted === true && Store.getExpenses().length === expCountBeforeDel, 'Step 2: deleteFavorite leaves expenses untouched');
  const delAgain = Store.deleteFavorite(snackFav.record.id);
  assert(delAgain.ok && delAgain.deleted === false, 'Step 2: deleteFavorite is idempotent when missing');

  // History suggestions (getSuggestedFavorites)
  const sugEnv = createEnvironment();
  sugEnv.Store.init();
  const t = sugEnv.Store.todayISO();
  for (let i = 0; i < 4; i++) {
    sugEnv.Store.addExpense({ date: t, amount: 50, category: 'Food & Drink🍔', merchant: 'Cafe A' });
  }
  for (let i = 0; i < 3; i++) {
    sugEnv.Store.addExpense({ date: t, amount: 90, category: 'Food & Drink🍔', merchant: 'Cafe A' });
  }
  for (let i = 0; i < 2; i++) {
    sugEnv.Store.addExpense({ date: t, amount: 20, category: '7-11🏪', merchant: '7-11' });
  }
  sugEnv.Store.addCategory('TempCat');
  for (let i = 0; i < 3; i++) {
    sugEnv.Store.addExpense({ date: t, amount: 15, category: 'TempCat' });
  }
  sugEnv.Store.deleteCategory('TempCat');
  const suggestions = sugEnv.Store.getSuggestedFavorites({ minCount: 3, limit: 5 });
  assert(suggestions.length === 2, 'Step 2: getSuggestedFavorites excludes <minCount and [Removed] combos');
  assert(suggestions[0].amount === 50 && suggestions[0].count === 4, 'Step 2: getSuggestedFavorites ranks by frequency desc');
  assert(suggestions[0].name !== suggestions[1].name, 'Step 2: getSuggestedFavorites deduplicates colliding preset names');
  sugEnv.Store.addFavorite({ name: 'Saved Cafe 50', amount: 50, category: 'Food & Drink🍔', merchant: 'Cafe A' });
  const afterSaved = sugEnv.Store.getSuggestedFavorites({ minCount: 3, limit: 5 });
  assert(afterSaved.length === 1 && afterSaved[0].amount === 90, 'Step 2: getSuggestedFavorites excludes already-saved favorites');

  // Backup v4 export/import, validation, rollback, and v3 overwrite semantics
  const v4Json = Store.exportBackup();
  const v4Data = JSON.parse(v4Json);
  assert(v4Data.version === 4 && Array.isArray(v4Data.favorites) && v4Data.favorites.length === 2, 'Step 2: exportBackup emits v4 with favorites');
  const v4Target = createEnvironment();
  v4Target.Store.init();
  assert(v4Target.Store.importBackup(v4Json).ok && v4Target.Store.getFavorites().length === 2, 'Step 2: v4 backup restores favorites');

  const badFavResv = { ...v4Data, favorites: [{ id: 'bad-1', name: 'Bad', amount: 10, category: '[Removed]' }] };
  assert(v4Target.Store.importBackup(JSON.stringify(badFavResv)).code === 'RESERVED_CATEGORY', 'Step 2: v4 import rejects reserved category in favorites');
  const badFavUnknown = { ...v4Data, favorites: [{ id: 'bad-2', name: 'Bad', amount: 10, category: 'NoSuchCat' }] };
  assert(v4Target.Store.importBackup(JSON.stringify(badFavUnknown)).code === 'UNKNOWN_CATEGORY', 'Step 2: v4 import rejects unknown category in favorites');
  const badFavDup = { ...v4Data, favorites: [
    { id: 'd-1', name: 'Tea', amount: 30, category: v4Data.categories[0] },
    { id: 'd-2', name: 'tea', amount: 40, category: v4Data.categories[0] }
  ] };
  assert(v4Target.Store.importBackup(JSON.stringify(badFavDup)).code === 'INVALID_FAVORITE', 'Step 2: v4 import rejects duplicate favorite names');

  const v4Baseline = v4Target.localStorage._dump();
  v4Target.localStorage._fail('setItem', 'expenseApp_favorites_v1', 'QuotaExceededError');
  const failAtFav = v4Target.Store.importBackup(v4Json);
  assert(!failAtFav.ok && failAtFav.code === 'STORAGE_QUOTA', 'Step 2: v4 restore reports favorites write failure');
  assertEqual(v4Target.localStorage._dump(), v4Baseline, 'Step 2: failed favorites write rolls back all keys atomically');

  const v3NoFavs = JSON.stringify({
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['Food'], merchants: [], expenses: []
  });
  assert(v4Target.Store.importBackup(v3NoFavs).ok && v4Target.Store.getFavorites().length === 0, 'Step 2: restoring v3 backup resets favorites cleanly to []');

  // Corrupt persisted favorites triggers Data Recovery without losing expenses
  const corruptEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'keep-1', date: t, amount: 20, category: 'Food', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0866CB'),
    expenseApp_favorites_v1: JSON.stringify([{ id: 'bad', name: 'Bad', category: '[Removed]' }])
  });
  const corruptInit = corruptEnv.Store.init();
  assert(!corruptInit.ok && corruptInit.code === 'INVALID_STORED_DATA', 'Step 2: corrupt persisted favorites triggers Data Recovery');
  assert(corruptEnv.Store.resetRecoveryData().ok, 'Step 2: recovery reset fixes invalid favorites key');
  assert(corruptEnv.Store.getExpenses().length === 1 && corruptEnv.Store.getFavorites().length === 0, 'Step 2: recovery reset preserves valid expenses and resets only favorites');
}

// Step 3: Recent, frequent, and time-of-day category ranking.
{
  const { Store } = createEnvironment();
  Store.init();
  const selectable = Store.getSelectableCategories();
  assertEqual(
    Store.getFrequentCategories({ windowDays: 90, limit: 6 }),
    selectable.slice(0, 6),
    'Step 3: empty history falls back to first 6 alphabetical categories'
  );

  const localISO = (y, m, d, hour) => new Date(y, m - 1, d, hour, 0, 0).toISOString();
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const morningNow = new Date(2026, 11, 25, 8, 30, 0);
  const eveningNow = new Date(2026, 11, 25, 20, 30, 0);

  // Sparse history: 2 categories used, remaining filled from configured alphabetical order
  const sparseEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Omega']),
    expenseApp_expenses_v1: JSON.stringify([
      { id: 's1', date: dateStr(2026, 12, 24), amount: 10, category: 'Zeta', merchant: '', note: '', createdAt: localISO(2026, 12, 24, 8) },
      { id: 's2', date: dateStr(2026, 12, 24), amount: 10, category: 'Zeta', merchant: '', note: '', createdAt: localISO(2026, 12, 24, 9) },
      { id: 's3', date: dateStr(2026, 12, 24), amount: 10, category: 'Omega', merchant: '', note: '', createdAt: localISO(2026, 12, 24, 15) }
    ])
  });
  sparseEnv.Store.init();
  assertEqual(
    sparseEnv.Store.getFrequentCategories({ windowDays: 90, limit: 6, now: morningNow }),
    ['Zeta', 'Omega', 'Alpha', 'Beta', 'Delta', 'Epsilon'],
    'Step 3: sparse history puts used categories first and fills remaining slots alphabetically'
  );
  assertEqual(
    sparseEnv.Store.getSelectableCategories(),
    ['Alpha', 'Beta', 'Delta', 'Epsilon', 'Gamma', 'Omega', 'Zeta'],
    'Step 3: global getSelectableCategories order stays alphabetical'
  );

  // Time-of-day boost, 90-day cutoff, tie-breaking by recency, and prototype-safe keys
  const rankExpenses = [];
  let seq = 0;
  // MorningCat: 3× at 08:00 (morning score = 3 + 1.5 = 4.5; evening score = 3.0)
  for (let i = 0; i < 3; i++) {
    rankExpenses.push({ id: `m-${++seq}`, date: dateStr(2026, 12, 20), amount: 50, category: 'MorningCat', merchant: '', note: '', createdAt: localISO(2026, 12, 20, 8) });
  }
  // EveningCat: 4× at 20:00 (morning score = 4.0; evening score = 4 + 2.0 = 6.0)
  for (let i = 0; i < 4; i++) {
    rankExpenses.push({ id: `e-${++seq}`, date: dateStr(2026, 12, 21), amount: 50, category: 'EveningCat', merchant: '', note: '', createdAt: localISO(2026, 12, 21, 20) });
  }
  // OldCat: 10× outside 90-day window (must be ignored)
  for (let i = 0; i < 10; i++) {
    rankExpenses.push({ id: `o-${++seq}`, date: dateStr(2026, 8, 1), amount: 50, category: 'OldCat', merchant: '', note: '', createdAt: localISO(2026, 8, 1, 8) });
  }
  // Tie breaking: TieNew and TieOld both 2× at midday (12:00)
  for (let i = 0; i < 2; i++) {
    rankExpenses.push({ id: `tn-${++seq}`, date: dateStr(2026, 12, 23), amount: 20, category: 'TieNew', merchant: '', note: '', createdAt: localISO(2026, 12, 23, 12) });
    rankExpenses.push({ id: `to-${++seq}`, date: dateStr(2026, 12, 10), amount: 20, category: 'TieOld', merchant: '', note: '', createdAt: localISO(2026, 12, 10, 12) });
  }
  // Deleted orphan category must never appear
  rankExpenses.push({ id: 'del-1', date: dateStr(2026, 12, 24), amount: 99, category: '[Removed]', merchant: '', note: '', createdAt: localISO(2026, 12, 24, 8) });

  const rankEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['MorningCat', 'EveningCat', 'OldCat', 'TieNew', 'TieOld', 'Unused', 'constructor']),
    expenseApp_expenses_v1: JSON.stringify(rankExpenses)
  });
  rankEnv.Store.init();

  const morningRanked = rankEnv.Store.getFrequentCategories({ windowDays: 90, limit: 6, now: morningNow });
  assert(morningRanked[0] === 'MorningCat' && morningRanked[1] === 'EveningCat', 'Step 3: time-of-day boost promotes MorningCat above EveningCat in the morning');
  assert(morningRanked.indexOf('TieNew') === 2 && morningRanked.indexOf('TieOld') === 3, 'Step 3: ties break by most recently used date');
  assert(morningRanked.indexOf('OldCat') > morningRanked.indexOf('TieOld'), 'Step 3: expenses older than 90-day window do not boost OldCat ahead of recent categories');
  assert(!rankEnv.Store.getFrequentCategories({ windowDays: 90, limit: 4, now: morningNow }).includes('OldCat'), 'Step 3: expenses older than 90-day window are excluded from ranked top 4');
  assert(!morningRanked.includes('[Removed]'), 'Step 3: reserved [Removed] category never appears in frequent picks');

  const eveningRanked = rankEnv.Store.getFrequentCategories({ windowDays: 90, limit: 6, now: eveningNow });
  assert(eveningRanked[0] === 'EveningCat' && eveningRanked[1] === 'MorningCat', 'Step 3: EveningCat leads in the evening time bucket');

  // Renaming transfers historical frequency; deleting excludes category
  assert(rankEnv.Store.renameCategory('EveningCat', 'DinnerCat').ok, 'Step 3: renameCategory succeeds');
  const afterRename = rankEnv.Store.getFrequentCategories({ windowDays: 90, limit: 6, now: eveningNow });
  assert(afterRename[0] === 'DinnerCat', 'Step 3: renamed category retains its historical ranking');
  assert(rankEnv.Store.deleteCategory('DinnerCat').ok, 'Step 3: deleteCategory succeeds');
  const afterDelete = rankEnv.Store.getFrequentCategories({ windowDays: 90, limit: 6, now: eveningNow });
  assert(!afterDelete.includes('DinnerCat') && !afterDelete.includes('[Removed]'), 'Step 3: deleted category and [Removed] are excluded after deletion');
}

// Step 5: Preferences, mutation version, cascades, Backup v4, and recovery.
{
  const { Store, localStorage, window } = createEnvironment();
  assert(Store.init().ok, 'Step 5: clean init succeeds');
  assert(localStorage.getItem('expenseApp_preferences_v1') === null, 'Step 5: preferences key is lazily omitted until first write');
  assertEqual(Store.getPreferences(), { lastCategory: '', lastMerchant: '', startOnAddExpense: false }, 'Step 5: default preferences match expected values');

  const v0 = Store.getMutationVersion();
  assert(Store.setPreferences({ lastCategory: 'Food & Drink🍔', lastMerchant: 'Shopee', startOnAddExpense: true }).ok, 'Step 5: setPreferences saves valid preferences');
  assert(Store.getMutationVersion() === v0 + 1, 'Step 5: getMutationVersion increments on write');
  assertEqual(Store.getPreferences(), { lastCategory: 'Food & Drink🍔', lastMerchant: 'Shopee', startOnAddExpense: true }, 'Step 5: saved preferences round-trip cleanly');

  assert(Store.setPreferences({ lastCategory: Store.RESERVED_CATEGORY }).code === 'RESERVED_CATEGORY', 'Step 5: setPreferences blocks reserved category');
  assert(Store.setPreferences({ lastCategory: 'NoSuchCategory' }).code === 'VALIDATION', 'Step 5: setPreferences blocks unknown category');
  assert(Store.setPreferences({ startOnAddExpense: 'yes' }).code === 'VALIDATION', 'Step 5: setPreferences blocks non-boolean startOnAddExpense');
  assert(Store.setPreferences(null).code === 'VALIDATION', 'Step 5: setPreferences blocks non-object input');

  // Cross-tab storage event increments mutation version
  const vBeforeEvt = Store.getMutationVersion();
  window._trigger('storage', { key: 'expenseApp_expenses_v1' });
  assert(Store.getMutationVersion() === vBeforeEvt + 1, 'Step 5: storage event increments mutation version');

  // Cascades on rename & delete
  assert(Store.addCategory('PrefCat').ok && Store.setPreferences({ lastCategory: 'PrefCat', lastMerchant: 'Shopee' }).ok, 'Step 5: temp category preference set');
  assert(Store.renameCategory('PrefCat', 'PrefCatRenamed').ok, 'Step 5: renameCategory succeeds');
  assert(Store.getPreferences().lastCategory === 'PrefCatRenamed', 'Step 5: renameCategory cascades to lastCategory preference');
  assert(Store.renameMerchant('Shopee', 'ShopeeNew').ok, 'Step 5: renameMerchant succeeds');
  assert(Store.getPreferences().lastMerchant === 'ShopeeNew', 'Step 5: renameMerchant cascades to lastMerchant preference');
  assert(Store.deleteMerchant('ShopeeNew').ok, 'Step 5: deleteMerchant succeeds');
  assert(Store.getPreferences().lastMerchant === '', 'Step 5: deleteMerchant clears lastMerchant preference');
  assert(Store.deleteCategory('PrefCatRenamed').ok, 'Step 5: deleteCategory succeeds');
  assert(Store.getPreferences().lastCategory === '', 'Step 5: deleteCategory clears lastCategory preference');

  // Backup v4 export/import, validation, rollback, and v3 reset
  Store.setPreferences({ lastCategory: 'Food & Drink🍔', lastMerchant: 'Lazada', startOnAddExpense: true });
  const v4Json = Store.exportBackup();
  const v4Obj = JSON.parse(v4Json);
  assertEqual(v4Obj.preferences, { lastCategory: 'Food & Drink🍔', lastMerchant: 'Lazada', startOnAddExpense: true }, 'Step 5: v4 export includes preferences');

  const target = createEnvironment();
  target.Store.init();
  assert(target.Store.importBackup(v4Json).ok, 'Step 5: v4 backup with preferences restores');
  assertEqual(target.Store.getPreferences(), { lastCategory: 'Food & Drink🍔', lastMerchant: 'Lazada', startOnAddExpense: true }, 'Step 5: restored preferences match exported values');

  const badPrefResv = { ...v4Obj, preferences: { lastCategory: '[Removed]', lastMerchant: '', startOnAddExpense: false } };
  assert(target.Store.importBackup(JSON.stringify(badPrefResv)).code === 'RESERVED_CATEGORY', 'Step 5: v4 import rejects reserved category in preferences');
  const badPrefBool = { ...v4Obj, preferences: { lastCategory: '', lastMerchant: '', startOnAddExpense: 1 } };
  assert(target.Store.importBackup(JSON.stringify(badPrefBool)).code === 'INVALID_BACKUP', 'Step 5: v4 import rejects non-boolean startOnAddExpense');

  const baseline = target.localStorage._dump();
  target.localStorage._fail('setItem', 'expenseApp_preferences_v1', 'QuotaExceededError');
  const failPref = target.Store.importBackup(v4Json);
  assert(!failPref.ok && failPref.code === 'STORAGE_QUOTA', 'Step 5: v4 restore reports preferences write failure');
  assertEqual(target.localStorage._dump(), baseline, 'Step 5: failed preferences write rolls back atomically');

  const v3NoPrefs = JSON.stringify({
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['Food'], merchants: [], expenses: []
  });
  assert(target.Store.importBackup(v3NoPrefs).ok, 'Step 5: v3 restore without preferences succeeds');
  assertEqual(target.Store.getPreferences(), { lastCategory: '', lastMerchant: '', startOnAddExpense: false }, 'Step 5: v3 restore resets preferences to defaults');

  // Corrupt preferences key triggers Data Recovery without losing expenses
  const t = Store.todayISO();
  const corruptEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'keep-pref-1', date: t, amount: 12, category: 'Food', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0866CB'),
    expenseApp_preferences_v1: JSON.stringify({ lastCategory: '', lastMerchant: '', startOnAddExpense: 'bad' })
  });
  assert(corruptEnv.Store.init().code === 'INVALID_STORED_DATA', 'Step 5: corrupt persisted preferences triggers Data Recovery');
  assert(corruptEnv.Store.resetRecoveryData().ok, 'Step 5: recovery reset fixes invalid preferences key');
  assert(corruptEnv.Store.getExpenses().length === 1 && corruptEnv.Store.getPreferences().startOnAddExpense === false, 'Step 5: recovery reset preserves expenses and resets preferences');
}

// Step 6: Learned category rules CRUD, cascades, Backup v4, rollback, and recovery.
{
  const { Store, localStorage } = createEnvironment();
  assert(Store.init().ok, 'Step 6: clean init succeeds');
  assert(localStorage.getItem('expenseApp_categoryRules_v1') === null, 'Step 6: categoryRules key is lazily omitted until first write');
  assertEqual(Store.getCategoryRules(), [], 'Step 6: default category rules list is empty');

  assert(Store.setCategoryRule('Starbucks', 'Food & Drink🍔').ok, 'Step 6: setCategoryRule saves rule');
  assert(Store.setCategoryRule('starbucks', 'Other📦').ok && Store.getCategoryRules().length === 1, 'Step 6: setCategoryRule upserts case-insensitively');
  assert(Store.getCategoryRules()[0].category === 'Other📦', 'Step 6: updated rule persists new category');
  assert(Store.setCategoryRule('Bad', Store.RESERVED_CATEGORY).code === 'RESERVED_CATEGORY', 'Step 6: setCategoryRule rejects reserved category');
  assert(Store.setCategoryRule('Bad', 'NoSuchCat').code === 'VALIDATION', 'Step 6: setCategoryRule rejects unknown category');
  assert(Store.setCategoryRule('', 'Other📦').code === 'VALIDATION', 'Step 6: setCategoryRule rejects blank merchant');

  // Limit guard (500)
  const capEnv = createEnvironment({
    expenseApp_categoryRules_v1: JSON.stringify(Array.from({ length: 500 }, (_, i) => ({
      merchant: `M${i}`, category: 'Food & Drink🍔'
    })))
  });
  capEnv.Store.init();
  assert(capEnv.Store.setCategoryRule('M500', 'Food & Drink🍔').code === 'LIMIT', 'Step 6: 501st category rule returns LIMIT');

  // Atomic category & merchant cascades
  assert(Store.addCategory('RuleCat').ok && Store.addMerchant('RuleShop').ok, 'Step 6: cascade fixtures created');
  assert(Store.setCategoryRule('RuleShop', 'RuleCat').ok, 'Step 6: rule for RuleShop -> RuleCat created');
  assert(Store.renameCategory('RuleCat', 'RuleCatNew').ok, 'Step 6: renameCategory succeeds');
  assert(Store.getCategoryRules().find(r => r.merchant === 'RuleShop').category === 'RuleCatNew', 'Step 6: renameCategory cascades to category rules');
  assert(Store.renameMerchant('RuleShop', 'RuleShopNew').ok, 'Step 6: renameMerchant succeeds');
  assert(Store.getCategoryRules().some(r => r.merchant === 'RuleShopNew' && r.category === 'RuleCatNew'), 'Step 6: renameMerchant cascades to category rules');
  assert(Store.deleteMerchant('RuleShopNew').ok, 'Step 6: deleteMerchant succeeds');
  assert(!Store.getCategoryRules().some(r => r.merchant === 'RuleShopNew'), 'Step 6: deleteMerchant removes matching rule');
  assert(Store.setCategoryRule('KeepMerchant', 'RuleCatNew').ok, 'Step 6: second rule added');
  assert(Store.deleteCategory('RuleCatNew').ok, 'Step 6: deleteCategory succeeds');
  assert(!Store.getCategoryRules().some(r => r.merchant === 'KeepMerchant'), 'Step 6: deleteCategory removes rules pointing to deleted category');

  // Delete & clear rules
  assert(Store.deleteCategoryRule('starbucks').deleted === true, 'Step 6: deleteCategoryRule removes matching rule');
  assert(Store.deleteCategoryRule('starbucks').deleted === false, 'Step 6: deleteCategoryRule is idempotent');
  Store.setCategoryRule('Alpha', 'Food & Drink🍔');
  assert(Store.clearCategoryRules().ok && Store.getCategoryRules().length === 0, 'Step 6: clearCategoryRules clears all rules');

  // Backup v4 round-trip, validation, rollback, and v3 reset
  Store.setCategoryRule('BTS', 'Transportation🚗');
  const v4Json = Store.exportBackup();
  const v4Obj = JSON.parse(v4Json);
  assert(Array.isArray(v4Obj.categoryRules) && v4Obj.categoryRules.length === 1 && v4Obj.categoryRules[0].merchant === 'BTS', 'Step 6: v4 export includes categoryRules');

  const target = createEnvironment();
  target.Store.init();
  assert(target.Store.importBackup(v4Json).ok && target.Store.getCategoryRules().length === 1, 'Step 6: v4 backup restores categoryRules');
  const badResv = { ...v4Obj, categoryRules: [{ merchant: 'BTS', category: '[Removed]' }] };
  assert(target.Store.importBackup(JSON.stringify(badResv)).code === 'RESERVED_CATEGORY', 'Step 6: v4 import rejects reserved category in rules');
  const badDup = { ...v4Obj, categoryRules: [
    { merchant: 'BTS', category: 'Transportation🚗' },
    { merchant: 'bts', category: 'Other📦' }
  ] };
  assert(target.Store.importBackup(JSON.stringify(badDup)).code === 'INVALID_BACKUP', 'Step 6: v4 import rejects duplicate merchant rules');

  const baseline = target.localStorage._dump();
  target.localStorage._fail('setItem', 'expenseApp_categoryRules_v1', 'QuotaExceededError');
  const failRules = target.Store.importBackup(v4Json);
  assert(!failRules.ok && failRules.code === 'STORAGE_QUOTA', 'Step 6: v4 restore reports categoryRules write failure');
  assertEqual(target.localStorage._dump(), baseline, 'Step 6: failed categoryRules write rolls back atomically');

  const v3NoRules = JSON.stringify({
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['Food'], merchants: [], expenses: []
  });
  assert(target.Store.importBackup(v3NoRules).ok && target.Store.getCategoryRules().length === 0, 'Step 6: v3 restore resets categoryRules to []');

  // Corrupt persisted categoryRules triggers Data Recovery without losing expenses
  const t = Store.todayISO();
  const corruptEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'keep-rule-1', date: t, amount: 15, category: 'Food', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0866CB'),
    expenseApp_categoryRules_v1: JSON.stringify([{ merchant: 'Dup', category: 'Food' }, { merchant: 'dup', category: 'Food' }])
  });
  assert(corruptEnv.Store.init().code === 'INVALID_STORED_DATA', 'Step 6: corrupt persisted categoryRules triggers Data Recovery');
  assert(corruptEnv.Store.resetRecoveryData().ok, 'Step 6: recovery reset fixes invalid categoryRules key');
  assert(corruptEnv.Store.getExpenses().length === 1 && corruptEnv.Store.getCategoryRules().length === 0, 'Step 6: recovery reset preserves expenses and resets categoryRules');
}

// Step 8: Recurring expense presets, month-end clamping, duplicate prevention, cascades, Backup v4, and recovery.
{
  const { Store, localStorage } = createEnvironment();
  assert(Store.init().ok, 'Step 8: clean init succeeds');
  assert(localStorage.getItem('expenseApp_recurring_v1') === null, 'Step 8: recurring key is lazily omitted until first write');
  assertEqual(Store.getRecurringPresets(), [], 'Step 8: default recurring list is empty');

  // Schedule calculations: weekly, monthly 31st clamping, yearly leap day clamping
  assert(Store.advanceRecurringDate('2026-12-28', 'weekly', 28) === '2027-01-04', 'Step 8: weekly advance crosses year boundary');
  assert(Store.advanceRecurringDate('2026-01-31', 'monthly', 31) === '2026-02-28', 'Step 8: monthly 31st clamps to Feb 28 in non-leap year');
  assert(Store.advanceRecurringDate('2024-01-31', 'monthly', 31) === '2024-02-29', 'Step 8: monthly 31st clamps to Feb 29 in leap year');
  assert(Store.advanceRecurringDate('2026-02-28', 'monthly', 31) === '2026-03-31', 'Step 8: monthly anchorDay 31 restores Mar 31 after Feb');
  assert(Store.advanceRecurringDate('2026-03-31', 'monthly', 31) === '2026-04-30', 'Step 8: monthly anchorDay 31 clamps to Apr 30');
  assert(Store.advanceRecurringDate('2024-02-29', 'yearly', 29) === '2025-02-28', 'Step 8: yearly Feb 29 clamps to Feb 28 in non-leap year');
  assert(Store.advanceRecurringDate('2027-02-28', 'yearly', 29) === '2028-02-29', 'Step 8: yearly anchorDay 29 restores Feb 29 in leap year');

  // CRUD, validation, duplicate name, pause/resume
  const today = Store.todayISO();
  const rent = Store.addRecurringPreset({
    name: 'Rent', amount: '12000', category: 'Household🏠', merchant: 'Landlord',
    note: 'Monthly condo', frequency: 'monthly', nextDueDate: '2026-01-31'
  });
  assert(rent.ok && rent.record.anchorDay === 31 && rent.record.paused === false, 'Step 8: addRecurringPreset saves preset with anchorDay');
  assert(Store.addRecurringPreset({
    name: 'rent', amount: 100, category: 'Household🏠', frequency: 'monthly', nextDueDate: today
  }).code === 'CONFLICT', 'Step 8: duplicate recurring name returns CONFLICT');
  assert(Store.addRecurringPreset({
    name: 'Bad', amount: 100, category: Store.RESERVED_CATEGORY, frequency: 'monthly', nextDueDate: today
  }).code === 'VALIDATION', 'Step 8: addRecurringPreset rejects reserved category');

  // Editing non-date field keeps anchorDay 31
  const upd = Store.updateRecurringPreset(rent.record.id, {
    name: 'Condo Rent', amount: '12500', category: 'Household🏠', merchant: 'Landlord',
    note: 'Updated', frequency: 'monthly', nextDueDate: '2026-01-31'
  });
  assert(upd.ok && upd.record.anchorDay === 31 && upd.record.amount === 12500, 'Step 8: updateRecurringPreset updates preset and preserves anchorDay');

  // Due list, pause/resume, skip
  assert(Store.getDueRecurringPresets(today).some(r => r.id === rent.record.id), 'Step 8: overdue preset appears in getDueRecurringPresets');
  assert(Store.setRecurringPaused(rent.record.id, true).ok, 'Step 8: pause succeeds');
  assert(!Store.getDueRecurringPresets(today).some(r => r.id === rent.record.id), 'Step 8: paused preset excluded from due list');
  assert(Store.setRecurringPaused(rent.record.id, false).ok, 'Step 8: resume succeeds');
  assert(Store.getDueRecurringPresets(today).some(r => r.id === rent.record.id), 'Step 8: resumed preset returns to due list');

  const skipped = Store.skipRecurringPeriod(rent.record.id);
  assert(skipped.ok && skipped.record.nextDueDate === '2026-02-28', 'Step 8: skipRecurringPeriod advances clamped due date');

  // Atomic recording with adjusted amount & duplicate period prevention
  const recRes = Store.recordRecurringExpense(rent.record.id, {
    date: '2026-02-28', amount: '13000.50', category: 'Household🏠', merchant: 'Landlord',
    note: 'Includes water', expectedDueDate: '2026-02-28'
  });
  assert(recRes.ok && recRes.record.amount === 13000.5 && recRes.preset.nextDueDate === '2026-03-31', 'Step 8: recordRecurringExpense saves adjusted amount and restores Mar 31');
  const dupRec = Store.recordRecurringExpense(rent.record.id, {
    date: '2026-02-28', amount: '13000.50', category: 'Household🏠', merchant: 'Landlord',
    note: 'Duplicate retry', expectedDueDate: '2026-02-28'
  });
  assert(!dupRec.ok && dupRec.code === 'CONFLICT', 'Step 8: duplicate recurring due period is blocked');
  assert(Store.getExpenses().length === 1, 'Step 8: duplicate attempt does not create a second expense');

  // Rollback on write failure leaves both expenses and recurring untouched
  const recBaseline = localStorage._dump();
  localStorage._fail('setItem', 'expenseApp_recurring_v1', 'QuotaExceededError');
  const failRec = Store.recordRecurringExpense(rent.record.id, {
    date: '2026-03-31', amount: '12500', category: 'Household🏠', merchant: 'Landlord',
    note: '', expectedDueDate: '2026-03-31'
  });
  assert(!failRec.ok && failRec.code === 'STORAGE_QUOTA', 'Step 8: recordRecurringExpense reports storage failure');
  assertEqual(localStorage._dump(), recBaseline, 'Step 8: failed recurring record rolls back expense and preset atomically');

  // Limit guard (100)
  const capEnv = createEnvironment({
    expenseApp_recurring_v1: JSON.stringify(Array.from({ length: 100 }, (_, i) => ({
      id: `rec-${i}`, name: `Bill ${i}`, amount: 10, category: 'Utilities💡',
      merchant: '', note: '', frequency: 'monthly', anchorDay: 1, nextDueDate: today, paused: false, lastRecordedDueDate: ''
    })))
  });
  capEnv.Store.init();
  assert(capEnv.Store.addRecurringPreset({
    name: 'Bill 100', amount: 10, category: 'Utilities💡', frequency: 'monthly', nextDueDate: today
  }).code === 'LIMIT', 'Step 8: 101st recurring preset returns LIMIT');

  // Atomic cascades on category & merchant rename/delete
  assert(Store.addCategory('RecCat').ok, 'Step 8: temp category created');
  const bill = Store.addRecurringPreset({
    name: 'Fiber', amount: 699, category: 'RecCat', merchant: 'Shopee', frequency: 'monthly', nextDueDate: today
  });
  assert(bill.ok, 'Step 8: Fiber preset created');
  assert(Store.renameCategory('RecCat', 'RecCatNew').ok, 'Step 8: renameCategory succeeds');
  assert(Store.getRecurringPresets().find(r => r.id === bill.record.id).category === 'RecCatNew', 'Step 8: renameCategory cascades to recurring presets');
  assert(Store.renameMerchant('Shopee', 'ShopeeNet').ok, 'Step 8: renameMerchant succeeds');
  assert(Store.getRecurringPresets().find(r => r.id === bill.record.id).merchant === 'ShopeeNet', 'Step 8: renameMerchant cascades to recurring presets');
  assert(Store.deleteMerchant('ShopeeNet').ok, 'Step 8: deleteMerchant succeeds');
  assert(Store.getRecurringPresets().find(r => r.id === bill.record.id).merchant === '', 'Step 8: deleteMerchant clears recurring merchant');
  assert(Store.deleteCategory('RecCatNew').ok, 'Step 8: deleteCategory succeeds');
  assert(Store.getRecurringPresets().find(r => r.id === bill.record.id).category === '', 'Step 8: deleteCategory clears recurring category (never [Removed])');

  // Deleting preset never removes recorded historical expenses
  const expCount = Store.getExpenses().length;
  assert(Store.deleteRecurringPreset(rent.record.id).deleted === true, 'Step 8: deleteRecurringPreset deletes preset');
  assert(Store.deleteRecurringPreset(rent.record.id).deleted === false, 'Step 8: deleteRecurringPreset is idempotent');
  assert(Store.getExpenses().length === expCount, 'Step 8: deleting recurring preset preserves saved expenses');

  // Backup v4 round-trip, validation, rollback, v3 reset
  const v4Json = Store.exportBackup();
  const v4Obj = JSON.parse(v4Json);
  assert(Array.isArray(v4Obj.recurringPresets) && v4Obj.recurringPresets.length === 1, 'Step 8: v4 export includes recurringPresets');
  const target = createEnvironment();
  target.Store.init();
  assert(target.Store.importBackup(v4Json).ok && target.Store.getRecurringPresets().length === 1, 'Step 8: v4 backup restores recurringPresets');
  const badFreq = { ...v4Obj, recurringPresets: [{ ...v4Obj.recurringPresets[0], frequency: 'daily' }] };
  assert(target.Store.importBackup(JSON.stringify(badFreq)).code === 'INVALID_BACKUP', 'Step 8: v4 import rejects unsupported frequency');
  const badRecCat = { ...v4Obj, recurringPresets: [{ ...v4Obj.recurringPresets[0], category: '[Removed]' }] };
  assert(target.Store.importBackup(JSON.stringify(badRecCat)).code === 'RESERVED_CATEGORY', 'Step 8: v4 import rejects reserved category in recurringPresets');

  const v4Baseline = target.localStorage._dump();
  target.localStorage._fail('setItem', 'expenseApp_recurring_v1', 'QuotaExceededError');
  const failImport = target.Store.importBackup(v4Json);
  assert(!failImport.ok && failImport.code === 'STORAGE_QUOTA', 'Step 8: v4 restore reports recurring write failure');
  assertEqual(target.localStorage._dump(), v4Baseline, 'Step 8: failed recurring restore rolls back atomically');

  const v3NoRec = JSON.stringify({
    app: 'expense-tracker-pwa', version: 3, removedCategoryPolicy: 'virtual-orphan-v1',
    categories: ['Food'], merchants: [], expenses: []
  });
  assert(target.Store.importBackup(v3NoRec).ok && target.Store.getRecurringPresets().length === 0, 'Step 8: v3 restore resets recurringPresets to []');

  // Corrupt persisted recurring key triggers Data Recovery
  const corruptEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: JSON.stringify([{ id: 'keep-rec-1', date: today, amount: 30, category: 'Food', merchant: '', note: '' }]),
    expenseApp_merchants_v1: JSON.stringify([]),
    expenseApp_showMerchants_v1: 'true',
    expenseApp_accentColor_v1: JSON.stringify('#0866CB'),
    expenseApp_recurring_v1: JSON.stringify([{ id: 'bad', name: 'Bad', amount: 10, category: 'Food', frequency: 'hourly', anchorDay: 1, nextDueDate: today, paused: false }])
  });
  assert(corruptEnv.Store.init().code === 'INVALID_STORED_DATA', 'Step 8: corrupt persisted recurring triggers Data Recovery');
  assert(corruptEnv.Store.resetRecoveryData().ok, 'Step 8: recovery reset fixes invalid recurring key');
  assert(corruptEnv.Store.getExpenses().length === 1 && corruptEnv.Store.getRecurringPresets().length === 0, 'Step 8: recovery reset preserves expenses and resets recurring');
}

// Step 10: Spending Insights and Calendar Month Summary aggregations.
{
  const { Store } = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food', 'Utilities', 'Transport', 'constructor']),
    expenseApp_expenses_v1: JSON.stringify([
      // Previous month: 2026-11
      { id: 'p1', date: '2026-11-10', amount: 1000, category: 'Food', merchant: '', note: '' },
      { id: 'p2', date: '2026-11-12', amount: 2000, category: 'Utilities', merchant: '', note: '' },
      { id: 'p3', date: '2026-11-15', amount: 100, category: 'Transport', merchant: '', note: '' },
      // Current month: 2026-12
      { id: 'c1', date: '2026-12-01', amount: 1600, category: 'Food', merchant: '', note: '' },       // +600 (+60%) -> notable!
      { id: 'c2', date: '2026-12-01', amount: 150, category: 'Transport', merchant: '', note: '' },    // +50 (+50%) -> <500, NOT notable
      { id: 'c3', date: '2026-12-05', amount: 2200, category: 'Utilities', merchant: '', note: '' },   // +200 (+10%) -> NOT notable
      { id: 'c4', date: '2026-12-12', amount: 50, category: 'constructor', merchant: '', note: '' },
      { id: 'c5', date: '2026-12-20', amount: 300, category: 'Food', merchant: '', note: '' },        // Food total = 1900 (+900, +90%)
      { id: 'c6', date: '2026-12-25', amount: 700, category: 'Transport', merchant: '', note: '' },   // Transport total = 850 (+750, +750%)
      // Next month boundary: 2027-01
      { id: 'n1', date: '2027-01-01', amount: 999, category: 'Food', merchant: '', note: '' }
    ])
  });
  Store.init();

  assert(Store.getPreviousMonthISO('2026-01') === '2025-12', 'Step 10: getPreviousMonthISO crosses year boundary');
  assert(Store.getPreviousMonthISO('2026-12') === '2026-11', 'Step 10: getPreviousMonthISO steps back within year');

  const ins = Store.getSpendingInsights('2026-12', { asOfDateISO: '2026-12-31' });
  assert(ins.currency === 'THB' && ins.month === '2026-12' && ins.prevMonth === '2026-11', 'Step 10: insights metadata is explicit');
  assert(ins.comparisonBasis === 'month-to-date' && ins.elapsedDay === 30, 'A-05: Dec 31 clamps previous Nov elapsed day to 30');
  assert(ins.currentTotal === 5000 && ins.prevTotal === 3100 && ins.deltaAmount === 1900, 'Step 10: insights reconciles current, previous, and delta totals');
  assert(ins.count === 6 && ins.prevCount === 3, 'Step 10: insights excludes Jan 1 boundary expense');
  assert(ins.categories.some(c => c.category === 'constructor' && c.total === 50), 'Step 10: insights handles prototype-named category safely');
  assert(ins.categories[0].category === 'Utilities' && ins.categories[0].sharePercent === 44, 'Step 10: insights orders categories by total desc and computes share %');
  assert(ins.notableChanges.length === 2 && ins.notableChanges[0].category === 'Food' && ins.notableChanges[1].category === 'Transport', 'Step 10: notableChanges applies >=500 AND >=20% threshold');
  assert(ins.largestExpenses.length === 5 && ins.largestExpenses[0].id === 'c3' && ins.largestExpenses[1].id === 'c1', 'Step 10: largestExpenses returns top 5 sorted desc');

  const emptyIns = Store.getSpendingInsights('2025-05');
  assert(emptyIns.currentTotal === 0 && emptyIns.prevTotal === 0 && emptyIns.deltaPercent === null && emptyIns.categories.length === 0, 'Step 10: empty month insights handles zero denominators safely');

  const cal = Store.getCalendarMonthSummary('2026-12');
  assert(cal.monthTotal === 5000 && cal.count === 6 && cal.activeDays === 5, 'Step 10: calendar summary aggregates month total, count, and activeDays');
  assert(cal.days['2026-12-01'].total === 1750 && cal.days['2026-12-01'].count === 2, 'Step 10: calendar summary sums multiple expenses on same day');
  assert(cal.days['2027-01-01'] === undefined, 'Step 10: calendar summary respects month boundary');
  assert(Store.getCalendarMonthSummary('2025-05').activeDays === 0, 'Step 10: empty calendar month returns 0 activeDays');
}

// Theme preset persistence and v4 backup round-trip.
{
  const { Store, localStorage } = createEnvironment();
  Store.init();
  assert(localStorage.getItem('expenseApp_theme_v1') === null, 'Theme: key is lazily omitted until first write');
  assert(Store.getTheme() === 'classic-light', 'Theme: default theme is classic-light');
  assert(Array.isArray(Store.VALID_THEME_IDS) && Store.VALID_THEME_IDS.length === 10, 'Theme: exposes 10 valid preset theme IDs');
  assert(Store.setTheme('invalid-theme').code === 'VALIDATION', 'Theme: rejects unknown theme ID');
  assert(Store.setTheme(123).code === 'VALIDATION', 'Theme: rejects non-string theme ID');
  assert(Store.setTheme('midnight-slate').ok, 'Theme: saves dark preset theme');
  assert(Store.getTheme() === 'midnight-slate', 'Theme: saved theme round-trips cleanly');
  assert(Store.setTheme('matcha-mint').ok && Store.getTheme() === 'matcha-mint', 'Theme: saves bright preset theme');

  const exported = JSON.parse(Store.exportBackup());
  assert(exported.theme === 'matcha-mint', 'Theme: v4 export includes theme');

  const target = createEnvironment();
  target.Store.init();
  assert(target.Store.importBackup(JSON.stringify(exported)).ok, 'Theme: v4 backup with theme restores cleanly');
  assert(target.Store.getTheme() === 'matcha-mint', 'Theme: restored theme matches backup');

  const badBackup = { ...exported, theme: 'neon-unknown' };
  assert(target.Store.importBackup(JSON.stringify(badBackup)).code === 'INVALID_BACKUP', 'Theme: invalid backup theme is rejected');
}

// Remediation tests: N-01, A-05, A-07, A-09, A-10, A-11, A-16, A-19
{
  // N-01: exportBackupSafe refuses during active recovery and mid-session corruption
  const env = createEnvironment();
  env.Store.init();
  env.Store.addExpense({ date: env.Store.todayISO(), amount: 50, category: 'Groceries🛒', merchant: 'Test', note: '' });
  env.localStorage.setItem('expenseApp_expenses_v1', '{broken');
  env.window._trigger('storage', { key: 'expenseApp_expenses_v1' });
  const safeRes = env.Store.exportBackupSafe();
  assert(!safeRes.ok && safeRes.code === 'INVALID_JSON', 'N-01: exportBackupSafe refuses after mid-session corruption');
  assert(env.Store.exportBackup() === null, 'N-01: exportBackup returns null instead of empty backup during recovery');

  // A-05: month-to-date comparison & day-31 clamping
  const insEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: JSON.stringify([
      { id: 'n1', date: '2026-11-02', amount: 100, category: 'Food', merchant: '', note: '' },
      { id: 'n2', date: '2026-11-20', amount: 900, category: 'Food', merchant: '', note: '' },
      { id: 'd1', date: '2026-12-03', amount: 150, category: 'Food', merchant: '', note: '' },
      { id: 'f1', date: '2026-02-28', amount: 200, category: 'Food', merchant: '', note: '' },
      { id: 'm1', date: '2026-03-31', amount: 300, category: 'Food', merchant: '', note: '' }
    ])
  });
  insEnv.Store.init();
  const mtd = insEnv.Store.getSpendingInsights('2026-12', { asOfDateISO: '2026-12-03' });
  assert(mtd.comparisonBasis === 'month-to-date' && mtd.elapsedDay === 3 && mtd.prevTotal === 100 && mtd.deltaAmount === 50, 'A-05: Dec 3 compares against Nov 1-3 only');
  const clamped = insEnv.Store.getSpendingInsights('2026-03', { asOfDateISO: '2026-03-31' });
  assert(clamped.comparisonBasis === 'month-to-date' && clamped.elapsedDay === 28 && clamped.prevTotal === 200, 'A-05: Mar 31 clamps Feb elapsedDay to 28');
  const past = insEnv.Store.getSpendingInsights('2026-11', { asOfDateISO: '2026-12-03' });
  assert(past.comparisonBasis === 'full-month' && past.elapsedDay === null, 'A-05: past month uses full-month comparison');

  // A-07: frozen expense snapshot reuse, invalidation, and recovery guard
  const snap1 = insEnv.Store.getExpenseSnapshot();
  const snap2 = insEnv.Store.getExpenseSnapshot();
  assert(snap1 === snap2 && Object.isFrozen(snap1) && Object.isFrozen(snap1[0]), 'A-07: getExpenseSnapshot returns reused frozen snapshot');
  insEnv.Store.addExpense({ date: insEnv.Store.todayISO(), amount: 10, category: 'Food', merchant: '', note: '' });
  const snap3 = insEnv.Store.getExpenseSnapshot();
  assert(snap3 !== snap1 && snap3.length === snap1.length + 1, 'A-07: getExpenseSnapshot invalidates on mutation');

  // A-09: compact backup >1 MiB and 16 MB cap
  assert(insEnv.Store.MAX_BACKUP_BYTES === 16 * 1024 * 1024, 'A-09: MAX_BACKUP_BYTES raised to 16 MB');
  const bigExpenses = Array.from({ length: 6500 }, (_, i) => ({
    id: `big-${i}`,
    date: '2026-11-15',
    amount: 10 + (i % 50),
    category: 'Food',
    merchant: 'Shop',
    note: 'note ' + 'x'.repeat(30)
  }));
  const bigEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: JSON.stringify(bigExpenses)
  });
  bigEnv.Store.init();
  const bigJson = bigEnv.Store.exportBackup();
  assert(typeof bigJson === 'string' && !bigJson.includes('\n  '), 'A-09: backup >1 MiB pretty-print exports as compact JSON');
  const restoreTarget = createEnvironment();
  restoreTarget.Store.init();
  assert(restoreTarget.Store.importBackup(bigJson).ok, 'A-09: large compact backup round-trips cleanly through importBackup');

  // A-10: cross-tab storage event clears revalidatable recovery state, preserves ROLLBACK_FAILED
  const recEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: '{corrupt'
  });
  assert(recEnv.Store.init().code === 'INVALID_STORED_DATA', 'A-10: starts in INVALID_STORED_DATA recovery');
  recEnv.localStorage.setItem('expenseApp_expenses_v1', JSON.stringify([{ id: 'r1', date: '2026-12-01', amount: 25, category: 'Food', merchant: '', note: '' }]));
  recEnv.window._trigger('storage', { key: 'expenseApp_expenses_v1' });
  assert(recEnv.Store.getRecoveryState() === null && recEnv.Store.getExpenses().length === 1, 'A-10: repairing flagged key in another tab clears recovery and loads data');

  recEnv.localStorage.setItem('expenseApp_expenses_v1', '{bad-again');
  recEnv.window._trigger('storage', { key: 'expenseApp_expenses_v1' });
  recEnv.Store.getExpenses();
  assert(recEnv.Store.getRecoveryState() !== null, 'A-10: corrupt cross-tab write re-enters recovery');
  recEnv.localStorage.clear();
  recEnv.window._trigger('storage', { key: null });
  assert(recEnv.Store.getRecoveryState() === null, 'A-10: event.key === null (clear) re-validates recovery state');

  // A-11: multi-term AND search across fields
  const sEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Food']),
    expenseApp_expenses_v1: JSON.stringify([
      { id: 's1', date: '2026-12-01', amount: 65, category: 'Food', merchant: 'Villa Market', note: 'coffee beans' },
      { id: 's2', date: '2026-12-02', amount: 90, category: 'Food', merchant: 'Cafe', note: 'tea' }
    ])
  });
  sEnv.Store.init();
  assert(sEnv.Store.searchExpenses('2026-12', '2026-12', 'villa coffee').length === 1, 'A-11: multi-term AND search matches across merchant and note');
  assert(sEnv.Store.searchExpenses('2026-12', '2026-12', 'coffee 65').length === 1, 'A-11: multi-term AND search matches note and amount');
  assert(sEnv.Store.searchExpenses('2026-12', '2026-12', 'villa tea').length === 0, 'A-11: multi-term AND search excludes partial matches');

  // A-16: overdue count and skipAllOverdueRecurringPeriods
  const rEnv = createEnvironment({
    expenseApp_categories_v1: JSON.stringify(['Utilities']),
    expenseApp_recurring_v1: JSON.stringify([
      { id: 'rec1', name: 'Net', amount: 500, category: 'Utilities', merchant: 'AIS', note: '', frequency: 'monthly', anchorDay: 15, nextDueDate: '2026-10-15', paused: false, lastRecordedDueDate: '' }
    ])
  });
  rEnv.Store.init();
  assert(rEnv.Store.countOverduePeriods(rEnv.Store.getRecurringPresets()[0], '2026-12-26') === 3, 'A-16: countOverduePeriods counts 3 overdue monthly periods');
  const skipAllRes = rEnv.Store.skipAllOverdueRecurringPeriods('rec1', '2026-12-26');
  assert(skipAllRes.ok && skipAllRes.skippedCount === 3 && skipAllRes.record.nextDueDate === '2027-01-15', 'A-16: skipAllOverdueRecurringPeriods advances past cutoff');

  // A-19: atomic commitTheme rollback on second-key write failure
  const tEnv = createEnvironment();
  tEnv.Store.init();
  tEnv.localStorage._fail('setItem', 'expenseApp_accentColor_v1', 'QuotaExceededError');
  const tRes = tEnv.Store.commitTheme('midnight-slate', '#3B9EFF');
  assert(!tRes.ok && tRes.code === 'STORAGE_QUOTA', 'A-19: commitTheme reports quota failure on accentColor write');
  assert(tEnv.Store.getTheme() === 'classic-light', 'A-19: commitTheme rolls back theme when accentColor write fails');
}

console.log('\n-----------------------------------');
console.log(`Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
if (failedTests > 0) process.exit(1);
console.log('All assertions PASSED successfully.');
