import { useEffect, useRef } from 'react';
import type { CustomEvents } from '@shopana/storefront-analytics';
import {
  analyticsFieldName,
  checkoutAnalyticsSnapshot,
  firstAnalyticsEvent,
  useCheckoutAnalytics,
} from '#checkout/analytics';
import { useCheckoutData } from '#checkout/context/CheckoutDataContext';
import { CheckoutEvent, onCheckoutEvent } from '#checkout/state/checkoutBus';
import { useCheckoutStore } from '#checkout/state/checkoutStore';
import { SectionId } from '#checkout/state/interface';
import { usePlacementPhase } from '#checkout/state/placement/placementStore';
import type { Checkout } from '#checkout/types/entity';

type AnalyticsSection = CustomEvents['checkout_section_complete']['section'];

/** Sections that are complete once their required data is valid. */
const REQUIRED_SECTIONS: readonly AnalyticsSection[] = [
  SectionId.Contact,
  SectionId.Recipient,
  SectionId.Address,
  SectionId.Delivery,
  SectionId.Payment,
];

/**
 * Optional sections are always valid: they are complete once the buyer used them (an applied
 * code, a redemption or reward, a note).
 */
const optionalComplete: Record<
  Extract<AnalyticsSection, 'promo' | 'loyalty' | 'comment'>,
  (checkout: Checkout.Checkout) => boolean
> = {
  promo: (checkout) =>
    checkout.promoCodes.some((code) => code.status === 'APPLIED'),
  loyalty: (checkout) =>
    checkout.loyaltyRedemption !== null || checkout.loyaltyRewardId !== null,
  comment: (checkout) => Boolean(checkout.customerNote?.trim()),
};

/** Most validation errors sent for one press of the submit button. */
const MAX_VALIDATION_EVENTS = 10;

/**
 * Checkout-wide GA4 events: `begin_checkout` once the lines are loaded, the first completion of
 * each section, and the sections that block a submit. Each is sent once per checkout ID.
 */
export function useCheckoutTracking(checkoutId: string | null) {
  const analytics = useCheckoutAnalytics();
  const { checkout } = useCheckoutData();
  const phase = usePlacementPhase();
  const shown = checkout && checkout.id === checkoutId ? checkout : null;

  // The checkout page opened with its lines.
  useEffect(() => {
    if (!shown || shown.lines.length === 0 || phase.name !== 'idle') return;
    if (!firstAnalyticsEvent(`begin_checkout:${shown.id}`)) return;
    const snapshot = checkoutAnalyticsSnapshot(shown);
    analytics.beginCheckout(snapshot.items, {
      value: snapshot.value,
      coupon: snapshot.coupon,
    });
  }, [analytics, shown, phase.name]);

  // Optional sections: complete once used.
  useEffect(() => {
    if (!shown) return;
    for (const [section, complete] of Object.entries(optionalComplete)) {
      if (
        complete(shown) &&
        firstAnalyticsEvent(`section:${shown.id}:${section}`)
      ) {
        analytics.track('checkout_section_complete', {
          section: section as AnalyticsSection,
        });
      }
    }
  }, [analytics, shown]);

  // Required sections: complete once valid while required (a recipient other than the buyer).
  const idRef = useRef(shown?.id ?? null);
  useEffect(() => {
    idRef.current = shown?.id ?? null;
  });
  useEffect(() => {
    const check = (state: ReturnType<typeof useCheckoutStore.getState>) => {
      const id = idRef.current;
      if (!id) return;
      for (const section of REQUIRED_SECTIONS) {
        const entry = state.sections[section as SectionId];
        if (
          entry?.required &&
          entry.status === 'valid' &&
          !entry.busy &&
          firstAnalyticsEvent(`section:${id}:${section}`)
        ) {
          analytics.track('checkout_section_complete', { section });
        }
      }
    };
    check(useCheckoutStore.getState());
    return useCheckoutStore.subscribe(check);
  }, [analytics, shown?.id]);

  // The submit is blocked by sections that are not filled in: field names only, never values.
  useEffect(
    () =>
      onCheckoutEvent(CheckoutEvent.SubmitBlocked, ({ missing }) => {
        const { sections } = useCheckoutStore.getState();
        const events = missing.flatMap<
          CustomEvents['checkout_validation_error']
        >((section) => {
          const fields = Object.keys(sections[section]?.errors ?? {});
          return fields.length
            ? fields.map((field) => ({
                section,
                field: analyticsFieldName(field),
                error_code: 'invalid',
              }))
            : [{ section, field: undefined, error_code: 'missing' }];
        });
        events
          .slice(0, MAX_VALIDATION_EVENTS)
          .forEach((params) =>
            analytics.track('checkout_validation_error', params)
          );
      }),
    [analytics]
  );
}
