'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  useAnalytics,
  type AnalyticsItemInput,
  type MoneyLike,
  type StorefrontAnalytics,
} from '@shopana/storefront-analytics';
import { useOptionalCheckoutData } from '#checkout/context/CheckoutDataContext';
import type { Checkout } from '#checkout/types/entity';

/**
 * GA4 analytics of the checkout. Every call is a no-op without an `AnalyticsProvider` above the
 * checkout, so the package works the same in a host that does not track.
 */

/** Placement of every checkout event. */
export const CHECKOUT_PLACEMENT = 'checkout';

/** The analytics API with the checkout placement. */
export function useCheckoutAnalytics(): StorefrontAnalytics {
  const analytics = useAnalytics();
  return useMemo(() => analytics.withPlacement(CHECKOUT_PLACEMENT), [analytics]);
}

/**
 * The products of checkout lines: the product (parent) of each purchasable, the purchasable as
 * the variant, the unit price and the quantity. Bundle components are part of their root line.
 */
export function checkoutAnalyticsItems(
  lines: readonly Checkout.Line[]
): AnalyticsItemInput[] {
  return lines.map((line) => {
    const product = line.purchasable.product;
    const variantTitle = line.purchasable.title;
    return {
      productId: product?.id ?? line.purchasableId,
      variantId: line.purchasableId,
      name: product?.title ?? line.title,
      variantTitle:
        variantTitle && variantTitle !== product?.title ? variantTitle : null,
      price: line.cost.unitPrice,
      quantity: line.quantity,
    };
  });
}

/** What the ecommerce events of a checkout carry: its items and its totals. */
export interface CheckoutAnalyticsSnapshot {
  items: AnalyticsItemInput[];
  /** What the buyer pays. */
  value: MoneyLike;
  /** Shipping charged at checkout; `null` while no delivery is chosen. */
  shipping: MoneyLike | null;
  tax: MoneyLike;
  /** Applied promo codes, comma-separated; `null` without one. */
  coupon: string | null;
  paymentType: string | null;
}

export function checkoutAnalyticsSnapshot(
  checkout: Checkout.Checkout
): CheckoutAnalyticsSnapshot {
  const charged = checkout.deliveryGroups.flatMap((group) =>
    group.shipping ? [group.shipping.total] : []
  );
  const coupons = checkout.promoCodes
    .filter((code) => code.status === 'APPLIED')
    .map((code) => code.code);
  return {
    items: checkoutAnalyticsItems(checkout.lines),
    value: checkout.cost.totalAmount,
    shipping: charged.length
      ? {
          amount: charged.reduce((sum, money) => sum + Number(money.amount), 0),
          currencyCode: checkout.currencyCode,
        }
      : null,
    tax: checkout.cost.totalTaxAmount,
    coupon: coupons.length ? coupons.join(',') : null,
    paymentType: checkout.payment.selection.method?.code ?? null,
  };
}

/**
 * The snapshot of the checkout on screen at the moment it is called, for events sent after an
 * awaited save (the checkout of the render that started it may be older).
 */
export function useCheckoutAnalyticsSnapshot(): () => CheckoutAnalyticsSnapshot | null {
  const checkout = useOptionalCheckoutData()?.checkout ?? null;
  const latest = useRef(checkout);
  useEffect(() => {
    if (checkout) latest.current = checkout;
  });
  return useCallback(
    () => (latest.current ? checkoutAnalyticsSnapshot(latest.current) : null),
    []
  );
}

/** GA4 `shipping_tier` of a delivery method: its provider and service, e.g. `nova_poshta_warehouse`. */
export function shippingTier(provider: string, code: string): string {
  return `${provider}_${code}`.toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

/** Field name of a validation path (`<groupId>.selectedDeliveryMethod` → `selectedDeliveryMethod`). */
export function analyticsFieldName(path: readonly string[] | string): string {
  const parts = typeof path === 'string' ? path.split('.') : path;
  const last = parts[parts.length - 1] ?? '';
  return String(last).replace(/\[\d+\]/g, '');
}

const SENT_KEY = 'shopana:checkout:analytics-sent';
const sentInPage = new Set<string>();

/**
 * Whether an event keyed by `key` (e.g. `begin_checkout:<checkoutId>`) is sent for the first time
 * in this browser tab: once per page, and across reloads while the session storage works.
 */
export function firstAnalyticsEvent(key: string): boolean {
  if (sentInPage.has(key)) return false;
  sentInPage.add(key);
  try {
    const stored: unknown = JSON.parse(
      window.sessionStorage.getItem(SENT_KEY) ?? '[]'
    );
    const sent = Array.isArray(stored) ? (stored as unknown[]) : [];
    if (sent.includes(key)) return false;
    window.sessionStorage.setItem(
      SENT_KEY,
      JSON.stringify([...sent, key].slice(-200))
    );
  } catch {
    // Without session storage the page guard alone applies.
  }
  return true;
}

const ORDER_KEY_PREFIX = 'shopana:checkout:analytics-order:';
/** A snapshot older than this belongs to an order nobody comes back to. */
const ORDER_SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Keeps what the checkout looked like when the buyer placed it: the return page of a payment
 * provider has no checkout to read the lines from, and `purchase` needs them.
 */
export function rememberOrderSnapshot(
  checkoutId: string,
  snapshot: CheckoutAnalyticsSnapshot
): void {
  try {
    window.localStorage.setItem(
      ORDER_KEY_PREFIX + checkoutId,
      JSON.stringify({ savedAt: Date.now(), snapshot })
    );
  } catch {
    // Without storage the return page sends no purchase; the checkout page still does.
  }
}

function takeOrderSnapshot(
  checkoutId: string
): CheckoutAnalyticsSnapshot | null {
  try {
    const key = ORDER_KEY_PREFIX + checkoutId;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    window.localStorage.removeItem(key);
    const stored = JSON.parse(raw) as {
      savedAt?: number;
      snapshot?: CheckoutAnalyticsSnapshot;
    };
    if (
      !stored.snapshot ||
      typeof stored.savedAt !== 'number' ||
      Date.now() - stored.savedAt > ORDER_SNAPSHOT_TTL_MS
    ) {
      return null;
    }
    return stored.snapshot;
  } catch {
    return null;
  }
}

/**
 * Sends `purchase` for an accepted order, from the snapshot kept when it was placed or else from
 * the checkout on screen. The analytics package sends it once per order, also across reloads.
 */
export function trackPurchase(
  analytics: StorefrontAnalytics,
  order: { checkoutId: string | null; orderId: string | null },
  checkout: Checkout.Checkout | null = null
): void {
  if (!order.orderId) return;
  const stored = order.checkoutId ? takeOrderSnapshot(order.checkoutId) : null;
  const snapshot =
    stored ??
    (checkout && checkout.id === order.checkoutId
      ? checkoutAnalyticsSnapshot(checkout)
      : null);
  if (!snapshot || snapshot.items.length === 0) return;
  analytics.purchase({
    id: order.orderId,
    items: snapshot.items,
    value: snapshot.value,
    shipping: snapshot.shipping,
    tax: snapshot.tax,
    coupon: snapshot.coupon,
  });
}

/** Sends `payment_failed` for a failed payment: the provider and the failure code, never its text. */
export function trackPaymentFailed(
  analytics: StorefrontAnalytics,
  failure: { providerCode: string | null; code: string; category?: string } | null
): void {
  analytics.track('payment_failed', {
    provider: failure?.providerCode ?? undefined,
    reason: failure?.code ?? failure?.category ?? undefined,
  });
}
