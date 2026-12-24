import { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { forgetReturnPath, peekReturnPath, rememberReturnPath } from '../utils/navMemory';

/**
 * Signing in again returns to the page that was open (2026-12-24, part of "Back must not
 * unexpectedly redirect to the dashboard").
 *
 * A session that runs out reloads the app on /login (api/client `exitToLogin`), and a link opened
 * while signed out was sent there too; signing in then always landed on Home, so the record being
 * worked on, its list and its filters were all somewhere else. The address is noted first, and
 * taken back after signing in. Signing out on purpose forgets it (AuthContext `logout`).
 */

/** Signed out, on an address that needs a session: note it, then go to the sign-in page. */
export function ToSignIn() {
  const loc = useLocation();
  rememberReturnPath(`${loc.pathname}${loc.search}${loc.hash}`);
  return <Navigate to="/login" replace />;
}

/** Signed in, still on /login: go where the session was, or Home as before. */
export function AfterSignIn() {
  useEffect(() => { forgetReturnPath(); }, []);
  return <Navigate to={peekReturnPath() ?? '/'} replace />;
}
