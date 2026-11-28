// TEST worker.js — delete the old worker.js, upload THIS as worker.js at root
// If this passes, our big worker.js had the bug. If this also fails, it's the project / wrangler.toml / location.

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/api/list") {
      return new Response(JSON.stringify({ ok: true, test: true, libraries: [] }), {
        headers: { "Content-Type": "application/json" }
      });
    }
    return new Response("hello - worker.js test works - path: " + url.pathname, {
      headers: { "Content-Type": "text/plain" }
    });
  }
};
