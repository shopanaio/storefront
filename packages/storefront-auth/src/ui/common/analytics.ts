'use client';

import { useEffect, useRef } from 'react';
import { useAnalytics } from '@shopana/storefront-analytics';

/**
 * Sends `login_step_view` each time the sign-in shows another step (`identify`, `code`,
 * `sign_up`, ...); null while it shows none. A no-op without analytics.
 */
export function useLoginStepView(step: string | null): void {
  const analytics = useAnalytics();
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    if (step) analytics.track('login_step_view', { step });
  }, [step, analytics]);
}
