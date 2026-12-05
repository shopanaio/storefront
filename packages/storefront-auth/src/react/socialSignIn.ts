'use client';

import { useEffect } from 'react';
import { useAnalytics } from '@shopana/storefront-analytics';
import { useSessionStatus } from '@shopana/storefront-sdk/modules/session/react';

/**
 * A sign-in through a social provider leaves the page and comes back to it with a session. The
 * provider is kept for the tab until then, so that the `login` event of analytics names it on
 * the return (`oauth_<provider>`).
 */
const STORAGE_KEY = 'shopana:social-sign-in';
/** A return later than this is another visit: it is not counted. */
const SOCIAL_SIGN_IN_TTL_MS = 15 * 60 * 1000;

/** The buyer leaves for `provider` to sign in. */
export function rememberSocialSignIn(provider: string): void {
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ provider, at: Date.now() })
    );
  } catch {
    // Without storage the return is not counted.
  }
}

/** No sign-in through a provider is under way: it failed, or a headless step started. */
export function forgetSocialSignIn(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing kept.
  }
}

/** The provider of the sign-in under way, removed; null when there is none or it expired. */
function takeSocialSignIn(): string | null {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (!stored) return null;
    sessionStorage.removeItem(STORAGE_KEY);
    const value: unknown = JSON.parse(stored);
    if (typeof value !== 'object' || value === null) return null;
    const { provider, at } = value as { provider?: unknown; at?: unknown };
    return typeof provider === 'string' &&
      typeof at === 'number' &&
      Date.now() - at <= SOCIAL_SIGN_IN_TTL_MS
      ? provider
      : null;
  } catch {
    return null;
  }
}

/**
 * Sends `login` (`oauth_<provider>`) once the buyer is back from the provider with a session;
 * back without one (cancelled, failed), the sign-in is forgotten. A no-op without analytics.
 */
export function useSocialSignInTracking(): void {
  const status = useSessionStatus();
  const analytics = useAnalytics();
  useEffect(() => {
    if (status === 'anonymous') forgetSocialSignIn();
    if (status !== 'authenticated') return;
    const provider = takeSocialSignIn();
    if (provider) analytics.login(`oauth_${provider}`);
  }, [status, analytics]);
}
