import type { AnalyticsClient, GATracker, TrackOptions } from '@shopana/ga';
import { toCatalogUuid, type CatalogEntity } from './catalogId';
import type {
  AnalyticsPageType,
  CommonEventParams,
  CustomEventName,
  CustomEvents,
} from './events';
import {
  currencyOf,
  itemsValue,
  moneyAmount,
  toGaItem,
  type AnalyticsItemInput,
  type AnalyticsList,
  type AnalyticsPromotion,
  type GaItem,
  type MoneyLike,
} from './items';

/** The live client behind a provider; absent where analytics is off. */
export interface AnalyticsCore {
  client: AnalyticsClient;
  tracker: GATracker;
  /** Currency when items carry none (the store's). */
  currency: string;
  /** The type of the page on screen, sent as `page_type` with every event. */
  page: { readonly current: AnalyticsPageType | null };
  setPageType(pageType: AnalyticsPageType): void;
  debug: boolean;
}

/** What a call site adds to every event it sends. */
export interface AnalyticsDefaults {
  placement?: string;
}

/** Parameters that name a Catalog entity, sent as its UUID. */
const CATALOG_PARAMS: Readonly<Record<string, CatalogEntity | undefined>> = {
  shopana_product_id: 'product',
  shopana_category_id: 'category',
  item_variant: 'variant',
};

/** Events that may precede leaving the site (a payment redirect): sent at once. */
const FLUSH: TrackOptions = { forceFlush: true };

type Params = Record<string, unknown>;

/**
 * The storefront analytics API. Every method is fire-and-forget: it never throws and does
 * nothing where no provider or measurement ID is set (tests, editor, other themes).
 */
export class StorefrontAnalytics {
  constructor(
    private readonly core: AnalyticsCore | null,
    private readonly defaults: AnalyticsDefaults = {}
  ) {}

  /** Whether events are sent at all. */
  get enabled(): boolean {
    return this.core !== null;
  }

  /** The same API with another default placement. */
  withPlacement(placement: string): StorefrontAnalytics {
    return new StorefrontAnalytics(this.core, { ...this.defaults, placement });
  }

  // Page

  /** A page view (`page_type` comes from the page on screen, as for every event). */
  pageView(page: {
    location?: string;
    title?: string;
    referrer?: string;
  }): void {
    this.run((core) =>
      core.tracker.pageView({
        location: page.location?.slice(0, 1000),
        title: page.title?.slice(0, 300),
        referrer: page.referrer?.slice(0, 420),
        extraParams: this.params(),
      })
    );
  }

  /** The user's ID (a customer UUID or Global ID), `null` after sign-out. */
  setUser(customerId: string | null): void {
    this.run((core) => {
      const userId = customerId
        ? (toCatalogUuid(customerId, 'customer') ??
          toCatalogUuid(customerId, 'user') ??
          null)
        : null;
      core.tracker.setUserId(userId);
    });
  }

  setUserProperties(
    properties: Record<string, string | number | boolean | null>
  ): void {
    this.run((core) => core.tracker.setUserProperties(properties));
  }

  // Products and lists (the Shopana GA4 app reads these)

  /** A product page or a product shown on its own. */
  viewItem(item: AnalyticsItemInput, params: CommonEventParams = {}): void {
    this.withItems([item], {}, (core, items) =>
      core.tracker.viewItem({
        currency: this.currency(core, [item]),
        value: itemsValue([item]),
        items,
        extraParams: this.params({
          shopana_product_id: items[0]!.item_id,
          ...params,
        }),
      })
    );
  }

  /** One product shown in a list: one event per product, as the GA4 app counts them. */
  viewItemList(
    item: AnalyticsItemInput,
    list: AnalyticsList,
    index?: number,
    params: CommonEventParams = {}
  ): void {
    this.withItems([item], { list, index }, (core, items) =>
      core.tracker.viewItemList({
        item_list_id: list.id,
        item_list_name: list.name ?? undefined,
        items,
        extraParams: this.params({
          shopana_product_id: items[0]!.item_id,
          ...params,
        }),
      })
    );
  }

  /** A product chosen from a list. */
  selectItem(
    item: AnalyticsItemInput,
    list: AnalyticsList,
    index?: number,
    params: CommonEventParams = {}
  ): void {
    this.withItems([item], { list, index }, (core, items) =>
      core.tracker.selectItem({
        item_list_id: list.id,
        item_list_name: list.name ?? undefined,
        items,
        extraParams: this.params({
          shopana_product_id: items[0]!.item_id,
          ...params,
        }),
      })
    );
  }

  /** A category page of the Catalog (not a collection, vendor or selection). */
  viewCategory(category: { id: string; name?: string | null }): void {
    const categoryId = toCatalogUuid(category.id, 'category');
    if (!categoryId) return;
    this.track('view_category', {
      shopana_category_id: categoryId,
      category_name: category.name ?? undefined,
    });
  }

  // Cart

  /**
   * Products put in the cart: one event per product, as the GA4 app attributes them.
   *
   * @param options.categoryId - The category the user came from; else the product's own.
   */
  addToCart(
    items: readonly AnalyticsItemInput[],
    options: {
      list?: AnalyticsList | null;
      categoryId?: string | null;
      params?: CommonEventParams;
    } = {}
  ): void {
    for (const input of items) {
      this.withItems([input], { list: options.list }, (core, gaItems) => {
        const categoryId =
          toCatalogUuid(options.categoryId, 'category') ??
          toCatalogUuid(input.categoryId, 'category');
        return core.tracker.addToCart({
          currency: this.currency(core, [input]),
          value: itemsValue([input]),
          items: gaItems,
          extraParams: this.params({
            shopana_product_id: gaItems[0]!.item_id,
            shopana_category_id: categoryId ?? undefined,
            ...options.params,
          }),
        });
      });
    }
  }

  /** Products (or units of them) taken out of the cart: one event per product. */
  removeFromCart(
    items: readonly AnalyticsItemInput[],
    params: CommonEventParams = {}
  ): void {
    for (const input of items) {
      this.withItems([input], {}, (core, gaItems) =>
        core.tracker.removeFromCart({
          currency: this.currency(core, [input]),
          value: itemsValue([input]),
          items: gaItems,
          extraParams: this.params({
            shopana_product_id: gaItems[0]!.item_id,
            ...params,
          }),
        })
      );
    }
  }

  viewCart(
    items: readonly AnalyticsItemInput[],
    options: {
      value?: MoneyLike | number | null;
      params?: CommonEventParams;
    } = {}
  ): void {
    this.withItems(items, {}, (core, gaItems) =>
      core.tracker.viewCart({
        currency: this.currency(core, items),
        value: moneyAmount(options.value) ?? itemsValue(items),
        items: gaItems,
        extraParams: this.params(options.params),
      })
    );
  }

  // Checkout

  beginCheckout(
    items: readonly AnalyticsItemInput[],
    options: {
      value?: MoneyLike | number | null;
      coupon?: string | null;
      params?: CommonEventParams;
    } = {}
  ): void {
    this.withItems(items, {}, (core, gaItems) =>
      core.client.track(
        {
          name: 'begin_checkout',
          params: {
            currency: this.currency(core, items),
            value: moneyAmount(options.value) ?? itemsValue(items),
            coupon: options.coupon ?? undefined,
            items: gaItems,
            ...this.params(options.params),
          },
        },
        FLUSH
      )
    );
  }

  addShippingInfo(
    items: readonly AnalyticsItemInput[],
    options: {
      shippingTier: string;
      value?: MoneyLike | number | null;
      coupon?: string | null;
      params?: CommonEventParams;
    }
  ): void {
    this.withItems(items, {}, (core, gaItems) =>
      core.tracker.addShippingInfo({
        currency: this.currency(core, items),
        value: moneyAmount(options.value) ?? itemsValue(items),
        coupon: options.coupon ?? undefined,
        shipping_tier: options.shippingTier,
        items: gaItems,
        extraParams: this.params(options.params),
      })
    );
  }

  addPaymentInfo(
    items: readonly AnalyticsItemInput[],
    options: {
      paymentType: string;
      value?: MoneyLike | number | null;
      coupon?: string | null;
      params?: CommonEventParams;
    }
  ): void {
    this.withItems(items, {}, (core, gaItems) =>
      core.client.track(
        {
          name: 'add_payment_info',
          params: {
            currency: this.currency(core, items),
            value: moneyAmount(options.value) ?? itemsValue(items),
            coupon: options.coupon ?? undefined,
            payment_type: options.paymentType,
            items: gaItems,
            ...this.params(options.params),
          },
        },
        FLUSH
      )
    );
  }

  /**
   * A placed order, once per order ID (also across reloads of the confirmation page).
   *
   * @param order.id - The order's Global ID or UUID: `transaction_id` is its UUID.
   */
  purchase(order: {
    id: string;
    items: readonly AnalyticsItemInput[];
    value?: MoneyLike | number | null;
    shipping?: MoneyLike | number | null;
    tax?: MoneyLike | number | null;
    coupon?: string | null;
    params?: CommonEventParams;
  }): void {
    const transactionId = toCatalogUuid(order.id, 'order') ?? order.id;
    this.withItems(order.items, {}, (core, gaItems) =>
      core.tracker.purchase({
        transactionId,
        currency: this.currency(core, order.items),
        value: moneyAmount(order.value) ?? itemsValue(order.items),
        shipping: moneyAmount(order.shipping) ?? undefined,
        tax: moneyAmount(order.tax) ?? undefined,
        coupon: order.coupon ?? undefined,
        items: gaItems,
        extraParams: this.params(order.params),
      })
    );
  }

  // Other standard events

  addToWishlist(
    item: AnalyticsItemInput,
    params: CommonEventParams = {}
  ): void {
    this.withItems([item], {}, (core, items) =>
      core.tracker.addToWishlist({
        currency: this.currency(core, [item]),
        value: itemsValue([item]),
        items,
        extraParams: this.params({
          shopana_product_id: items[0]!.item_id,
          ...params,
        }),
      })
    );
  }

  viewPromotion(
    promotion: AnalyticsPromotion,
    params: CommonEventParams = {}
  ): void {
    this.promotion('view', promotion, params);
  }

  selectPromotion(
    promotion: AnalyticsPromotion,
    params: CommonEventParams = {}
  ): void {
    this.promotion('select', promotion, params);
  }

  search(
    search: { term: string; method?: 'text' | 'voice' | 'suggestion' },
    params: CommonEventParams = {}
  ): void {
    const term = search.term.trim();
    if (!term) return;
    this.run((core) =>
      core.tracker.search({
        search_term: term.slice(0, 100),
        extraParams: this.params({ search_method: search.method, ...params }),
      })
    );
  }

  viewSearchResults(
    search: { term: string; resultsCount?: number | null },
    params: CommonEventParams = {}
  ): void {
    const term = search.term.trim();
    if (!term) return;
    this.run((core) =>
      core.tracker.trackEvent(
        'view_search_results',
        this.params({
          search_term: term.slice(0, 100),
          results_count: search.resultsCount ?? undefined,
          ...params,
        })
      )
    );
  }

  login(method: string, params: CommonEventParams = {}): void {
    this.run((core) =>
      core.tracker.trackAuth('login', { method, ...this.params(params) })
    );
  }

  signUp(method: string, params: CommonEventParams = {}): void {
    this.run((core) =>
      core.tracker.trackAuth('sign_up', { method, ...this.params(params) })
    );
  }

  generateLead(source: string, params: CommonEventParams = {}): void {
    this.run((core) =>
      core.tracker.generateLead({
        currency: core.currency,
        extraParams: this.params({ lead_source: source, ...params }),
      })
    );
  }

  /** An error the user met: a code or short description, never personal data. */
  exception(description: string, fatal = false): void {
    this.run((core) =>
      core.tracker.exception({
        description: description.slice(0, 100),
        fatal,
        extraParams: this.params(),
      })
    );
  }

  /** A storefront event of the registry (`CustomEvents`). */
  track<E extends CustomEventName>(
    name: E,
    params: CustomEvents[E] & CommonEventParams = {} as CustomEvents[E] &
      CommonEventParams
  ): void {
    this.run((core) => core.tracker.trackEvent(name, this.params(params)));
  }

  // Internals

  private promotion(
    kind: 'view' | 'select',
    promotion: AnalyticsPromotion,
    params: CommonEventParams
  ): void {
    this.run((core) => {
      const event = {
        promotion_id: promotion.id.slice(0, 100),
        promotion_name: promotion.name?.slice(0, 100),
        creative_name: promotion.creativeName?.slice(0, 100),
        creative_slot: promotion.creativeSlot?.slice(0, 100),
        extraParams: this.params(params),
      };
      return kind === 'view'
        ? core.tracker.viewPromotion(event)
        : core.tracker.selectPromotion(event);
    });
  }

  /** Converts the items and runs `send` only when at least one is a Catalog product. */
  private withItems(
    inputs: readonly AnalyticsItemInput[],
    context: {
      list?: AnalyticsList | null;
      index?: number | null;
      promotion?: AnalyticsPromotion | null;
    },
    send: (core: AnalyticsCore, items: GaItem[]) => Promise<unknown> | void
  ): void {
    this.run((core) => {
      const items: GaItem[] = [];
      inputs.forEach((input, offset) => {
        const item = toGaItem(input, {
          ...context,
          index:
            context.index === undefined || context.index === null
              ? undefined
              : context.index + offset,
        });
        if (item) {
          items.push(item);
        } else if (core.debug) {
          console.warn(
            '[analytics] item skipped: no Catalog product ID',
            input.productId
          );
        }
      });
      if (items.length === 0) return;
      return send(core, items);
    });
  }

  private params(params: CommonEventParams = {}): Params {
    const result: Params = {};
    const merged = {
      page_type: this.core?.page.current ?? undefined,
      placement: this.defaults.placement,
      ...params,
    };
    for (const [key, raw] of Object.entries(merged)) {
      // Catalog references go out as UUIDs whatever ID a theme passes (the GA4 app needs
      // them so); one that is no such entity is left out.
      const entity = CATALOG_PARAMS[key];
      const value =
        entity && typeof raw === 'string' ? toCatalogUuid(raw, entity) : raw;
      if (value !== undefined && value !== null && value !== '') {
        result[key] = typeof value === 'string' ? value.slice(0, 100) : value;
      }
    }
    return result;
  }

  private currency(
    core: AnalyticsCore,
    items: readonly AnalyticsItemInput[]
  ): string {
    return currencyOf(items) ?? core.currency;
  }

  private run(action: (core: AnalyticsCore) => Promise<unknown> | void): void {
    const core = this.core;
    if (!core) return;
    try {
      const result = action(core);
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        (result as Promise<unknown>).catch((error: unknown) => {
          if (core.debug) console.warn('[analytics]', error);
        });
      }
    } catch (error) {
      if (core.debug) console.warn('[analytics]', error);
    }
  }
}
