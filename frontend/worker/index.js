// Serves the Vite build. Only /assets/* reaches this script (see
// wrangler.jsonc); every other path is served by the assets layer directly,
// with index.html as the single-page-application fallback.
//
// A hashed file under /assets/ that no longer exists must be a 404. With the
// SPA fallback it would come back as index.html with 200 text/html, which a
// browser still holding an older build rejects as a module script, leaving a
// blank page instead of letting the app reload itself.
export default {
  async fetch(request, env) {
    const response = await env.ASSETS.fetch(request);
    const type = response.headers.get("content-type") || "";
    if (type.startsWith("text/html")) {
      return new Response("Not Found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return response;
  },
};
