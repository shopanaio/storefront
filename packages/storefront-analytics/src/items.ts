import { toCatalogUuid } from './catalogId';

/** Money of the Storefront API: a decimal string in major units and its currency. */
export interface MoneyLike {
  amount: string | number;
  currencyCode?: string | null;
}

/**
 * A product as a theme knows it. IDs may be Global IDs or UUIDs: they are converted to
 * Catalog UUIDs, which the Shopana GA4 app requires.
 */
export interface AnalyticsItemInput {
  /** The product (the parent of a variant). */
  productId: string;
  variantId?: string | null;
  name?: string | null;
  /** The variant's title, e.g. "2 kg". */
  variantTitle?: string | null;
  /** The product's primary category. */
  categoryId?: string | null;
  categoryName?: string | null;
  /** The vendor's name. */
  brand?: string | null;
  /** Price of one unit. */
  price?: MoneyLike | number | null;
  /** Discount of one unit. */
  discount?: MoneyLike | number | null;
  quantity?: number | null;
  coupon?: string | null;
}

/** A list of products on screen: `item_list_id` and `item_list_name` of GA4. */
export interface AnalyticsList {
  /** Stable ID, e.g. `category:<uuid>`, `home:<section>`, `cart_recommendations:<id>`. */
  id: string;
  name?: string | null;
  /**
   * The Catalog category the list shows (a category page): the category of its products
   * that carry none of their own.
   */
  categoryId?: string | null;
}

/** A promotion a product is shown for. */
export interface AnalyticsPromotion {
  id: string;
  name?: string | null;
  creativeName?: string | null;
  creativeSlot?: string | null;
}

/** An item of a GA4 ecommerce event. */
export type GaItem = { item_id: string } & Record<string, string | number>;

/** A money amount as a number of major units; null for a missing or invalid amount. */
export function moneyAmount(
  money: MoneyLike | number | null | undefined
): number | null {
  if (money === null || money === undefined) return null;
  const value =
    typeof money === 'number' ? money : Number.parseFloat(String(money.amount));
  return Number.isFinite(value) ? value : null;
}

/** The currency of the first priced item. */
export function currencyOf(
  items: readonly AnalyticsItemInput[]
): string | null {
  for (const item of items) {
    const price = item.price;
    if (price && typeof price === 'object' && price.currencyCode) {
      return price.currencyCode;
    }
  }
  return null;
}

/** Sum of price × quantity of the items, rounded to cents. */
export function itemsValue(items: readonly AnalyticsItemInput[]): number {
  const total = items.reduce(
    (sum, item) => sum + (moneyAmount(item.price) ?? 0) * (item.quantity ?? 1),
    0
  );
  return Math.round(total * 100) / 100;
}

const text = (value: string | null | undefined, max = 100) =>
  value ? value.slice(0, max) : undefined;

/**
 * The GA4 item of a product, or null when its product ID is no Catalog product (the Shopana
 * GA4 app would fail the whole import on it).
 */
export function toGaItem(
  input: AnalyticsItemInput,
  context: {
    list?: AnalyticsList | null;
    index?: number | null;
    promotion?: AnalyticsPromotion | null;
  } = {}
): GaItem | null {
  const itemId = toCatalogUuid(input.productId, 'product');
  if (!itemId) return null;
  const item: Record<string, string | number | undefined> = {
    item_id: itemId,
    item_name: text(input.name),
    item_variant: toCatalogUuid(input.variantId, 'variant') ?? undefined,
    item_variant_title: text(input.variantTitle),
    item_category: toCatalogUuid(input.categoryId, 'category') ?? undefined,
    item_category2: text(input.categoryName),
    item_brand: text(input.brand),
    price: moneyAmount(input.price) ?? undefined,
    discount: moneyAmount(input.discount) ?? undefined,
    quantity: Math.max(1, Math.floor(input.quantity ?? 1)),
    coupon: text(input.coupon),
    item_list_id: text(context.list?.id),
    item_list_name: text(context.list?.name),
    index: context.index ?? undefined,
    promotion_id: text(context.promotion?.id),
    promotion_name: text(context.promotion?.name),
  };
  return Object.fromEntries(
    Object.entries(item).filter(([, value]) => value !== undefined)
  ) as GaItem;
}
