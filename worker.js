// worker.js — ELI with KV (FREE, no card). No R2, no GitHub API, no token.
// KV: 1GB free, 100k reads/day, 1000 writes/day — enough for ELI.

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

    // GET /api/list — list from KV
    if (path === '/api/list' && request.method === 'GET') {
      try {
        const q = (url.searchParams.get('q') || '').toLowerCase().trim();
        const listed = await env.ELI_KV.list({ prefix: 'lib:' });
        const out = [];
        for (const k of listed.keys) {
          const name = k.name.replace('lib:', '');
          const metaRaw = await env.ELI_KV.get(`meta:${name}`);
          let meta = null;
          if (metaRaw) try { meta = JSON.parse(metaRaw); } catch {}
          if (meta) out.push(meta);
          else out.push({ name, file: `${name}.el`, description: '', author: '', version: '1.0.0', size: 0, uploaded_at: '', url: `https://eli.extremeteam.online/libs/${name}.el` });
        }
        out.sort((a, b) => String(b.uploaded_at || '').localeCompare(String(a.uploaded_at || '')));
        const filtered = q ? out.filter(l => (l.name + ' ' + (l.description || '') + ' ' + (l.author || '')).toLowerCase().includes(q)) : out;
        return json({ ok: true, count: filtered.length, libraries: filtered });
      } catch (e) { return json({ ok: false, error: 'List failed: ' + e.message, libraries: [] }, 500); }
    }

    // POST /api/upload — community, no GitHub, no sign-in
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
        const exists = await env.ELI_KV.get(`lib:${name}`);
        if (exists) return json({ ok: false, error: `"${name}" already exists. Choose a different name.` }, 409);
        await env.ELI_KV.put(`lib:${name}`, content);
        const meta = { name, file: `${name}.el`, description, author, version: version || '1.0.0', size: file.size, uploaded_at: new Date().toISOString(), url: `https://eli.extremeteam.online/libs/${name}.el` };
        await env.ELI_KV.put(`meta:${name}`, JSON.stringify(meta));
        return json({ ok: true, name, url: meta.url, library: meta });
      } catch (e) { return json({ ok: false, error: 'Upload failed: ' + e.message }, 500); }
    }

    // GET /libs/<name>.el — from KV first, fallback to public/libs/
    if (path.startsWith('/libs/') && path.endsWith('.el')) {
      const name = path.replace('/libs/', '').replace(/\.el$/, '');
      const content = await env.ELI_KV.get(`lib:${name}`);
      if (content) {
        return new Response(content, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.el"`, 'Access-Control-Allow-Origin': '*' } });
      }
      if (env.ASSETS) {
        const a = await env.ASSETS.fetch(request);
        if (a.status !== 404) return a;
      }
      return new Response('Not found', { status: 404 });
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  }
};
