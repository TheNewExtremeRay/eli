// functions/api/list.js — Cloudflare Pages Function
// GET /api/list?q=gridly — Checker for Explore page.
// Reads the REAL /libs/ folder from GitHub, not from JS.
// Lists *.el files + their *.json metadata.

export async function onRequestGet(context){
  const { request, env } = context;
  const cors = {'Access-Control-Allow-Origin':'*','Content-Type':'application/json'};
  try{
    const owner = env.GITHUB_OWNER;
    const repo = env.GITHUB_REPO;
    const branch = env.GITHUB_BRANCH || 'main';
    const token = env.GITHUB_TOKEN;
    if(!owner || !repo){
      return new Response(JSON.stringify({ok:false,error:'GitHub not configured',libraries:[]}),{headers:cors});
    }
    const headers = { 'Accept':'application/vnd.github+json', 'User-Agent':'ELI-List' };
    if(token) headers['Authorization'] = `Bearer ${token}`;
    const url = new URL(request.url);
    const q = (url.searchParams.get('q')||'').toLowerCase().trim();

    // List /libs/ from GitHub
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/libs?ref=${branch}`, { headers });
    if(!res.ok){
      // Empty repo / no libs folder yet
      if(res.status===404) return new Response(JSON.stringify({ok:true,count:0,libraries:[]}),{headers:cors});
      throw new Error('GitHub list failed: '+res.status);
    }
    const entries = await res.json();
    const out = [];
    for(const e of entries){
      if(!e.name.endsWith('.el')) continue;
      const base = e.name.replace(/\.el$/,'');
      // Try to get metadata from libs/<name>.json
      let meta = null;
      const metaEntry = entries.find(x=>x.name===`${base}.json`);
      if(metaEntry && metaEntry.download_url){
        try{
          const mr = await fetch(metaEntry.download_url);
          if(mr.ok) meta = await mr.json();
        }catch{}
      }
      if(meta){
        meta.file = e.name;
        meta.size = meta.size ?? e.size;
        out.push(meta);
      }else{
        out.push({
          name: base, file: e.name, description:'', author:'', version:'1.0.0',
          size: e.size, uploaded_at:'', url:`https://eli.extremeteam.online/libs/${e.name}`,
          download_url: e.download_url,
        });
      }
    }
    out.sort((a,b)=> String(b.uploaded_at||'').localeCompare(String(a.uploaded_at||'')));
    const filtered = q ? out.filter(l=> (l.name+' '+(l.description||'')+' '+(l.author||'')).toLowerCase().includes(q)) : out;
    return new Response(JSON.stringify({ok:true,count:filtered.length,libraries:filtered}),{headers:cors});
  }catch(e){
    return new Response(JSON.stringify({ok:false,error:e.message,libraries:[]}),{status:500,headers:cors});
  }
}
