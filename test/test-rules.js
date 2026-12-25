// Zero-dependency unit tests for js/rules.js (CategoryRules).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rulesCode = fs.readFileSync(path.join(__dirname, '../js/rules.js'), 'utf8');
const context = { Array, Object, Set, Map, String, RegExp };
vm.createContext(context);
const CategoryRules = vm.runInContext(`${rulesCode}; CategoryRules;`, context);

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

const CATEGORIES = [
  '7-11🏪', 'Food & Drink🍔', 'Groceries🛒', 'Healthcare🩺',
  'Entertainment🎬', 'Transportation🚗', 'Utilities💡', 'Other📦'
];

console.log('--- Running CategoryRules Tests ---');

// 1. Learned rule beats history, favorites, and keywords
{
  const res = CategoryRules.suggest({
    merchant: 'BTS',
    note: 'coffee',
    categories: CATEGORIES,
    rules: [{ merchant: 'bts', category: 'Other📦' }],
    expenses: [{ id: '1', date: '2026-12-20', amount: 45, category: 'Transportation🚗', merchant: 'BTS', note: '' }],
    favorites: [{ id: 'f1', name: 'BTS', amount: 45, category: 'Transportation🚗', merchant: 'BTS' }]
  });
  assert(res && res.category === 'Other📦' && res.source === 'learned_rule', 'Learned merchant rule takes highest precedence');
}

// 2. Merchant history ranks by count then recency
{
  const res = CategoryRules.suggest({
    merchant: 'Starbucks',
    note: '',
    categories: CATEGORIES,
    rules: [],
    expenses: [
      { id: '1', date: '2026-12-01', amount: 120, category: 'Other📦', merchant: 'Starbucks', note: '' },
      { id: '2', date: '2026-12-10', amount: 120, category: 'Food & Drink🍔', merchant: 'starbucks', note: '' },
      { id: '3', date: '2026-12-11', amount: 130, category: 'Food & Drink🍔', merchant: 'Starbucks', note: '' }
    ]
  });
  assert(res && res.category === 'Food & Drink🍔' && res.source === 'merchant_history', 'Merchant history suggests most frequent category');

  const tie = CategoryRules.suggest({
    merchant: 'ShopX',
    note: '',
    categories: CATEGORIES,
    expenses: [
      { id: '1', date: '2026-12-01', amount: 50, category: 'Groceries🛒', merchant: 'ShopX', note: '' },
      { id: '2', date: '2026-12-20', amount: 50, category: 'Utilities💡', merchant: 'ShopX', note: '' }
    ]
  });
  assert(tie && tie.category === 'Utilities💡' && tie.source === 'merchant_history', 'Merchant history breaks ties by most recent date');
}

// 3. Favorite preset fallback
{
  const res = CategoryRules.suggest({
    merchant: 'MyFavShop',
    note: '',
    categories: CATEGORIES,
    expenses: [],
    favorites: [{ id: 'f1', name: 'Fav', amount: 60, category: 'Healthcare🩺', merchant: 'myfavshop' }]
  });
  assert(res && res.category === 'Healthcare🩺' && res.source === 'favorite', 'Favorite preset provides merchant suggestion when no rule/history exists');
}

// 4. Note history similarity (English & Thai)
{
  const resEn = CategoryRules.suggest({
    merchant: '',
    note: 'monthly fiber bill',
    categories: CATEGORIES,
    expenses: [
      { id: '1', date: '2026-11-20', amount: 699, category: 'Utilities💡', merchant: '', note: 'monthly fiber bill' }
    ]
  });
  assert(resEn && resEn.category === 'Utilities💡' && resEn.source === 'note_history', 'Exact past note suggests matching category');

  const resTh = CategoryRules.suggest({
    merchant: '',
    note: 'ตัดผมประจำเดือน',
    categories: CATEGORIES,
    expenses: [
      { id: '2', date: '2026-11-15', amount: 250, category: 'Other📦', merchant: '', note: 'ตัดผมประจำเดือน' }
    ]
  });
  assert(resTh && resTh.category === 'Other📦' && resTh.source === 'note_history', 'Thai note history suggests matching category');
}

// 5. Conservative Thai/English keywords & word-boundary safety
{
  const bts = CategoryRules.suggest({ merchant: 'BTS Skytrain', note: '', categories: CATEGORIES });
  assert(bts && bts.category === 'Transportation🚗' && bts.source === 'keyword', 'Keyword BTS suggests Transportation');

  const coffeeTh = CategoryRules.suggest({ merchant: '', note: 'กาแฟเย็น', categories: CATEGORIES });
  assert(coffeeTh && coffeeTh.category === 'Food & Drink🍔' && coffeeTh.source === 'keyword', 'Thai keyword กาแฟ suggests Food & Drink');

  const ais = CategoryRules.suggest({ merchant: 'AIS', note: '', categories: CATEGORIES });
  assert(ais && ais.category === 'Utilities💡' && ais.source === 'keyword', 'Keyword AIS suggests Utilities');

  const falsePos = CategoryRules.suggest({ merchant: 'Raised Brand', note: 'steamed bun', categories: CATEGORIES });
  assert(falsePos === null, 'Short ASCII keywords do not match substrings like "raised" or "steamed"');
}

// 6. Unknown merchant/note returns null & [Removed] never suggested
{
  const unknown = CategoryRules.suggest({ merchant: 'Random Unknown LLC', note: 'xyz', categories: CATEGORIES });
  assert(unknown === null, 'Unknown merchant and note return null');

  const inactive = CategoryRules.suggest({
    merchant: 'OldShop',
    note: '',
    categories: CATEGORIES,
    rules: [{ merchant: 'OldShop', category: '[Removed]' }],
    expenses: [{ id: '1', date: '2026-12-01', amount: 10, category: '[Removed]', merchant: 'OldShop', note: '' }]
  });
  assert(inactive === null, 'Inactive or [Removed] categories are never suggested');
}

console.log('\n-----------------------------------');
console.log(`CategoryRules Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
if (failedTests > 0) process.exit(1);
console.log('All CategoryRules assertions PASSED successfully.');
