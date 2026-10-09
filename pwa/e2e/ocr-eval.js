// playwright-cli run-code --filename=e2e/ocr-eval.js   (app served by `npm run preview`)
// OCR evaluation of receipt detection + perspective correction. For every image, runs the scan
// pipeline twice: with "Wykrywanie i kadrowanie paragonu" off (baseline) and on (the detected
// corners are accepted unchanged). Records the detected corners, timings and extracted fields.
// Score with: uv run python pwa/scripts/score_browser_ocr.py <out.json> --truth-dir <DIR>
// run-code has no access to the file system or environment, so set these before running:
async (page) => {
  const BASE = 'http://localhost:5185/';
  const DIR = '/path/to/pwa/eval/distorted/';
  const FILES = [];
  const MODES = [false, true];
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  const results = [];
  for (const name of FILES) {
    for (const autoCrop of MODES) {
      await page.goto(BASE + '#/skanuj');
      await page.evaluate((v) => localStorage.setItem('rii-prefs', JSON.stringify({ autoCrop: v, onboarded: true })), autoCrop);
      await page.reload();
      await page.waitForSelector('[data-testid=file-gallery]', { state: 'attached' });
      const t0 = Date.now();
      await page.setInputFiles('[data-testid=file-gallery]', DIR + name);
      let detection = null;
      if (autoCrop) {
        const stage = await page.waitForSelector('[data-testid=crop-stage]', { timeout: 60000 });
        detection = { found: (await stage.getAttribute('data-found')) === 'true', method: await stage.getAttribute('data-method'),
          quad: JSON.parse(await stage.getAttribute('data-quad')), ms: Date.now() - t0 };
        // a DOM click: page.click() with touch emulation keeps the browser busy and slows the OCR timing
        await page.$eval('[data-testid=crop-confirm]', (b) => b.click());
      }
      await page.waitForSelector('[data-testid=ocr-meta]', { timeout: 180000 });
      const wall = Date.now() - t0;
      const res = await page.evaluate(() => {
        const meta = document.querySelector('[data-testid=ocr-meta]');
        const val = (el) => el.value;
        const fields = [...document.querySelectorAll('.form-grid input')].map(val);
        const items = [...document.querySelectorAll('[data-testid=item-row]')].map((r) => {
          const ins = [...r.querySelectorAll('input')].map(val);
          const num = (s) => Number(String(s).replace(',', '.')) || 0;
          return { raw_name: ins[0], quantity: num(ins[1]), unit_price: num(ins[2]), total: num(ins[3]), discount: num(ins[4]),
            product_id: r.querySelector('select').value || null };
        });
        return { ocr_ms: Number(meta.dataset.ocrMs), prep_ms: Number(meta.dataset.prepMs), cropped: meta.dataset.cropped === 'true',
          store: fields[0], purchase_date: fields[1], total: Number(fields[2].replace(',', '.')) || null, items };
      });
      results.push({ name, mode: autoCrop ? 'crop' : 'baseline', wall_ms: wall, detection, ...res });
    }
  }
  return JSON.stringify({ results, errors });
}
