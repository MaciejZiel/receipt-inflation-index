/** "Install the app" button, shown only when the browser offers installation (Chrome on Android). */
import { h, toast } from '../ui/dom';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // keep the mini-infobar away; the app offers its own button
  deferred = e as BeforeInstallPromptEvent;
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  toast('Zainstalowano aplikację. Otworzysz ją z ekranu głównego.');
});

export function installButton(): HTMLElement | null {
  if (!deferred) return null;
  const b = h('button', { class: 'btn btn-primary', type: 'button', 'data-testid': 'install' }, 'Zainstaluj aplikację');
  b.addEventListener('click', async () => {
    const ev = deferred;
    if (!ev) return;
    deferred = null;
    await ev.prompt();
    await ev.userChoice;
    b.remove();
  });
  return b;
}
