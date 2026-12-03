// R2 must return the object's strong ETag: gzip responses have a weak representation ETag,
// which cannot be used for the manifest's conditional If-Match writes.
const originalFetch = globalThis.fetch;
globalThis.fetch = function fetchR2Object(input, init) {
  const address = input instanceof Request ? input.url : String(input);
  let hostname;
  try {
    hostname = new URL(address).hostname;
  } catch {
    return originalFetch(input, init);
  }
  if (!hostname.endsWith('.r2.cloudflarestorage.com'))
    return originalFetch(input, init);
  const headers = new Headers(
    input instanceof Request ? input.headers : undefined
  );
  if (init?.headers)
    new Headers(init.headers).forEach((value, name) =>
      headers.set(name, value)
    );
  headers.set('accept-encoding', 'identity');
  return originalFetch(input, { ...init, headers });
};

// Keep the static HTML representation unchanged through Cloudflare, as the former
// Traefik static responder did. Private/no-store responses keep their own policy.
if (
  process.env.STOREFRONT_STATIC_S3_ENDPOINT?.includes(
    '.r2.cloudflarestorage.com'
  )
) {
  const { ServerResponse } = require('node:http');
  const originalSetHeader = ServerResponse.prototype.setHeader;
  ServerResponse.prototype.setHeader = function setStaticCacheControl(
    name,
    value
  ) {
    if (
      name.toLowerCase() === 'cache-control' &&
      value === 'public, max-age=0, must-revalidate'
    ) {
      value += ', no-transform';
    }
    return originalSetHeader.call(this, name, value);
  };
}
