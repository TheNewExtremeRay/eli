// worker.js — ELI with R2, no GitHub API. This is why the old file was flagged:
// Old file did fetch(api.github.com + Authorization Bearer GITHUB_TOKEN) — Cloudflare flags that.
// This file does only R2 put/get/list + static. No external fetch, no token.

function cors() {
  return { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
}
function json(d, s = 200) {
  return new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json', ...cors() } });
}
function clean(n) { return n.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^[-_]+|[-_]+$/g, ''); }

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors() });

    // GET /api/list — list libs from R2
    if (path === '/api/list' && request.method === 'GET') {
      try {
        const q = (url.searchParams.get('q') || '').toLowerCase().trim();
        const listed = await env.ELI_LIBS.list({ prefix: 'libs/' });
        const out = [];
        for (const obj of listed.objects) {
          if (!obj.key.endsWith('.el')) continue;
          const base = obj.key.replace('libs/', '').replace(/\.el$/, '');
          // Try metadata file
          let meta = null;
          const mj = await env.ELI_LIBS.get(`libs/${base}.json`);
          if (mj) { try { meta = await mj.json(); } catch {} }
          if (meta) out.push({ ...meta, file: `${base}.el`, size: meta.size ?? obj.size });
          else out.push({ name: base, file: `${base}.el`, description: '', author: '', version: '1.0.0', size: obj.size, uploaded_at: obj.uploaded ? obj.uploaded.toISOString() : '', url: `https://eli.extremeteam.online/libs/${base}.el` });
        }
        out.sort((a, b) => String(b.uploaded_at || '').localeCompare(String(a.uploaded_at || '')));
        const filtered = q ? out.filter(l => (l.name + ' ' + (l.description || '') + ' ' + (l.author || '')).toLowerCase().includes(q)) : out;
        return json({ ok: true, count: filtered.length, libraries: filtered });
      } catch (e) { return json({ ok: false, error: 'List failed: ' + e.message, libraries: [] }, 500); }
    }

    // POST /api/upload — community upload, no GitHub account, no sign-in
    if (path === '/api/upload' && request.method === 'POST') {
      try {
        const form = await request.formData();
        const file = form.get('file');
        let nameRaw = (form.get('name') || '').toString().trim();
        const description = (form.get('description') || '').toString().slice(0, 300);
        const author = (form.get('author') || '').toString().slice(0, 80);
        const version = (form.get('version') || '1.0.0').toString().slice(0, 20);
        if (!file || typeof file === 'string') return json({ ok: false, error: 'No file uploaded.' }, 400);
        if (file.size > 2 * 1024 * 1024) return json({ ok: false, error: 'File too large. Max 2 MB.' }, 400);
        if (file.size === 0) return json({ ok: false, error: 'File is empty.' }, 400);
        if (!/\.el$/i.test(file.name)) return json({ ok: false, error: 'File must end with .el' }, 400);
        if (!nameRaw) nameRaw = file.name.replace(/\.el$/i, '');
        const name = clean(nameRaw);
        if (name.length < 2 || name.length > 64) return json({ ok: false, error: 'Name must be 2-64 chars.' }, 400);
        if (['index', 'upload', 'list', 'eli', 'admin'].includes(name)) return json({ ok: false, error: 'That name is reserved.' }, 400);
        const content = await file.text();
        if (!/\b(Def|Cmd|Library)\b/.test(content)) return json({ ok: false, error: 'Does not look like a .el library. Needs Def { / Cmd { / Library blocks.' }, 400);
        const exists = await env.ELI_LIBS.head(`libs/${name}.el`);
        if (exists) return json({ ok: false, error: `"${name}" already exists. Choose a different name.` }, 409);
        await env.ELI_LIBS.put(`libs/${name}.el`, content, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
        const meta = { name, file: `${name}.el`, description, author, version: version || '1.0.0', size: file.size, uploaded_at: new Date().toISOString(), url: `https://eli.extremeteam.online/libs/${name}.el` };
        await env.ELI_LIBS.put(`libs/${name}.json`, JSON.stringify(meta, null, 2), { httpMetadata: { contentType: 'application/json' } });
        return json({ ok: true, name, url: meta.url, library: meta });
      } catch (e) { return json({ ok: false, error: 'Upload failed: ' + e.message }, 500); }
    }

    // GET /libs/<name>.el — serve from R2 first, fallback to static public/libs/
    if (path.startsWith('/libs/') && path.endsWith('.el')) {
      const key = path.slice(1); // libs/<name>.el
      const obj = await env.ELI_LIBS.get(key);
      if (obj) {
        return new Response(obj.body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${key.split('/').pop()}"`, 'Access-Control-Allow-Origin': '*' } });
      }
      // Fallback to static
      if (env.ASSETS) {
        const a = await env.ASSETS.fetch(request);
        if (a.status !== 404) return a;
      }
      return new Response('Not found', { status: 404 });
    }

    // Everything else: static
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  }
};
