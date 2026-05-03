# 🔴 YT Bulk Unsubscribe

> Nuke all your YouTube subscriptions in one click. No OAuth. No third-party servers. No BS.

A Chrome extension (Manifest V3) that unsubscribes you from every YouTube channel at once — directly through YouTube's internal API, running entirely in your browser.

---

## Why This Exists

YouTube gives you no native way to bulk unsubscribe. Clearing 200+ channels one by one is absurd. This extension does it in a single click, with zero data leaving your machine.

---

## How It Works

### The Core Problem — Why Most Extensions Break on YouTube

Chrome extensions don't run in one environment — they run in three distinct **isolated worlds**, each with different capabilities and trust levels:

```
┌─────────────────────────────────────────────────────────────┐
│  youtube.com Tab                                            │
│                                                             │
│  ┌──────────────────┐     ┌──────────────────────────────┐  │
│  │   PAGE WORLD     │     │   ISOLATED WORLD             │  │
│  │  (DevTools runs  │     │  (Content Script runs here)  │  │
│  │   here too)      │     │                              │  │
│  │  • document.cookie│    │  • document.cookie ✓         │  │
│  │  • window.ytcfg  │     │  • window.ytcfg ✗ (blocked)  │  │
│  │  • fetch() → same│     │  • fetch() → ext origin ⚠️   │  │
│  │    origin        │     │                              │  │
│  └──────────────────┘     └──────────────────────────────┘  │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐   │
│  │  BACKGROUND SERVICE WORKER (chrome-extension://...)  │   │
│  │  • NO document at all                                │   │
│  │  • NO document.cookie                                │   │
│  │  • fetch() → always extension origin                │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

When you paste a script into DevTools, it runs in the **Page World** — same origin as `https://www.youtube.com`. The moment you package that same code into a content script or background worker, it moves into a different world, and two things break immediately.

---

### Problem 1 — The CORS Wall

When `fetch('https://www.youtube.com/youtubei/v1/browse')` runs from the console:
```
Request Origin: https://www.youtube.com  →  same origin, no CORS check
```

When the identical call runs from a content script or background worker:
```
Request Origin: chrome-extension://abcdef...  →  CORS check fires
```

YouTube's API responds with `Access-Control-Allow-Origin: https://www.youtube.com` — which doesn't include your extension ID. The browser silently blocks the response.

**The fix:** `host_permissions` in `manifest.json` tells Chrome to strip CORS enforcement for requests your extension makes to that origin — no server-side change needed.

---

### Problem 2 — Cookie Access by Context

| Context | `document.cookie` | Notes |
|---|---|---|
| DevTools / Page World | ✅ Full access | HttpOnly cookies visible too |
| Content Script (Isolated World) | ✅ Works | HttpOnly cookies hidden |
| Background Service Worker | ❌ Crashes | No `document` object exists |

`SAPISID` (needed for auth) is not `HttpOnly`, so it's readable from content scripts. But in a background worker, you'd need `chrome.cookies.get()` — there's no `document` at all.

---

### The Fix — Inject into MAIN World

This extension uses `chrome.scripting.executeScript` with `world: 'MAIN'`, which injects the script directly into the page's JavaScript context — the same world DevTools uses. Same origin, same cookie jar, same `window`, zero CORS issues.

```js
await chrome.scripting.executeScript({
  target: { tabId: tab.id },
  world: 'MAIN',       // ← runs as if typed in DevTools console
  func: unsubscribeAll,
});
```

---

### Authentication — SAPISIDHASH

No OAuth. No API keys. The extension uses the same auth mechanism YouTube's own web client uses internally:

```
SAPISIDHASH = SHA-1( timestamp + " " + SAPISID + " " + "https://www.youtube.com" )
```

`SAPISID` is read directly from `document.cookie`. The hash is computed in-browser via `crypto.subtle` and sent as the `Authorization` header on every API call.

---

### API Call Flow

```
1. Read SAPISID from document.cookie
2. Compute SAPISIDHASH via SHA-1 (crypto.subtle)
3. POST /youtubei/v1/browse { browseId: "FEchannels" }
          └─→ first page of subscriptions
4. For each channelRenderer in response:
          └─→ POST /youtubei/v1/subscription/unsubscribe { channelIds: [...] }
5. Extract continuation token from response
6. Repeat from step 3 until no token remains
```

No OAuth flow. No external servers. Everything runs locally in your browser tab.

---

## Installation

**No Chrome Web Store listing — load it unpacked:**

1. Download the latest zip from [Releases](../../releases) and unzip it
2. Open Chrome and go to `chrome://extensions/`
3. Enable **Developer mode** (toggle in the top-right)
4. Click **Load unpacked** → select the unzipped `yt-unsubscribe-ext/` folder
5. The extension icon appears in your toolbar

---

## Usage

1. Navigate to any **`youtube.com`** tab (must be logged in)
2. Click the 🔴 extension icon in the toolbar
3. Hit **Unsubscribe All Channels**
4. Open DevTools (`F12` → **Console**) to watch live progress

```
[YT-Unsub] ▶ Starting bulk unsubscribe...
[YT-Unsub] ✓ [1] Fireship
[YT-Unsub] ✓ [2] Theo - t3.gg
[YT-Unsub] ✓ [3] ThePrimeagen
...
[YT-Unsub] ✔ Complete — unsubscribed: 214, failed: 0
```

> ⚠️ **This action is irreversible.** YouTube has no bulk re-subscribe. Run it only if you're sure.

---

## Permissions

| Permission | Why |
|---|---|
| `scripting` | To inject the unsubscribe logic into the YouTube tab |
| `tabs` | To read the active tab's URL and verify it's youtube.com |
| `host_permissions: youtube.com/*` | Allows the injected script's fetch calls to bypass CORS |

No `storage`, no `cookies` API, no network calls to any external server.

---

## Project Structure

```
yt-unsubscribe-ext/
├── manifest.json   # MV3 manifest — permissions + host_permissions
├── popup.html      # Extension UI (dark theme)
├── popup.js        # Button handler + injected unsubscribe logic
└── icon.png        # Toolbar icon
```

---

## Rate Limiting

The script waits **600ms between each unsubscribe call** (~100/min). This keeps it safely under YouTube's rate limits. If you have thousands of subscriptions and hit a 429, just re-run — the script always starts from the current subscription list, so it naturally picks up where it left off.

---

## Caveats

- Requires you to be **logged into YouTube** in the active tab
- Tested on Chrome/Chromium. Should work on any Chromium-based browser (Edge, Brave, Arc) with unpacked extension support
- YouTube occasionally changes its internal API response shape — if the script stops finding channels, open an issue with your console output

---

## Fallback — Console Script

If the extension stops working due to a YouTube API change or Chrome policy update, you can run the same logic directly in the browser console — no installation needed.

1. Open [youtube.com](https://www.youtube.com) and make sure you're logged in
2. Press `F12` → go to the **Console** tab
3. Paste the script below and hit `Enter`

```js
// YouTube Bulk Unsubscribe — paste in DevTools console on youtube.com
(async () => {
  const delay = ms => new Promise(r => setTimeout(r, ms));

  const getToken = () => {
    const el = document.cookie.split(';')
      .find(c => c.trim().startsWith('SAPISID='));
    if (!el) throw new Error('Not logged in to YouTube');
    return el.trim().split('=')[1];
  };

  const buildAuth = (sapisid) => {
    const ts = Math.floor(Date.now() / 1000);
    const str = `${ts} ${sapisid} https://www.youtube.com`;
    return crypto.subtle.digest('SHA-1', new TextEncoder().encode(str))
      .then(buf => {
        const hex = [...new Uint8Array(buf)]
          .map(b => b.toString(16).padStart(2, '0')).join('');
        return `SAPISIDHASH ${ts}_${hex}`;
      });
  };

  const ytFetch = async (endpoint, body) => {
    const sapisid = getToken();
    const auth = await buildAuth(sapisid);
    const res = await fetch(`https://www.youtube.com/youtubei/v1/${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': auth,
        'X-Origin': 'https://www.youtube.com',
      },
      body: JSON.stringify({
        context: {
          client: { clientName: 'WEB', clientVersion: '2.20240101' }
        },
        ...body
      })
    });
    return res.json();
  };

  let token = '', total = 0, done = 0;
  console.log('%c▶ Fetching subscriptions...', 'color:#4ade80;font-weight:bold');

  do {
    const data = await ytFetch('browse', {
      browseId: 'FEchannels',
      ...(token ? { continuation: token } : {})
    });

    const items =
      data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]
        ?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]
        ?.itemSectionRenderer?.contents?.[0]
        ?.shelfRenderer?.content?.expandedShelfContentsRenderer?.items
      || data?.onResponseReceivedActions?.[0]
        ?.appendContinuationItemsAction?.continuationItems
      || [];

    for (const item of items) {
      const channel = item?.channelRenderer;
      if (!channel) continue;
      total++;
      const name = channel?.title?.simpleText || 'Unknown';
      const channelId = channel?.channelId;
      await ytFetch('subscription/unsubscribe', { channelIds: [channelId] });
      done++;
      console.log(`✓ [${done}] Unsubscribed from ${name}`);
      await delay(500);
    }

    token = data?.onResponseReceivedActions?.[0]
      ?.appendContinuationItemsAction?.continuationItems
      ?.find(i => i?.continuationItemRenderer)
      ?.continuationItemRenderer?.continuationEndpoint
      ?.continuationCommand?.token
      || data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]
        ?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]
        ?.itemSectionRenderer?.contents?.[0]
        ?.shelfRenderer?.content?.expandedShelfContentsRenderer
        ?.continuations?.[0]?.nextContinuationData?.continuation
      || '';

  } while (token);

  console.log(`%c✔ Done! Unsubscribed from ${done} channel(s).`,
    'color:#4ade80;font-weight:bold;font-size:14px');
})();
```

> This works because DevTools runs in the page's own JavaScript context (`https://www.youtube.com`), so `fetch()` carries the correct origin and `document.cookie` is fully accessible — no CORS, no extension world isolation.

---

## License

MIT — do whatever you want with it.
