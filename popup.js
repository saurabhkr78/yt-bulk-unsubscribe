const btn = document.getElementById('btn');
const statusEl = document.getElementById('status');
const logEl = document.getElementById('log');
const progressWrap = document.getElementById('progress-bar-wrap');
const progressBar = document.getElementById('progress-bar');

function setStatus(msg, type = '') {
  statusEl.textContent = msg;
  statusEl.className = type;
}

function appendLog(line) {
  logEl.style.display = 'block';
  logEl.textContent += line + '\n';
  logEl.scrollTop = logEl.scrollHeight;
}

btn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.url?.includes('youtube.com')) {
    setStatus('❌ Please navigate to youtube.com first.', 'error');
    return;
  }

  btn.disabled = true;
  logEl.textContent = '';
  logEl.style.display = 'none';
  progressWrap.style.display = 'block';
  progressBar.style.width = '5%';
  setStatus('▶ Injecting script...', 'info');

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: unsubscribeAll,
    });
    setStatus('✔ Script injected. Watch DevTools console (F12).', 'success');
    appendLog('Script injected into youtube.com');
    appendLog('Open DevTools (F12) → Console to see live progress.');
    progressBar.style.width = '100%';
  } catch (err) {
    setStatus('❌ Failed: ' + err.message, 'error');
    appendLog('Error: ' + err.message);
    progressWrap.style.display = 'none';
    btn.disabled = false;
  }
});

// ─── Injected into youtube.com's MAIN world ────────────────────────────────
// IMPORTANT: This function is serialized. No closures, no imports.
function unsubscribeAll() {
  if (window.__ytUnsubRunning) {
    console.warn('[YT-Unsub] Already running — ignoring duplicate call.');
    return;
  }
  window.__ytUnsubRunning = true;

  (async () => {
    const delay = ms => new Promise(r => setTimeout(r, ms));

    const getToken = () => {
      const el = document.cookie.split(';')
        .find(c => c.trim().startsWith('SAPISID='));
      if (!el) throw new Error('SAPISID cookie not found — are you logged in?');
      return el.trim().split('=')[1];
    };

    const buildAuth = async (sapisid) => {
      const ts = Math.floor(Date.now() / 1000);
      const str = `${ts} ${sapisid} https://www.youtube.com`;
      const buf = await crypto.subtle.digest(
        'SHA-1', new TextEncoder().encode(str)
      );
      const hex = [...new Uint8Array(buf)]
        .map(b => b.toString(16).padStart(2, '0')).join('');
      return `SAPISIDHASH ${ts}_${hex}`;
    };

    const ytFetch = async (endpoint, body) => {
      const sapisid = getToken();
      const auth = await buildAuth(sapisid);
      const res = await fetch(
        `https://www.youtube.com/youtubei/v1/${endpoint}`,
        {
          method: 'POST',
          credentials: 'include',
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
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status} on /${endpoint}`);
      return res.json();
    };

    let token = '', done = 0, failed = 0;

    console.log(
      '%c[YT-Unsub] ▶ Starting bulk unsubscribe...',
      'color:#4ade80;font-weight:bold;font-size:13px'
    );

    do {
      let data;
      try {
        data = await ytFetch('browse', {
          browseId: 'FEchannels',
          ...(token ? { continuation: token } : {})
        });
      } catch (e) {
        console.error('[YT-Unsub] Failed to fetch subscription list:', e.message);
        break;
      }

      // Handle both first-page and continuation response shapes
      const items =
        data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]
          ?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]
          ?.itemSectionRenderer?.contents?.[0]
          ?.shelfRenderer?.content?.expandedShelfContentsRenderer?.items
        || data?.onResponseReceivedActions?.[0]
          ?.appendContinuationItemsAction?.continuationItems
        || [];

      const channels = items.filter(i => i?.channelRenderer);

      if (channels.length === 0 && !token) {
        console.log(
          '%c[YT-Unsub] No subscriptions found.',
          'color:#facc15;font-weight:bold'
        );
        break;
      }

      for (const item of channels) {
        const ch = item.channelRenderer;
        const name = ch?.title?.simpleText || 'Unknown';
        const channelId = ch?.channelId;

        if (!channelId) {
          console.warn(`[YT-Unsub] ⚠ Skipping "${name}" — no channelId`);
          continue;
        }

        try {
          await ytFetch('subscription/unsubscribe', { channelIds: [channelId] });
          done++;
          console.log(
            `%c[YT-Unsub] ✓ [${done}] ${name}`,
            'color:#4ade80'
          );
        } catch (e) {
          failed++;
          console.warn(`[YT-Unsub] ✗ Failed "${name}": ${e.message}`);
        }

        await delay(600); // ~100/min — stays safely under rate limits
      }

      // Extract continuation token — handles both response shapes
      token =
        data?.onResponseReceivedActions?.[0]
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

    console.log(
      `%c[YT-Unsub] ✔ Complete — unsubscribed: ${done}, failed: ${failed}`,
      'color:#4ade80;font-weight:bold;font-size:14px'
    );

    window.__ytUnsubRunning = false;
  })();
}
