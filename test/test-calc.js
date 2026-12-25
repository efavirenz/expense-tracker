// Zero-dependency unit tests for js/calc.js (AmountCalc).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const calcCode = fs.readFileSync(path.join(__dirname, '../js/calc.js'), 'utf8');
const context = { BigInt, Number, String, Object };
vm.createContext(context);
const AmountCalc = vm.runInContext(`${calcCode}; AmountCalc;`, context);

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

console.log('--- Running AmountCalc Tests ---');

// Plain numeric values
{
  const cases = [
    ['0.01', 0.01, '0.01'],
    ['1', 1, '1'],
    ['100.50', 100.5, '100.50'],
    ['200', 200, '200'],
    ['.5', 0.5, '0.50']
  ];
  for (const [input, expectedVal, expectedFmt] of cases) {
    const res = AmountCalc.evaluate(input);
    assert(res.ok && res.value === expectedVal && res.formatted === expectedFmt && res.isExpression === false,
      `Plain value "${input}" evaluates to ${expectedFmt}`);
  }
}

// Basic arithmetic & Unicode display symbols
{
  const cases = [
    ['120 + 35', 155, '155'],
    ['1000 - 125', 875, '875'],
    ['2 * 79', 158, '158'],
    ['450 / 3', 150, '150'],
    ['120 \u2212 20', 100, '100'],
    ['2 \u00D7 79', 158, '158'],
    ['450 \u00F7 3', 150, '150']
  ];
  for (const [expr, expectedVal, expectedFmt] of cases) {
    const res = AmountCalc.evaluate(expr);
    assert(res.ok && res.value === expectedVal && res.formatted === expectedFmt && res.isExpression === true,
      `Expression "${expr}" evaluates to ${expectedFmt}`);
  }
}

// Operator precedence, parentheses, and unary signs
{
  const cases = [
    ['10 + 20 * 3', 70, '70'],
    ['(10 + 20) * 3', 90, '90'],
    ['100 - 60 / 3', 80, '80'],
    ['((100 - 40) / 3) * 2', 40, '40'],
    ['-(50) + 120', 70, '70'],
    ['+12.50 + 7.50', 20, '20']
  ];
  for (const [expr, expectedVal, expectedFmt] of cases) {
    const res = AmountCalc.evaluate(expr);
    assert(res.ok && res.value === expectedVal && res.formatted === expectedFmt,
      `Precedence "${expr}" evaluates to ${expectedFmt}`);
  }
}

// Decimal-safe exactness (no IEEE-754 float drift)
{
  const cases = [
    ['0.1 + 0.2', 0.3, '0.30'],
    ['19.99 * 3', 59.97, '59.97'],
    ['(100 / 3) * 3', 100, '100'],
    ['10 * 0.125', 1.25, '1.25'],
    ['1.10 + 2.20', 3.3, '3.30']
  ];
  for (const [expr, expectedVal, expectedFmt] of cases) {
    const res = AmountCalc.evaluate(expr);
    assert(res.ok && res.value === expectedVal && res.formatted === expectedFmt && res.truncated === false,
      `Decimal exactness "${expr}" evaluates to ${expectedFmt}`);
  }
}

// Truncation to 2 decimal places for expressions (no rounding up or down)
{
  const cases = [
    ['100 / 3', 33.33, '33.33'],
    ['2 / 3', 0.66, '0.66'],
    ['100 / 6', 16.66, '16.66'],
    ['1.009 + 0', 1, '1']
  ];
  for (const [expr, expectedVal, expectedFmt] of cases) {
    const res = AmountCalc.evaluate(expr);
    assert(res.ok && res.value === expectedVal && res.formatted === expectedFmt && res.truncated === true,
      `Expression "${expr}" truncates to ${expectedFmt} without rounding`);
  }
  assert(AmountCalc.evaluate('1 / 1000').code === 'NON_POSITIVE', 'Expression truncating below 0.01 returns NON_POSITIVE');
  assert(AmountCalc.evaluate('1.005').code === 'PRECISION', 'Plain non-expression with >2 decimals returns PRECISION');
}

// Error & safety rejections
{
  assert(AmountCalc.evaluate('').code === 'EMPTY', 'Empty string returns EMPTY');
  assert(AmountCalc.evaluate('   ').code === 'EMPTY', 'Whitespace string returns EMPTY');
  assert(AmountCalc.evaluate('10 / 0').code === 'DIV_BY_ZERO', 'Divide by zero returns DIV_BY_ZERO');
  assert(AmountCalc.evaluate('10 / (5 - 5)').code === 'DIV_BY_ZERO', 'Expression divide by zero returns DIV_BY_ZERO');
  assert(AmountCalc.evaluate('50 - 100').code === 'NON_POSITIVE', 'Negative result returns NON_POSITIVE');
  assert(AmountCalc.evaluate('50 - 50').code === 'NON_POSITIVE', 'Zero result returns NON_POSITIVE');
  assert(AmountCalc.evaluate('12 +').code === 'INVALID_EXPRESSION', 'Trailing operator returns INVALID_EXPRESSION');
  assert(AmountCalc.evaluate('* 5').code === 'INVALID_EXPRESSION', 'Leading operator * returns INVALID_EXPRESSION');
  assert(AmountCalc.evaluate('(10 + 5').code === 'INVALID_EXPRESSION', 'Unclosed paren returns INVALID_EXPRESSION');
  assert(AmountCalc.evaluate('10 20').code === 'INVALID_EXPRESSION', 'Adjacent numbers return INVALID_EXPRESSION');
  assert(AmountCalc.evaluate('1e2').code === 'INVALID_EXPRESSION', 'Scientific notation returns INVALID_EXPRESSION');
  assert(AmountCalc.evaluate('alert(1)').code === 'INVALID_EXPRESSION', 'Function call text returns INVALID_EXPRESSION');
  assert(AmountCalc.evaluate('9999999999999999 * 10').code === 'RANGE', 'Overflow returns RANGE');
  assert(AmountCalc.evaluate('1+'.repeat(120) + '1').code === 'INVALID_EXPRESSION', 'Overlong expression is rejected');
}

// Helpers: hasOperator & isIncompleteExpression
{
  assert(AmountCalc.hasOperator('120') === false, 'hasOperator false for plain number');
  assert(AmountCalc.hasOperator('120+5') === true, 'hasOperator true for +');
  assert(AmountCalc.hasOperator('120\u00D75') === true, 'hasOperator true for Unicode multiply');
  assert(AmountCalc.isIncompleteExpression('120+') === true, 'isIncompleteExpression true for trailing +');
  assert(AmountCalc.isIncompleteExpression('(120+5') === true, 'isIncompleteExpression true for unclosed (');
  assert(AmountCalc.isIncompleteExpression('120+5') === false, 'isIncompleteExpression false for complete expression');
  assert(AmountCalc.isIncompleteExpression('120+5)') === false, 'isIncompleteExpression false for extra )');
}

// Keypad key transitions
{
  let v = '';
  for (const k of ['0', '5', '.', '.', '2', '5', '9']) v = AmountCalc.applyKeypadKey(v, k);
  assert(v === '5.25', 'Keypad enforces leading-zero, single-decimal, and 2-decimal cap');

  v = AmountCalc.applyKeypadKey('12.5', '+');
  for (const k of ['3', '.', '2', '5', '8']) v = AmountCalc.applyKeypadKey(v, k);
  assert(v === '12.5+3.25', 'Keypad enforces per-segment decimal guard across operator');

  assert(AmountCalc.applyKeypadKey('12+', '*') === '12\u00D7', 'Keypad replaces trailing operator');
  assert(AmountCalc.applyKeypadKey('12.', '+') === '12+', 'Keypad strips trailing dot before operator');
  assert(AmountCalc.applyKeypadKey('', '+') === '', 'Keypad ignores leading operator on empty input');
  assert(AmountCalc.applyKeypadKey('120+35', '=') === '155', 'Keypad = evaluates valid expression');
  assert(AmountCalc.applyKeypadKey('100\u00F70', '=') === '100\u00F70', 'Keypad = preserves invalid expression');
  assert(AmountCalc.applyKeypadKey('12+3', 'backspace') === '12+', 'Keypad backspace removes last char');
  assert(AmountCalc.applyKeypadKey('12+3', 'clear') === '', 'Keypad clear empties input');
}

console.log('\n-----------------------------------');
console.log(`AmountCalc Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
if (failedTests > 0) process.exit(1);
console.log('All AmountCalc assertions PASSED successfully.');
