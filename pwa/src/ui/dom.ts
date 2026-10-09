/** Tiny DOM helpers (no framework). */
type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && !k.startsWith('data-') && !k.startsWith('aria-') && k !== 'list' && k !== 'for') {
      (el as unknown as Record<string, unknown>)[k] = v;
    } else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

export function append(el: Element, children: (Child | Child[])[]): void {
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
}

const nf2 = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf1 = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const fmtMoney = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${nf2.format(x)} zł`);
export const fmt2 = (x: number | null | undefined) => (x === null || x === undefined ? '–' : nf2.format(x));
export const fmt1 = (x: number | null | undefined) => (x === null || x === undefined ? '–' : nf1.format(x));
export const fmtPct = (x: number | null | undefined) =>
  (x === null || x === undefined || Number.isNaN(x) ? '–' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${nf1.format(Math.abs(x))}%`);
export const fmtPp = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${nf1.format(Math.abs(x))} pp`;

/** Polish plural form: plural(1, 'paragon', 'paragony', 'paragonów') etc. */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const dd = n % 100;
  return d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many;
}

const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
export const fmtMonth = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const fmtDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

export function toast(msg: string, kind: 'ok' | 'error' = 'ok'): void {
  document.querySelectorAll('.toast').forEach((old) => old.remove()); // one message at a time
  const t = h('div', { class: `toast toast-${kind}`, role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 3200);
}

/** Two-step destructive button: first tap arms it, second tap within 4 s confirms. */
export function confirmButton(label: string, armedLabel: string, onConfirm: () => void | Promise<void>, cls = 'btn btn-danger'): HTMLButtonElement {
  let armed = false;
  let timer = 0;
  const b = h('button', { class: cls, type: 'button' }, label);
  b.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      b.textContent = armedLabel;
      b.classList.add('armed');
      timer = window.setTimeout(() => {
        armed = false;
        b.textContent = label;
        b.classList.remove('armed');
      }, 4000);
      return;
    }
    clearTimeout(timer);
    b.disabled = true;
    await onConfirm();
  });
  return b;
}

/** `el.replaceChildren(...)` that skips null/false children. */
export function fill(el: Element, ...children: (Child | Child[])[]): void {
  el.replaceChildren();
  append(el, children);
}
