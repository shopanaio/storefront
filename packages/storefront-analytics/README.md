# @shopana/storefront-analytics

GA4 analytics of Shopana storefront themes on top of [`@shopana/ga`](../../vendor/ga)
(submodule `vendor/ga`, branch `shopana-internal`): typed events, conversion of Storefront API
IDs to Catalog UUIDs, list impressions and page views.

The Shopana GA4 app (`internal/apps/google-analytics`) reads back what this package sends:
`page_view`, `view_item`, `view_item_list`, `select_item`, `view_category`, `view_cart`,
`add_to_cart`, `begin_checkout`, `purchase`, with the event-scoped dimensions
`shopana_product_id` and `shopana_category_id` and `items[].item_id` / `item_category` as Catalog
UUIDs. One Global ID or SKU there fails the import of the whole day, so the package converts IDs
and drops items that are no Catalog product.

## Setup

```tsx
import { AnalyticsProvider, usePageViewTracking } from '@shopana/storefront-analytics';

<AnalyticsProvider measurementId={process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID} debug={false}>
  <PageViewTracker /> {/* calls usePageViewTracking(pathname + search, pageType) */}
  {children}
</AnalyticsProvider>;
```

Without a measurement ID nothing is loaded and every call is a no-op, as it is outside the
provider (packages such as `@shopana/checkout` call the API unconditionally).

- Consent Mode v2 is `granted` by default (the storefront has no consent banner).
- gtag sends no page views of its own (`send_page_view: false`): `usePageViewTracking` sends one
  per address change and sets `page_type` of every event while rendering, so a new page's events
  carry it. Turn off "page changes based on browser history events" in the GA4 enhanced
  measurement settings to avoid double page views.
- `surface` is `pwa` in an installed app window, else `web`.
- A purchase is sent once per order ID; the IDs are kept in `localStorage` for 24 hours.

## Use

```tsx
const analytics = useAnalytics();

analytics.viewItem({ productId: product.id, variantId, name, categoryId, price });
analytics.addToCart([{ productId, variantId, price, quantity: 2 }], { list });
analytics.track('filter_apply', { filter_name: 'brand', active_filters_count: 2 });
```

- `AnalyticsListProvider` (id, name, categoryId, resetKey) around a list; `useItemImpression`
  gives a card its ref (one `view_item_list` per product once it is half visible for a second);
  `useSelectItem` sends `select_item` in that list.
- `AnalyticsPlacement` sets `placement` of the events below it.
- Custom events are listed with their parameters in `src/events.ts` (`CustomEvents`); `track`
  accepts nothing else.

Never send what a person typed (messages, reviews, addresses, phones, emails). Parameter names
with `auth`, `card`, `token`, `session_id`, `password` or `secret` are dropped by the client.
