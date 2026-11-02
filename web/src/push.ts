import { api } from './api/client';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * Can the SERVER send a push, as well as this browser receive one?
 *
 * `pushSupported()` only asks the browser, and that was the whole gate on both places that offer
 * this: `NotificationsPage`'s "Enable Mobile Push" button and `PushBanner`'s prompt. But web push
 * needs a VAPID key pair on the server, and `VAPID_PUBLIC_KEY` has never been set — it is not in
 * `deploy.ps1`'s `$ENV_VARS`, which is the whole production environment because `--set-env-vars`
 * replaces the set, and it is not a secret either. Every instance logs
 * `Web Push disabled — VAPID keys not set` at boot.
 *
 * So everyone has been offered a button that cannot work, and `enablePush` told whoever pressed it
 * "The server has not configured VAPID" — true, and meaningless to a salesperson.
 *
 * Asked once per page load and cached, because the answer cannot change inside one. A failed probe
 * counts as not ready: if the key cannot be fetched, a subscription cannot be made either. The day
 * the keys are set, the button comes back on its own.
 */
let serverReady: Promise<boolean> | null = null;

export function serverPushReady(): Promise<boolean> {
  if (!serverReady) {
    serverReady = api
      .get<{ key: string | null }>('/push/vapid-public-key')
      .then((r) => !!r.data?.key)
      .catch(() => false);
  }
  return serverReady;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js');
  } catch {
    return null;
  }
}

export async function isPushEnabled(): Promise<boolean> {
  if (!pushSupported()) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return false;
  const sub = await reg.pushManager.getSubscription();
  return !!sub;
}

/** Ask permission, subscribe, and register the subscription with the backend. */
export async function enablePush(): Promise<{ ok: boolean; reason?: string }> {
  if (!pushSupported()) return { ok: false, reason: 'This browser does not support notifications' };
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, reason: 'Notifications not permitted' };

  const reg = (await navigator.serviceWorker.getRegistration()) || (await registerServiceWorker());
  if (!reg) return { ok: false, reason: 'Failed to register the service worker' };
  await navigator.serviceWorker.ready;

  const { data } = await api.get<{ key: string | null }>('/push/vapid-public-key');
  // Plain words: the person pressing this cannot act on "VAPID", and with `serverPushReady`
  // gating both call sites they should never reach this line at all.
  if (!data.key) return { ok: false, reason: 'Mobile notifications are not switched on for this workspace yet' };

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(data.key) as BufferSource,
    });
  }
  await api.post('/push/subscribe', { subscription: sub.toJSON(), userAgent: navigator.userAgent });
  return { ok: true };
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api.post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
}

export async function sendTestPush(): Promise<void> {
  await api.post('/push/test');
}
