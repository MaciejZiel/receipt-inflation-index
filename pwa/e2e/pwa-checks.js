// playwright-cli run-code --filename=e2e/pwa-checks.js   (after e2e/ocr-samples.js, app on :5185)
// Loads SYNTHETIC demo data, checks every screen and the charts, the service worker, the manifest
// and installability, then goes offline, reloads and runs OCR again without network.
async (page) => {
  // skip the first-run introduction
  await page.addInitScript(() => { if (!localStorage.getItem('rii-prefs')) localStorage.setItem('rii-prefs', JSON.stringify({ onboarded: true })); });
  // run-code cannot read the environment: set the checkout path and the app URL here
  const REPO = '/path/to/receipt-inflation-index/';
  const BASE = 'http://localhost:5185/';
  const SHOTS = REPO + 'pwa/docs/screenshots/';
  const SAMPLE = REPO + 'data/samples/synthetic_receipt_3_zabka_noisy.png';
  const errors = [];
  const external = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith(BASE) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) external.push(r.url()); });
  const report = {};

  await page.goto(BASE + '#/skanuj');
  await page.waitForSelector('.scan-actions');
  await page.waitForTimeout(3600); // let the "saved" toast fade
  await page.screenshot({ path: SHOTS + '01_scan.png' });

  // service worker
  report.sw = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    for (let i = 0; i < 100 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
    const keys = await caches.keys();
    const entries = keys.length ? (await (await caches.open(keys[0])).keys()).length : 0;
    return { scope: reg.scope, active: !!reg.active, controlled: !!navigator.serviceWorker.controller, caches: keys, entries };
  });

  // manifest + installability (Chrome DevTools protocol)
  report.manifest = await page.evaluate(async () => {
    const m = await (await fetch(document.querySelector('link[rel=manifest]').href)).json();
    const icons = await Promise.all(m.icons.map(async (i) => {
      const r = await fetch(new URL(i.src, document.baseURI));
      const b = await createImageBitmap(await r.blob());
      return `${i.sizes}/${i.purpose}:${b.width}x${b.height}`;
    }));
    return { name: m.name, short_name: m.short_name, start_url: m.start_url, display: m.display, icons };
  });
  try {
    const cdp = await page.context().newCDPSession(page);
    report.installability = await cdp.send('Page.getInstallabilityErrors');
    const appManifest = await cdp.send('Page.getAppManifest');
    report.manifestParseErrors = appManifest.errors;
  } catch (e) {
    report.installability = String(e);
  }

  // demo data
  await page.goto(BASE + '#/ustawienia');
  await page.click('[data-testid=load-demo]');
  await page.waitForFunction(() => document.body.textContent.includes('w tym 122 syntetycznych'));
  await page.screenshot({ path: SHOTS + '07_settings.png' });

  await page.waitForTimeout(3600); // let the toast fade
  await page.goto(BASE + '#/inflacja');
  await page.waitForSelector('[data-testid=index-chart] svg path');
  report.inflation = await page.evaluate(() => ({
    personal: document.querySelector('[data-testid=personal-change] .tile-value').textContent,
    official: document.querySelector('[data-testid=official-change] .tile-value').textContent,
    gap: document.querySelector('[data-testid=gap] .tile-value')?.textContent,
    mainChartPaths: document.querySelectorAll('[data-testid=index-chart] svg path').length,
    groupChartPaths: document.querySelectorAll('[data-testid=group-chart] svg path').length,
    bars: document.querySelectorAll('.bar-row').length,
    synthBanner: !!document.querySelector('[data-testid=synth-banner]'),
  }));
  // hover tooltip on the main chart
  const svg = await page.$('[data-testid=index-chart] svg');
  const box = await svg.boundingBox();
  await page.touchscreen.tap(box.x + box.width * 0.6, box.y + box.height * 0.5);
  report.tooltip = await page.evaluate(() => document.querySelector('.chart-tip:not([hidden])')?.textContent ?? null);
  await page.screenshot({ path: SHOTS + '04_inflation.png' });
  await page.screenshot({ path: SHOTS + '04b_inflation_full.png', fullPage: true });

  await page.goto(BASE + '#/produkty');
  await page.waitForSelector('[data-testid=product-list] li');
  report.products = await page.$$eval('[data-testid=product-list] li', (l) => l.length);
  await page.screenshot({ path: SHOTS + '05_products.png' });
  await page.goto(BASE + '#/produkty/mleko_1l');
  await page.waitForSelector('.chart-svg circle');
  report.productDots = await page.$$eval('.chart-svg circle', (l) => l.length);
  await page.screenshot({ path: SHOTS + '06_product_detail.png' });

  await page.goto(BASE + '#/paragony');
  await page.waitForSelector('[data-testid=receipt-list] li');
  report.receipts = await page.$$eval('[data-testid=receipt-list] li', (l) => l.length);
  await page.screenshot({ path: SHOTS + '08_receipts.png' });

  // offline: reload and run OCR with the network disabled
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForSelector('.tabbar');
  report.offlineReloadTitle = await page.title();
  await page.goto(BASE + '#/inflacja');
  await page.waitForSelector('[data-testid=index-chart] svg path');
  await page.goto(BASE + '#/skanuj');
  await page.waitForSelector('[data-testid=file-gallery]', { state: 'attached' });
  const t0 = Date.now();
  await page.setInputFiles('[data-testid=file-gallery]', SAMPLE);
  // corner-adjust step (receipt detection on): accept the detected corners
  await page.waitForSelector('[data-testid=crop-confirm], [data-testid=ocr-meta]', { timeout: 60000 });
  if (await page.$('[data-testid=crop-confirm]')) await page.$eval('[data-testid=crop-confirm]', (b) => b.click());
  await page.waitForSelector('[data-testid=ocr-meta]', { timeout: 180000 });
  report.offlineOcr = { ms: Date.now() - t0, items: await page.$$eval('[data-testid=item-row]', (l) => l.length),
    check: await page.textContent('[data-testid=sum-check]') };
  await page.screenshot({ path: SHOTS + '09_offline_ocr.png' });
  await page.context().setOffline(false);

  report.consoleErrors = errors;
  report.externalRequests = external;
  return JSON.stringify(report, null, 1);
}
