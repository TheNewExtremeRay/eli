// functions/api/upload.js — Cloudflare Pages Function
// POST /api/upload — No sign-in.
// Saves to GitHub repo as a REAL file: /libs/<name>.el
// Libs are NOT in JS. They are .el files in /libs/, served statically by Pages.
//
// Required Pages secrets (Settings > Environment variables > Secrets):
//   GITHUB_TOKEN  — Classic PAT with Contents: Read & Write on this repo
//   GITHUB_OWNER  — e.g. TheNewExtremeRay
//   GITHUB_REPO   — e.g. ELI  (the repo that hosts eli.extremeteam.online)
//   GITHUB_BRANCH — e.g. main

function sanitizeName(raw){
  return raw.toLowerCase().replace(/[^a-z0-9-_]+/g,'-').replace(/^[-_]+|[-_]+$/g,'');
}
function toBase64(str){
  // Worker-safe base64 for UTF-8
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for(let i=0;i<bytes.length;i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
function fromBase64(b64){
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export async function onRequestPost(context){
  const { request, env } = context;
  const cors = {'Access-Control-Allow-Origin':'*','Content-Type':'application/json'};
  try{
    const owner = env.GITHUB_OWNER;
    const repo = env.GITHUB_REPO;
    const branch = env.GITHUB_BRANCH || 'main';
    const token = env.GITHUB_TOKEN;
    if(!owner || !repo || !token){
      return new Response(JSON.stringify({ok:false,error:'GitHub not configured. Set GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO in Pages Settings.'}),{status:500,headers:cors});
    }
    const form = await request.formData();
    const file = form.get('file');
    let nameRaw = (form.get('name')||'').toString().trim();
    const description = (form.get('description')||'').toString().slice(0,300);
    const author = (form.get('author')||'').toString().slice(0,80);
    const version = (form.get('version')||'1.0.0').toString().slice(0,20);

    if(!file || typeof file === 'string') return new Response(JSON.stringify({ok:false,error:'No file uploaded.'}),{status:400,headers:cors});
    if(file.size > 2*1024*1024) return new Response(JSON.stringify({ok:false,error:'File too large. Max 2 MB.'}),{status:400,headers:cors});
    if(file.size===0) return new Response(JSON.stringify({ok:false,error:'File is empty.'}),{status:400,headers:cors});
    if(!/\.el$/i.test(file.name)) return new Response(JSON.stringify({ok:false,error:'File must end with .el'}),{status:400,headers:cors});

    if(!nameRaw) nameRaw = file.name.replace(/\.el$/i,'');
    const name = sanitizeName(nameRaw);
    if(name.length<2 || name.length>64) return new Response(JSON.stringify({ok:false,error:'Library name must be 2-64 chars, letters, numbers, - or _.'}),{status:400,headers:cors});
    if(['index','upload','list','eli','admin'].includes(name)) return new Response(JSON.stringify({ok:false,error:'That name is reserved.'}),{status:400,headers:cors});

    const content = await file.text();
    if(!/\b(Def|Cmd|Library)\b/.test(content)) return new Response(JSON.stringify({ok:false,error:'This does not look like a .el library. It should contain Def { / Cmd { / Library blocks.'}),{status:400,headers:cors});
    if(content.includes('<?php') || content.includes('\0')) return new Response(JSON.stringify({ok:false,error:'Invalid file content.'}),{status:400,headers:cors});

    const ghHeaders = { 'Authorization': `Bearer ${token}`, 'Accept':'application/vnd.github+json', 'User-Agent':'ELI-Upload', 'Content-Type':'application/json' };
    const path = `libs/${name}.el`;

    // 1. Check if it already exists — no overwrite, no sign-in means no one can hijack a name
    const check = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}?ref=${branch}`, { headers: ghHeaders });
    if(check.status===200) return new Response(JSON.stringify({ok:false,error:`A library called "${name}" already exists. Choose a different name.`}),{status:409,headers:cors});

    // 2. Commit the REAL .el file to /libs/
    const put = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`, {
      method:'PUT', headers: ghHeaders,
      body: JSON.stringify({
        message: `ELI: upload ${name}.el`,
        content: toBase64(content),
        branch,
      })
    });
    if(!put.ok){
      const err = await put.json().catch(()=>({}));
      return new Response(JSON.stringify({ok:false,error:'GitHub upload failed: '+(err.message||put.status)}),{status:500,headers:cors});
    }

    // 3. Commit metadata sidecar /libs/<name>.json — used by list.js
    const meta = { name, file:`${name}.el`, description, author, version: version||'1.0.0', size: file.size, uploaded_at: new Date().toISOString(), url:`https://eli.extremeteam.online/libs/${name}.el` };
    await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/libs/${name}.json`, {
      method:'PUT', headers: ghHeaders,
      body: JSON.stringify({ message:`ELI: metadata for ${name}`, content: toBase64(JSON.stringify(meta,null,2)), branch })
    });

    return new Response(JSON.stringify({ok:true,name,url:meta.url,library:meta,note:'Saved to GitHub /libs/. Pages will redeploy in ~1 min, then it is live at /libs/'+name+'.el'}),{headers:cors});
  }catch(e){
    return new Response(JSON.stringify({ok:false,error:'Upload failed: '+e.message}),{status:500,headers:cors});
  }
}
export async function onRequestOptions(){
  return new Response(null,{headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}});
}
