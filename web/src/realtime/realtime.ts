import { io, Socket } from 'socket.io-client';
import { useEffect, useRef } from 'react';
import { refreshAccessToken, tokenStore } from '../api/client';
import { needsRefresh, retryDelay } from './reconnect';

// ── Real-time client — ฟังสัญญาณ 'data:changed' จาก backend แล้วให้หน้าที่ subscribe refetch ──
type Handler = (meta?: unknown) => void;
const subscribers = new Map<string, Set<Handler>>();
let socket: Socket | null = null;

function dispatch(resource: string, meta: unknown) {
  const run = (h: Handler) => { try { h(meta); } catch { /* ignore handler error */ } };
  subscribers.get(resource)?.forEach(run);
  subscribers.get('*')?.forEach(run); // '*' = ฟังทุก resource
}

/** The token to connect with: the newest one, renewed first when it is about to run out. */
async function freshToken(): Promise<string> {
  const token = tokenStore.access;
  if (token && tokenStore.refresh && needsRefresh(token, Date.now())) {
    try { return await refreshAccessToken(); } catch { /* the next HTTP call ends the session */ }
  }
  return tokenStore.access ?? '';
}

/**
 * เชื่อมต่อ socket (เรียกหลัง login) — websocket-only เพื่อเลี่ยง session-affinity บน Cloud Run
 *
 * Why the token is a function (2026-12-13, Employee Chat "not working"). The connection used to be
 * given the token it was opened with, once. An access token lasts 15 minutes and Cloud Run closes a
 * live connection every 5, so from the third or fourth reconnect on, the old token was refused and
 * the server closed the connection - and socket.io never tries again after the SERVER closes it. In
 * the logs: connections held 301 s, then one that lasted 0.15 s, then nothing. From then on the
 * person was "offline" to everybody, and new messages, typing and toasts reached nobody until the
 * page was reloaded. Now every attempt asks for the newest token (renewed when nearly out), and a
 * refusal gets a renewed token and a few more tries.
 */
export function connectRealtime() {
  if (socket) return;
  if (!tokenStore.access) return;
  // base override: ถ้ามี VITE_API_BASE_URL แบบ absolute ให้ต่อไป host เดียวกัน, ปกติ = same-origin
  const base = import.meta.env.VITE_API_BASE_URL as string | undefined;
  const url = base && /^https?:\/\//.test(base) ? base.replace(/\/api\/?$/, '') : undefined;
  const s = io(url ?? '/', {
    transports: ['websocket'],
    auth: (cb) => { void freshToken().then((token) => cb({ token })); },
    reconnection: true,
    reconnectionDelay: 1500,
  });
  socket = s;
  let refusals = 0;
  let everConnected = false;
  let steady: ReturnType<typeof setTimeout> | null = null;
  s.on('connect', () => {
    // Back after a gap: whatever changed meanwhile was never pushed, so pages that listen reload.
    if (everConnected) dispatch('@realtime:reconnected', null);
    everConnected = true;
    // A refused connection also says "connect" for a moment before it is closed, so the count of
    // refusals is cleared only by a connection that stays.
    if (steady) clearTimeout(steady);
    steady = setTimeout(() => { refusals = 0; }, 10_000);
  });
  s.on('disconnect', (reason) => {
    if (steady) { clearTimeout(steady); steady = null; }
    // Only the server closing it needs us; every other reason socket.io retries by itself.
    if (reason !== 'io server disconnect' || socket !== s || !tokenStore.refresh) return;
    refusals += 1;
    const wait = retryDelay(refusals);
    if (wait === null) return;
    setTimeout(() => {
      void refreshAccessToken().catch(() => null).finally(() => {
        if (socket === s && !s.connected) s.connect();
      });
    }, wait);
  });
  socket.on('data:changed', (p: { resource?: string; meta?: unknown }) => {
    if (p?.resource) dispatch(p.resource, p.meta);
  });
  // per-user balloon notification (แสดง toast มุมขวาล่างทุกหน้า)
  socket.on('notify:new', (p: unknown) => dispatch('@notify', p));
  // a follow-up of this user is due and rings, or was answered on another device (FollowUpRing)
  socket.on('followup:ring', (p: unknown) => dispatch('@followup:ring', p));
  socket.on('followup:stop', (p: unknown) => dispatch('@followup:stop', p));
  // "somebody is typing" — a signal, not data: it is dispatched like any other but never stored
  socket.on('chat:typing', (p: unknown) => dispatch('@chat:typing', p));
}

/** ตัดการเชื่อมต่อ (เรียกตอน logout) */
export function disconnectRealtime() {
  socket?.disconnect();
  socket = null;
}

/** subscribe แบบ manual (คืน unsubscribe) */
export function subscribeRealtime(resource: string, handler: Handler): () => void {
  if (!subscribers.has(resource)) subscribers.set(resource, new Set());
  subscribers.get(resource)!.add(handler);
  return () => { subscribers.get(resource)?.delete(handler); };
}

/**
 * React hook — refetch เมื่อ resource เปลี่ยน (debounce 300ms กันยิงถี่)
 * ใช้: useRealtime(['plans','visits','matrix'], reload)
 */
export function useRealtime(resources: string | string[], cb: (meta?: unknown) => void) {
  const ref = useRef(cb);
  ref.current = cb;
  const key = Array.isArray(resources) ? resources.join(',') : resources;
  useEffect(() => {
    const list = Array.isArray(resources) ? resources : [resources];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const debounced: Handler = (meta) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => ref.current(meta), 300);
    };
    const unsubs = list.map((r) => subscribeRealtime(r, debounced));
    return () => { if (timer) clearTimeout(timer); unsubs.forEach((u) => u()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
