# Expense Tracker (PWA)

A personal, single-user daily expense tracker. Runs entirely in the browser — no
backend, no account, no App Store. All data is stored locally on the device
(`localStorage`), and everything works offline once installed.

## Install on iPhone

1. Open the URL *https://efavirenz.github.io/expense-tracker/* in **Safari** (must be Safari, not Chrome — iOS only
   allows installing PWAs from Safari).
2. Tap the **Share** icon → **Add to Home Screen** → **Add**.
3. Launch it from the home screen icon like any other app.

## Categories & merchants

Every expense has a **category** (a fixed list you manage under *Categories,
Merchants & Favorites*) and an optional **merchant** (e.g. `Shopee`, `Lazada`,
`7-Eleven`, a specific shop name — anything you like).

- Merchant is still **not a validated list** — typing a brand-new name on the
  expense form works exactly as before and it's simply remembered for
  autocomplete next time. What's new in v3 is that you can now also manage
  that suggestion list directly from *Categories, Merchants & Favorites → Add /
  Rename / Delete Merchant*, the same way categories are managed:
  - **Add Merchant** adds a name to the suggestion list up front, without
    waiting to type it on an expense first.
  - **Rename Merchant** updates the suggestion list and cascades to every
    past expense using that merchant, just like Rename Category does.
  - **Delete Merchant** removes the merchant from the suggestion list and
    clears that merchant text from past expenses.
- This replaces the old pattern of bolting the platform onto the category
  name itself (e.g. `Skincare-Shopee`, `Clothing-Lazada`). Now the category
  stays clean (`Skincare`, `Clothing`) and the merchant carries that detail
  separately, so summaries and totals per category aren't fragmented across
  near-duplicate categories.
- The app ships with a default category list and two seed merchants
  (`Lazada`, `Shopee`) based on real prior usage — edit or delete any of them
  freely from *Categories, Merchants & Favorites*, and the merchant suggestions adjust
  automatically as you type new ones.

## Data & backup — please read

- All data lives in this browser's local storage on this one iPhone. There is
  **no cloud sync**. If you use the app on another device, it starts empty.
- Apps installed to the Home Screen are exempt from Safari's normal 7-day
  data-clearing rule, but iOS can still clear storage under low disk space or
  if the app goes unused for a very long time. Treat local storage as
  convenient, not indestructible.
- Use **Backup & Restore → Export All Data (JSON)** regularly (e.g. monthly).
  This is a complete application-data export of every category, merchant, and
  expense (not a byte-for-byte snapshot of browser storage) — the way to recover
  your data if it is cleared, or to move it to a new
  phone. Backup files are versioned. Current exports use **version 4**, which
  includes the merchant list, per-expense merchant values, accent color, an
  explicit policy marker plus the IDs of existing virtual `[Removed]` expenses,
  and optional `favorites`, `preferences`, `categoryRules`,
  `recurringPresets`, and `theme`. Version 1, 2, and 3 backups remain supported. Older
  orphaned categories are preserved during migration rather than silently discarded.
- New backups keep `[Removed]` out of the active category list. It is a
  virtual fallback used only for expenses whose original category was deleted.
  The app preserves existing `[Removed]` expenses when exporting and restoring
  its own v3/v4 backup using the `removedExpenseIds` list, but does not allow new
  or unlisted expenses to be assigned to it.
- Expense amounts must be positive THB values with at most **two decimal
  places**. Direct numeric inputs such as `12abc`, `1e2`, `0.004` and `10.999`
  are rejected; the app does not silently round extra decimal places. Arithmetic
  expressions entered on the in-app calculator keypad (e.g. `100÷3`) truncate
  final results with more than two decimal places toward zero (no rounding up or
  down) in both live preview and on save while keeping intermediate math exact.
- **Import Bank Slip** runs entirely on-device using self-hosted `tesseract.js`
  (no server upload, no API cost). Extracted dates (Thai Buddhist Era → CE) and
  THB amounts are always marked for verification and never auto-saved.
- If the app detects malformed or inaccessible stored data, it opens a
  **Data Recovery Required** screen instead of starting with empty defaults.
  Export the raw recovery JSON and keep it safe before choosing to reset the
  invalid entries. The reset targets only entries identified as invalid; valid
  stored entries are retained. If browser storage itself is blocked, restore
  access to storage before retrying the export or reset.
- **Save to CSV** under Summary is for *reporting* (category totals, or an
  itemized list with Date / Category / Merchant / Amount / Note, for a
  period) — it is not a full backup and cannot be re-imported. When **Both**
  is selected, a dedicated screen displays two separate download buttons
  (`Download Summary CSV` and `Download Detailed CSV`) so iOS Safari and
  mobile browsers trigger each download from its own direct user tap.
- **Tomorrow-date reconciliation policy**: **Add Expense** is capped at today,
  while edits and backup imports tolerate tomorrow's date to handle timezone
  skew between devices. **Summary → Display Current Month**, **Display
  Previous 2 Months**, **Display Previous 3 Months**, **Save to CSV →
  Current Month**, and **Choose Period** include tomorrow (clamped to the last
  day of the current month for Current Month and Previous 2/3 Months summaries)
  so totals match **Home** and **View / Edit Expenses**.
- Backup restore files are capped at **5 MB** measured in UTF-8 bytes in both
  the UI and the Store data layer.
- On iPhone, "downloading" a file from Safari opens the share sheet /
  "Save to Files" rather than saving straight to a folder like on a computer.
  This is expected iOS behavior, not a bug.

## What's included beyond the original spec

Two things were added during planning review, both agreed on beforehand:

- **View / Edit Expenses** — browse past entries by month, correct mistakes,
  or delete an entry. The original plan had no way to fix a wrong entry once
  saved.
- **Backup & Restore** — full JSON export/import, separate from the CSV
  summary export, specifically to protect against local data loss.

## Release and cache versions

The home-screen label is the user-facing application release (`v13.5`). The
Service Worker cache name (`expense-tracker-v48`) is an independent cache
revision, not a second spelling of the application version. Increment the cache
revision whenever an app-shell asset or Service Worker caching behavior changes;
update the app version when publishing a user-facing release.

## Responsive layout and accessibility

- Interactive controls use a minimum 48 × 48 CSS-pixel touch target where applicable.
- Search month filters stack vertically on narrow mobile screens and display side by side at viewport widths of 480px or more.
- Summary Category links use a compact 40px minimum height and Merchant links
  use 36px. Merchant names remain 15px, supporting Merchant-row text remains
  13px, and amount typography remains separate. On the single-screen **Add
  Expense** view, `.meta-pill` (44px) and `.fav-chip` (36px) are intentional
  compact exceptions to keep the amount, categories, keypad, and Save bar
  visible without scrolling. Other interactive controls retain 48px minimum
  targets where applicable.
- The app-shell CSP does not use `unsafe-inline`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' data: blob:; style-src 'self'; style-src-attr 'none'; img-src 'self' data: blob:; base-uri 'none'; object-src 'none'; form-action 'none';`. (`frame-ancestors` cannot be set via `<meta>` on static GitHub Pages hosting.) Validate theme preview/save and main UI flows in browser DevTools after CSP changes.
- The default accent (`#0866CB`) remains unchanged; users can choose any valid `#RRGGBB` accent color freely in Themes or backup imports without a 4.5:1 white-text contrast restriction.
- The Home version badge stays visually 24px tall while expanding its transparent hit target to 48 × 48 CSS pixels. Tapping it checks online status, shows a confirmation dialog, and probes server reachability before clearing cached assets.

## Changelog

**v13.5 — Audit Remediation, Data Safety, Dark-Mode Contrast & Accessibility**
- **Data Safety & Backup**: Blocked misleading empty backups during recovery/mid-session corruption via `Store.exportBackupSafe()`; raised backup cap to `16 MB` with compact JSON above `1 MiB`; made `Store.commitTheme()` atomic; re-validated cross-tab `storage` events (including `localStorage.clear()` and `MIGRATION_FAILED`); surfaced non-blocking warnings on failed post-save metadata writes.
- **PWA & Offline Reliability**: Switched versioned `APP_SHELL` entries to Cache-First (preventing mixed-version caches and wasted fetches); bypassed SW cache for `no-store`/`reload`/`?probe`/`?cache-bust`; query-busted and JSON-validated the Force Update probe to reject captive portals; added pre-paint `js/theme-boot.js` to avoid light flash in dark mode.
- **Core Accuracy & Product Logic**: Added midnight rollover for Add Expense and stale `"Today"` refresh for `expensesList`/`calendarView`/`spendingInsights`; normalized shorthand decimals (`"100."`, `".5"`) on submit; switched current-month Spending Insights to like-for-like month-to-date comparison; protected majority merchant rules and restored exact prior rule/`lastCategory` on Undo; upgraded Search to multi-term AND matching with range hint; added overdue count & confirmed `Skip All` for recurring presets; capped Edit date picker at today for normal records while preserving imported tomorrow dates.
- **Accessibility, Contrast & Cleanup**: Derived `--accent-contrast` / `--accent-dark-contrast` from relative luminance; darkened Crisp Sky (`#0369A1`) and Warm Sand (`#B45309`) for WCAG AA; added dark-mode `--on-danger`, `--danger-text`, and dark-alpha `--toast-error-action-*` tokens (preserving Undo legibility); synced dark `theme-color` to `--surface`; added focus trap, inert background, and focus restore for all 6 Add Expense bottom sheets; fixed IME/Cancel `Enter` handling; expanded `.amount-hero__clear` and `.amount-eval-btn` hit areas to 48px without clipping; bumped sheet/header buttons to 48px; stripped `action`/`view` in `navigate()`; added sandboxed-frame blocking; removed 21 dead CSS classes; added `Store.getExpenseSnapshot()` and debounced suggestions.
- Updated user-facing release label to `v13.5`; Service Worker cache revision advanced to `expense-tracker-v48`.

**v13.4 — Column-Sorted All Categories & Consolidated Home Menu**
- **All Categories Bottom Sheet (`Add Expense → More…`)**: Sorted categories alphabetically by display label top-to-bottom in the left column, then top-to-bottom in the right column (`.sheet-cat-col`), keeping stored names untouched in `data-category`. Left-aligned text on all category buttons in the sheet.
- **Consolidated Home Menu**: Moved **Quick Favorites** out of the Home screen into the renamed **Categories, Merchants & Favorites** menu (`categoriesMenu`).
- Updated user-facing release label to `v13.4`; Service Worker cache revision advanced to `expense-tracker-v46`.

**v13.3 — Fix Add Expense Amount Layout Shift**
- Fixed a 10px vertical shift on the **Add Expense** amount display when entering or clearing an amount: locked `.amount-hero__top` to a fixed `36px` height with single-line ellipsis truncation for `.amount-preview`, and pinned `.amount-hero__clear` (`36px`) and `.amount-eval-btn` (`32px`) heights so the `×` clear button never pushes the amount down or pulls it back up.
- Updated user-facing release label to `v13.3`; Service Worker cache revision advanced to `expense-tracker-v45`.

**v13.2 — Themes (10 Bright/Dark Presets) & Add Expense Polish**
- **Themes Screen & 10 Preset Themes**: Renamed **Change color** to **Themes**, keeping **Theme Accent Color** at the top and adding **10 preset themes** below — **5 Bright** (`Classic Paper`, `Crisp Sky`, `Matcha Mint`, `Warm Sand`, `Rose Quartz`) and **5 Dark** (`Midnight Slate`, `Pure Obsidian`, `Forest Night`, `Nordic Dusk`, `Warm Espresso`). Stored lazily under `expenseApp_theme_v1` with Backup **v4** export/import validation, full dark-mode semantic tokens, CSP-safe preview swatches (no inline styles), live preview, and Cancel rollback.
- **Left-Aligned Category Chips**: Left-aligned text on frequent category tiles on **Add Expense** with single-line ellipsis truncation.
- **Keypad Press Feedback**: Added tactile calculator/dialer press feedback (`.numpad__key--pressed` color shift, subtle scale-down, and inset shadow) on numeric keypad taps and holds.
- Updated user-facing release label to `v13.2`; Service Worker cache revision advanced to `expense-tracker-v44`.

**v13.1 — Single-Screen Add Expense UX/UI Redesign**
- **Fixed `100dvh` Zero-Scroll Add Expense Layout**: Rebuilt **Add Expense** as a single-screen flex column keeping the amount, categories, keypad, and Save bar visible simultaneously without page scrolling. Added a borderless 2-line hero amount display (muted expression line above live tabular-nums result, `inputmode="none"` backing input, truncation preserved e.g. `140/3` → `46.66`, long-press `⌫` clears all) and a docked 4×4 soft-styled keypad with a 1/3 `+ Another` and 2/3 solid-blue `Save Expense` bar.
- **Compact Header Swap on Add Expense**: Moved **Slip**, **⚡** (Quick Type), and **⋯** (Options: Search, Home, Manage favorites, `+ Add favorite`) into the Add Expense header while keeping the standard header on all other screens.
- **Meta Row, Favorites Strip & 4×2 Category Grid**: Combined Date and Merchant/Note into one compact row (`[Today ▾]` + `[+ Merchant / Note]`), switched Favorites to a horizontal name-only pill strip (hidden when empty), and replaced stacked chips + `<select>` with a 4×2 text-only category grid (7 frequent + `More…` sheet). Leading `.` is stripped for display only (stored category names stay intact), selected non-top-7 categories appear highlighted on `More…`, and `prefs.lastCategory` remains pre-selected on open.
- **Live Save Guard & CSP-Safe Bottom Sheets**: Disabled `Save Expense` and `+ Another` whenever the amount is empty, incomplete (e.g. `200+`), division by zero, non-positive, or category is empty/unselectable (including immediately after `+ Another` resets the form). Moved Date, Merchant/Note, All Categories, Quick Type, Bank Slip preview/OCR, and Options into 6 CSP-safe bottom sheets using `visualViewport` to update `--sheet-kb-offset` for iOS keyboards.
- Updated user-facing release label to `v13.1`; Service Worker cache revision advanced to `expense-tracker-v43`.

**v13.0 — Fast Entry, Local Intelligence, Insights & On-Device Thai Bank Slip OCR**
- **Add Expense Redesign & In-App Calculator Keypad**: Elevated primary `+ Add Expense` CTA on Home, single-screen THB amount hero (`inputmode="none"`), custom 4×4 numeric + operator keypad (`+ − × ÷ =`) with exact `BigInt` rational math and truncation (no rounding up/down) for expression results exceeding 2 decimals, `Today`/`Yesterday` quick date pills, quick category chips synced with `<select>`, and collapsible `More details` (Merchant + Note).
- **Quick Expense Favorites & Backup v4**: Saved reusable favorites with ordering, history-based suggestions, atomic rename/delete cascades, and Backup schema **v4** (backward-compatible with v1/v2/v3).
- **Time-of-Day Frequent Categories**: Ranks up to 6 quick category chips using a 90-day window weighted by local time-of-day buckets with recency tie-breaks and alphabetical fallback.
- **Save Flow, Undo & Start-on-Add**: Added `Save & Another`, remembered `lastCategory`/`lastMerchant`, monotonic-versioned Undo toast (`7s`), and optional `Open app on Add Expense` toggle on Home.
- **Local Rule-Based Category Suggestions**: Added `js/rules.js` (`CategoryRules`) with deterministic precedence (learned rule → merchant history → favorite → similar notes → Thai/English keywords), non-overwriting suggestion banner (`Use` / `×`), and `Learned Category Rules` management screen.
- **Natural-Language Quick Entry**: Added `js/nlp.js` (`ExpenseParser`) for collapsible Thai/English quick entry (`today`/`วันนี้`, `yesterday`/`เมื่อวาน`, `เมื่อวานซืน`, ISO dates, digit-containing labels like `7-11`/`3BB`, currency disambiguation).
- **Recurring Expense Presets**: Added weekly/monthly/yearly presets with month-end and leap-day clamping, `Due Now`/`Upcoming`/`Paused` management, Home due banner, duplicate-period guard, and explicit-Save prefilled recording.
- **Spending Insights & Calendar View**: Added MoM Spending Insights (native CSP-safe `<progress>` bars, notable changes, top 5 largest expenses, drill-down links) and a 7-column Calendar View at the top of Summary above `Display Today`.
- **On-Device Thai Bank Slip OCR**: Added `js/slip-ocr.js` (`SlipOCR`) and lazy-loaded self-hosted `vendor/tesseract/` (`tesseract.js` v5 + `tessdata_fast` `tha`/`eng`, Apache 2.0, outside `CORE_SHELL`). Extracts Date (Thai Buddhist Era 2/4-digit → CE `YYYY-MM-DD`) and THB Amount locally (no uploads, no QR, no auto-save), prefills `#expDate`/`#expAmount` for review, shows progress/Cancel controls, and hides the privacy hint until import completes.
- Updated user-facing release label to `v13.0`; Service Worker cache revision advanced to `expense-tracker-v42`.

**v11.7 — Free Accent Color Selection & Summary 2/3 Month Presets**
- Removed the 4.5:1 white-text contrast restriction from `Store.setAccentColor`, v3 backup imports, `applyAccentColor`, `Change color`, and `Backup & Restore` so users can choose any valid `#RRGGBB` accent color freely (default remains `#0866CB`).
- Removed the unused `.form-warning` style and contrast helper exports.
- Added **Display Previous 2 Months** and **Display Previous 3 Months** buttons directly above **Display Period…** in the Summary menu (calendar months including the current month, using the same tomorrow-clamped-to-month-end ceiling as **Display Current Month**).
- Updated user-facing release label to `v11.7`; Service Worker cache revision advanced to `expense-tracker-v28`.

**v11.6 — Remediation Audit Hardening, Reconciliation & Test Expansion**
- Made `commitTransaction` strictly two-phase (prepare/validate/serialize all updates before writing) and enforced `MAX_LABELS` across all mutators, derived backup merchants, and legacy v1/v2 orphan migrations (`F-01`, `F-06`, `N-07`).
- Replaced plain-object summary aggregations with `Map` so names like `constructor`, `__proto__`, and `toString` reconcile accurately (`F-02`).
- Enforced 4.5:1 white-text accent contrast in `Store.setAccentColor` and v3 backup imports while keeping legacy stored accents (e.g. `#0B81FE`) loadable with a `#0866CB` fallback and non-blocking warning (`F-03`).
- Optimized `importBackup` lookups to O(n), enforced single-use v3 `removedExpenseIds`, and made reserved-category checks case-insensitive with safe startup migration (`F-04`, `N-05`).
- Unified the 5 MB backup limit using UTF-8 byte length across UI and Store, standardized `{ ok: false, code, error }` across all Store failures, added `deleted: boolean` to `deleteExpense`, and fixed year `0000`–`0099` date validation/formatting (`F-07`, `F-14`, `F-15`, `F-22`).
- Added synchronous per-form double-submit guards and session-scoped router history tracking so duplicated/restored tabs never navigate out of the app (`N-01`, `N-02`), plus route-parameter sanitization (`F-16`).
- Aligned `currentMonth` Summary/CSV (month-end clamped) and `Choose Period` with `tomorrowISO()` to reconcile with Home and View / Edit Expenses (`F-17`, `N-03`).
- Fixed header Search defaults/duplicate stacking/future-month inversion, made read batching lazy, snapshotted & paginated live Search (200 items per page), and debounced search history sync with navigation/blur flushing (`F-08`, `N-04`, `N-06`).
- Switched `"Save to CSV → Both"` to a dedicated two-button download screen for reliable mobile Safari saves (`N-09`).
- Hardened `forceUpdate` with online check, confirmation dialog, button disable, and server reachability probe; expanded the `.home-version` transparent tap target to 48×48px (`F-10`, `F-13`).
- Hardened Service Worker install into strict `CORE_SHELL` and best-effort `OPTIONAL_SHELL`, added waiting-worker detection and online gating in `sw-register.js`, and added dedicated safe-zone maskable icons + manifest `id` (`F-12`, `F-21`, `N-08`).
- Improved accessibility & CSP: keyboard-accessible Backup Restore button, `role="alert"` + focus on form/prompt errors, toggle `:focus-visible` ring, modal `inert`/`aria-labelledby`/`type="button"`, full `prefers-reduced-motion` support, ordered Change Color validation with live preview warning, pre-confirm rename validation, non-`[Removed]` orphan edit recovery, `.btn--outline`, scoped disabled-active CSS, and `base-uri`/`object-src`/`form-action` CSP directives (`F-05`, `F-09`, `F-11`, `F-18`, `F-19`, `F-20`, `F-23`, `N-10`, `N-11`, `N-12`).
- Added zero-dependency `test/test-router.js` and `test/test-sw.js` suites alongside expanded `test/test-store.js` (234 total passing assertions) (`N-13`).
- Updated user-facing release label to `v11.6`; Service Worker cache revision advanced to `expense-tracker-v27`.

**v11.5 — Security, Accessibility & Reliability Hardening**
- Escaped expense IDs in rendered attributes and restricted imported/new IDs to a safe character set.
- Prevented cross-tab storage updates from wiping unsaved forms or open modals; added a non-blocking notice instead.
- Fixed scroll reset, navigation focus, screen-reader status noise, disabled-button styling, and the default accent contrast.
- Aligned date ceilings for imported tomorrow records, added backup size limits, merchant-length validation, and orphan-category edit recovery.
- Made Service Worker precaching per-asset tolerant, added cache-error fallbacks, and removed forced worker takeover.
- Updated the user-facing app release label to `v11.5`; Service Worker cache revision advanced to `v26` for the updated app-shell assets.

**v11.4 — Mobile Summary & Expense List UI**
- Added a theme-accent Grand Total bar above the Summary table while retaining the bottom Grand Total. The Summary table and its header now use a white background.
- Tightened Summary Category and Merchant link rows to 40px and 36px, respectively, while keeping Merchant names at 15px.
- Kept the View / Edit Expenses header on one line on narrow Smartphone screens and expanded its month picker to the full available width.
- Updated the user-facing app release label to `v11.4`; Service Worker cache revision advanced to `v25` for the updated app-shell assets.

**v11.3 — Summary Merchant Font Cascade Fix**
- Fixed CSS specificity so Summary Merchant names and their links render at 15px, overriding the 13px Merchant-row baseline. Supporting text remains 13px.
- Updated the user-facing app release label to `v11.3`; Service Worker cache revision advanced to `v24` so clients receive the corrected stylesheet.

**v11.2 — Summary Merchant Readability**
- Attempted to increase Summary Merchant names from 15px to 17px. A CSS specificity conflict caused the nested links to inherit the 13px Merchant-row size; corrected in v11.3.
- Updated the user-facing app release label to `v11.2`; Service Worker cache revision advanced to `v23`.

**v11.1 — Home Version Badge Spacing**
- Reduced the Home screen version badge vertical footprint and removed its bottom margin for a tighter layout. The badge remains right-aligned and retains its Force Update action.
- Updated the user-facing app release label to `v11.1`; the Service Worker cache revision remains independently `v22`.

**v11 — Data Integrity, Recovery, PWA Reliability & Accessibility**
- **Validated local data and controlled recovery**: Added per-key schema checks for categories, merchants, preferences and expense records. Invalid JSON or unsupported shapes no longer silently fall back to defaults; the app presents a recovery screen, exports raw values and requires an explicit reset of invalid entries.
- **Atomic backup restore**: Restore stages and validates all values, snapshots original raw storage values and rolls back partial writes, including accent color. Incomplete rollback is reported as a distinct recovery state.
- **Backward-compatible backup migration**: New exports use backup schema v3 with a virtual-orphan policy marker and `removedExpenseIds` list. Version 1 and 2 backups remain accepted; legacy orphan categories and `[Removed]` expenses are preserved without persisting `[Removed]` in the active category list.
- **Strict THB precision**: Expense entry, update and backup import require finite positive values with no more than two decimal places; invalid inputs are rejected rather than silently rounded.
- **Storage error handling and multi-tab updates**: Centralized guarded localStorage access, differentiated quota/access/serialization errors, only update memory cache after successful writes, and refresh on all app-owned storage events even before a key has been cached.
- **Safer CSV export**: Formula-prefix detection now handles leading whitespace/control characters in addition to direct formula prefixes.
- **PWA cache reliability**: Service Worker uses exact URL matching, tracks revalidation and cache writes with the fetch event lifetime, and deletes only Expense Tracker caches. Force Update is scoped to this app's registration/cache namespace.
- **Navigation and accessibility**: Added Browser Back/Forward synchronization, native buttons for actionable rows and summary links, modal accessible names/focus restoration, 48px minimum touch targets and English document language metadata.
- **Release convention**: User-facing app release label and Service Worker cache revision are independent; increment the cache revision when app-shell assets or Service Worker behavior changes.
- **Automated validation**: Expanded the zero-dependency Store suite to 97 assertions covering amount validation, legacy/v3 backup behavior, restore and migration fault injection, storage recovery, CSV formula protection, cross-tab changes and preference-write failures. Browser/iOS device testing remains a separate manual validation requirement.

**v10.0 — Comprehensive Technical Audit, Security Hardening & Zero-Dep Test Suite**
- **Storage Purity & Virtual Category Isolation**: Fixed `renameCategory` and `deleteCategory` to read raw stored categories instead of `getCategories()`, preventing the dynamic `[Removed]` category from ever being saved into permanent `localStorage` categories.
- **CSV Formula Injection (DDE) Protection**: Escaped formula trigger characters (`=`, `+`, `-`, `@`, `\t`, `\r`) with a leading single quote (`'`) in CSV export to protect spreadsheet applications (Excel, Google Sheets) from formula injection.
- **Backup Restore Deduplication & Sanitization**: Added case-insensitive category deduplication and filtered `[Removed]` / empty strings during JSON backup import.
- **Multi-Tab Sync on Clear**: Handled null-key storage events so `localStorage.clear()` in one tab correctly purges the in-memory cache and refreshes the UI across all open tabs.
- **Decimal Search Matching**: Updated `searchExpenses()` to match formatted 2-decimal numbers (e.g. searching `100.00` matches an expense of `100`).
- **Update Category Validation Guard**: Added validation to `updateExpense` to block re-saving expenses under the `[Removed]` reserved category.
- **Mobile Viewport Accessibility**: Removed `maximum-scale=1` from viewport meta tag to enable pinch-to-zoom for low-vision users (WCAG 2.1 SC 1.4.4) while keeping `viewport-fit=cover`.
- **Zero-Dependency Automated Test Suite**: Added a standalone Node.js test harness for Store smoke tests. The suite's coverage was expanded and documented more precisely in v11.
- Home screen version tag bumped to **v10.0**; service worker cache bumped to `v21`.

**v9.9 — Dynamic [Removed] Category Visibility**
- **Dynamic [Removed] Inclusion**: Updated `Store.getCategories()` to check if any existing expenses reference `[Removed]`. If so, `[Removed]` is appended dynamically to the category list, making it immediately visible in both `Rename Category` (allowing users to rename it) and `Delete Category` (rendered as a greyed-out disabled item). Once all orphaned expenses are renamed, `[Removed]` automatically disappears from the category list.
- Home screen version tag bumped to **v9.9**; service worker cache bumped to `v20`.

**v9.8 — Full English Translation for Error Messages**
- **English System Messages**: Translated all remaining internal Thai error messages and validation alerts across `js/store.js` into clear, professional English messages.
- Home screen version tag bumped to **v9.8**; service worker cache bumped to `v18` -> `v19`.

**v9.7 — Category Rename/Delete [Removed] Handling & Past Merchant Cleanup**
- **Rename `[Removed]` Category**: Enabled renaming of the `[Removed]` category in the category rename menu so users can customize default fallback category names across all past expenses.
- **Disabled `[Removed]` Category in Delete Menu**: Rendered `[Removed]` category as a visible but greyed-out, disabled item in the Delete Category screen to prevent system fallback category deletion.
- **Past Expenses Merchant Cleanup**: Deleting a merchant now removes the merchant text from all past expenses and displays an updated confirmation prompt.
- Home screen version tag bumped to **v9.7**; service worker cache bumped to `v18`.

**v9.6 — Dedicated Inline '+' Button for Instant iOS Keypad Focus**
- **iOS Keypad Focus Fix**: Replaced the `<select>` drop-down `+ Add Merchant...` option with an explicit, dedicated `+` button directly next to the merchant dropdown field. Tapping the `+` button is a clean, direct user gesture (bypassing native iOS select picker focus steals completely) that opens the modal and focuses `#modalInput` synchronously, bringing up the iPhone virtual keyboard automatically every single time.
- Home screen version tag bumped to **v9.6**; service worker cache bumped to `v17`.

**v9.5 — Proxy Input iOS Keypad Activation**
- **Proxy Input Synchronous Focus**: Added off-screen proxy `<input>` focus synchronously inside the `<select>` user gesture `change` event handler, preserving the iOS Safari user-gesture chain and seamlessly transferring focus to `#modalInput` so the iPhone virtual keyboard appears reliably.
- Home screen version tag bumped to **v9.5**; service worker cache bumped to `v16`.

**v9.4 — iOS Keypad Auto-Focus on Add Merchant**
- **iOS Keypad Focus Fix**: Explicitly blur `<select>` element upon choosing `+ Add Merchant...` and increase modal input focus delay to 250ms (plus `autofocus` attribute) to allow iOS native picker dismissal transition to finish without cancelling virtual keyboard activation.
- Home screen version tag bumped to **v9.4**; service worker cache bumped to `v15`.

**v9.3 — Technical audit remediation, data safety & security hardening**
- **Data Integrity & Rollback**: Added transaction rollback for multi-key storage updates (`renameCategory`, `deleteCategory`, `renameMerchant`) so partial storage quota failures never leave orphaned references. Standardized `importBackup` to perform point-in-time full merchant state replacement.
- **Validation & Input Limits**: Added strict calendar date validation (`isValidCalendarDate`) preventing non-existent calendar dates (e.g. `2026-02-31`). Enforced payload boundary limits on backup JSON import (max 50k expenses, 500 categories/merchants, string length checks).
- **Excel Thai CSV Encoding**: Added UTF-8 Byte Order Mark (`\uFEFF`) to CSV exports ensuring Thai text renders correctly when opened in Microsoft Excel on Windows.
- **Accessibility & Router Hardening**: Escaped modal option buttons with `escapeHtml()`, added Tab focus trap inside modal dialogs, added route fallback guard in main render loop to prevent blank screen crashes on invalid views, and enabled `{ ignoreSearch: true }` in Service Worker offline fetch handling.
- Home screen version tag bumped to **v9.3**; service worker cache bumped to `v14`.

**v9.2 — Merchant select dropdown, inline Add Merchant prompt & Date field alignment**
- **Merchant Dropdown & Inline Add Prompt**: Converted `Merchant (optional)` text/datalist field in Add & Edit Expense forms into a `<select>` dropdown with `-- Optional --` default. Added a `+ Add Merchant…` option that pops up an interactive modal prompt for creating new merchants on-the-fly.
- **Date Field Layout Fix**: Fixed `input[type="date"]` appearance and layout sizing (`-webkit-appearance: none`, `min-height: 46px`, `box-sizing: border-box`, `max-width: 100%`) so Date field width perfectly aligns with all other form controls across iOS Safari and desktop browsers.
- Home screen version tag bumped to **v9.2**; service worker cache bumped to `v13`.

**v9.1 — Search text auto-focus & Interactive Version Badge force update**
- **Search Text Auto-Focus**: Opening the `Search Expenses` screen automatically focuses and selects the `Search Text` field so the keypad appears automatically on iOS devices.
- **Software Force Update & Interactive Version Badge**: Updated top right homepage badge to `v9.1`. Added automatic service worker update checks on launch (`reg.update()`). Tapping the `v9.1` version badge unregisters service workers, clears cache storage, and reloads to guarantee instantaneous client updates.
- Home screen version tag bumped to **v9.1**; service worker cache bumped to `v12`.

**v9 — Today's expense totals, default amount focus & Display Today summary**
- **Today's Expense Summaries**: Added Today's expense total calculation to the homepage summary card (positioned directly under the monthly total) and to the top area of the View / Edit Expenses screen (under the month picker).
- **Default Focus on Add Expense**: Opening the Add Expense screen automatically focuses and selects the `Expense (THB)` field so the numeric keypad appears automatically on iOS devices.
- **Display Today Summary Menu**: Added a new **Display Today** menu option as the top entry in the Summary menu, showing category and merchant breakdown for today's expenses.
- Home screen version tag bumped to **V9**; service worker cache bumped to `v11`.

**v8 — Summary drill-down, today's expense highlight, date+time sort, custom accent color & security hardening**
- **Summary Drill-Down**: Tapping any category or merchant in Summary results navigates directly to filtered expense list for that period. Subtotal card positioned above list (right-aligned, hidden when empty).
- **View / Edit Expenses Enhancements**: Today's expenses highlighted with pale accent background. Expenses sorted by date + time (`createdAt`/`updatedAt` tiebreaker, latest first). Note fields show up to 2 lines.
- **Change Color Menu**: New **Change color** menu above Backup & Restore allows customizing theme accent color via live color picker + hex code input. Auto-syncs theme across app & backups. Reverts unsaved preview on navigation exit.
- **Homepage Summary Card Link**: Tapping summary card on homepage navigates directly to View / Edit Expenses for current month.
- **Security & Data Layer Hardening**: Removed `'unsafe-inline'` script CSP by extracting SW registration to `js/sw-register.js`. Deep-cloned store cache to prevent mutation before disk write. Fixed case-only category renames, `[Removed]` category filtering in dropdowns, timezone grace in backup import, merchant case deduplication, and toast timer leaks.
- Home screen version tag bumped to **V8**; service worker cache bumped to `v10`.

**v7 — Theme sync, edit expense cancel button & header shortcuts**
- Updated theme accent color and primary buttons to `#0B81FE` with white font color to match homepage summary card.
- Added `Cancel` button between `Delete` and `Save` on expense edit screen.
- Added Home icon (🏠) next to Search icon (🔍) in header. Home icon is hidden on homepage and visible on all sub-pages; tapping Home resets navigation to homepage.
- Fixed all security, bug, data integrity, and accessibility issues from audit report (crypto.randomUUID IDs, localStorage quota error handling, CSP headers, stale-while-revalidate SW, backup import validation, focus trap, maxlength input limits, cross-tab sync).
- Home screen version tag bumped to **V7**; service worker cache bumped to `v9`.

**v6 — Search expenses & home menu simplification**
- Added Search Expenses feature (🔍 button in header and View / Edit Expenses screen).
- Search allows filtering by month range (From / To month pickers) and searching text across 4 fields: category, merchant, note, and amount.
- Tapping search result navigates directly to expense edit screen.
- Simplified home screen menu: merged *Add Today's Expense* and *Add Expense (Other Day)* into a single **Add Expense** item. Date field defaults to today and remains fully editable via date picker.
- Home screen version tag bumped to **V6**; service worker cache bumped to `v8`.

**v5 — Summary display formatting, toggle & theme update**
- Renamed *Category Summary* menu to **Summary**.
- Updated Summary result view: merchant names are indented by 3 space characters, and 3 space characters follow each merchant's total number.
- Added a toggle switch at the top of Summary views to show or hide merchant lines.
- Updated top homepage summary card background color to `#00FFF2` with dark font.
- Home screen version tag bumped to **V5**; service worker cache bumped to `v7`.

**v4 — Merchant breakdown in Category Summary**
- The Category Summary **Display** screen now nests a merchant breakdown
  under each category: the category's total on its own row, then one
  indented row per merchant showing that merchant's share of the category.
  Expenses with a blank merchant are grouped under **(No merchant)**.
- The **Category Summary CSV** export gained a `Merchant` column with the
  same nesting: a totals row per category (`Merchant` blank), followed by
  one row per merchant (`Category` blank, so it reads as a group when
  opened in a spreadsheet). The Detailed Expense List CSV already had a
  Merchant column and is unchanged.
- Added `Store.summarizeByCategoryAndMerchant`, which reuses
  `summarizeByCategory` for the category totals and layers a merchant
  breakdown on top, so Display and CSV can never drift out of sync with
  each other.
- Home screen version tag bumped to **V4**; service worker cache bumped to
  `v6`.

**v3 — Merchant management & menu reorg**
- *Edit Category* renamed to **Edit Category / Merchant**, and moved on the
  home screen to sit directly above **Backup & Restore** (was previously
  third, above *View / Edit Expenses*).
- Under that menu, category management is unchanged (**Add / Rename / Delete
  Category**), and a new **Merchant** section sits alongside it with the same
  three actions — **Add / Rename / Delete Merchant**. Renaming a merchant
  cascades to past expenses; deleting one only affects the suggestion list
  (see *Categories & merchants* above for why that's different from category
  deletion).
- Added `Store.addMerchant`, `Store.renameMerchant`, and
  `Store.deleteMerchant` to `store.js`, mirroring the existing category
  functions.
- Home screen now shows a small **V3** version tag, right-aligned above the
  month total.
- Re-checked the default category list and seed merchants against a fresh
  iPhone export (2026-07-22) — already in sync, no changes needed.
- Service worker cache bumped to `v5` so installed home-screen apps pick up
  this update.

**v2 — Merchant field & menu cleanup**
- Added a free-text **Merchant** field to the add/edit expense form, with
  `<datalist>` autocomplete sourced from previously-used merchants
  (`expenseApp_merchants_v1` in local storage). Not tied to the category
  list — anything typed is remembered.
- *Category Summary* menu flattened: **Just Display → Current Month /
  Choose Period** is now two direct items, **Display Current Month** and
  **Display Period…**, sitting alongside **Save to CSV** (one tap saved).
- Itemized CSV export now includes a Merchant column.
- JSON backup format bumped to `version: 2`: adds a top-level `merchants`
  array and a `merchant` field on every expense. Restoring rebuilds the
  merchant suggestion list from both the backup's `merchants` array and
  whatever merchants actually appear on its expenses.
- Default categories and seed merchants updated to match real-world usage
  (Shopee/Lazada-suffixed categories like `Skincare-Shopee` were merged back
  into their base category, e.g. `Skincare`, with `Shopee` moved to the new
  merchant field).

## Known limitations

- Single user, single device unless you manually move the JSON backup.
- No push notifications, no background sync (not needed for this use case,
  and Apple restricts both heavily for PWAs anyway).
- UI is plain/functional by design (per your choice of "simple web form"
  over an iOS-style mimicked interface).
- Deleting a merchant removes it from the suggestion list and clears the
  merchant text from past expenses (updated in v9.7).
