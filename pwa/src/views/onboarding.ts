/** First-run introduction: three short steps, swipeable, skippable, shown again from Settings. */
import { defaultCatalog } from '../core/catalog';
import { demoReceipts } from '../core/demo';
import { addReceipts, deleteSynthetic } from '../storage/db';
import { fill, h, plural, toast } from '../ui/dom';
import { setPrefs } from '../ui/prefs';

const SVG_SCAN = `<svg viewBox="0 0 160 120" aria-hidden="true">
  <rect x="44" y="6" width="72" height="108" rx="12" class="ill-phone"/>
  <rect x="52" y="18" width="56" height="84" rx="4" class="ill-screen"/>
  <path d="M62 30h36v58l-4.5-3-4.5 3-4.5-3-4.5 3-4.5-3-4.5 3-4.5-3-4.5 3z" class="ill-paper" transform="rotate(-6 80 60)"/>
  <path d="M68 40h22M68 47h16M68 54h22M68 61h12" class="ill-ink" transform="rotate(-6 80 60)"/>
  <path d="M56 32v-8h8M104 32v-8h-8M56 90v8h8M104 90v8h-8" class="ill-accent"/>
</svg>`;

const SVG_FIX = `<svg viewBox="0 0 160 120" aria-hidden="true">
  <rect x="24" y="16" width="112" height="24" rx="6" class="ill-card"/>
  <rect x="24" y="48" width="112" height="24" rx="6" class="ill-card"/>
  <rect x="24" y="80" width="112" height="24" rx="6" class="ill-card ill-card-hi"/>
  <path d="M34 28h44M34 60h36M34 92h40" class="ill-ink"/>
  <path d="M112 24l5 5 9-10M112 56l5 5 9-10" class="ill-ok"/>
  <path d="M110 98l14-14 5 5-14 14h-5z" class="ill-accent-fill"/>
</svg>`;

const SVG_INDEX = `<svg viewBox="0 0 160 120" aria-hidden="true">
  <path d="M20 104h124M20 104V14" class="ill-axis"/>
  <path d="M24 86l22-6 22 4 22-16 22 2 24-22" class="ill-line-2"/>
  <path d="M24 86l22-10 22-6 22-4 22-10 24-8" class="ill-line-1"/>
  <circle cx="136" cy="48" r="5" class="ill-dot-2"/>
  <circle cx="136" cy="38" r="5" class="ill-dot-1"/>
</svg>`;

const STEPS = [
  {
    art: SVG_SCAN,
    title: 'Zeskanuj paragon',
    text: 'Zrób zdjęcie paragonu. Aplikacja sama znajdzie go na zdjęciu, wyprostuje i odczyta tekst – w całości na tym telefonie. Zdjęcia nie są nigdzie wysyłane.',
  },
  {
    art: SVG_FIX,
    title: 'Sprawdź i popraw',
    text: 'Popraw nazwy, ilości i ceny, jeśli rozpoznawanie się pomyliło, i przypisz produkty. Aplikacja zapamięta Twoje poprawki i zastosuje je przy kolejnych paragonach.',
  },
  {
    art: SVG_INDEX,
    title: 'Poznaj swoją inflację',
    text: 'Z cen w kolejnych miesiącach powstaje Twój własny indeks cen żywności, porównany z oficjalną inflacją (Eurostat). Dane są tylko u Ciebie, więc co jakiś czas zrób kopię zapasową.',
  },
];

export function renderOnboarding(root: HTMLElement, done: () => void): void {
  let step = 0;
  const finish = (route = '#/skanuj') => {
    setPrefs({ onboarded: true });
    done();
    if (location.hash === route) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else location.hash = route;
  };

  const render = () => {
    const s = STEPS[step];
    const last = step === STEPS.length - 1;
    const title = h('h1', { tabIndex: -1, id: 'onb-title' }, s.title);
    const art = h('div', { class: 'onb-art' });
    art.innerHTML = s.art;
    fill(root,
      h('section', { class: 'onboarding', 'aria-labelledby': 'onb-title', 'data-testid': 'onboarding', 'data-step': step + 1 },
        h('div', { class: 'onb-top' },
          h('span', { class: 'onb-count' }, `Krok ${step + 1} z ${STEPS.length}`),
          last ? null : h('button', { class: 'link-btn', type: 'button', 'data-testid': 'onb-skip', onclick: () => finish() }, 'Pomiń')),
        art,
        title,
        h('p', { class: 'onb-text' }, s.text),
        h('div', { class: 'onb-dots', 'aria-hidden': 'true' }, STEPS.map((_, i) => h('span', { class: i === step ? 'on' : '' }))),
        h('div', { class: 'onb-actions' },
          step > 0 ? h('button', { class: 'btn', type: 'button', onclick: () => go(step - 1) }, 'Wstecz') : null,
          last
            ? h('button', { class: 'btn btn-primary btn-big', type: 'button', 'data-testid': 'onb-start', onclick: () => finish() }, 'Zaczynamy')
            : h('button', { class: 'btn btn-primary btn-big', type: 'button', 'data-testid': 'onb-next', onclick: () => go(step + 1) }, 'Dalej')),
        last ? h('button', { class: 'btn btn-ghost', type: 'button', 'data-testid': 'onb-demo', onclick: async (e: Event) => {
          (e.currentTarget as HTMLButtonElement).disabled = true;
          await deleteSynthetic();
          const n = await addReceipts(demoReceipts(defaultCatalog()));
          toast(`Wczytano ${n} ${plural(n, 'syntetyczny paragon', 'syntetyczne paragony', 'syntetycznych paragonów')} (dane demonstracyjne).`);
          finish('#/inflacja');
        } }, 'Najpierw zobaczę przykładowe dane') : null));
    title.focus({ preventScroll: true });
  };
  const go = (k: number) => {
    step = Math.max(0, Math.min(STEPS.length - 1, k));
    render();
  };

  // horizontal swipe between steps
  let x0: number | null = null;
  root.onpointerdown = (e) => (x0 = e.pointerType === 'touch' ? e.clientX : null);
  root.onpointerup = (e) => {
    if (x0 === null) return;
    const dx = e.clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 60) go(step + (dx < 0 ? 1 : -1));
  };
  render();
}

/** Remove the swipe handlers when leaving the onboarding. */
export function cleanupOnboarding(root: HTMLElement): void {
  root.onpointerdown = null;
  root.onpointerup = null;
}
