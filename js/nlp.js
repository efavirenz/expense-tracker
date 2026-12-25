/* ============================================================
   nlp.js — deterministic Thai & English natural-language
   expense phrase parser. Pure IIFE, zero deps, no eval().
   ============================================================ */

const ExpenseParser = (function () {
  const MAX_INPUT_LENGTH = 200;
  const MAX_NOTE_LENGTH = 500;
  const MAX_AMOUNT = Number.MAX_SAFE_INTEGER / 100;
  const ASCII_ONLY_RE = /^[a-z0-9 &.'-]+$/i;
  const VALID_COMMA_NUM_RE = /^\d{1,3}(?:,\d{3})*(?:\.\d+)?$/;
  const VALID_THB_RE = /^\d+(?:\.\d{1,2})?$/;

  const RELATIVE_DATES = [
    { token: 'day before yesterday', offset: -2 },
    { token: '2 days ago', offset: -2 },
    { token: '\u0E40\u0E21\u0E37\u0E48\u0E2D\u0E27\u0E32\u0E19\u0E0B\u0E37\u0E19', offset: -2 }, // เมื่อวานซืน
    { token: '\u0E40\u0E21\u0E37\u0E48\u0E2D\u0E27\u0E32\u0E19\u0E19\u0E35\u0E49', offset: -1 }, // เมื่อวานนี้
    { token: '\u0E40\u0E21\u0E37\u0E48\u0E2D\u0E27\u0E32\u0E19', offset: -1 }, // เมื่อวาน
    { token: 'yesterday', offset: -1 },
    { token: '\u0E27\u0E31\u0E19\u0E19\u0E35\u0E49', offset: 0 }, // วันนี้
    { token: 'today', offset: 0 }
  ];

  const FUTURE_DATE_TOKENS = [
    'tomorrow',
    '\u0E1E\u0E23\u0E38\u0E48\u0E07\u0E19\u0E35\u0E49' // พรุ่งนี้
  ];

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function formatLocalISO(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function offsetLocalISO(now, daysOffset) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysOffset);
    return formatLocalISO(d);
  }

  function isValidCalendarDate(dateStr) {
    if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
    const [y, m, d] = dateStr.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1) return false;
    const isLeap = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
    const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return d <= daysInMonth[m - 1];
  }

  function stripCategoryEmoji(cat) {
    return String(cat || '')
      .replace(/[^\u0E00-\u0E7FA-Za-z0-9\s&.-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function buildMatchRegex(phrase, flags) {
    const escaped = escapeRegExp(phrase);
    if (ASCII_ONLY_RE.test(phrase)) {
      return new RegExp(`(?:^|[^A-Za-z0-9])(${escaped})(?=$|[^A-Za-z0-9])`, flags || 'i');
    }
    return new RegExp(`(${escaped})`, flags || 'i');
  }

  function findAndBlankToken(text, phrase) {
    const re = buildMatchRegex(phrase, 'i');
    const match = re.exec(text);
    if (!match) return null;
    const captured = match[1];
    const start = match.index + match[0].indexOf(captured);
    const end = start + captured.length;
    return { start, end, matched: captured };
  }

  function blankRange(text, start, end) {
    return text.slice(0, start) + ' '.repeat(end - start) + text.slice(end);
  }

  function findOverlapping(ranges, start, end) {
    return ranges.some(r => start < r.end && end > r.start);
  }

  function parseAmountCandidates(scanText) {
    const ranges = [];
    const candidates = [];

    // 1. Explicit currency-marked amounts (฿85, THB 85, 85 บาท, 85 THB, 85฿)
    const prefixRe = /(?:฿|thb)\s*([+-]?\d[\d,]*(?:\.\d+)?)(?=$|[^\d.])/gi;
    let m;
    while ((m = prefixRe.exec(scanText)) !== null) {
      const fullStart = m.index;
      const fullEnd = m.index + m[0].length;
      if (findOverlapping(ranges, fullStart, fullEnd)) continue;
      ranges.push({ start: fullStart, end: fullEnd });
      candidates.push({ raw: m[1], hasCurrency: true, start: fullStart, end: fullEnd });
    }

    const suffixRe = /(?:^|[^\d.,])([+-]?\d[\d,]*(?:\.\d+)?)\s*(?:\u0E1A\u0E32\u0E17|thb|฿)(?=$|[^A-Za-z0-9])/gi;
    while ((m = suffixRe.exec(scanText)) !== null) {
      const leadLen = m[0].indexOf(m[1]);
      const fullStart = m.index + leadLen;
      const fullEnd = m.index + m[0].length;
      if (findOverlapping(ranges, fullStart, fullEnd)) continue;
      ranges.push({ start: fullStart, end: fullEnd });
      candidates.push({ raw: m[1], hasCurrency: true, start: fullStart, end: fullEnd });
    }

    // 2. Bare numeric amounts (supports Thai text directly adjacent to digits, e.g. กาแฟ65)
    const bareRe = /(?:^|[^\d.,])([+-]?\d[\d,]*(?:\.\d+)?)(?=[^\d.,]|$)/g;
    while ((m = bareRe.exec(scanText)) !== null) {
      const leadLen = m[0].indexOf(m[1]);
      const fullStart = m.index + leadLen;
      const fullEnd = fullStart + m[1].length;
      if (findOverlapping(ranges, fullStart, fullEnd)) continue;
      ranges.push({ start: fullStart, end: fullEnd });
      candidates.push({ raw: m[1], hasCurrency: false, start: fullStart, end: fullEnd });
    }

    return candidates.sort((a, b) => a.start - b.start);
  }

  function validateAmountCandidate(raw) {
    const str = String(raw || '').trim();
    if (!str) return { ok: false, warning: null };
    if (str.startsWith('-')) {
      return { ok: false, warning: 'Amount must be greater than 0 THB.' };
    }
    const unsigned = str.startsWith('+') ? str.slice(1) : str;
    const clean = unsigned.includes(',')
      ? (VALID_COMMA_NUM_RE.test(unsigned) ? unsigned.replace(/,/g, '') : null)
      : unsigned;
    if (clean === null) {
      return { ok: false, warning: 'Invalid amount format — enter manually.' };
    }
    if (!VALID_THB_RE.test(clean)) {
      return { ok: false, warning: 'Amount has more than 2 decimal places — enter manually.' };
    }
    const num = Number(clean);
    if (!Number.isFinite(num) || num <= 0) {
      return { ok: false, warning: 'Amount must be greater than 0 THB.' };
    }
    if (num > MAX_AMOUNT) {
      return { ok: false, warning: 'Amount is outside the supported THB range.' };
    }
    const satang = Math.round(num * 100);
    if (!Number.isSafeInteger(satang) || satang < 1) {
      return { ok: false, warning: 'Amount must be at least 0.01 THB.' };
    }
    const formatted = satang % 100 === 0 ? String(satang / 100) : (satang / 100).toFixed(2);
    return { ok: true, value: satang / 100, formatted };
  }

  function parse(rawText, options) {
    const opts = options || {};
    const raw = String(rawText ?? '').trim();
    if (!raw) {
      return {
        ok: false,
        raw: '',
        error: 'Enter a short expense phrase, e.g. "coffee 65" or "\u0E01\u0E32\u0E41\u0E1F 65 \u0E40\u0E21\u0E37\u0E48\u0E2D\u0E27\u0E32\u0E19".',
        fields: { amount: null, amountValue: null, date: null, category: null, merchant: null, note: '' },
        detected: [],
        missing: ['Amount', 'Category'],
        warnings: [],
        categorySource: null
      };
    }

    const warnings = [];
    const text = raw.length > MAX_INPUT_LENGTH ? raw.slice(0, MAX_INPUT_LENGTH) : raw;
    if (raw.length > MAX_INPUT_LENGTH) {
      warnings.push(`Phrase trimmed to ${MAX_INPUT_LENGTH} characters.`);
    }

    const now = opts.now instanceof Date && Number.isFinite(opts.now.getTime()) ? opts.now : new Date();
    const todayISO = formatLocalISO(now);
    const categories = Array.isArray(opts.categories)
      ? opts.categories.filter(c => typeof c === 'string' && c.trim())
      : [];
    const merchants = Array.isArray(opts.merchants)
      ? opts.merchants.filter(m => typeof m === 'string' && m.trim())
      : [];
    const expenses = Array.isArray(opts.expenses) ? opts.expenses : [];
    const rules = Array.isArray(opts.rules) ? opts.rules : [];
    const favorites = Array.isArray(opts.favorites) ? opts.favorites : [];

    let remaining = text;
    let amountScanText = text;

    // Step A: Date extraction (local timezone, ambiguity-safe)
    const foundDates = new Set();

    // Ambiguous slash dates (e.g. 03/04/2026) — never guess DD/MM vs MM/DD
    const slashRe = /(?:^|[^0-9/])(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)(?=$|[^0-9/])/g;
    let sm;
    let hasSlashDate = false;
    while ((sm = slashRe.exec(amountScanText)) !== null) {
      const start = sm.index + sm[0].indexOf(sm[1]);
      const end = start + sm[1].length;
      amountScanText = blankRange(amountScanText, start, end);
      hasSlashDate = true;
    }
    if (hasSlashDate) {
      warnings.push('Ambiguous date format — choose date manually.');
    }

    // Explicit ISO dates (YYYY-MM-DD)
    const isoRe = /(?:^|[^0-9-])(\d{4}-\d{2}-\d{2})(?=$|[^0-9-])/g;
    let im;
    while ((im = isoRe.exec(remaining)) !== null) {
      const iso = im[1];
      const start = im.index + im[0].indexOf(iso);
      const end = start + iso.length;
      if (!isValidCalendarDate(iso)) {
        warnings.push('Invalid date ignored.');
      } else if (iso > todayISO) {
        warnings.push('Future dates are not allowed — check date.');
      } else {
        foundDates.add(iso);
      }
      remaining = blankRange(remaining, start, end);
      amountScanText = blankRange(amountScanText, start, end);
    }

    // Relative future words
    for (const token of FUTURE_DATE_TOKENS) {
      const hit = findAndBlankToken(remaining, token);
      if (hit) {
        warnings.push('Future dates are not allowed — check date.');
        remaining = blankRange(remaining, hit.start, hit.end);
        amountScanText = blankRange(amountScanText, hit.start, hit.end);
      }
    }

    // Unambiguous relative past/present words
    for (const entry of RELATIVE_DATES) {
      const hit = findAndBlankToken(remaining, entry.token);
      if (hit) {
        foundDates.add(offsetLocalISO(now, entry.offset));
        remaining = blankRange(remaining, hit.start, hit.end);
        amountScanText = blankRange(amountScanText, hit.start, hit.end);
      }
    }

    let date = null;
    if (foundDates.size === 1) {
      date = Array.from(foundDates)[0];
    } else if (foundDates.size > 1) {
      warnings.push('Multiple dates found — choose date manually.');
    }

    // Step B: Merchant & direct category matching (blank digit-containing labels before amount scan)
    let merchant = null;
    const sortedMerchants = merchants.slice().sort((a, b) => b.length - a.length);
    for (const mName of sortedMerchants) {
      const hit = findAndBlankToken(remaining, mName);
      if (hit) {
        merchant = mName;
        if (/\d/.test(hit.matched)) {
          amountScanText = blankRange(amountScanText, hit.start, hit.end);
        }
        break;
      }
    }

    let directCategory = null;
    const catCandidates = categories
      .map(c => ({ original: c, norm: stripCategoryEmoji(c) }))
      .filter(c => c.norm.length >= 2)
      .sort((a, b) => b.norm.length - a.norm.length);
    for (const item of catCandidates) {
      const hit = findAndBlankToken(remaining, item.norm);
      if (hit) {
        directCategory = item.original;
        if (/\d/.test(hit.matched)) {
          amountScanText = blankRange(amountScanText, hit.start, hit.end);
        }
        break;
      }
    }

    // Step C: Amount extraction (THB, max 2 decimals, ambiguity-safe)
    const candidates = parseAmountCandidates(amountScanText);
    let selected = null;
    if (candidates.length === 1) {
      selected = candidates[0];
    } else if (candidates.length > 1) {
      const currencyMarked = candidates.filter(c => c.hasCurrency);
      if (currencyMarked.length === 1) {
        selected = currencyMarked[0];
      } else {
        warnings.push('Multiple numbers found — enter the amount manually.');
      }
    }

    let amount = null;
    let amountValue = null;
    if (selected) {
      const validated = validateAmountCandidate(selected.raw);
      if (validated.ok) {
        amount = validated.formatted;
        amountValue = validated.value;
        remaining = blankRange(remaining, selected.start, selected.end);
      } else if (validated.warning) {
        warnings.push(validated.warning);
      }
    }

    // Step D: Cleanup remaining text as note
    const note = remaining
      .replace(/\s+/g, ' ')
      .replace(/^[,;:|/\-\s]+|[,;:|/\-\s]+$/g, '')
      .trim()
      .slice(0, MAX_NOTE_LENGTH);

    // Step E: Category resolution (direct match first, then local rule engine)
    let category = null;
    let categorySource = null;
    if (directCategory) {
      category = directCategory;
      categorySource = 'direct';
    } else {
      const suggester = typeof opts.categorySuggester === 'function'
        ? opts.categorySuggester
        : (typeof CategoryRules !== 'undefined' && CategoryRules && typeof CategoryRules.suggest === 'function'
          ? CategoryRules.suggest
          : null);
      if (suggester) {
        const suggestion = suggester({
          merchant: merchant || '',
          note,
          categories,
          expenses,
          rules,
          favorites
        });
        if (suggestion && suggestion.category) {
          category = suggestion.category;
          categorySource = suggestion.source || 'rule';
        }
      }
    }

    const detected = [];
    const missing = [];
    if (amount !== null) detected.push('Amount');
    else missing.push('Amount');
    if (category) detected.push('Category');
    else missing.push('Category');
    if (date) detected.push('Date');
    if (merchant) detected.push('Merchant');
    if (note) detected.push('Note');

    return {
      ok: Boolean(amount !== null || date || category || merchant || note),
      raw: text,
      fields: {
        amount,
        amountValue,
        date,
        category,
        merchant,
        note
      },
      detected,
      missing,
      warnings: Array.from(new Set(warnings)),
      categorySource
    };
  }

  return {
    parse
  };
})();
