/* ============================================================
   rules.js — deterministic local category suggestion engine.
   Pure IIFE, zero dependencies, no external API or AI calls.
   ============================================================ */

const CategoryRules = (function () {
  const KEYWORD_RULES = [
    {
      targets: ['7-11'],
      keywords: ['7-11', '7-eleven', 'seven eleven', '\u0E40\u0E0B\u0E40\u0E27\u0E48\u0E19']
    },
    {
      targets: ['transport'],
      keywords: [
        'bts', 'mrt', 'arl', 'srt', 'grab', 'bolt', 'taxi', 'toll', 'expressway',
        'fuel', 'gas', 'ptt', 'bangchak', 'shell', 'parking',
        '\u0E41\u0E17\u0E47\u0E01\u0E0B\u0E35\u0E48', '\u0E17\u0E32\u0E07\u0E14\u0E48\u0E27\u0E19',
        '\u0E23\u0E16\u0E44\u0E1F\u0E1F\u0E49\u0E32', '\u0E19\u0E49\u0E33\u0E21\u0E31\u0E19', '\u0E27\u0E34\u0E19'
      ]
    },
    {
      targets: ['food', 'dining'],
      keywords: [
        'coffee', 'cafe', 'starbucks', 'amazon', 'latte', 'tea', 'lunch', 'dinner',
        'breakfast', 'noodle', 'rice', 'bakery', 'meal',
        '\u0E01\u0E32\u0E41\u0E1F', '\u0E0A\u0E32', '\u0E02\u0E49\u0E32\u0E27',
        '\u0E01\u0E4B\u0E27\u0E22\u0E40\u0E15\u0E35\u0E4B\u0E22\u0E27', '\u0E2D\u0E32\u0E2B\u0E32\u0E23'
      ]
    },
    {
      targets: ['grocer'],
      keywords: [
        'lotus', 'big c', 'bigc', 'tops', 'makro', 'villa market', 'gourmet market',
        'supermarket', '\u0E15\u0E25\u0E32\u0E14', '\u0E02\u0E2D\u0E07\u0E0A\u0E33'
      ]
    },
    {
      targets: ['utilit'],
      keywords: [
        'mea', 'pea', 'electricity', 'water bill', 'internet', 'wifi', 'ais', 'true',
        'dtac', '3bb', '\u0E04\u0E48\u0E32\u0E44\u0E1F', '\u0E04\u0E48\u0E32\u0E19\u0E49\u0E33',
        '\u0E04\u0E48\u0E32\u0E40\u0E19\u0E47\u0E15', '\u0E04\u0E48\u0E32\u0E42\u0E17\u0E23'
      ]
    },
    {
      targets: ['health'],
      keywords: [
        'hospital', 'clinic', 'pharmacy', 'boots', 'watsons', 'doctor', 'dentist',
        '\u0E42\u0E23\u0E07\u0E1E\u0E22\u0E32\u0E1A\u0E32\u0E25', '\u0E04\u0E25\u0E34\u0E19\u0E34\u0E01',
        '\u0E23\u0E49\u0E32\u0E19\u0E22\u0E32', '\u0E22\u0E32'
      ]
    },
    {
      targets: ['entertain'],
      keywords: [
        'netflix', 'spotify', 'youtube', 'cinema', 'major', 'sf cinema', 'steam',
        '\u0E40\u0E01\u0E21', '\u0E2B\u0E19\u0E31\u0E07'
      ]
    }
  ];

  const ASCII_ONLY_RE = /^[a-z0-9 -]+$/;
  const TOKEN_SPLIT_RE = /[\s,.;:!?/\\()[\]{}"'+\-_=*&@#<>|~`]+/;

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function keywordMatches(haystack, keyword) {
    if (!haystack || !keyword) return false;
    if (ASCII_ONLY_RE.test(keyword)) {
      const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(keyword)}(?:$|[^a-z0-9])`, 'i');
      return re.test(haystack);
    }
    return haystack.includes(keyword);
  }

  function findTargetCategory(selectable, targets) {
    for (const target of targets) {
      const found = selectable.find(c => c.toLowerCase().includes(target));
      if (found) return found;
    }
    return null;
  }

  function tokenizeNote(note) {
    if (!note) return [];
    const tokens = note.split(TOKEN_SPLIT_RE).filter(t => t.length >= 2);
    return Array.from(new Set(tokens));
  }

  function suggest(input) {
    const opts = input || {};
    const selectable = Array.isArray(opts.categories)
      ? opts.categories.filter(c => typeof c === 'string' && c.trim().length > 0)
      : [];
    if (!selectable.length) return null;
    const selectableSet = new Set(selectable);

    const cleanMerchant = String(opts.merchant || '').trim().toLowerCase();
    const cleanNote = String(opts.note || '').trim().toLowerCase();
    if (!cleanMerchant && !cleanNote) return null;

    const rules = Array.isArray(opts.rules) ? opts.rules : [];
    const expenses = Array.isArray(opts.expenses) ? opts.expenses : [];
    const favorites = Array.isArray(opts.favorites) ? opts.favorites : [];

    // 1. Learned explicit merchant preference
    if (cleanMerchant) {
      const matchedRule = rules.find(r =>
        r &&
        typeof r.merchant === 'string' &&
        r.merchant.trim().toLowerCase() === cleanMerchant &&
        selectableSet.has(r.category)
      );
      if (matchedRule) {
        return {
          category: matchedRule.category,
          source: 'learned_rule',
          reason: 'Based on your saved merchant preference'
        };
      }
    }

    // 2. Past expense history for the same merchant
    if (cleanMerchant) {
      const stats = new Map();
      expenses.forEach(e => {
        if (!e || !selectableSet.has(e.category)) return;
        const m = String(e.merchant || '').trim().toLowerCase();
        if (m !== cleanMerchant) return;
        const stamp = `${e.date || ''}|${e.updatedAt || e.createdAt || ''}`;
        let entry = stats.get(e.category);
        if (!entry) {
          entry = { category: e.category, count: 0, latest: stamp };
          stats.set(e.category, entry);
        }
        entry.count += 1;
        if (stamp > entry.latest) entry.latest = stamp;
      });
      if (stats.size > 0) {
        const best = Array.from(stats.values()).sort((a, b) => {
          if (b.count !== a.count) return b.count - a.count;
          if (b.latest !== a.latest) return b.latest.localeCompare(a.latest);
          return a.category.localeCompare(b.category, undefined, { sensitivity: 'base' });
        })[0];
        return {
          category: best.category,
          source: 'merchant_history',
          reason: 'Based on your previous categorization'
        };
      }
    }

    // 3. Favorite preset matching merchant
    if (cleanMerchant) {
      const matchedFav = favorites.find(f =>
        f &&
        typeof f.merchant === 'string' &&
        f.merchant.trim().toLowerCase() === cleanMerchant &&
        selectableSet.has(f.category)
      );
      if (matchedFav) {
        return {
          category: matchedFav.category,
          source: 'favorite',
          reason: 'Based on your favorite preset'
        };
      }
    }

    // 4. Similar past notes
    if (cleanNote.length >= 2) {
      const queryTokens = tokenizeNote(cleanNote);
      const noteScores = new Map();
      expenses.forEach(e => {
        if (!e || !selectableSet.has(e.category)) return;
        const eNote = String(e.note || '').trim().toLowerCase();
        if (!eNote) return;
        let matchScore = 0;
        if (eNote === cleanNote) {
          matchScore += 3;
        } else {
          const eTokens = new Set(tokenizeNote(eNote));
          for (const tok of queryTokens) {
            if (eTokens.has(tok)) matchScore += 1;
            else if (tok.length >= 3 && eNote.includes(tok)) matchScore += 1;
          }
          if (matchScore === 0 && cleanNote.length >= 3 && eNote.includes(cleanNote)) {
            matchScore += 2;
          }
        }
        if (matchScore <= 0) return;
        const stamp = `${e.date || ''}|${e.updatedAt || e.createdAt || ''}`;
        let entry = noteScores.get(e.category);
        if (!entry) {
          entry = { category: e.category, score: 0, latest: stamp };
          noteScores.set(e.category, entry);
        }
        entry.score += matchScore;
        if (stamp > entry.latest) entry.latest = stamp;
      });
      if (noteScores.size > 0) {
        const best = Array.from(noteScores.values()).sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          if (b.latest !== a.latest) return b.latest.localeCompare(a.latest);
          return a.category.localeCompare(b.category, undefined, { sensitivity: 'base' });
        })[0];
        if (best.score >= 2) {
          return {
            category: best.category,
            source: 'note_history',
            reason: 'Based on similar past notes'
          };
        }
      }
    }

    // 5. Conservative Thai/English keyword match against active categories
    const combined = [cleanMerchant, cleanNote].filter(Boolean).join(' ');
    for (const rule of KEYWORD_RULES) {
      if (rule.keywords.some(kw => keywordMatches(combined, kw))) {
        const matchedCategory = findTargetCategory(selectable, rule.targets);
        if (matchedCategory) {
          return {
            category: matchedCategory,
            source: 'keyword',
            reason: 'Suggested from known keyword'
          };
        }
      }
    }

    return null;
  }

  return {
    suggest
  };
})();
