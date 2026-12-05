'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AuthInlineHandle } from '@shopana/storefront-auth/ui';
import { useAnalytics } from '@shopana/storefront-analytics';
import { CheckoutSignInContext } from '#checkout/context/CheckoutSignInContext';
import type { CheckoutSignInValue } from '#checkout/context/CheckoutSignInContext';
import { useCheckoutTheme } from '#checkout/theme';
import { CheckoutAuthDialog } from './CheckoutAuth';

export interface CheckoutSignInProviderProps {
  /** The sign-in stands in place of the contact (`useSignInRequired`). */
  required: boolean;
  /** The dialog is open from the start (a story of it). */
  defaultOpen?: boolean;
  children: ReactNode;
}

/**
 * The one sign-in of the checkout page and `requestSignIn()` for everything that leads to it.
 * While the sign-in is required it is the inline form in place of the contact; otherwise, with
 * customer accounts (`theme.customerAccountsEnabled`), the sign-in dialog mounted here.
 */
export const CheckoutSignInProvider = ({
  required,
  defaultOpen = false,
  children,
}: CheckoutSignInProviderProps) => {
  const { customerAccountsEnabled } = useCheckoutTheme();
  const inlineRef = useRef<AuthInlineHandle>(null);
  const [open, setOpen] = useState(defaultOpen);
  const dialog = customerAccountsEnabled && !required;

  const requestSignIn = useCallback(() => {
    if (required) {
      const inline = inlineRef.current;
      inline?.element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      inline?.focus({ preventScroll: true });
    } else if (dialog) {
      setOpen(true);
    }
  }, [required, dialog]);
  const close = useCallback(() => setOpen(false), []);

  // A sign-in prompt of the checkout: the required inline form once, the dialog each opening.
  const analytics = useAnalytics();
  const inlineTrackedRef = useRef(false);
  useEffect(() => {
    if (!required || inlineTrackedRef.current) return;
    inlineTrackedRef.current = true;
    analytics.track('login_prompt_view', { trigger: 'checkout', placement: 'checkout' });
  }, [required, analytics]);
  useEffect(() => {
    if (dialog && open) {
      analytics.track('login_prompt_view', { trigger: 'checkout', placement: 'checkout' });
    }
  }, [dialog, open, analytics]);

  const value = useMemo<CheckoutSignInValue>(
    () => ({ required, requestSignIn, inlineRef }),
    [required, requestSignIn]
  );
  return (
    <CheckoutSignInContext.Provider value={value}>
      {children}
      {dialog ? <CheckoutAuthDialog open={open} onClose={close} /> : null}
    </CheckoutSignInContext.Provider>
  );
};
