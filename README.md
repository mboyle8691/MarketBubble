# MARKET BUBBLE — Deployment Guide

Unified live chat aggregator for **Twitch + Kick + X**, one screen, live viewer counts per platform.

## Files
- `market-bubble.html` — the full dashboard / operator view (open this)
- `market-bubble-viewer.html` — read-only viewer window (share or embed; reads settings from the URL)
- `worker.js` — Cloudflare Worker edge proxy (makes Kick + X fully live)
- `wrangler.toml` — Worker config

### Viewer window URL params
`market-bubble-viewer.html?channel=xqc&proxy=https://YOUR-worker.workers.dev&xq=from:xqc OR %23xqc`
- `channel` — the channel name (required, defaults to xqc)
- `proxy` — your deployed Worker URL (optional; without it Kick/X run labeled demo)
- `xq` — custom X query (optional)

---

## Three levels of "live"

| Platform | Without proxy | With proxy |
|---|---|---|
| **Twitch** | ✅ fully live (chat + viewers) | ✅ fully live |
| **Kick** | ⚠️ may be CORS-blocked → demo | ✅ fully live (chat + viewers) |
| **X** | ⚠️ demo feed (no free socket) | ✅ live posts via your API token |

Twitch needs nothing. The proxy is what makes the other two genuinely live — that's the contest-winning piece.

---

## Step 1 — Run the dashboard
Do **not** open via `file://` (browsers block WebSockets there). Serve it:

```bash
cd folder-with-the-html
python3 -m http.server 8000
# open http://localhost:8000/market-bubble.html
```

Or drag the HTML into Netlify Drop / deploy to Vercel — instant public URL.

At this point Twitch is fully live. Type a channel, hit CONNECT.

---

## Step 2 — Deploy the proxy (makes Kick + X live)

```bash
npm install -g wrangler
wrangler login

mkdir market-bubble-edge && cd market-bubble-edge
mkdir src
# copy worker.js -> src/worker.js
# copy wrangler.toml -> ./wrangler.toml

# (optional) add your X API bearer token for live X posts:
wrangler secret put X_BEARER

wrangler deploy
```

Wrangler prints a URL like `https://market-bubble-edge.YOURNAME.workers.dev`.

---

## Step 3 — Connect dashboard to proxy
1. Click **⚙ PROXY** (top right)
2. Paste the Worker URL
3. (optional) Set an X query like `from:xqc OR #xqc`
4. Close the panel — it auto-reconnects

Kick is now fully live. X goes live if you added the token. Settings persist in your browser.

---

## View modes (top-left switcher, or keyboard C / M / O)
- **⊞ COLUMNS** — classic three-column side-by-side, one per platform.
- **≡ MERGED** — all three platforms interleaved into one chronological feed, each message tagged with its source. This is the headline feature most aggregators don't have.
- **◈ OVERLAY** — transparent background, message bubbles only. Add the page as a **Browser Source** in OBS/Streamlabs and it composites straight over your stream. Built for streamers, which is who this tool is for.

## Extra controls (⚙ panel)
- **Theme** — dark (default) / light toggle, top right ☾ / ☀.
- **Font size** — S / M / L for readability at distance or on overlay.
- **Highlight hype** — auto-flags messages with hype keywords (POG, W, GG, 🔥, etc.).
- **Mute a platform** — click any platform name to drop it from the merged feed.
- Settings persist in the browser (localStorage).

## How each platform connects (for the judges)
- **Twitch** — anonymous IRC over WebSocket (`justinfan` login). No auth, real chat.
- **Kick** — Pusher WebSocket subscription to `chatrooms.{id}.v2` for chat; proxy relays the v2 channel API for CORS-safe viewer counts.
- **X** — the Worker holds the long-lived v2 filtered stream server-side and re-emits posts to the browser as Server-Sent Events, so the token never touches the client.

## Notes
- X API filtered stream requires a paid (Basic+) developer tier.
- The Worker free tier (100k req/day) is plenty for a demo.
- Everything else is free and keyless.
