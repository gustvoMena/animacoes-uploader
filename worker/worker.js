// Backend do Animações Uploader: faz o OAuth do TikTok (segredo fica aqui) e repassa as chamadas da Content Posting API.
const SITE = 'https://gustvomena.github.io/animacoes-uploader/app.html';
const API = 'https://open.tiktokapis.com';

const cors = { 'Access-Control-Allow-Origin': 'https://gustvomena.github.io', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const callback = url.origin + '/callback';
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

    if (url.pathname === '/login') {
      const state = crypto.randomUUID();
      const auth = new URL('https://www.tiktok.com/v2/auth/authorize/');
      auth.search = new URLSearchParams({ client_key: env.CLIENT_KEY, scope: 'user.info.basic,video.upload,video.publish', response_type: 'code', redirect_uri: callback, state });
      return new Response(null, { status: 302, headers: { Location: auth, 'Set-Cookie': `st=${state}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600` } });
    }

    if (url.pathname === '/callback') {
      const st = (req.headers.get('Cookie') || '').match(/st=([\w-]+)/)?.[1];
      if (!st || st !== url.searchParams.get('state')) return new Response('Invalid state', { status: 400 });
      const r = await fetch(API + '/v2/oauth/token/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_key: env.CLIENT_KEY, client_secret: env.CLIENT_SECRET, code: url.searchParams.get('code') || '', grant_type: 'authorization_code', redirect_uri: callback }) });
      const t = await r.json();
      if (!t.access_token) return new Response('Login failed: ' + JSON.stringify(t), { status: 400 });
      // shortcut: token vai no fragmento da URL (nunca chega a servidor); ok para app de um criador só, trocar por sessão se abrir para outros.
      return new Response(null, { status: 302, headers: { Location: SITE + '#token=' + encodeURIComponent(t.access_token) } });
    }

    const auth = req.headers.get('Authorization');
    if (!auth) return json({ error: 'missing token' }, 401);
    const tk = (path, body) => fetch(API + path, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json; charset=UTF-8' }, body: body && JSON.stringify(body) }).then(r => r.json());

    if (url.pathname === '/api/user')
      return json(await fetch(API + '/v2/user/info/?fields=open_id,avatar_url,display_name', { headers: { Authorization: auth } }).then(r => r.json()));
    if (url.pathname === '/api/creator') return json(await tk('/v2/post/publish/creator_info/query/'));
    if (url.pathname === '/api/status') return json(await tk('/v2/post/publish/status/fetch/', await req.json()));

    if (url.pathname === '/api/post' && req.method === 'POST') {
      // corpo = o mp4; metadados na query. Um único chunk (até 64 MB).
      const size = Number(req.headers.get('Content-Length'));
      if (!size || size > 64e6) return json({ error: 'video must be up to 64 MB' }, 400);
      const mode = url.searchParams.get('mode');
      const src = { source: 'FILE_UPLOAD', video_size: size, chunk_size: size, total_chunk_count: 1 };
      const init = mode === 'draft'
        ? await tk('/v2/post/publish/inbox/video/init/', { source_info: src })
        : await tk('/v2/post/publish/video/init/', { source_info: src, post_info: {
            title: url.searchParams.get('caption') || '', privacy_level: url.searchParams.get('privacy'),
            disable_comment: url.searchParams.get('nocomment') === '1', disable_duet: url.searchParams.get('noduet') === '1', disable_stitch: url.searchParams.get('nostitch') === '1', brand_organic_toggle: url.searchParams.get('brand') === '1' } });
      if (!init.data?.upload_url) return json(init, 400);
      const up = await fetch(init.data.upload_url, { method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-Range': `bytes 0-${size - 1}/${size}` }, body: req.body });
      if (!up.ok) return json({ error: 'upload failed', status: up.status, detail: await up.text() }, 502);
      return json({ publish_id: init.data.publish_id });
    }
    return json({ error: 'not found' }, 404);
  },
};
