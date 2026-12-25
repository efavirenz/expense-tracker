/* ============================================================
   slip-ocr.js — local bank slip image validation, downscaling,
   preview preparation, resource cleanup, local tesseract.js OCR,
   and deterministic Thai/English bank slip parsing (IIFE, zero CDN).
   ============================================================ */

const SlipOCR = (function () {
  const MAX_FILE_BYTES = 15 * 1024 * 1024;
  const MAX_CANVAS_WIDTH = 1200;
  const MAX_CANVAS_HEIGHT = 2400;
  const MAX_CANVAS_PIXELS = 1200 * 2400;
  const MAX_AMOUNT = 999999999.99;

  const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';

  const ALLOWED_MIME_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'image/gif',
    'image/bmp'
  ]);
  const ALLOWED_EXT_RE = /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i;

  const ASSET_PATHS = {
    script: './vendor/tesseract/tesseract.min.js',
    worker: './vendor/tesseract/worker.min.js',
    coreDir: './vendor/tesseract',
    langDir: './vendor/tesseract/lang-data'
  };

  // Ordered: full names first, then multi-char prefix abbreviations (มี/เม/มิ) before ม.
  const THAI_MONTH_ENTRIES = [
    ['มกราคม', 1],
    ['กุมภาพันธ์', 2],
    ['มีนาคม', 3],
    ['เมษายน', 4],
    ['พฤษภาคม', 5],
    ['มิถุนายน', 6],
    ['กรกฎาคม', 7],
    ['สิงหาคม', 8],
    ['กันยายน', 9],
    ['ตุลาคม', 10],
    ['พฤศจิกายน', 11],
    ['ธันวาคม', 12],
    ['มี\\.\\s*ค\\.?|มี\\s*ค\\.?', 3],
    ['เม\\.\\s*ย\\.?|เม\\s*ย\\.?', 4],
    ['มิ\\.\\s*ย\\.?|มิ\\s*ย\\.?', 6],
    ['ม\\.\\s*ค\\.?|ม\\s*ค\\.?', 1],
    ['ก\\.\\s*พ\\.?|ก\\s*พ\\.?', 2],
    ['พ\\.\\s*ค\\.?|พ\\s*ค\\.?', 5],
    ['ก\\.\\s*ค\\.?|ก\\s*ค\\.?', 7],
    ['ส\\.\\s*ค\\.?|ส\\s*ค\\.?', 8],
    ['ก\\.\\s*ย\\.?|ก\\s*ย\\.?', 9],
    ['ต\\.\\s*ค\\.?|ต\\s*ค\\.?', 10],
    ['พ\\.\\s*ย\\.?|พ\\s*ย\\.?', 11],
    ['ธ\\.\\s*ค\\.?|ธ\\s*ค\\.?', 12]
  ];

  const ENG_MONTH_ENTRIES = [
    ['january', 1],
    ['february', 2],
    ['march', 3],
    ['april', 4],
    ['may', 5],
    ['june', 6],
    ['july', 7],
    ['august', 8],
    ['september', 9],
    ['october', 10],
    ['november', 11],
    ['december', 12],
    ['jan', 1],
    ['feb', 2],
    ['mar', 3],
    ['apr', 4],
    ['jun', 6],
    ['jul', 7],
    ['aug', 8],
    ['sep', 9],
    ['sept', 9],
    ['oct', 10],
    ['nov', 11],
    ['dec', 12]
  ];

  const THAI_MONTH_MAP = THAI_MONTH_ENTRIES.map(([pattern, month]) => ({
    re: new RegExp(`^(?:${pattern})$`),
    month
  }));

  const ENG_MONTH_MAP = new Map(ENG_MONTH_ENTRIES);

  const THAI_DATE_RE = new RegExp(
    `(?:^|[^:\\d])(\\d{1,2})\\s*(${THAI_MONTH_ENTRIES.map(([p]) => p).join('|')})\\s*(\\d{2,4})(?=$|[^:\\d])`,
    'g'
  );

  const ENG_DATE_RE = new RegExp(
    `(?:^|[^:\\d])(\\d{1,2})\\s+(${ENG_MONTH_ENTRIES.map(([p]) => p).join('|')})\\.?\\s*,?\\s*(\\d{2,4})(?=$|[^:\\d])`,
    'gi'
  );

  const ISO_DATE_RE = /(?:^|[^:\d])(\d{4})-(\d{2})-(\d{2})(?=$|[^:\d])/g;

  const FEE_LINE_RE = /ค่าธรรมเนียม|ธรรมเนียม|\bfee\b/i;
  const AMOUNT_LABEL_RE = /จำนวนเงิน|จำนวน|\bamount\b|\btotal\b/i;
  const UNRELATED_LABEL_RE = /ค่าธรรมเนียม|ธรรมเนียม|\bfee\b|เลขที่|รหัส|อ้างอิง|\bref\b|วันที่|เวลา|หมายเหตุ|\bnote\b|\bmemo\b|จากบัญชี|ไปยังบัญชี|ถึง\s/i;
  const AMOUNT_TOKEN_RE = /(?:^|[^\d.,])(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})(?=$|[^\d.])/g;
  const CURRENCY_AMOUNT_AFTER_RE = /(?:^|[^\d.,])(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})\s*(?:บาท|บ\.|thb)\b/gi;
  const CURRENCY_AMOUNT_THAI_AFTER_RE = /(?:^|[^\d.,])(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})\s*(?:บาท|บ\.)/g;
  const CURRENCY_AMOUNT_BEFORE_RE = /(?:฿|thb)\s*(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})(?=$|[^\d.])/gi;

  let tesseractLoadPromise = null;
  let activeWorker = null;

  function validateImageFile(file) {
    if (!file || typeof file !== 'object') {
      return { ok: false, code: 'NO_FILE', error: 'No image file selected.' };
    }
    const mime = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
    const name = typeof file.name === 'string' ? file.name.trim() : '';
    const typeOk = mime
      ? ALLOWED_MIME_TYPES.has(mime)
      : ALLOWED_EXT_RE.test(name);
    if (!typeOk) {
      return {
        ok: false,
        code: 'UNSUPPORTED_TYPE',
        error: 'Unsupported file type. Please choose a JPG, PNG, or WEBP image.'
      };
    }
    if (typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size <= 0) {
      return { ok: false, code: 'EMPTY_FILE', error: 'The selected image file is empty.' };
    }
    if (file.size > MAX_FILE_BYTES) {
      return {
        ok: false,
        code: 'FILE_TOO_LARGE',
        error: 'Image file is too large (maximum 15 MB).'
      };
    }
    return { ok: true, file };
  }

  function computeScaledDimensions(width, height, maxW, maxH) {
    const wLimit = Number.isFinite(maxW) && maxW > 0 ? maxW : MAX_CANVAS_WIDTH;
    const hLimit = Number.isFinite(maxH) && maxH > 0 ? maxH : MAX_CANVAS_HEIGHT;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return null;
    }
    let scale = Math.min(1, wLimit / width, hLimit / height);
    const area = (width * scale) * (height * scale);
    if (area > MAX_CANVAS_PIXELS) {
      scale *= Math.sqrt(MAX_CANVAS_PIXELS / area);
    }
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale))
    };
  }

  function safeRevokeObjectURL(url) {
    if (!url || typeof url !== 'string' || !url.startsWith('blob:')) return;
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(url); } catch (error) { /* ignore */ }
    }
  }

  function canvasToPreviewUrl(canvas) {
    return new Promise((resolve) => {
      if (typeof canvas.toBlob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          canvas.toBlob((blob) => {
            if (blob) {
              try {
                resolve(URL.createObjectURL(blob));
                return;
              } catch (error) { /* fall through to data URL */ }
            }
            try {
              resolve(canvas.toDataURL('image/jpeg', 0.85));
            } catch (error) {
              resolve('');
            }
          }, 'image/jpeg', 0.85);
          return;
        } catch (error) { /* fall through */ }
      }
      try {
        resolve(typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/jpeg', 0.85) : '');
      } catch (error) {
        resolve('');
      }
    });
  }

  function buildOcrCanvas(sourceCanvas, width, height) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    const ocrCanvas = document.createElement('canvas');
    ocrCanvas.width = width;
    ocrCanvas.height = height;
    const ctx = ocrCanvas.getContext && ocrCanvas.getContext('2d');
    if (!ctx) {
      ocrCanvas.width = 0;
      ocrCanvas.height = 0;
      return null;
    }
    ctx.drawImage(sourceCanvas, 0, 0, width, height);
    // Grayscale + mild contrast stretch to help suppress decorative bank slip backgrounds (e.g. K+).
    try {
      const imgData = ctx.getImageData(0, 0, width, height);
      const data = imgData.data;
      const contrast = 1.25;
      for (let i = 0; i < data.length; i += 4) {
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        const boosted = Math.max(0, Math.min(255, Math.round((lum - 128) * contrast + 128)));
        data[i] = boosted;
        data[i + 1] = boosted;
        data[i + 2] = boosted;
      }
      ctx.putImageData(imgData, 0, 0);
    } catch (error) {
      // Keep drawn canvas if pixel manipulation is unavailable.
    }
    return ocrCanvas;
  }

  function preprocessImageForPreview(file) {
    const check = validateImageFile(file);
    if (!check.ok) return Promise.resolve(check);
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Image !== 'function') {
      return Promise.resolve({
        ok: false,
        code: 'UNSUPPORTED_BROWSER',
        error: 'Image preview is not supported in this browser.'
      });
    }

    let sourceUrl = '';
    try {
      sourceUrl = URL.createObjectURL(file);
    } catch (error) {
      return Promise.resolve({
        ok: false,
        code: 'IMAGE_DECODE_ERROR',
        error: 'Unable to open the selected image file.'
      });
    }

    return new Promise((resolve) => {
      const img = new Image();
      img.onerror = () => {
        safeRevokeObjectURL(sourceUrl);
        resolve({
          ok: false,
          code: 'IMAGE_DECODE_ERROR',
          error: 'Unable to load this image. The file may be damaged or unsupported.'
        });
      };
      img.onload = async () => {
        const originalWidth = img.naturalWidth || img.width;
        const originalHeight = img.naturalHeight || img.height;
        const scaled = computeScaledDimensions(originalWidth, originalHeight);
        if (!scaled) {
          safeRevokeObjectURL(sourceUrl);
          resolve({
            ok: false,
            code: 'IMAGE_DECODE_ERROR',
            error: 'The selected image has invalid dimensions.'
          });
          return;
        }

        let previewUrl = '';
        let ocrCanvas = null;
        const hasCanvas = typeof document !== 'undefined' && typeof document.createElement === 'function';
        if (hasCanvas) {
          const previewCanvas = document.createElement('canvas');
          previewCanvas.width = scaled.width;
          previewCanvas.height = scaled.height;
          const pCtx = previewCanvas.getContext && previewCanvas.getContext('2d');
          if (pCtx) {
            pCtx.drawImage(img, 0, 0, scaled.width, scaled.height);
            previewUrl = await canvasToPreviewUrl(previewCanvas);
            ocrCanvas = buildOcrCanvas(previewCanvas, scaled.width, scaled.height);
            previewCanvas.width = 0;
            previewCanvas.height = 0;
          }
        }

        if (previewUrl) {
          safeRevokeObjectURL(sourceUrl);
        } else {
          previewUrl = sourceUrl;
        }

        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          safeRevokeObjectURL(previewUrl);
          if (ocrCanvas) {
            ocrCanvas.width = 0;
            ocrCanvas.height = 0;
            ocrCanvas = null;
          }
        };

        resolve({
          ok: true,
          previewUrl,
          ocrCanvas,
          width: scaled.width,
          height: scaled.height,
          originalWidth,
          originalHeight,
          cleanup
        });
      };
      img.src = sourceUrl;
    });
  }

  function normalizeSlipText(raw) {
    if (typeof raw !== 'string' || !raw) return '';
    let text = raw.replace(/[๐-๙]/g, (ch) => String(THAI_DIGITS.indexOf(ch)));
    text = text
      .replace(/\r\n?/g, '\n')
      .replace(/[\u200B\uFEFF]/g, '')
      .replace(/，/g, ',')
      .replace(/．/g, '.')
      .replace(/：/g, ':');
    return text
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .join('\n');
  }

  function isValidCalendarDate(year, month, day) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
    if (year < 1970 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return false;
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
      dt.getUTCFullYear() === year &&
      dt.getUTCMonth() === month - 1 &&
      dt.getUTCDate() === day
    );
  }

  function formatISO(year, month, day) {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function getLocalTodayISO() {
    const now = new Date();
    return formatISO(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }

  function resolveThaiMonth(token) {
    const trimmed = String(token || '').trim();
    for (let i = 0; i < THAI_MONTH_MAP.length; i++) {
      if (THAI_MONTH_MAP[i].re.test(trimmed)) return THAI_MONTH_MAP[i].month;
    }
    return 0;
  }

  function convertSlipYear(rawYear, isThaiMonth) {
    const len = rawYear.length;
    const num = Number(rawYear);
    if (!Number.isInteger(num)) return 0;
    if (len === 4) {
      if (num >= 2500 && num <= 2699) return num - 543;
      if (num >= 2000 && num <= 2199) return num;
      return 0;
    }
    if (len === 2) {
      if (isThaiMonth && num >= 50 && num <= 99) return (2500 + num) - 543;
      if (!isThaiMonth && num >= 0 && num <= 49) return 2000 + num;
      return 0;
    }
    return 0;
  }

  function extractDateFromText(normalizedText, todayISO, warnings) {
    const candidates = [];
    let match;

    // 1. Thai dates (BE 4-digit or 2-digit, or CE 4-digit)
    THAI_DATE_RE.lastIndex = 0;
    while ((match = THAI_DATE_RE.exec(normalizedText)) !== null) {
      const day = Number(match[1]);
      const month = resolveThaiMonth(match[2]);
      const year = convertSlipYear(match[3], true);
      if (month && year && isValidCalendarDate(year, month, day)) {
        candidates.push(formatISO(year, month, day));
      }
    }

    // 2. English dates fallback
    if (candidates.length === 0) {
      ENG_DATE_RE.lastIndex = 0;
      while ((match = ENG_DATE_RE.exec(normalizedText)) !== null) {
        const day = Number(match[1]);
        const month = ENG_MONTH_MAP.get(String(match[2]).toLowerCase()) || 0;
        const year = convertSlipYear(match[3], false);
        if (month && year && isValidCalendarDate(year, month, day)) {
          candidates.push(formatISO(year, month, day));
        }
      }
    }

    // 3. ISO YYYY-MM-DD fallback
    if (candidates.length === 0) {
      ISO_DATE_RE.lastIndex = 0;
      while ((match = ISO_DATE_RE.exec(normalizedText)) !== null) {
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        if (isValidCalendarDate(year, month, day)) {
          candidates.push(formatISO(year, month, day));
        }
      }
    }

    let sawFuture = false;
    for (let i = 0; i < candidates.length; i++) {
      const iso = candidates[i];
      if (todayISO && iso > todayISO) {
        sawFuture = true;
        continue;
      }
      return iso;
    }

    if (sawFuture) {
      warnings.push('Detected slip date is in the future; please verify and enter manually.');
    }
    return null;
  }

  function normalizeAmountToken(rawToken) {
    if (typeof rawToken !== 'string') return null;
    const clean = rawToken.replace(/,/g, '').trim();
    if (!/^\d+\.\d{2}$/.test(clean)) return null;
    const value = Number(clean);
    if (!Number.isFinite(value) || value < 0.01 || value > MAX_AMOUNT) return null;
    return { amount: clean, amountValue: value };
  }

  function collectAmountsByRegex(line, regex) {
    const results = [];
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(line)) !== null) {
      const parsed = normalizeAmountToken(match[1]);
      if (parsed) results.push(parsed);
    }
    return results;
  }

  function extractAmountFromLines(lines, warnings) {
    // Pass 1: Label-anchored (primary)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (FEE_LINE_RE.test(line) || !AMOUNT_LABEL_RE.test(line)) continue;

      const sameLine = collectAmountsByRegex(line, AMOUNT_TOKEN_RE);
      if (sameLine.length > 0) return sameLine[0];

      for (let offset = 1; offset <= 2 && i + offset < lines.length; offset++) {
        const nextLine = lines[i + offset];
        if (FEE_LINE_RE.test(nextLine) || UNRELATED_LABEL_RE.test(nextLine)) break;
        const lookahead = collectAmountsByRegex(nextLine, AMOUNT_TOKEN_RE);
        if (lookahead.length > 0) return lookahead[0];
      }
    }

    // Pass 2: Currency-anchored fallback (only if label was OCR-garbled)
    const uniqueMap = new Map();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (FEE_LINE_RE.test(line)) continue;
      const hits = [
        ...collectAmountsByRegex(line, CURRENCY_AMOUNT_AFTER_RE),
        ...collectAmountsByRegex(line, CURRENCY_AMOUNT_THAI_AFTER_RE),
        ...collectAmountsByRegex(line, CURRENCY_AMOUNT_BEFORE_RE)
      ];
      for (let j = 0; j < hits.length; j++) {
        if (!uniqueMap.has(hits[j].amount)) {
          uniqueMap.set(hits[j].amount, hits[j]);
        }
      }
    }

    if (uniqueMap.size === 1) {
      return uniqueMap.values().next().value;
    }
    if (uniqueMap.size > 1) {
      warnings.push('Multiple amounts found on slip; please verify and enter manually.');
    }
    return null;
  }

  function parseThaiBankSlipText(rawText, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const todayISO = typeof opts.todayISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.todayISO)
      ? opts.todayISO
      : getLocalTodayISO();
    const warnings = [];
    const normalized = normalizeSlipText(rawText);
    if (!normalized) {
      return { date: null, amount: null, amountValue: null, warnings };
    }
    const lines = normalized.split('\n').filter(Boolean);
    const date = extractDateFromText(normalized, todayISO, warnings);
    const amountObj = extractAmountFromLines(lines, warnings);
    return {
      date,
      amount: amountObj ? amountObj.amount : null,
      amountValue: amountObj ? amountObj.amountValue : null,
      warnings
    };
  }

  function resolveAssetUrl(relPath) {
    if (typeof URL === 'function' && typeof window !== 'undefined' && window.location && window.location.href) {
      return new URL(relPath, window.location.href).href;
    }
    return relPath;
  }

  function loadTesseractScript() {
    if (typeof Tesseract !== 'undefined' && typeof Tesseract.createWorker === 'function') {
      return Promise.resolve(Tesseract);
    }
    if (tesseractLoadPromise) return tesseractLoadPromise;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return Promise.reject(new Error('Document unavailable'));
    }
    tesseractLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = resolveAssetUrl(ASSET_PATHS.script);
      script.async = true;
      script.onload = () => {
        if (typeof Tesseract !== 'undefined' && typeof Tesseract.createWorker === 'function') {
          resolve(Tesseract);
        } else {
          tesseractLoadPromise = null;
          reject(new Error('OCR library did not initialize'));
        }
      };
      script.onerror = () => {
        tesseractLoadPromise = null;
        if (script.parentNode) script.parentNode.removeChild(script);
        reject(new Error('Failed to load local OCR library'));
      };
      const target = document.head || document.documentElement;
      target.appendChild(script);
    });
    return tesseractLoadPromise;
  }

  function mapOcrProgress(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const status = typeof msg.status === 'string' ? msg.status.toLowerCase() : '';
    const p = typeof msg.progress === 'number' && Number.isFinite(msg.progress)
      ? Math.max(0, Math.min(1, msg.progress))
      : 0;
    if (status.includes('loading tesseract core')) {
      return { percent: 10 + p * 20, label: 'Loading OCR engine\u2026' };
    }
    if (status.includes('loading language traineddata')) {
      return { percent: 30 + p * 25, label: 'Loading Thai & English language data\u2026' };
    }
    if (status.includes('initializing')) {
      return { percent: 55 + p * 10, label: 'Preparing OCR engine\u2026' };
    }
    if (status.includes('recognizing text')) {
      return { percent: 65 + p * 35, label: `Reading bank slip locally\u2026 ${Math.round(p * 100)}%` };
    }
    return null;
  }

  function cancelActiveOcr() {
    if (!activeWorker) return;
    const worker = activeWorker;
    activeWorker = null;
    try {
      const maybePromise = worker.terminate();
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => { /* ignore */ });
      }
    } catch (error) { /* ignore */ }
  }

  async function extractSlipData(ocrCanvas, options) {
    if (!ocrCanvas) {
      return { ok: false, code: 'NO_IMAGE', error: 'Image canvas is unavailable for OCR.' };
    }
    const opts = options && typeof options === 'object' ? options : {};
    const signal = opts.signal || null;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

    const isAborted = () => !!(signal && signal.aborted);
    if (isAborted()) {
      return { ok: false, code: 'CANCELLED', error: 'Slip reading cancelled.' };
    }

    const onAbort = () => { cancelActiveOcr(); };
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort);
    }

    let worker = null;
    try {
      const tess = await loadTesseractScript();
      if (isAborted()) {
        return { ok: false, code: 'CANCELLED', error: 'Slip reading cancelled.' };
      }
      worker = await tess.createWorker(['tha', 'eng'], 1, {
        workerPath: resolveAssetUrl(ASSET_PATHS.worker),
        corePath: resolveAssetUrl(ASSET_PATHS.coreDir),
        langPath: resolveAssetUrl(ASSET_PATHS.langDir),
        workerBlobURL: false,
        gzip: true,
        logger: (m) => {
          if (!onProgress || isAborted()) return;
          const mapped = mapOcrProgress(m);
          if (mapped) onProgress(mapped);
        }
      });
      activeWorker = worker;
      if (isAborted()) {
        return { ok: false, code: 'CANCELLED', error: 'Slip reading cancelled.' };
      }
      const result = await worker.recognize(ocrCanvas);
      if (isAborted()) {
        return { ok: false, code: 'CANCELLED', error: 'Slip reading cancelled.' };
      }
      const rawText = result && result.data && typeof result.data.text === 'string'
        ? result.data.text
        : '';
      const parsed = parseThaiBankSlipText(rawText, { todayISO: opts.todayISO });
      return {
        ok: true,
        date: parsed.date,
        amount: parsed.amount,
        amountValue: parsed.amountValue,
        warnings: parsed.warnings
      };
    } catch (error) {
      if (isAborted()) {
        return { ok: false, code: 'CANCELLED', error: 'Slip reading cancelled.' };
      }
      return {
        ok: false,
        code: 'OCR_FAILED',
        error: 'Could not read slip automatically. Please enter Date & Amount manually.'
      };
    } finally {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      if (worker) {
        if (activeWorker === worker) activeWorker = null;
        try { await worker.terminate(); } catch (error) { /* ignore */ }
      }
    }
  }

  return {
    MAX_FILE_BYTES,
    ASSET_PATHS,
    validateImageFile,
    computeScaledDimensions,
    preprocessImageForPreview,
    parseThaiBankSlipText,
    extractSlipData,
    cancelActiveOcr
  };
})();
