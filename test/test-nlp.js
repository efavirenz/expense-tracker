// Zero-dependency unit tests for js/nlp.js (ExpenseParser).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rulesCode = fs.readFileSync(path.join(__dirname, '../js/rules.js'), 'utf8');
const nlpCode = fs.readFileSync(path.join(__dirname, '../js/nlp.js'), 'utf8');

const context = { Array, Object, Set, Map, String, Number, Date, Math, RegExp };
vm.createContext(context);
const CategoryRules = vm.runInContext(`${rulesCode}; CategoryRules;`, context);
context.CategoryRules = CategoryRules;
const ExpenseParser = vm.runInContext(`${nlpCode}; ExpenseParser;`, context);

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
  '7-11🏪', 'Dining out🍽️', 'Food & Drink🍔', 'Groceries🛒',
  'Transportation🚗', 'Utilities💡', 'Other📦'
];
const MERCHANTS = ['Lazada', 'Shopee', '3BB', 'BTS'];
const NOW = new Date(2026, 11, 25, 10, 0, 0); // 2026-12-25 local

function p(text, extra) {
  return ExpenseParser.parse(text, {
    now: NOW,
    categories: CATEGORIES,
    merchants: MERCHANTS,
    ...extra
  });
}

console.log('--- Running ExpenseParser Tests ---');

// English phrases
{
  const r1 = p('coffee 65');
  assert(r1.ok && r1.fields.amount === '65' && r1.fields.category === 'Food & Drink🍔' && r1.fields.note === 'coffee', 'English "coffee 65" parses amount, category, and note');

  const r2 = p('lunch 120.50');
  assert(r2.ok && r2.fields.amount === '120.50' && r2.fields.category === 'Food & Drink🍔', 'English decimal "lunch 120.50" parses cleanly');

  const r3 = p('taxi 240 yesterday');
  assert(r3.ok && r3.fields.amount === '240' && r3.fields.date === '2026-12-24' && r3.fields.category === 'Transportation🚗', 'English "taxi 240 yesterday" resolves local yesterday date');

  const r4 = p('7-11 45 today');
  assert(r4.ok && r4.fields.amount === '45' && r4.fields.date === '2026-12-25' && r4.fields.category === '7-11🏪', 'Digit-containing category "7-11 45 today" avoids false ambiguity');
}

// Thai phrases
{
  const r1 = p('กาแฟ 65');
  assert(r1.ok && r1.fields.amount === '65' && r1.fields.category === 'Food & Drink🍔', 'Thai "กาแฟ 65" parses amount and category');

  const r2 = p('แท็กซี่ 240 เมื่อวาน');
  assert(r2.ok && r2.fields.amount === '240' && r2.fields.date === '2026-12-24' && r2.fields.category === 'Transportation🚗', 'Thai "แท็กซี่ 240 เมื่อวาน" resolves yesterday and Transport');

  const r3 = p('กาแฟ 65 บาท วันนี้');
  assert(r3.ok && r3.fields.amount === '65' && r3.fields.date === '2026-12-25' && r3.fields.category === 'Food & Drink🍔', 'Thai "กาแฟ 65 บาท วันนี้" parses currency suffix and today');

  const r4 = p('7-11 50 เมื่อวานซืน');
  assert(r4.ok && r4.fields.amount === '50' && r4.fields.date === '2026-12-23' && r4.fields.category === '7-11🏪', 'Thai "เมื่อวานซืน" resolves 2 days ago');

  const r5 = p('กาแฟ65');
  assert(r5.ok && r5.fields.amount === '65' && r5.fields.category === 'Food & Drink🍔', 'Adjacent Thai+digits "กาแฟ65" parses cleanly');
}

// Comma thousands & explicit currency disambiguation
{
  const r1 = p('shopee 1,250.50');
  assert(r1.ok && r1.fields.amount === '1250.50' && r1.fields.merchant === 'Shopee', 'Comma thousands "shopee 1,250.50" parses amount and merchant');

  const r2 = p('฿85 coffee');
  assert(r2.ok && r2.fields.amount === '85' && r2.fields.category === 'Food & Drink🍔', 'Currency prefix "฿85 coffee" parses cleanly');

  const r3 = p('2 แก้ว 120 บาท');
  assert(r3.ok && r3.fields.amount === '120', 'Explicit currency marker disambiguates "2 แก้ว 120 บาท"');

  const r4 = p('3BB 699');
  assert(r4.ok && r4.fields.merchant === '3BB' && r4.fields.amount === '699' && r4.fields.category === 'Utilities💡', 'Digit-containing merchant "3BB 699" parses cleanly');
}

// Missing amount, ambiguous numbers & precision guard
{
  const missing = p('coffee yesterday');
  assert(missing.ok && missing.fields.amount === null && missing.missing.includes('Amount') && missing.fields.date === '2026-12-24', 'Missing amount phrase leaves amount null and lists Amount in missing');

  const amb1 = p('2 coffee 65');
  assert(amb1.fields.amount === null && amb1.warnings.some(w => w.includes('Multiple numbers')), 'Ambiguous "2 coffee 65" leaves amount null with warning');

  const amb2 = p('lunch 100 200');
  assert(amb2.fields.amount === null && amb2.warnings.some(w => w.includes('Multiple numbers')), 'Ambiguous "lunch 100 200" never guesses amount');

  const prec = p('coffee 12.345');
  assert(prec.fields.amount === null && prec.warnings.some(w => w.includes('2 decimal')), 'Excess decimal "12.345" leaves amount null with warning');

  const neg = p('coffee -50');
  assert(neg.fields.amount === null && neg.warnings.some(w => w.includes('greater than 0')), 'Negative amount rejected with warning');
}

// Date safety: future dates, ambiguous slash dates, conflicting dates
{
  const futEn = p('coffee 50 tomorrow');
  assert(futEn.fields.date === null && futEn.warnings.some(w => w.includes('Future dates')), '"tomorrow" is rejected with warning');

  const futTh = p('กาแฟ 50 พรุ่งนี้');
  assert(futTh.fields.date === null && futTh.warnings.some(w => w.includes('Future dates')), 'Thai "พรุ่งนี้" is rejected with warning');

  const futIso = p('coffee 50 2099-01-01');
  assert(futIso.fields.date === null && futIso.warnings.some(w => w.includes('Future dates')), 'Future ISO date is rejected with warning');

  const validIso = p('coffee 50 2026-12-20');
  assert(validIso.fields.date === '2026-12-20' && validIso.fields.amount === '50', 'Valid past ISO date parses cleanly');

  const slash = p('coffee 50 03/04/2026');
  assert(slash.fields.date === null && slash.fields.amount === '50' && slash.warnings.some(w => w.includes('Ambiguous date')), 'Ambiguous slash date is warned and excluded from amount scan');

  const multiDate = p('coffee 50 today yesterday');
  assert(multiDate.fields.date === null && multiDate.warnings.some(w => w.includes('Multiple dates')), 'Conflicting dates leave date null with warning');
}

// Empty / malformed input & learned rule integration
{
  const empty = p('   ');
  assert(!empty.ok && Boolean(empty.error), 'Empty input returns structured error');

  const punct = p('---');
  assert(!punct.ok && punct.fields.amount === null, 'Punctuation-only input never throws');

  const ruled = p('BTS 45', { rules: [{ merchant: 'BTS', category: 'Other📦' }] });
  assert(ruled.fields.category === 'Other📦' && ruled.fields.merchant === 'BTS', 'Learned category rule applies during parsing');
}

console.log('\n-----------------------------------');
console.log(`ExpenseParser Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
if (failedTests > 0) process.exit(1);
console.log('All ExpenseParser assertions PASSED successfully.');
