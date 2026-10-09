// playwright-cli run-code --filename=e2e/ocr-samples.js   (app served by `npm run preview` on :5185)
// Runs real in-browser OCR on the 3 SYNTHETIC sample images through the gallery file input,
// records timings and the extracted fields, saves each receipt, and returns JSON.
async (page) => {
  // skip the first-run introduction
  await page.addInitScript(() => { if (!localStorage.getItem('rii-prefs')) localStorage.setItem('rii-prefs', JSON.stringify({ onboarded: true })); });
  // run-code cannot read the environment: set the checkout path and the preview URL here
  const REPO = '/path/to/receipt-inflation-index/';
  const BASE = 'http://localhost:5185/';
  const ROOT = REPO + 'data/samples/';
  const samples = ['synthetic_receipt_1_biedronka_clean.png', 'synthetic_receipt_2_lidl_photo.png', 'synthetic_receipt_3_zabka_noisy.png'];
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  const out = [];
  for (const [k, name] of samples.entries()) {
    await page.goto(BASE + '#/skanuj');
    await page.waitForSelector('[data-testid=file-gallery]', { state: 'attached' });
    const t0 = Date.now();
    await page.setInputFiles('[data-testid=file-gallery]', ROOT + name);
    // corner-adjust step (receipt detection on): accept the detected corners
    await page.waitForSelector('[data-testid=crop-confirm], [data-testid=ocr-meta]', { timeout: 60000 });
    if (await page.$('[data-testid=crop-confirm]')) await page.$eval('[data-testid=crop-confirm]', (b) => b.click());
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
      return { ocr_ms: Number(meta.dataset.ocrMs), prep_ms: Number(meta.dataset.prepMs), meta: meta.textContent,
        store: fields[0], purchase_date: fields[1], total: Number(fields[2].replace(',', '.')),
        sum_check: document.querySelector('[data-testid=sum-check]').textContent, items };
    });
    if (k === 0) await page.screenshot({ path: REPO + 'pwa/docs/screenshots/02_review.png', fullPage: false });
    await page.click('[data-testid=save-receipt]');
    await page.waitForURL(/#\/paragony\/\d+/);
    if (k === 0) await page.screenshot({ path: REPO + 'pwa/docs/screenshots/03_receipt_detail.png' });
    out.push({ name, wall_ms: wall, saved_url: page.url(), ...res });
  }
  return JSON.stringify({ results: out, errors });
}
