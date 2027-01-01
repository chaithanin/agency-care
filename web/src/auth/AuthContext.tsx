import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, tokenStore } from '../api/client';
import { connectRealtime, disconnectRealtime } from '../realtime/realtime';
import { forgetReturnPath } from '../utils/navMemory';

export type Role = 'manager' | 'super_admin' | 'admin' | 'closer' | 'sales' | 'hr' | 'marketing'
  // ชุดใหม่ — role = สิทธิ์เข้าระบบเท่านั้น (แผนก/ตำแหน่งอยู่ที่ Department/Position)
  | 'staff' | 'read_only' | 'agency_user';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;           // permanent role
  activeRole: Role;     // current active role (for UI scoping)
  additionalRoles: Role[];
  isImpersonated?: boolean;
  impersonatorId?: string;
  impersonatorName?: string;
  // `lineUserId` is already in the /auth/me payload; the type simply did not carry it.
  // Null or absent means this person has not linked LINE and gets no notifications there.
  employee?: { id: string; code: string; zone?: string; position?: string; lineUserId?: string | null; department?: { code: string } | null } | null;
  /**
   * What is switched off on the server (owner, 2026-10-26). Absent on an old cached payload, so
   * every reader must default to SHOWING — a flag that goes missing should not blank a feature,
   * and the server 404s the data anyway, which is the real fence.
   */
  features?: { respondIo?: boolean; omnichannel?: boolean };
}

/**
 * Is a feature on? Unknown means on, because the server refuses the data regardless and a missing
 * flag must never be the thing that hides a working page.
 */
export const featureOn = (user: AuthUser | null, key: 'respondIo' | 'omnichannel'): boolean =>
  user?.features?.[key] !== false;

interface AuthCtx {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  switchRole: (role: Role) => Promise<void>;
  startImpersonation: (targetId: string) => Promise<{ targetName: string }>;
  stopImpersonation: () => void;
}

const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (tokenStore.access) {
        try {
          const { data } = await api.get('/auth/me');
          setUser(data);
        } catch {
          tokenStore.clear();
        }
      }
      setLoading(false);
    })();
  }, []);

  // Connect/disconnect the real-time socket based on login state (reconnect when the token changes from switch-role/impersonate)
  useEffect(() => {
    if (user) { disconnectRealtime(); connectRealtime(); }
    else disconnectRealtime();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.isImpersonated, user?.activeRole]);

  const login = async (email: string, password: string) => {
    const { data } = await api.post('/auth/login', { email, password });
    tokenStore.set(data.accessToken, data.refreshToken);
    const me = await api.get('/auth/me');
    setUser(me.data);
  };

  const logout = () => {
    // Signing out on purpose: the next sign-in starts at Home, not on this page
    forgetReturnPath();
    // Clear impersonation state too
    sessionStorage.removeItem('orig_access');
    sessionStorage.removeItem('orig_refresh');
    tokenStore.clear();
    setUser(null);
    window.location.href = '/login';
  };

  const switchRole = async (role: Role) => {
    const { data } = await api.patch('/auth/switch-role', { role });
    tokenStore.set(data.accessToken, data.refreshToken);
    const me = await api.get('/auth/me');
    setUser(me.data);
  };

  const startImpersonation = async (targetId: string) => {
    const { data } = await api.post(`/auth/impersonate/${targetId}`);
    // Save original tokens to restore later
    sessionStorage.setItem('orig_access', tokenStore.access ?? '');
    sessionStorage.setItem('orig_refresh', tokenStore.refresh ?? '');
    // Switch to impersonation token (no refresh token for impersonation)
    tokenStore.set(data.impersonateToken, '');
    const me = await api.get('/auth/me');
    setUser(me.data);
    return { targetName: data.targetName as string };
  };

  const stopImpersonation = () => {
    const origAccess = sessionStorage.getItem('orig_access') ?? '';
    const origRefresh = sessionStorage.getItem('orig_refresh') ?? '';
    sessionStorage.removeItem('orig_access');
    sessionStorage.removeItem('orig_refresh');
    tokenStore.set(origAccess, origRefresh);
    api
      .get('/auth/me')
      .then((me) => setUser(me.data))
      .catch(() => {
        tokenStore.clear();
        setUser(null);
        window.location.href = '/login';
      });
  };

  return (
    <Ctx.Provider value={{ user, loading, login, logout, switchRole, startImpersonation, stopImpersonation }}>
      {children}
    </Ctx.Provider>
  );
}
