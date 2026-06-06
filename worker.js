/* ============================================================
   OMNICHAT EDGE PROXY  —  Cloudflare Worker
   ------------------------------------------------------------
   Solves two problems the browser can't do alone:
     1. Kick's API blocks browser requests (CORS). This relays them.
     2. X filtered-stream is a long-lived server connection; the
        browser can't hold it, so the Worker streams it via SSE.

   DEPLOY (free tier, ~2 min):
     1. npm i -g wrangler && wrangler login
     2. Save this as src/worker.js, with the wrangler.toml below
     3. Add your X token:  wrangler secret put X_BEARER
     4. wrangler deploy
     5. Put the deployed URL into PROXY_BASE in the aggregator.

   ROUTES:
     GET /kick/channel/{name}      -> live Kick channel info + viewers (CORS-safe)
     GET /kick/messages/{chatId}   -> recent Kick messages (polling fallback)
     GET /x/stream?q={query}       -> Server-Sent Events stream of live X posts
     GET /x/count?user={handle}    -> approximate live engagement number
============================================================ */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS')
      return new Response(null, { headers: CORS });

    try {
      // ---- KICK: channel info + viewer count ----
      if (path.startsWith('/kick/channel/')) {
        const name = path.split('/').pop();
        const r = await fetch(`https://kick.com/api/v2/channels/${name}`, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept': 'application/json',
          },
        });
        const data = await r.text();
        return new Response(data, {
          headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // ---- KICK: recent messages (HTTP fallback if Pusher blocked) ----
      if (path.startsWith('/kick/messages/')) {
        const chatId = path.split('/').pop();
        const r = await fetch(`https://kick.com/api/v2/channels/${chatId}/messages`, {
          headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
        });
        return new Response(await r.text(), {
          headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      // ---- X: live filtered stream relayed as Server-Sent Events ----
      if (path === '/x/stream') {
        if (!env.X_BEARER)
          return json({ error: 'X_BEARER secret not set' }, 503);
        const q = url.searchParams.get('q') || 'from:twitch';
        return relayXStream(env.X_BEARER, q);
      }

      // ---- X: rough live engagement count for a handle ----
      if (path === '/x/count') {
        if (!env.X_BEARER) return json({ count: null }, 200);
        const user = url.searchParams.get('user');
        const r = await fetch(
          `https://api.twitter.com/2/tweets/search/recent?query=from:${user}&max_results=10&tweet.fields=public_metrics`,
          { headers: { Authorization: `Bearer ${env.X_BEARER}` } }
        );
        const d = await r.json();
        const count = (d.data || []).reduce(
          (s, t) => s + (t.public_metrics?.reply_count || 0), 0);
        return json({ count }, 200);
      }

      return json({ ok: true, service: 'omnichat-edge', routes:
        ['/kick/channel/{name}', '/kick/messages/{id}', '/x/stream?q=', '/x/count?user='] });
    } catch (err) {
      return json({ error: String(err) }, 502);
    }
  },
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

/* Connect to X v2 filtered stream and re-emit each post as an SSE event.
   The browser opens this with EventSource — it stays open and pushes live. */
async function relayXStream(bearer, query) {
  // 1. set the stream rule to this query
  await fetch('https://api.twitter.com/2/tweets/search/stream/rules', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ add: [{ value: query, tag: 'omnichat' }] }),
  }).catch(() => {});

  const upstream = await fetch(
    'https://api.twitter.com/2/tweets/search/stream?tweet.fields=author_id,created_at&expansions=author_id&user.fields=username',
    { headers: { Authorization: `Bearer ${bearer}` } }
  );

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  const reader = upstream.body.getReader();
  const dec = new TextDecoder();
  let buf = '';

  (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\r\n');
        buf = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const obj = JSON.parse(line);
            const user = obj.includes?.users?.[0]?.username || 'user';
            const text = obj.data?.text || '';
            await writer.write(enc.encode(
              `data: ${JSON.stringify({ user, text })}\n\n`));
          } catch (_) {}
        }
      }
    } catch (_) {} finally { writer.close(); }
  })();

  return new Response(readable, {
    headers: { ...CORS, 'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  });
}
