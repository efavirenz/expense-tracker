/* ============================================================
   calc.js — decimal-safe arithmetic evaluator & keypad helper.
   Pure IIFE, zero dependencies, no eval() / Function().
   ============================================================ */

const AmountCalc = (function () {
  const MAX_INPUT_LENGTH = 200;
  const MAX_DEPTH = 32;
  const MAX_SATANG = BigInt(Number.MAX_SAFE_INTEGER);
  const OPERATOR_RE = /[+\-\u2212\u2013*\u00D7/\u00F7()]/;
  const OP_DISPLAY_MAP = {
    '+': '+',
    '-': '\u2212',
    '\u2212': '\u2212',
    '\u2013': '\u2212',
    '*': '\u00D7',
    '\u00D7': '\u00D7',
    '/': '\u00F7',
    '\u00F7': '\u00F7'
  };
  const TRAILING_OP_RE = /[+\-\u2212\u2013*\u00D7/\u00F7]$/;

  function bigAbs(n) {
    return n < 0n ? -n : n;
  }

  function gcd(a, b) {
    let x = bigAbs(a);
    let y = bigAbs(b);
    while (y !== 0n) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x === 0n ? 1n : x;
  }

  function makeRational(n, d) {
    if (d === 0n) {
      const err = new Error('Cannot divide by zero.');
      err.code = 'DIV_BY_ZERO';
      throw err;
    }
    if (n === 0n) return { n: 0n, d: 1n };
    const sign = d < 0n ? -1n : 1n;
    const nn = n * sign;
    const dd = d * sign;
    const g = gcd(nn, dd);
    return { n: nn / g, d: dd / g };
  }

  function addRat(a, b) {
    return makeRational(a.n * b.d + b.n * a.d, a.d * b.d);
  }

  function subRat(a, b) {
    return makeRational(a.n * b.d - b.n * a.d, a.d * b.d);
  }

  function mulRat(a, b) {
    return makeRational(a.n * b.n, a.d * b.d);
  }

  function divRat(a, b) {
    if (b.n === 0n) {
      const err = new Error('Cannot divide by zero.');
      err.code = 'DIV_BY_ZERO';
      throw err;
    }
    return makeRational(a.n * b.d, a.d * b.n);
  }

  function parseDecimalToRational(numStr) {
    const parts = numStr.split('.');
    if (parts.length > 2) {
      const err = new Error('Invalid number.');
      err.code = 'INVALID_EXPRESSION';
      throw err;
    }
    const intPart = parts[0] || '0';
    const fracPart = parts[1] || '';
    const digits = intPart + fracPart;
    if (!/^\d+$/.test(digits)) {
      const err = new Error('Invalid number.');
      err.code = 'INVALID_EXPRESSION';
      throw err;
    }
    const denom = 10n ** BigInt(fracPart.length);
    return makeRational(BigInt(digits), denom);
  }

  function normalizeOperators(str) {
    return str
      .replace(/\u00D7/g, '*')
      .replace(/\u00F7/g, '/')
      .replace(/[\u2212\u2013]/g, '-');
  }

  function tokenize(raw) {
    const input = normalizeOperators(raw);
    const tokens = [];
    let i = 0;
    while (i < input.length) {
      const ch = input[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if ((ch >= '0' && ch <= '9') || ch === '.') {
        const start = i;
        let seenDot = false;
        while (i < input.length) {
          const c = input[i];
          if (c >= '0' && c <= '9') {
            i++;
          } else if (c === '.' && !seenDot) {
            seenDot = true;
            i++;
          } else {
            break;
          }
        }
        const lexeme = input.slice(start, i);
        if (lexeme === '.') {
          const err = new Error('Invalid decimal point.');
          err.code = 'INVALID_EXPRESSION';
          throw err;
        }
        tokens.push({ type: 'NUMBER', value: lexeme });
        continue;
      }
      if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
        tokens.push({ type: 'OP', value: ch });
        i++;
        continue;
      }
      if (ch === '(') {
        tokens.push({ type: 'LPAREN', value: ch });
        i++;
        continue;
      }
      if (ch === ')') {
        tokens.push({ type: 'RPAREN', value: ch });
        i++;
        continue;
      }
      const err = new Error('Unsupported character.');
      err.code = 'INVALID_EXPRESSION';
      throw err;
    }
    return tokens;
  }

  function hasOperator(raw) {
    return OPERATOR_RE.test(String(raw ?? '').trim());
  }

  function isIncompleteExpression(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return false;
    if (TRAILING_OP_RE.test(s) || s.endsWith('(')) return true;
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') {
        depth--;
        if (depth < 0) return false;
      }
    }
    return depth > 0;
  }

  function evaluate(raw) {
    const str = String(raw ?? '').trim();
    if (!str) {
      return { ok: false, code: 'EMPTY', error: 'Please enter an amount.' };
    }
    if (str.length > MAX_INPUT_LENGTH) {
      return { ok: false, code: 'INVALID_EXPRESSION', error: 'Expression is too long.' };
    }
    const isExpr = hasOperator(str);
    let tokens;
    try {
      tokens = tokenize(str);
    } catch (error) {
      return { ok: false, code: 'INVALID_EXPRESSION', error: 'Enter a valid amount or arithmetic expression (+, -, *, /).' };
    }
    if (!tokens.length) {
      return { ok: false, code: 'EMPTY', error: 'Please enter an amount.' };
    }

    let pos = 0;
    let depth = 0;

    function peek() {
      return pos < tokens.length ? tokens[pos] : null;
    }

    function consume() {
      return tokens[pos++];
    }

    function parseExpr() {
      let left = parseTerm();
      while (peek() && peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseTerm();
        left = op === '+' ? addRat(left, right) : subRat(left, right);
      }
      return left;
    }

    function parseTerm() {
      let left = parseUnary();
      while (peek() && peek().type === 'OP' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parseUnary();
        left = op === '*' ? mulRat(left, right) : divRat(left, right);
      }
      return left;
    }

    function parseUnary() {
      const tok = peek();
      if (tok && tok.type === 'OP' && (tok.value === '+' || tok.value === '-')) {
        const op = consume().value;
        depth++;
        if (depth > MAX_DEPTH) {
          const err = new Error('Expression nesting too deep.');
          err.code = 'INVALID_EXPRESSION';
          throw err;
        }
        const val = parseUnary();
        depth--;
        return op === '-' ? makeRational(-val.n, val.d) : val;
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) {
        const err = new Error('Unexpected end of expression.');
        err.code = 'INVALID_EXPRESSION';
        throw err;
      }
      if (tok.type === 'NUMBER') {
        consume();
        return parseDecimalToRational(tok.value);
      }
      if (tok.type === 'LPAREN') {
        consume();
        depth++;
        if (depth > MAX_DEPTH) {
          const err = new Error('Expression nesting too deep.');
          err.code = 'INVALID_EXPRESSION';
          throw err;
        }
        const val = parseExpr();
        depth--;
        const close = peek();
        if (!close || close.type !== 'RPAREN') {
          const err = new Error('Missing closing parenthesis.');
          err.code = 'INVALID_EXPRESSION';
          throw err;
        }
        consume();
        return val;
      }
      const err = new Error('Unexpected token.');
      err.code = 'INVALID_EXPRESSION';
      throw err;
    }

    let result;
    try {
      result = parseExpr();
      if (pos !== tokens.length) {
        return { ok: false, code: 'INVALID_EXPRESSION', error: 'Enter a valid amount or arithmetic expression (+, -, *, /).' };
      }
    } catch (error) {
      if (error && error.code === 'DIV_BY_ZERO') {
        return { ok: false, code: 'DIV_BY_ZERO', error: 'Cannot divide by zero.' };
      }
      return { ok: false, code: 'INVALID_EXPRESSION', error: 'Enter a valid amount or arithmetic expression (+, -, *, /).' };
    }

    if (result.n <= 0n) {
      return { ok: false, code: 'NON_POSITIVE', error: 'Amount must be greater than 0 THB.' };
    }

    const scaled = result.n * 100n;
    const remainder = scaled % result.d;
    const satang = scaled / result.d;
    if (!isExpr && remainder !== 0n) {
      return { ok: false, code: 'PRECISION', error: 'Amount must be a positive THB value with no more than 2 decimal places.' };
    }
    if (satang < 1n) {
      return { ok: false, code: 'NON_POSITIVE', error: 'Amount must be at least 0.01 THB.' };
    }
    if (satang > MAX_SATANG) {
      return { ok: false, code: 'RANGE', error: 'Amount is outside the supported THB range.' };
    }

    const whole = satang / 100n;
    const frac = satang % 100n;
    const formatted = frac === 0n ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
    return {
      ok: true,
      value: Number(satang) / 100,
      formatted,
      isExpression: isExpr,
      truncated: remainder !== 0n
    };
  }

  function trailingSegment(current) {
    const parts = current.split(/[+\-\u2212\u2013*\u00D7/\u00F7(]/);
    return parts[parts.length - 1] || '';
  }

  function applyKeypadKey(currentValue, key) {
    const current = String(currentValue ?? '');
    if (key === 'clear') return '';
    if (key === 'backspace') return current.slice(0, -1);
    if (key === '=') {
      const res = evaluate(current);
      return res.ok ? res.formatted : current;
    }
    if (key === '.') {
      if (current.length >= MAX_INPUT_LENGTH) return current;
      const seg = trailingSegment(current);
      if (!seg) return current + '0.';
      if (seg.includes('.')) return current;
      return current + '.';
    }
    if (/^[0-9]$/.test(key)) {
      if (current.length >= MAX_INPUT_LENGTH) return current;
      const seg = trailingSegment(current);
      if (seg === '0') return current.slice(0, -1) + key;
      if (seg.includes('.')) {
        const decPart = seg.split('.')[1] || '';
        if (decPart.length >= 2) return current;
        return current + key;
      }
      if (seg.length >= 12) return current;
      return current + key;
    }
    if (Object.prototype.hasOwnProperty.call(OP_DISPLAY_MAP, key)) {
      const displayOp = OP_DISPLAY_MAP[key];
      if (!current || current.endsWith('(')) return current;
      if (TRAILING_OP_RE.test(current)) return current.slice(0, -1) + displayOp;
      if (current.endsWith('.')) {
        const seg = trailingSegment(current);
        if (seg === '.') return current;
        return current.slice(0, -1) + displayOp;
      }
      if (current.length >= MAX_INPUT_LENGTH) return current;
      return current + displayOp;
    }
    return current;
  }

  return {
    evaluate,
    hasOperator,
    isIncompleteExpression,
    applyKeypadKey
  };
})();
