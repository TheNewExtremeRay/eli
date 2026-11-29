// worker.js — ELI, SINGLE FILE, NOTHING ELSE
// Paste this whole file into Cloudflare > Workers > eli > Edit Code > Deploy
// No public/, no wrangler.toml, no index.html needed if you paste it in the dashboard.
// Needs ONE binding in dashboard: KV Namespace, name = ELI_KV, namespace = eli-libs

const HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ELI — EzLibraryInstaller</title>
<style>
body{font-family:system-ui,sans-serif;max-width:720px;margin:0 auto;padding:24px;background:#0f0f12;color:#eee}
h1{font-size:32px} .card{background:#1a1a1f;border:1px solid #333;border-radius:12px;padding:20px;margin:16px 0}
input,textarea{width:100%;background:#111;border:1px solid #444;color:#fff;padding:10px;border-radius:8px;margin:6px 0;box-sizing:border-box}
button{background:#fff;color:#000;border:0;padding:12px 20px;border-radius:8px;font-weight:700;cursor:pointer;width:100%}
code{background:#222;padding:3px 6px;border-radius:5px}
.lib{border-top:1px solid #333;padding:12px 0}
a{color:#8ab4ff}
#msg{margin-top:10px}
</style></head><body>
<h1>ELI</h1><p>EzLibraryInstaller — community libraries for FractalScript. No sign-in.</p>
<div class="card"><h2>Upload a library</h2>
<input id="name" placeholder="Library name (e.g. colorboard)">
<input id="author" placeholder="Your name (optional)">
<input id="version" placeholder="Version (e.g. 1.0.0)" value="1.0.0">
<textarea id="desc" placeholder="What does it do? (optional)"></textarea>
<input type="file" id="file" accept=".el">
<button onclick="upload()">Upload .el</button><div id="msg"></div></div>
<div class="card"><h2>Install from CLI</h2><code>./ez eli &lt;name&gt;</code><br><br><code>./ez eli colorboard</code></div>
<div class="card"><h2>Browse libraries</h2><input id="q" placeholder="Search..." oninput="load()">
<div id="list">Loading...</div></div>
<script>
async function load(){
  const q = document.getElementById('q').value;
  const r = await fetch('/api/list'+(q?'?q='+encodeURIComponent(q):''));
  const d = await r.json();
  const el = document.getElementById('list');
  if(!d.libraries.length){ el.innerHTML='<p>No libraries yet. Upload the first one.</p>'; return; }
  el.innerHTML = d.libraries.map(l=>\`<div class="lib"><b>\${l.name}</b> v\${l.version||'1.0.0'} \${l.size?'('+ (l.size/1024).toFixed(1) +' KB)':''}<br>\${l.description||''}<br>\${l.author?'by '+l.author+'<br>':''}<code>./ez eli \${l.name}</code> — <a href="/libs/\${l.name}.el">Download .el</a></div>\`).join('');
}
async function upload(){
  const file = document.getElementById('file').files[0];
  if(!file){ document.getElementById('msg').textContent='Pick a .el file first.'; return; }
  const fd = new FormData();
  fd.append('file', file);
  fd.append('name', document.getElementById('name').value);
  fd.append('author', document.getElementById('author').value);
  fd.append('version', document.getElementById('version').value);
  fd.append('description', document.getElementById('desc').value);
  const r = await fetch('/api/upload',{method:'POST',body:fd});
  const d = await r.json();
  document.getElementById('msg').textContent = d.ok ? 'Uploaded: '+d.name : 'Error: '+d.error;
  if(d.ok) load();
}
load();
</script></body></html>`;

function cors(){ return { 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type' }; }
function json(d,s=200){ return new Response(JSON.stringify(d),{status:s,headers:{'Content-Type':'application/json',...cors()}}); }
function clean(n){ return n.toLowerCase().replace(/[^a-z0-9-_]+/g,'-').replace(/^[-_]+|[-_]+$/g,''); }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === 'OPTIONS') return new Response(null,{headers:cors()});

    // 1) HOMEPAGE — GET /  -> returns HTML above, no public/ needed
    if (path === '/' && request.method === 'GET') {
      return new Response(HTML,{headers:{'Content-Type':'text/html; charset=utf-8',...cors()}});
    }

    // 2) LIST — GET /api/list?q=... -> reads all keys starting with lib: from KV
    if (path === '/api/list' && request.method === 'GET') {
      try {
        const q = (url.searchParams.get('q')||'').toLowerCase().trim();
        const listed = await env.ELI_KV.list({prefix:'lib:'});
        const out = [];
        for (const k of listed.keys) {
          const name = k.name.replace('lib:','');
          const metaRaw = await env.ELI_KV.get(`meta:${name}`);
          let meta = null; if (metaRaw) try{ meta = JSON.parse(metaRaw); }catch{}
          out.push(meta || {name, file:`${name}.el`, description:'', author:'', version:'1.0.0', size:0, uploaded_at:'', url:`https://eli.extremeteam.online/libs/${name}.el`});
        }
        out.sort((a,b)=>String(b.uploaded_at||'').localeCompare(String(a.uploaded_at||'')));
        const filtered = q ? out.filter(l=>(l.name+' '+(l.description||'')+' '+(l.author||'')).toLowerCase().includes(q)) : out;
        return json({ok:true,count:filtered.length,libraries:filtered});
      } catch(e){ return json({ok:false,error:'List failed: '+e.message,libraries:[]},500); }
    }

    // 3) UPLOAD — POST /api/upload (FormData with file) -> saves to KV, no GitHub, no sign-in
    if (path === '/api/upload' && request.method === 'POST') {
      try {
        const form = await request.formData();
        const file = form.get('file');
        let nameRaw = (form.get('name')||'').toString().trim();
        const description = (form.get('description')||'').toString().slice(0,300);
        const author = (form.get('author')||'').toString().slice(0,80);
        const version = (form.get('version')||'1.0.0').toString().slice(0,20);
        if (!file || typeof file === 'string') return json({ok:false,error:'No file uploaded.'},400);
        if (file.size > 2*1024*1024) return json({ok:false,error:'File too large. Max 2 MB.'},400);
        if (file.size === 0) return json({ok:false,error:'File is empty.'},400);
        if (!/\.el$/i.test(file.name)) return json({ok:false,error:'File must end with .el'},400);
        if (!nameRaw) nameRaw = file.name.replace(/\.el$/i,'');
        const name = clean(nameRaw);
        if (name.length < 2 || name.length > 64) return json({ok:false,error:'Name must be 2-64 chars.'},400);
        const content = await file.text();
        if (!/\b(Def|Cmd|Library)\b/.test(content)) return json({ok:false,error:'Does not look like a .el library. Needs Def { / Cmd { / Library blocks.'},400);
        const exists = await env.ELI_KV.get(`lib:${name}`);
        if (exists) return json({ok:false,error:`"${name}" already exists. Choose a different name.`},409);
        await env.ELI_KV.put(`lib:${name}`, content);
        const meta = {name, file:`${name}.el`, description, author, version:version||'1.0.0', size:file.size, uploaded_at:new Date().toISOString(), url:`https://eli.extremeteam.online/libs/${name}.el`};
        await env.ELI_KV.put(`meta:${name}`, JSON.stringify(meta));
        return json({ok:true,name,url:meta.url,library:meta});
      } catch(e){ return json({ok:false,error:'Upload failed: '+e.message},500); }
    }

    // 4) DOWNLOAD / INSTALL — GET /libs/<name>.el -> reads from KV, Ez_CLI downloads this
    if (path.startsWith('/libs/') && path.endsWith('.el')) {
      const name = path.replace('/libs/','').replace(/\.el$/,'');
      const content = await env.ELI_KV.get(`lib:${name}`);
      if (content) return new Response(content,{headers:{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':`attachment; filename="${name}.el"`,'Access-Control-Allow-Origin':'*'}});
      return new Response('Not found',{status:404});
    }

    return new Response('Not found',{status:404});
  }
};
