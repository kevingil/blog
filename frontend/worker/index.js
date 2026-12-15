// Serves the Vite build and the media bucket.
//
// Only /assets/* and /media/* reach this script (see wrangler.jsonc); every
// other path is served by the assets layer directly, with index.html as the
// single-page-application fallback.
//
// /assets/*: a hashed file that no longer exists must be a 404. With the SPA
// fallback it would come back as index.html with 200 text/html, which a
// browser still holding an older build rejects as a module script, leaving a
// blank page instead of letting the app reload itself.
//
// /media/<key>: the object <key> from the R2 bucket bound as MEDIA, served
// from kevingil.com instead of the rate-limited pub-….r2.dev URL. Responses
// go through the zone's edge cache. See docs/media.md.

const MEDIA_PREFIX = "/media/";

// Keys under these prefixes are never served publicly. A private gallery
// stores its files under `private/`.
const PRIVATE_PREFIXES = ["private/"];

// Originals are immutable in practice (re-uploading the same key is rare), but
// keep browsers to a day so a replaced image shows up. The edge keeps a week.
const BROWSER_MAX_AGE = 60 * 60 * 24;
const EDGE_MAX_AGE = 60 * 60 * 24 * 7;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith(MEDIA_PREFIX)) {
      return serveMedia(request, env, ctx, url);
    }
    const response = await env.ASSETS.fetch(request);
    const type = response.headers.get("content-type") || "";
    if (type.startsWith("text/html")) {
      return notFound();
    }
    return response;
  },
};

function notFound() {
  return new Response("Not Found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

function mediaKey(pathname) {
  let key;
  try {
    key = decodeURIComponent(pathname.slice(MEDIA_PREFIX.length));
  } catch {
    return null;
  }
  if (!key || key.endsWith("/") || key.split("/").some((part) => part === "..")) {
    return null;
  }
  if (PRIVATE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return null;
  }
  return key;
}

async function serveMedia(request, env, ctx, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const key = mediaKey(url.pathname);
  if (!key || !env.MEDIA) {
    return notFound();
  }

  // Range requests bypass the cache; images are fetched whole in practice.
  const range = request.headers.get("range");
  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}${url.pathname}`, { method: "GET" });
  if (!range) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return conditional(request, cached);
    }
  }

  const object = await env.MEDIA.get(key, range ? { range: request.headers } : undefined);
  if (!object) {
    return notFound();
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", `public, max-age=${BROWSER_MAX_AGE}, s-maxage=${EDGE_MAX_AGE}`);
  headers.set("x-content-type-options", "nosniff");
  if (!headers.has("content-type")) {
    headers.set("content-type", "application/octet-stream");
  }
  if (url.searchParams.has("download")) {
    const name = key.split("/").pop() || "image";
    headers.set("content-disposition", `attachment; filename="${name.replace(/"/g, "")}"`);
  }

  if (range && object.range) {
    const { offset = 0, length = object.size - offset } = object.range;
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(request.method === "HEAD" ? null : object.body, { status: 206, headers });
  }

  headers.set("content-length", String(object.size));
  const response = new Response(object.body, { status: 200, headers });
  if (!url.searchParams.has("download")) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }
  return conditional(request, response);
}

function conditional(request, response) {
  const etag = response.headers.get("etag");
  if (etag && request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: response.headers });
  }
  if (request.method === "HEAD") {
    return new Response(null, { status: response.status, headers: response.headers });
  }
  return response;
}
