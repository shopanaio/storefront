/**
 * Shopana Global IDs as GA4 needs them: the canonical lowercase UUID of the entity.
 *
 * The Storefront API returns Global IDs (`Product.id`, `Category.id`, ...): base64url of a
 * 2-byte type code and the 16 bytes of the UUID. The GA4 app of Shopana imports only Catalog
 * UUIDs; one Global ID or SKU in a report fails the whole import of the day.
 */

/** Permanent wire codes of `@shopana/graphql-global-id` for the entities analytics sends. */
const TYPE_CODES = {
  product: 70,
  variant: 71,
  vendor: 73,
  category: 74,
  collection: 76,
  order: 8,
  checkout: 1,
  customer: 40,
  user: 39,
} as const;

export type CatalogEntity = keyof typeof TYPE_CODES;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GLOBAL_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
/** The high bit of the type code marks a UTF-8 payload instead of a UUID. */
const STRING_FLAG = 0x8000;

function decodeBase64Url(value: string): Uint8Array | null {
  if (!GLOBAL_ID_PATTERN.test(value) || value.length % 4 === 1) return null;
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * The UUID of an entity from its Global ID, or the ID itself when it already is a UUID.
 *
 * @returns The lowercase UUID, or `null` for another entity type, a string identity or an
 * invalid ID.
 */
export function toCatalogUuid(
  id: string | null | undefined,
  entity: CatalogEntity
): string | null {
  if (!id) return null;
  if (UUID_PATTERN.test(id)) return id.toLowerCase();
  const bytes = decodeBase64Url(id);
  if (!bytes || bytes.length !== 18) return null;
  const header = (bytes[0]! << 8) | bytes[1]!;
  if (header & STRING_FLAG || header !== TYPE_CODES[entity]) return null;
  const hex = Array.from(bytes.subarray(2), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
