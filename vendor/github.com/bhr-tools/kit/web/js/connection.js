// The app and the network, for apps without kit sync (those have their own
// status from the sync engine):
//
//   registerApp({ appName: 'Focus' });  // service worker + "was updated"
//   onResume(() => reload());            // page shown again, network back, new day
//   isOfflineCopy(res)                   // a fetch answered by the last copy
//
// With server Options{Offline, ReadOffline}, the service worker answers GET
// /api/ calls from their last copy when the network is gone; a discreet
// "Offline · read only" pill says so until the network answers again.
// Changes still go to the server and fail with the app's usual error toast.

import { h } from './dom.js';
import { toast } from './overlay.js';

let pill = null;

function showOffline(on) {
  document.body.classList.toggle('kit-offline', on);
  if (on && !pill) {
    pill = h('div', { class: 'kit-offline-pill', attrs: { role: 'status' } }, 'Offline · read only');
    document.body.append(pill);
  }
  if (pill) pill.hidden = !on;
}

/** Registers /sw.js and shows the offline copy pill when it answers. */
export function registerApp({ appName }) {
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  const hadController = Boolean(sw.controller);
  sw.addEventListener('controllerchange', () => {
    if (hadController) toast(`${appName} was updated`, { action: { label: 'Reload', run: () => location.reload() } });
  });
  sw.addEventListener('message', (e) => {
    if (e.data?.kit === 'connection') showOffline(Boolean(e.data.offline));
  });
  sw.startMessages?.(); // deliver the worker's messages now, not after the load
  window.addEventListener('online', () => showOffline(false));
  sw.register('/sw.js').catch(() => {});
}

/**
 * True when a fetch Response is the service worker's last copy. An app's API
 * client calls it on every answer: it also shows or hides the pill, so the
 * pill never depends on the worker's message arriving in time.
 */
export function isOfflineCopy(res) {
  const copy = res?.headers?.get('X-Kit-Offline') === '1';
  if (res?.headers && typeof document !== 'undefined') showOffline(copy);
  return copy;
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/**
 * Calls fn() when the data may be stale: the page is shown again after
 * `after` ms hidden (phone asleep, other tab), the network comes back, or
 * the day changed (checked each minute; fn({ newDay: true })). Returns a
 * function that stops it.
 */
export function onResume(fn, { after = 30_000 } = {}) {
  let hiddenAt = document.visibilityState === 'hidden' ? Date.now() : null;
  let day = today();
  const run = (info = {}) => {
    const d = today();
    const newDay = d !== day;
    day = d;
    fn({ ...info, newDay: newDay || Boolean(info.newDay) });
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
    } else if (hiddenAt != null) {
      const long = Date.now() - hiddenAt >= after;
      hiddenAt = null;
      if (long || today() !== day) run();
    }
  };
  const onOnline = () => run();
  const timer = setInterval(() => {
    if (today() !== day && document.visibilityState === 'visible') run();
  }, 60_000);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onOnline);
  };
}
