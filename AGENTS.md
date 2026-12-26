# AGENTS.md — Expense Tracker

## Project Overview

Offline-first PWA expense tracker. Zero dependencies — vanilla HTML/CSS/JS only.
Currency: THB. Target: mobile Safari (iPhone home screen install).

## Tech Stack

| Layer        | Tech                                                              |
| ------------ | ----------------------------------------------------------------- |
| Structure    | HTML5 (single `index.html` app shell)                             |
| Logic        | Vanilla ES6+ JavaScript — no frameworks, no build tools           |
| Styling      | Vanilla CSS3 with custom properties                               |
| Data         | `localStorage` (JSON), deep-cloned cache in memory                |
| PWA          | Service Worker (Cache-First shell, SWR lazy assets), Web Manifest |
| Formatting   | `Intl.NumberFormat` (THB), `Intl.DateTimeFormat`                  |
| Security     | CSP in `<meta>`, `escapeHtml()` for HTML, formula escape for CSV   |
| Testing      | Node.js zero-dep unit test runner (`node:vm`, `node:fs`)          |
| IDs          | `crypto.randomUUID()` with `getRandomValues()` fallback           |

## File Layout

```
expense_tracker/
├── index.html            # App shell, meta tags, script loader
├── manifest.json         # PWA manifest (standalone, icons, theme)
├── service-worker.js     # Offline cache (key: expense-tracker-v48)
├── css/
│   └── style.css         # Mobile-first styles, CSS variables, BEM-ish
├── js/
│   ├── theme-boot.js     # Pre-paint theme & theme-color bootstrap (IIFE)
│   ├── store.js          # Data layer (IIFE). CRUD, search, CSV, backup/restore
│   ├── calc.js           # Decimal-safe arithmetic evaluator & keypad helper (IIFE)
│   ├── rules.js          # Deterministic local category suggestion engine (IIFE)
│   ├── nlp.js            # Deterministic Thai/English quick-entry parser (IIFE)
│   ├── slip-ocr.js       # Local bank slip validation, downscaling & OCR (IIFE)
│   ├── app.js            # SPA router, view renderers, event delegation
│   └── sw-register.js    # SW registration + update toast
├── vendor/
│   └── tesseract/        # Self-hosted tesseract.js v5 + tessdata_fast (Apache 2.0, lazy-loaded)
├── icons/
│   ├── icon-192.png
│   ├── icon-512.png
│   ├── icon-maskable-192.png
│   └── icon-maskable-512.png
├── test/
│   ├── test-store.js     # Zero-dep unit tests for Store module
│   ├── test-calc.js      # Zero-dep unit tests for AmountCalc module
│   ├── test-rules.js     # Zero-dep unit tests for CategoryRules module
│   ├── test-nlp.js       # Zero-dep unit tests for ExpenseParser module
│   ├── test-slip-ocr.js  # Zero-dep unit tests for SlipOCR & Thai slip parser
│   ├── test-router.js    # Zero-dep router & UI behavior tests
│   └── test-sw.js        # Zero-dep Service Worker install/activate tests
├── _NoGit/               # Local untracked files
├── README.md             # User-facing docs & changelog
└── AGENTS.md             # This file
```

## How to Run

No build step. Serve static files:

```bash
# Any of these work:
python3 -m http.server 8000
npx serve .
npx live-server
```

Open `http://localhost:8000` in browser. No `npm install` needed.

Run unit tests:

```bash
node test/test-store.js
node test/test-calc.js
node test/test-rules.js
node test/test-nlp.js
node test/test-slip-ocr.js
node test/test-router.js
node test/test-sw.js
```

## Architecture Rules

1. **Zero dependencies** — no npm, no CDN, no external runtime libs. Single approved self-hosted exception: `vendor/tesseract/` (`tesseract.js` v5 + `tessdata_fast` `tha`/`eng`, Apache 2.0, lazy-loaded outside `CORE_SHELL` for local-only bank slip OCR).
2. **IIFE modules** — `store.js` exposes `Store`, `calc.js` exposes `AmountCalc`,
   `rules.js` exposes `CategoryRules`, `nlp.js` exposes `ExpenseParser`,
   `slip-ocr.js` exposes `SlipOCR`, and `app.js` exposes router + UI.
   Do not convert to ES modules unless explicitly asked.
3. **Load order matters** — `index.html` loads: `theme-boot.js` (in `<head>`) → `store.js` → `calc.js` → `rules.js` → `nlp.js` → `slip-ocr.js` → `app.js` → `sw-register.js`.
4. **Event delegation** — single click listener on `#app` using `data-action` attributes.
   Add new actions via `data-action="yourAction"`, not new event listeners.
5. **Return structured results** — Store mutations return `{ ok: true }` or
   `{ ok: false, code, error }` (canonical codes: `VALIDATION`, `NOT_FOUND`,
   `CONFLICT`, `LIMIT`, `RESERVED_CATEGORY`, `BACKUP_TOO_LARGE`, `BACKUP_LIMIT`,
   `INVALID_BACKUP`, `INVALID_JSON`, `INVALID_CATEGORY`, `INVALID_EXPENSE`,
   `INVALID_MERCHANT`, `INVALID_FAVORITE`, `UNKNOWN_CATEGORY`, `STORAGE_QUOTA`, `STORAGE_ACCESS`,
   `SERIALIZATION_ERROR`, `INVALID_DATA`, `INVALID_DATA_SHAPE`,
   `INVALID_STORED_DATA`, `RECOVERY_REQUIRED`, `ROLLBACK_FAILED`,
   `MIGRATION_FAILED`, `NO_SNAPSHOT`, `NO_RECOVERY`). `deleteExpense` returns
   `{ ok: true, deleted: boolean }` (idempotent no-op when missing); expense
   creation/update may also return a non-blocking `warning` when merchant
   suggestions cannot be updated.
6. **Validate persistence boundaries** — validate each stored key and expense
   record before use. Never silently replace malformed persisted data with defaults;
   use the recovery state and preserve/export raw values first.
7. **Deep-clone and write safely** — serialize before persistence, guard localStorage
   access, and update the in-memory cache only after a successful write.
8. **Escape all dynamic HTML** — use `escapeHtml()` for user-controlled text and
   attribute values in template strings. Prefer DOM APIs and `textContent` for new UI.
9. **CSV formula injection protection** — keep CSV quoting separate from formula
   mitigation; detect formula triggers after leading whitespace/control characters.
10. **Virtual `[Removed]` category** — this is a fallback for existing orphan expenses.
    Never persist it in the active category list or allow new expense assignments.
11. **THB amount precision** — accept finite positive amounts with at most two decimal
    places; reject excess precision on plain direct numeric input rather than
    silently rounding. Arithmetic expressions evaluated by `AmountCalc` truncate
    final results with more than two decimal places toward zero (no rounding
    up/down) in both live preview and on save while keeping intermediate math exact.
12. **Backup compatibility** — export schema version 4 (16 MB UTF-8 byte cap,
    compact JSON above 1 MiB, includes optional `favorites`, `preferences`, `categoryRules`, `recurringPresets`, and `theme`); continue supporting version 1, 2, and 3
    imports through explicit legacy migration. Preserve virtual orphan expenses
    using the v3/v4 `removedCategoryPolicy` marker and single-use
    `removedExpenseIds` list, and enforce case-insensitive reserved-category checks.
    `addExpense` rejects dates after today; `updateExpense` and `importBackup`
    intentionally tolerate up to `tomorrowISO()` for timezone-skew round trips
    (the Edit UI caps normal records at today).
13. **Router history** — keep the in-memory screen stack synchronized with History API
    `pushState` / `replaceState` using session-scoped entry indices and handle
    `popstate` for Browser Back/Forward. Sanitize restored route params and
    never call `history.back()`/`history.go()` into unverified prior entries.
14. **Test coverage** — run all 7 zero-dependency test suites (`node test/test-store.js`,
    `node test/test-calc.js`, `node test/test-rules.js`, `node test/test-nlp.js`,
    `node test/test-slip-ocr.js`, `node test/test-router.js`, and `node test/test-sw.js`)
    after changes. Suites cover fault-injected restore rollback, storage recovery,
    two-phase transactions, double-submit locks, stale restored stacks, calculator
    truncation, category rule suggestions, Thai/English NL parsing, local Thai bank
    slip OCR parsing, recurring presets, insights/calendar, privacy/no-auto-save
    invariants, and Service Worker shell caching.

## Release and PWA Conventions

- The user-facing release label is `APP_VERSION` in `js/app.js` (currently `v13.5`).
- The Service Worker cache revision is independent (`expense-tracker-v48`).
  Increment it whenever an app-shell asset or Service Worker caching behavior changes.
- Cache cleanup and Force Update must remain scoped to the `expense-tracker-` cache
  namespace and this app's Service Worker registration; do not clear origin-wide caches
  or unregister unrelated app registrations. Force Update requires online status,
  user confirmation, and a server reachability probe before clearing caches.
- Service Worker install splits `CORE_SHELL` (strict — fails install if any core
  asset fails to cache) from `OPTIONAL_SHELL` (best-effort icons with warnings).
  Cache matching is exact by default. Revalidation and cache writes must
  be tied to the fetch event lifetime with `event.waitUntil()`.
- Keep `CORE_SHELL` / `OPTIONAL_SHELL` / `APP_SHELL` synchronized with added,
  removed, or renamed assets (including dedicated maskable icons). Keep
  `vendor/tesseract/` intentionally outside `CORE_SHELL` so it is lazy-loaded
  on demand and cached via Stale-While-Revalidate. Versioned `APP_SHELL` entries
  are served Cache-First (never overwritten in place); requests opting out of
  caches (`no-store`, `reload`, `?probe`, `?cache-bust`) bypass the worker.

## Styling Conventions

- Mobile-first, max-width `480px` breakpoint.
- CSS custom properties in `:root` for accent, background, surface, text.
- BEM-inspired naming: `.block__element--modifier`.
- Safe area insets: `env(safe-area-inset-bottom)` for iPhone notch/home bar.
- Accent color and theme preset (`expenseApp_theme_v1`) are user-configurable at runtime via `applyTheme()` / `applyAccentColor()`. The **Themes** screen provides custom **Theme Accent Color** plus 10 preset themes (5 bright, 5 dark).
- The default accent is `#0866CB` (theme: `classic-light`). Any valid `#RRGGBB` accent color is allowed
  freely in Themes and backup imports (no 4.5:1 white-text contrast
  restriction).
- Keep interactive touch targets at least 48 × 48 CSS pixels where applicable;
  `.home-version` preserves its 24px visual height with an expanded 48 × 48px
  transparent hit area (`::after`). On `Add Expense`, `.amount-hero__clear`
  (36×36 visual) and `.amount-eval-btn` (40×32 visual) also expand to 48 × 48px
  via `::after` inside `overflow: visible` `.amount-hero__top`. Summary Category
  and Merchant links are intentional compact exceptions at 40px and 36px
  respectively. On the single-screen `Add Expense` view, `.meta-pill` (44px) and
  `.fav-chip` (36px) are intentional compact exceptions to keep the amount,
  categories, keypad, and Save bar visible without scrolling.
- Search month fields stack vertically on narrow screens and return to a row at
  the 480px breakpoint; preserve this responsive behavior.
- Summary merchant names use 15px text; merchant amounts retain their own table
  typography. Use 40px Category links and 36px Merchant links to keep Summary
  rows compact; Merchant names remain 15px.

## Git Rules

- Commit messages: concise, imperative mood.
- `_NoGit/` directory is untracked — for local scratch files.
- `.serena/` and `reports/` are intentionally ignored local working data.
- `AGENTS.md` is a tracked project instruction file and should be kept in sync
  with repository architecture, security policy, testing, and release conventions.
- Bump service worker cache revision (`expense-tracker-vNN`) when cached assets or
  Service Worker behavior change; app release number and cache revision are independent.

## What NOT to Do

- Do not add `node_modules`, `package.json`, or any build tooling.
- Do not add external CSS frameworks (Tailwind, Bootstrap, etc.).
- Do not use `eval()`, inline `onclick=`, or `innerHTML` without escaping.
- Do not store sensitive data in `localStorage` — this is a local-only app.
- Do not break offline functionality — test with DevTools Network → Offline.
- Do not weaken `script-src 'self'`; review CSP and runtime style changes together.
- Current CSP: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' data: blob:; style-src 'self'; style-src-attr 'none'; img-src 'self' data: blob:; base-uri 'none'; object-src 'none'; form-action 'none';`. Validate runtime theme custom-property updates and UI flows if changing it. (`frame-ancestors` requires HTTP headers unavailable on GitHub Pages.)
- Do not overwrite malformed stored data or reset it without first offering a raw
  recovery export and an explicit user action.
- Do not implement Browser History changes without testing Back, Forward, Home,
  `replaceTop`, `popToView`, and nested routes.
- Do not log bank slip images or raw OCR text to the console, and never auto-save
  OCR, natural-language quick-entry, favorite, or recurring prefilled forms
  without an explicit user Save tap.
