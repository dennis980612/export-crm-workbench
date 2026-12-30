export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const token = JSON.parse(env.PUBLIC_TOKENS)[url.hostname];
    const headers = {'Content-Type':'text/plain; charset=utf-8','X-Robots-Tag':'noindex, nofollow, noarchive','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'};
    if (!/^[a-f0-9]{32}$/.test(token) || url.pathname !== '/'+token+'.txt' || url.protocol !== 'https:') return new Response(null,{status:404,headers});
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers});
    return new Response(request.method==='HEAD'?null:token,{headers});
  }
};
