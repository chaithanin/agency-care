import { io, Socket } from 'socket.io-client';
import { useEffect, useRef } from 'react';
import { tokenStore } from '../api/client';

// ── Real-time client — ฟังสัญญาณ 'data:changed' จาก backend แล้วให้หน้าที่ subscribe refetch ──
type Handler = (meta?: unknown) => void;
const subscribers = new Map<string, Set<Handler>>();
let socket: Socket | null = null;

function dispatch(resource: string, meta: unknown) {
  const run = (h: Handler) => { try { h(meta); } catch { /* ignore handler error */ } };
  subscribers.get(resource)?.forEach(run);
  subscribers.get('*')?.forEach(run); // '*' = ฟังทุก resource
}

/** เชื่อมต่อ socket (เรียกหลัง login) — websocket-only เพื่อเลี่ยง session-affinity บน Cloud Run */
export function connectRealtime() {
  if (socket) return;
  const token = tokenStore.access;
  if (!token) return;
  // base override: ถ้ามี VITE_API_BASE_URL แบบ absolute ให้ต่อไป host เดียวกัน, ปกติ = same-origin
  const base = import.meta.env.VITE_API_BASE_URL as string | undefined;
  const url = base && /^https?:\/\//.test(base) ? base.replace(/\/api\/?$/, '') : undefined;
  socket = io(url ?? '/', {
    transports: ['websocket'],
    auth: { token },
    reconnection: true,
    reconnectionDelay: 1500,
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
