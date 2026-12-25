// Zero-dependency unit tests for js/slip-ocr.js (Stage 1) and vendored tesseract assets.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const slipCode = fs.readFileSync(path.join(__dirname, '../js/slip-ocr.js'), 'utf8');
const context = {
  Set, Map, Date, Object, Array, Number, Math, String, RegExp, Promise,
  parseInt, parseFloat, isNaN
};
vm.createContext(context);
const SlipOCR = vm.runInContext(`${slipCode}; SlipOCR;`, context);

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

console.log('--- Running SlipOCR Stage 1 Tests ---');

// File validation
{
  assert(SlipOCR.validateImageFile({ name: 'slip.jpg', type: 'image/jpeg', size: 1024 }).ok, 'Valid JPEG file accepted');
  assert(SlipOCR.validateImageFile({ name: 'slip.png', type: 'image/png', size: 2048 }).ok, 'Valid PNG file accepted');
  assert(SlipOCR.validateImageFile({ name: 'slip.webp', type: 'image/webp', size: 4096 }).ok, 'Valid WEBP file accepted');
  assert(SlipOCR.validateImageFile({ name: 'photo.JPG', type: '', size: 1024 }).ok, 'Empty MIME falls back to valid .JPG extension');
  assert(SlipOCR.validateImageFile(null).code === 'NO_FILE', 'Missing file returns NO_FILE');
  assert(SlipOCR.validateImageFile({ name: 'doc.pdf', type: 'application/pdf', size: 1024 }).code === 'UNSUPPORTED_TYPE', 'PDF file rejected with UNSUPPORTED_TYPE');
  assert(SlipOCR.validateImageFile({ name: 'note.txt', type: 'text/plain', size: 100 }).code === 'UNSUPPORTED_TYPE', 'Text file rejected with UNSUPPORTED_TYPE');
  assert(SlipOCR.validateImageFile({ name: 'empty.jpg', type: 'image/jpeg', size: 0 }).code === 'EMPTY_FILE', 'Zero-byte image rejected with EMPTY_FILE');
  assert(SlipOCR.validateImageFile({ name: 'huge.jpg', type: 'image/jpeg', size: 16 * 1024 * 1024 }).code === 'FILE_TOO_LARGE', '16 MB image rejected with FILE_TOO_LARGE');
}

// Dimension downscaling
{
  const small = SlipOCR.computeScaledDimensions(400, 600);
  assert(small.width === 400 && small.height === 600, 'Small image is never upscaled');

  const tall = SlipOCR.computeScaledDimensions(1170, 2532);
  assert(tall.width <= 1200 && tall.height <= 2400 && tall.width < tall.height, 'Tall iPhone screenshot scales down preserving portrait ratio');

  const huge = SlipOCR.computeScaledDimensions(4000, 3000);
  assert(huge.width === 1200 && huge.height === 900, '4000x3000 photo scales to 1200x900');

  assert(SlipOCR.computeScaledDimensions(0, 100) === null, 'Zero width returns null');
  assert(SlipOCR.computeScaledDimensions(-10, 100) === null, 'Negative width returns null');
}

// Vendored self-hosted assets check
{
  const root = path.join(__dirname, '..');
  const required = [
    'vendor/tesseract/tesseract.min.js',
    'vendor/tesseract/worker.min.js',
    'vendor/tesseract/tesseract-core-simd-lstm.wasm.js',
    'vendor/tesseract/tesseract-core-lstm.wasm.js',
    'vendor/tesseract/lang-data/tha.traineddata.gz',
    'vendor/tesseract/lang-data/eng.traineddata.gz'
  ];
  for (const rel of required) {
    const full = path.join(root, rel);
    const exists = fs.existsSync(full);
    const size = exists ? fs.statSync(full).size : 0;
    assert(exists && size > 1000, `Vendored asset exists and is non-empty: ${rel} (${size} bytes)`);
  }
  for (const gzRel of ['vendor/tesseract/lang-data/tha.traineddata.gz', 'vendor/tesseract/lang-data/eng.traineddata.gz']) {
    const fd = fs.openSync(path.join(root, gzRel), 'r');
    const header = Buffer.alloc(2);
    fs.readSync(fd, header, 0, 2, 0);
    fs.closeSync(fd);
    assert(header[0] === 0x1f && header[1] === 0x8b, `Gzip magic bytes valid for ${gzRel}`);
  }
}

console.log('\n--- Running SlipOCR Stage 2 Parser Tests ---');

(async () => {
  const TODAY = '2026-12-25';

  // K+ layout: 2-digit BE year, newline amount, zero fee trap
  {
    const text = [
      'โอนเงินสำเร็จ',
      '24 ธ.ค. 69 18:55 น.',
      'จำนวน:',
      '50.00 บาท',
      'ค่าธรรมเนียม:',
      '0.00 บาท',
      'เลขที่รายการ: 20261224185500'
    ].join('\n');
    const res = SlipOCR.parseThaiBankSlipText(text, { todayISO: TODAY });
    assert(res.date === '2026-12-24', `K+ 2-digit BE date parsed (got ${res.date})`);
    assert(res.amount === '50.00' && res.amountValue === 50, `K+ newline amount parsed (got ${res.amount})`);
    assert(res.warnings.length === 0, 'K+ clean parse has no warnings');
  }

  // Krungthai layout: 4-digit BE year, comma thousands, zero fee trap
  {
    const text = [
      'โอนเงินสำเร็จ',
      'จำนวนเงิน 4,720.28 บาท',
      'ค่าธรรมเนียม 0.00 บาท',
      'วันที่ทำรายการ 24 ธ.ค. 2569 - 11:34'
    ].join('\n');
    const res = SlipOCR.parseThaiBankSlipText(text, { todayISO: TODAY });
    assert(res.date === '2026-12-24', `Krungthai 4-digit BE date parsed (got ${res.date})`);
    assert(res.amount === '4720.28' && res.amountValue === 4720.28, `Krungthai comma amount parsed (got ${res.amount})`);
  }

  // SCB layout: no บาท suffix, comma thousands
  {
    const text = [
      'โอนเงินสำเร็จ',
      '21 ธ.ค. 2569 - 09:25',
      'จำนวนเงิน 84,990.22',
      'รหัสอ้างอิง: ABC123456'
    ].join('\n');
    const res = SlipOCR.parseThaiBankSlipText(text, { todayISO: TODAY });
    assert(res.date === '2026-12-21', `SCB date parsed (got ${res.date})`);
    assert(res.amount === '84990.22' && res.amountValue === 84990.22, `SCB amount without บาท parsed (got ${res.amount})`);
  }

  // Missing dots & spacing on Thai abbreviation
  {
    const text = '5 มีค 2569\nจำนวนเงิน 1,250.50 บาท';
    const res = SlipOCR.parseThaiBankSlipText(text, { todayISO: TODAY });
    assert(res.date === '2026-03-05' && res.amount === '1250.50', `Missing dots parsed (${res.date}, ${res.amount})`);
  }

  // Full Thai month + Thai digits
  {
    const text = 'วันที่ ๑๕ กุมภาพันธ์ ๒๕๖๙\nจำนวนเงิน ๓๕๐.๐๐ บาท';
    const res = SlipOCR.parseThaiBankSlipText(text, { todayISO: TODAY });
    assert(res.date === '2026-02-15' && res.amount === '350.00', `Full Thai month + Thai digits parsed (${res.date}, ${res.amount})`);
  }

  // English month fallback
  {
    const text = 'Transfer Completed\n18 Nov 2026 14:22\nAmount 990.00 THB';
    const res = SlipOCR.parseThaiBankSlipText(text, { todayISO: TODAY });
    assert(res.date === '2026-11-18' && res.amount === '990.00', `English date + THB amount parsed (${res.date}, ${res.amount})`);
  }

  // Leap day BE valid vs invalid
  {
    const valid = SlipOCR.parseThaiBankSlipText('29 ก.พ. 2567\nจำนวนเงิน 10.00 บาท', { todayISO: TODAY });
    assert(valid.date === '2024-02-29', `Valid BE leap day accepted (${valid.date})`);
    const invalid = SlipOCR.parseThaiBankSlipText('29 ก.พ. 2569\nจำนวนเงิน 10.00 บาท', { todayISO: TODAY });
    assert(invalid.date === null, `Invalid BE leap day rejected (${invalid.date})`);
  }

  // Non-zero fee exclusion
  {
    const withAmount = SlipOCR.parseThaiBankSlipText('จำนวนเงิน 200.00 บาท\nค่าธรรมเนียม 15.00 บาท', { todayISO: TODAY });
    assert(withAmount.amount === '200.00', `Non-zero fee ignored when transfer amount present (${withAmount.amount})`);
    const feeOnly = SlipOCR.parseThaiBankSlipText('ค่าธรรมเนียม 15.00 บาท', { todayISO: TODAY });
    assert(feeOnly.amount === null, `Fee-only line never used as expense amount (${feeOnly.amount})`);
  }

  // Garbled label currency fallback (single unique amount)
  {
    const res = SlipOCR.parseThaiBankSlipText('จานวนเงน 120.00 บาท\nค่าธรรมเนียม 0.00 บาท', { todayISO: TODAY });
    assert(res.amount === '120.00', `Currency-anchored fallback handles garbled label (${res.amount})`);
  }

  // Ambiguous multiple currency amounts without label
  {
    const res = SlipOCR.parseThaiBankSlipText('ยอดเดิม 500.00 บาท\nยอดใหม่ 120.00 บาท', { todayISO: TODAY });
    assert(res.amount === null && res.warnings.length > 0, 'Multiple unlabelled currency amounts return null + warning');
  }

  // Future date rejection
  {
    const res = SlipOCR.parseThaiBankSlipText('24 ธ.ค. 2570\nจำนวนเงิน 100.00 บาท', { todayISO: TODAY });
    assert(res.date === null && res.warnings.length > 0 && res.amount === '100.00', 'Future slip date rejected with warning while amount preserved');
  }

  // Unreadable/non-slip text
  {
    const res = SlipOCR.parseThaiBankSlipText('hello random receipt no date no money', { todayISO: TODAY });
    assert(res.date === null && res.amount === null, 'Unreadable text returns nulls without fabrication');
  }

  // extractSlipData null canvas guard
  {
    const res = await SlipOCR.extractSlipData(null);
    assert(res.ok === false && res.code === 'NO_IMAGE', 'extractSlipData(null) returns NO_IMAGE');
  }

  console.log('\n-----------------------------------');
  console.log(`SlipOCR Test Results: ${passedTests}/${totalTests} passed, ${failedTests} failed.`);
  if (failedTests > 0) process.exit(1);
  console.log('All SlipOCR assertions PASSED successfully.');
})();
