// _worker.js — THE ONLY extra file. Put it at root: /_worker.js
// Same Pages project as your other sites: index.html + libs/ + this one file.
// No wrangler.toml, no src/, no functions/ folder, no build.
//
// What it does:
//  - /api/upload (POST) -> community uploads .el, NO GitHub account, NO fork, NO sign-in
//    Uses YOUR GITHUB_TOKEN (secret, server-side) to commit to YOUR repo /libs/
//  - /api/list (GET) -> lists /libs/ for Browse
//  - everything else -> serves static files (index.html, /libs/*.el) via env.ASSETS
//
// Env vars in Cloudflare > Pages > eli > Settings > Environment variables:
//  GITHUB_TOKEN (Secret) = PAT with Contents: Read & Write
//  GITHUB_OWNER = TheNewExtremeRay
//  GITHUB_REPO = eli
//  GITHUB_BRANCH = main

function cors(){ return { 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type' }; }
function json(d,s=200){ return new Response(JSON.stringify(d),{status:s,headers:{'Content-Type':'application/json',...cors()}}); }
function clean(n){ return n.toLowerCase().replace(/[^a-z0-9-_]+/g,'-').replace(/^[-_]+|[-_]+$/g,''); }
function b64(str){ const b=new TextEncoder().encode(str); let bin=''; for(let i=0;i<b.length;i++) bin+=String.fromCharCode(b[i]); return btoa(bin); }

async function listLibs(env, request){
  const { GITHUB_OWNER:owner, GITHUB_REPO:repo, GITHUB_BRANCH:branch='main', GITHUB_TOKEN:token } = env;
  if(!owner||!repo) return json({ok:false,error:'not configured',libraries:[]});
  const h={Accept:'application/vnd.github+json','User-Agent':'ELI'}; if(token) h.Authorization=`Bearer ${token}`;
  const url=new URL(request.url); const q=(url.searchParams.get('q')||'').toLowerCase().trim();
  const res=await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/libs?ref=${branch}`,{headers:h});
  if(res.status===404) return json({ok:true,count:0,libraries:[]});
  if(!res.ok) return json({ok:false,error:'GitHub list failed',libraries:[]},500);
  const txt=await res.text(); if(!txt) return json({ok:true,count:0,libraries:[]}); let entries; try{ entries=JSON.parse(txt); }catch{ return json({ok:false,error:'GitHub returned non-JSON',libraries:[]},500); } if(!Array.isArray(entries)) return json({ok:true,count:0,libraries:[]});
  const out=[];
  for(const e of entries){
    if(!e.name.endsWith('.el')) continue;
    const base=e.name.replace(/\.el$/,'');
    const mj=entries.find(x=>x.name===base+'.json');
    let meta=null;
    if(mj?.download_url){ try{ const mr=await fetch(mj.download_url); if(mr.ok){ const mt=await mr.text(); if(mt) try{meta=JSON.parse(mt);}catch{} } }catch{} }
    out.push(meta?{...meta,file:e.name,size:meta.size??e.size}:{name:base,file:e.name,description:'',author:'',version:'1.0.0',size:e.size,uploaded_at:'',url:`https://eli.extremeteam.online/libs/${e.name}`,download_url:e.download_url});
  }
  out.sort((a,b)=>String(b.uploaded_at||'').localeCompare(String(a.uploaded_at||'')));
  const filtered=q?out.filter(l=>(l.name+' '+(l.description||'')+' '+(l.author||'')).toLowerCase().includes(q)):out;
  return json({ok:true,count:filtered.length,libraries:filtered});
}

async function uploadLib(env, request){
  const { GITHUB_OWNER:owner, GITHUB_REPO:repo, GITHUB_BRANCH:branch='main', GITHUB_TOKEN:token } = env;
  if(!owner||!repo||!token) return json({ok:false,error:'GitHub not configured. Set GITHUB_TOKEN in Pages > Settings > Environment variables.'},500);
  try{
    const form=await request.formData();
    const file=form.get('file');
    let nameRaw=(form.get('name')||'').toString().trim();
    const description=(form.get('description')||'').toString().slice(0,300);
    const author=(form.get('author')||'').toString().slice(0,80);
    const version=(form.get('version')||'1.0.0').toString().slice(0,20);
    if(!file||typeof file==='string') return json({ok:false,error:'No file uploaded.'},400);
    if(file.size>2*1024*1024) return json({ok:false,error:'File too large. Max 2 MB.'},400);
    if(file.size===0) return json({ok:false,error:'File is empty.'},400);
    if(!/\.el$/i.test(file.name)) return json({ok:false,error:'File must end with .el'},400);
    if(!nameRaw) nameRaw=file.name.replace(/\.el$/i,'');
    const name=clean(nameRaw);
    if(name.length<2||name.length>64) return json({ok:false,error:'Name must be 2-64 chars.'},400);
    if(['index','upload','list','eli','admin'].includes(name)) return json({ok:false,error:'That name is reserved.'},400);
    const content=await file.text();
    if(!/\b(Def|Cmd|Library)\b/.test(content)) return json({ok:false,error:'Does not look like a .el library. Needs Def { / Cmd { / Library blocks.'},400);
    if(content.includes('<?php')||content.includes('\0')) return json({ok:false,error:'Invalid file content.'},400);
    const gh={Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','User-Agent':'ELI','Content-Type':'application/json'};
    const path=`libs/${name}.el`;
    const check=await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}?ref=${branch}`,{headers:gh});
    if(check.status===200) return json({ok:false,error:`"${name}" already exists. Choose a different name.`},409);
    const put=await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`,{method:'PUT',headers:gh,body:JSON.stringify({message:`ELI: upload ${name}.el`,content:b64(content),branch})});
    if(!put.ok){ let err={}; const et=await put.text(); if(et) try{err=JSON.parse(et);}catch{} return json({ok:false,error:'GitHub upload failed: '+(err.message||put.status)},500); }
    const meta={name,file:`${name}.el`,description,author,version:version||'1.0.0',size:file.size,uploaded_at:new Date().toISOString(),url:`https://eli.extremeteam.online/libs/${name}.el`};
    await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/libs/${name}.json`,{method:'PUT',headers:gh,body:JSON.stringify({message:`ELI: metadata for ${name}`,content:b64(JSON.stringify(meta,null,2)),branch})});
    return json({ok:true,name,url:meta.url,library:meta,note:'Saved to /libs/. Live after deploy (~30s).'});
  }catch(e){ return json({ok:false,error:'Upload failed: '+e.message},500); }
}

export default {
  async fetch(request, env, ctx){
    const url=new URL(request.url);
    try{
      if(request.method==='OPTIONS') return new Response(null,{headers:cors()});
      if(url.pathname==='/api/upload'&&request.method==='POST') return await uploadLib(env, request);
      if(url.pathname==='/api/list'&&request.method==='GET') return await listLibs(env, request);
      if(url.pathname.startsWith('/api/')) return json({ok:false,error:'Unknown API: '+url.pathname},404);
      // Everything else: serve static like your other sites
      if(env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not found',{status:404});
    }catch(e){
      // NEVER return empty body for /api/* — frontend does res.json() and crashes on empty
      if(url.pathname.startsWith('/api/')) return json({ok:false,error:'Worker crashed: '+e.message},500);
      return new Response('Server error: '+e.message,{status:500});
    }
  }
};
