// Browser side. The Worker already rendered the page; this keeps it current:
// - the schedule re-renders each minute (the current interval moves on) and re-reads the data every 5 min,
//   when the tab comes back, on the refresh button, and when the page is pulled down at the top (the banner);
// - the address search shows results while typing;
// - settings are saved as soon as an option is picked;
// - the service worker (src/sw/sw.ts) is registered for the offline shell.
// Without this script the page still works: the refresh link reloads, the forms submit.

import type { ScheduleData } from '../schedule/choice';
import { stringsFor, type Lang } from '../text';
import { renderResults, renderSchedule, type AddressResult, type ScheduleView } from '../view/render';

const app = document.getElementById('app')!;
const bootText = document.getElementById('boot')?.textContent;
interface Boot {
  page: string;
  lang?: Lang;
  view?: ScheduleView;
  /** Settings page: this device has a live subscription, the server key, and whether an address is saved. */
  push?: boolean;
  vapidKey?: string | null;
  hasAddress?: boolean;
  /** Settings page, signed out, sign-in configured: Google's script is on the page. */
  googleClientId?: string | null;
}
const boot = bootText ? (JSON.parse(bootText) as Boot) : null;
const s = stringsFor(boot?.lang ?? (document.documentElement.lang === 'en' ? 'en' : 'uk'));
document.documentElement.classList.add('js');

if (boot?.page === 'schedule' && boot.view) schedule(boot.view);
else if (boot?.page === 'address') address();
else if (boot?.page === 'settings') settings(boot);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // No offline copy then; the site works as before.
  });
}

function schedule(initial: ScheduleView): void {
  let view = initial;
  let loading = false;
  const draw = () => {
    app.innerHTML = renderSchedule({ ...view, offline: !navigator.onLine }, new Date(), s);
  };

  async function reload(): Promise<void> {
    if (loading) return;
    loading = true;
    const label = app.querySelector('[data-refresh] .label');
    if (label) label.textContent = '…';
    try {
      const r = await fetch(`/api/schedule/${view.data.subqueue}`, { cache: 'no-cache' });
      if (r.ok) view = { ...view, data: (await r.json()) as ScheduleData };
    } catch {
      // Offline: keep showing what we have; the check time says how old it is.
    } finally {
      loading = false;
      draw();
    }
  }

  app.addEventListener('click', (e) => {
    if ((e.target as Element).closest('[data-refresh]')) {
      e.preventDefault();
      void reload();
    }
    const share = (e.target as Element).closest<HTMLAnchorElement>('[data-share]');
    if (share) {
      e.preventDefault();
      void shareLink(share.href, view.data.subqueue);
    }
  });

  const untilNextMinute = () => 60_000 - (Date.now() % 60_000) + 50;
  const tick = () => {
    draw();
    setTimeout(tick, untilNextMinute());
  };
  setTimeout(tick, untilNextMinute());

  setInterval(() => {
    if (document.visibilityState === 'visible') void reload();
  }, 5 * 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void reload();
  });
  window.addEventListener('online', () => void reload());
  window.addEventListener('offline', draw);
  if (!navigator.onLine) draw();

  const banner = document.getElementById('banner');
  if (banner) pullToRefresh(banner, reload);
}

/**
 * The banner (docs/BANNER.md) is a 4:1 strip. Pulled down while the page is at the top, it follows the finger
 * towards its full 4:3; let go past halfway, it opens fully, re-reads the data (not the page) and closes again.
 * A tap or click does the same, so it works without touch too.
 */
function pullToRefresh(banner: HTMLElement, refresh: () => Promise<void>): void {
  document.documentElement.classList.add('pull');
  banner.title = s.refresh;
  const spin = banner.querySelector<HTMLElement>('.spin');
  const strip = () => banner.clientWidth / 4;
  const full = () => (banner.clientWidth * 3) / 4;
  let startY: number | null = null;
  let progress = 0;
  let busy = false;

  const setHeight = (px: number | null) => {
    banner.style.height = px === null ? '' : `${px}px`;
  };
  const settle = (px: number | null) => {
    banner.classList.add('settle');
    setHeight(px);
  };
  banner.addEventListener('transitionend', () => banner.classList.remove('settle'));

  async function open(): Promise<void> {
    if (busy) return;
    busy = true;
    settle(full());
    banner.classList.add('busy');
    if (spin) spin.style.cssText = '';
    try {
      // At least a moment open, so a fast answer still reads as "updated".
      await Promise.all([refresh(), new Promise((r) => setTimeout(r, 800))]);
    } finally {
      banner.classList.remove('busy');
      settle(null);
      busy = false;
    }
  }

  document.addEventListener('touchstart', (e) => {
    startY = !busy && window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0]!.clientY : null;
    progress = 0;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (startY === null) return;
    const dy = e.touches[0]!.clientY - startY;
    if (dy <= 0 || window.scrollY > 0) {
      if (progress > 0) setHeight(null);
      if (dy < 0 || window.scrollY > 0) startY = null;
      progress = 0;
      return;
    }
    e.preventDefault();
    const extra = Math.min(full() - strip(), dy * 0.6);
    progress = extra / (full() - strip());
    setHeight(strip() + extra);
    if (spin) spin.style.cssText = `opacity:${Math.min(1, progress * 2)};transform:rotate(${Math.round(progress * 360)}deg)`;
  }, { passive: false });

  const end = () => {
    if (startY === null) return;
    startY = null;
    if (progress >= 0.5) void open();
    else if (progress > 0) {
      settle(null);
      if (spin) spin.style.cssText = '';
    }
    progress = 0;
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);

  banner.addEventListener('click', () => void open());
}

/**
 * "Поділитися": the phone's share sheet where there is one, otherwise the link goes to the clipboard. Without
 * the script the link simply opens the subqueue's page, whose address can be copied.
 */
async function shareLink(url: string, sq: string): Promise<void> {
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Lampa', text: s.shareText(sq), url });
    } catch {
      // Closed without sharing.
    }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toast(s.shareCopied);
  } catch {
    location.href = url;
  }
}

function toast(text: string): void {
  const note = document.createElement('div');
  note.className = 'toast';
  note.setAttribute('role', 'status');
  note.textContent = text;
  document.body.append(note);
  setTimeout(() => note.remove(), 2500);
}

function address(): void {
  const input = app.querySelector<HTMLInputElement>('input[name="q"]');
  const results = document.getElementById('results');
  if (!input || !results) return;
  input.setSelectionRange(input.value.length, input.value.length);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;

  async function run(): Promise<void> {
    const query = input!.value;
    const mine = ++latest;
    history.replaceState(null, '', query ? `/address?q=${encodeURIComponent(query)}` : '/address');
    if (query.trim() === '') {
      results!.innerHTML = renderResults({ query, results: [], total: 0 }, s);
      return;
    }
    try {
      const r = await fetch(`/api/addresses?q=${encodeURIComponent(query)}`);
      if (!r.ok) return;
      const body = (await r.json()) as { total: number; results: AddressResult[] };
      if (mine === latest) results!.innerHTML = renderResults({ query, ...body }, s);
    } catch {
      // Offline: the form still submits when the network is back.
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), 150);
  });
}

function settings(b: Boot): void {
  const form = document.getElementById('prefs') as HTMLFormElement | null;
  form?.addEventListener('change', (e) => {
    // Quiet hours take two fields: wait until both are filled in, or both cleared.
    if ((e.target as HTMLElement).matches('select.time')) {
      const times = [...form.querySelectorAll<HTMLSelectElement>('select.time')];
      if (times.some((t) => t.value) && times.some((t) => !t.value)) return;
    }
    void saveQuietly(form, e.target as HTMLInputElement);
  });
  if (b.vapidKey) void notifications(b.vapidKey, Boolean(b.push), Boolean(b.hasAddress));
  if (b.googleClientId) googleSignIn(b.googleClientId, b.lang ?? 'uk');
  // The calendar link is there to be copied: one tap selects it.
  app.querySelectorAll<HTMLInputElement>('input.copy').forEach((i) => i.addEventListener('focus', () => i.select()));
  // "Видалити акаунт" asks first; without a script the form posts straight away.
  app.querySelectorAll<HTMLFormElement>('form[data-confirm]').forEach((f) =>
    f.addEventListener('submit', (e) => {
      if (!confirm(f.dataset.confirm ?? '')) e.preventDefault();
    }),
  );
}

/**
 * Saves the settings in the background, so the page stays where it was: a plain submit is answered with a
 * redirect to /settings, which opened the page at the top after every tap. Language and theme change the
 * whole page, so after those it is reloaded, which keeps the scroll position. Without a script, or if the
 * request fails, the form submits as before.
 */
async function saveQuietly(form: HTMLFormElement, field: HTMLInputElement): Promise<void> {
  const quietChanges = form.querySelector<HTMLInputElement>('input[name="quiet_changes"]');
  if (quietChanges) quietChanges.disabled = [...form.querySelectorAll<HTMLSelectElement>('select.time')].some((t) => !t.value);
  try {
    const r = await fetch(form.action, {
      method: 'POST',
      body: new URLSearchParams(new FormData(form) as unknown as Record<string, string>),
    });
    if (!r.ok) throw new Error(String(r.status));
  } catch {
    form.submit();
    return;
  }
  if (field.name === 'lang' || field.name === 'theme') location.reload();
}

/** The part of Google Identity Services this page uses. */
interface Gsi {
  accounts: {
    id: {
      initialize(options: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: 'popup'; auto_select?: boolean }): void;
      renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
    };
  };
}

/** Google's button (SPEC §8). The ID token goes to the Worker, which keeps only the account id. */
function googleSignIn(clientId: string, lang: Lang): void {
  const parent = document.getElementById('google-button');
  const status = app.querySelector<HTMLElement>('[data-signin-status]');
  const script = document.getElementById('gsi');
  if (!parent || !script) return;

  const fail = () => {
    if (status) {
      status.textContent = s.signInFailed;
      status.hidden = false;
    }
  };

  const start = () => {
    const google = (window as unknown as { google?: Gsi }).google;
    if (!google) return;
    google.accounts.id.initialize({
      client_id: clientId,
      ux_mode: 'popup',
      auto_select: false,
      callback: async ({ credential }) => {
        try {
          const r = await fetch('/api/auth/google', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ credential }),
          });
          if (r.ok) location.reload();
          else fail();
        } catch {
          fail();
        }
      },
    });
    const dark = document.documentElement.dataset.theme === 'dark' ||
      (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    google.accounts.id.renderButton(parent, {
      type: 'standard',
      theme: dark ? 'filled_black' : 'outline',
      size: 'large',
      text: 'signin_with',
      shape: 'pill',
      locale: lang,
    });
  };

  if ((window as unknown as { google?: Gsi }).google) start();
  else script.addEventListener('load', start);
}

function base64urlBytes(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * The notification switch (SPEC §7). Permission is asked only after a tap on the button, never on load.
 * The server says whether this device's subscription is live; the browser says whether it can do push at all.
 */
async function notifications(vapidKey: string, serverOn: boolean, hasAddress: boolean): Promise<void> {
  const status = app.querySelector<HTMLElement>('[data-push-status]');
  const onButton = app.querySelector<HTMLButtonElement>('[data-push="on"]');
  const offButton = app.querySelector<HTMLButtonElement>('[data-push="off"]');
  const more = app.querySelector<HTMLElement>('[data-push-more]');
  if (!status || !onButton || !offButton) return;

  /** `off` is the button shown while notifications are on: only then can reminders and quiet hours change. */
  const show = (text: string, button: 'on' | 'off' | null) => {
    status.textContent = text;
    onButton.hidden = button !== 'on';
    offButton.hidden = button !== 'off';
    if (more) more.hidden = button !== 'off';
  };

  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!supported) {
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    show(ios ? s.notifyIos : s.notifyUnsupported, null);
    return;
  }
  const registration = await navigator.serviceWorker.ready;
  const current = await registration.pushManager.getSubscription();
  if (Notification.permission === 'denied') show(s.notifyDenied, null);
  else if (serverOn && current) show(s.notifyOn, 'off');
  else show(s.notifyOff, 'on');

  onButton.addEventListener('click', async () => {
    if (!hasAddress) return show(s.notifyNeedAddress, 'on');
    onButton.disabled = true;
    try {
      if ((await Notification.requestPermission()) !== 'granted') return show(s.notifyDenied, null);
      const sub =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64urlBytes(vapidKey) }));
      const r = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub.toJSON()),
      });
      show(r.ok ? s.notifyOn : r.status === 409 ? s.notifyNeedAddress : s.notifyFailed, r.ok ? 'off' : 'on');
    } catch {
      show(s.notifyFailed, 'on');
    } finally {
      onButton.disabled = false;
    }
  });

  offButton.addEventListener('click', async () => {
    offButton.disabled = true;
    try {
      await fetch('/api/push/subscribe', { method: 'DELETE' });
      await (await registration.pushManager.getSubscription())?.unsubscribe();
      show(s.notifyOff, 'on');
    } catch {
      show(s.notifyFailed, 'off');
    } finally {
      offButton.disabled = false;
    }
  });
}
