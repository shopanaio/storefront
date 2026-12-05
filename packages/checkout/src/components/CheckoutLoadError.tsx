'use client';

import { Button, Result } from 'antd';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import { useCheckoutAnalytics } from '#checkout/analytics';
import { PlacementScreen } from '#checkout/components/result/PlacementScreen';

/** The checkout could not be loaded (decision 5.3): a message and a way to try again. */
export const CheckoutLoadError = ({
  brand,
  onRetry,
}: {
  brand?: ReactNode;
  onRetry: () => void;
}) => {
  const t = useTranslations('Checkout');
  const analytics = useCheckoutAnalytics();
  // The checkout cannot go on: one exception each time the message is shown.
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    analytics.exception('CHECKOUT_LOAD_FAILED', true);
  }, [analytics]);
  return (
    <PlacementScreen brand={brand}>
      <Result
        status="warning"
        title={t('checkout-load-error')}
        extra={
          <Button type="primary" size="large" onClick={onRetry}>
            {t('retry')}
          </Button>
        }
      />
    </PlacementScreen>
  );
};
