import './styles.css';
import { h } from './ui/dom';
import { renderInflation } from './views/inflation';
import { renderProductDetail, renderProducts } from './views/products';
import { renderReceiptDetail, renderReceipts } from './views/receipts';
import { renderScan } from './views/scan';
import { countReceipts } from './storage/db';
import { getPrefs, setPrefs } from './ui/prefs';
import { renderAliases } from './views/aliases';
import { cleanupOnboarding, renderOnboarding } from './views/onboarding';
import { renderSettings } from './views/settings';

const TABS = [
  { route: 'skanuj', label: 'Skanuj', icon: 'M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 12h10' },
  { route: 'paragony', label: 'Paragony', icon: 'M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21zM9 8h6M9 12h6M9 16h4' },
  { route: 'produkty', label: 'Produkty', icon: 'M4 7l8-4 8 4-8 4zM4 7v10l8 4 8-4V7M12 11v10' },
  { route: 'inflacja', label: 'Inflacja', icon: 'M4 19h16M5 15l4-4 3 3 6-7M15 7h3v3' },
  { route: 'ustawienia', label: 'Ustawienia', icon: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4' },
];

const main = h('main', { id: 'view', tabIndex: -1 });
const nav = h('nav', { class: 'tabbar', 'aria-label': 'Główna nawigacja' });
for (const t of TABS) {
  const a = h('a', { href: `#/${t.route}`, class: 'tab', 'data-route': t.route });
  a.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${t.icon}"/></svg>`;
  a.append(h('span', {}, t.label));
  nav.append(a);
}
const offlineBadge = h('div', { class: 'offline-badge', hidden: navigator.onLine }, 'Offline – wszystko działa lokalnie');
window.addEventListener('online', () => (offlineBadge.hidden = true));
window.addEventListener('offline', () => (offlineBadge.hidden = false));
document.getElementById('app')!.replaceChildren(offlineBadge, main, nav);

const TITLES: Record<string, string> = {
  skanuj: 'Skanuj paragon', paragony: 'Paragony', produkty: 'Produkty', inflacja: 'Twoja inflacja', ustawienia: 'Ustawienia',
};

let firstRender = true;

async function route(): Promise<void> {
  const [, top = 'skanuj', arg] = location.hash.replace(/^#/, '').split('/');
  cleanupOnboarding(main);
  let prefs = getPrefs();
  // users who already have data skip the introduction
  if (!prefs.onboarded && (await countReceipts().catch(() => ({ total: 0 }))).total > 0) prefs = setPrefs({ onboarded: true });
  if (top === 'witaj' || !prefs.onboarded) {
    nav.hidden = true;
    document.title = 'Witaj – Paragonowa inflacja';
    renderOnboarding(main, () => (nav.hidden = false));
    return;
  }
  nav.hidden = false;
  for (const a of nav.querySelectorAll<HTMLAnchorElement>('.tab')) {
    const on = a.dataset.route === top;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  try {
    switch (top) {
      case 'paragony':
        await (arg ? renderReceiptDetail(main, Number(arg)) : renderReceipts(main));
        break;
      case 'produkty':
        await (arg ? renderProductDetail(main, decodeURIComponent(arg)) : renderProducts(main));
        break;
      case 'inflacja':
        await renderInflation(main);
        break;
      case 'ustawienia':
        await (arg === 'poprawki' ? renderAliases(main) : renderSettings(main));
        break;
      default:
        renderScan(main);
    }
  } catch (e) {
    console.error(e);
    main.replaceChildren(h('div', { class: 'alert alert-error', role: 'alert' }, `Coś poszło nie tak: ${(e as Error).message}`));
  }
  const heading = main.querySelector('h1')?.textContent;
  document.title = `${heading || TITLES[top] || 'Paragonowa inflacja'} – Paragonowa inflacja`;
  window.scrollTo(0, 0);
  // move focus to the new screen for keyboard and screen reader users (not on the first load)
  if (!firstRender) main.focus({ preventScroll: true });
  firstRender = false;
}

window.addEventListener('hashchange', () => void route());
if (!location.hash) history.replaceState(null, '', '#/skanuj');
void route();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW registration failed', e));
  });
}
