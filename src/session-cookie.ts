import type { CookieOptions } from '@supabase/ssr'
import { isLocalDevEnvironment } from './config'

// Why: each app owns a separate session cookie family (PLT-28).
export function getChildCookieName(): string {
  return isLocalDevEnvironment() ? 'holy-app-auth-local' : '__Host-holy-app-auth'
}

export function handoffCookieNames(): { state: string; attempt: string } {
  return isLocalDevEnvironment()
    ? { state: 'hub-handoff-state-local', attempt: 'hub-handoff-attempt-local' }
    : { state: '__Host-hub-handoff-state', attempt: '__Host-hub-handoff-attempt' }
}

// Why: match the base and numbered chunks using the session library's chunk rule (PLT-28).
function matchesCookieName(name: string, base: string): boolean {
  return name === base || (
    name.startsWith(`${base}.`) && /^(0|[1-9][0-9]*)$/.test(name.slice(base.length + 1))
  )
}

export function isChildSessionCookie(name: string): boolean {
  return matchesCookieName(name, getChildCookieName())
}

export function isLegacyChildSessionCookie(name: string): boolean {
  return matchesCookieName(name, 'holy-app-auth')
}

export function hasChildSessionCookie(cookies: { name: string }[]): boolean {
  return cookies.some((cookie) => isChildSessionCookie(cookie.name))
}

// Why: deployed __Host- cookies require Secure, Path=/ and no Domain on writes and deletes (PLT-28).
export function childCookieOptions(isSecure: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isLocalDevEnvironment() ? isSecure : true,
    path: '/',
  }
}

export function handoffCookieOptions(isSecure: boolean, maxAge: number): CookieOptions {
  return { ...childCookieOptions(isSecure), maxAge }
}

// Why: the proxy tells the page its renewal was just refused, so the page does
// not spend the same rate limit on a second try (CLA-21).
export const SESSION_STATE_HEADER = 'x-holy-auth-session'
