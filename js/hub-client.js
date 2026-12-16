// The AI tab's link to the home PC: sign-in (a Google token, or this device's key when the internet is down),
// JSON calls to /api/hub/*, and the live event stream (Server-Sent Events read with fetch, so it can carry the
// sign-in header; it resumes from the last sequence number after a drop).
const K = { url: 'hearth:aiUrl', key: 'hearth:aiKey' }; // the same keys as v1, so connected devices stay connected
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

export class HubClient {
  constructor(app) { this.app = app; this._keying = null; }
  get url() { return (get(K.url) || this.app.getShared?.().aiGateway || '').trim().replace(/\/+$/, ''); }
  set url(v) { put(K.url, String(v || '').trim().replace(/\/+$/, '')); }

  async auth() {
    if (!this.app.fb) throw new Error('AI needs a Google sign-in (local mode has none).');
    let token = null;
    try { token = await Promise.race([this.app.fb.idToken(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000))]); } catch { /* offline */ }
    let key = null; try { key = JSON.parse(get(K.key) || 'null'); } catch { /* none */ }
    if (token) {
      // renew this device's offline key while there is internet
      if ((!key || key.exp - Date.now() < 20 * 86_400_000) && !this._keying && this.url) {
        this._keying = fetch(`${this.url}/api/session`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
          .then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.key) put(K.key, JSON.stringify(j)); }).catch(() => {}).finally(() => { this._keying = null; });
      }
      return token;
    }
    if (key?.key && key.exp > Date.now()) return key.key;
    throw new Error('AI needs a Google sign-in, and this device has no saved key yet. Connect to the internet once.');
  }

  async api(path, { method = 'GET', body, headers: extraHeaders, signal, raw = false } = {}) {
    if (!this.url) throw new Error('Set the AI server address first.');
    const headers = { Authorization: `Bearer ${await this.auth()}`, ...extraHeaders };
    const isBin = body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body);
    if (body !== undefined && !isBin) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    let r;
    try { r = await fetch(this.url + path, { method, headers, body, signal }); } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error('Can\'t reach the home PC. Check that it is on and Tailscale is connected on this device.');
    }
    if (raw && r.ok) return r;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `the home PC answered ${r.status}`), { status: r.status });
    return j;
  }
  hub(path, opts) { return this.api(`/api/hub${path}`, opts); }

  // upload a single file to the hub (raw binary body + metadata header, no base64 bloat)
  uploadAttachment(file, { signal } = {}) {
    const meta = encodeURIComponent(JSON.stringify({ name: file.name || 'attachment', mime: file.type || '' }));
    return this.api('/api/hub/attachments', {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Hearth-Meta': meta },
      body: file,
      signal,
    });
  }

  // a pipeline media input (picture / audio / video / document from this device): saved by the hub as an artifact
  uploadPipelineAttachment(file, { signal } = {}) {
    const meta = encodeURIComponent(JSON.stringify({ name: file.name || 'attachment', mime: file.type || '' }));
    return this.api('/api/hub/pipelines/attachments', {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Hearth-Meta': meta },
      body: file,
      signal,
    });
  }

  // an artifact or hub file as a blob: URL (images can't send the sign-in header themselves)
  async blobUrl(path) { const r = await this.api(path, { raw: true }); return URL.createObjectURL(await r.blob()); }

  // Follow the event stream. onEvent(ev) for each event; onReload() when the page fell too far behind
  // (reload the state); onStatus('live' | 'retrying' | 'off', detail). Returns stop().
  stream(after, { onEvent, onReload, onStatus }) {
    let seq = after || 0; let stopped = false; let ctl = null; let wait = 1000;
    const loop = async () => {
      while (!stopped) {
        ctl = new AbortController();
        try {
          const r = await this.api(`/api/hub/events?after=${seq}`, { raw: true, signal: ctl.signal });
          onStatus?.('live'); wait = 1000;
          const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
          for (;;) {
            const { value, done } = await reader.read(); if (done) break;
            buf += dec.decode(value, { stream: true });
            let i;
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, i); buf = buf.slice(i + 2);
              let type = 'message'; let data = '';
              for (const l of block.split('\n')) { if (l.startsWith('event:')) type = l.slice(6).trim(); else if (l.startsWith('data:')) data += l.slice(5).trim(); }
              if (!data) continue;
              if (type === 'reload') { onReload?.(); continue; }
              let ev; try { ev = JSON.parse(data); } catch { continue; }
              if (ev.seq) seq = Math.max(seq, ev.seq);
              try { onEvent(ev); } catch (e) { console.error('hub event', e); }
            }
          }
        } catch (e) {
          if (stopped) return;
          onStatus?.('retrying', e.message);
        }
        if (stopped) return;
        onStatus?.('retrying');
        await new Promise((res) => {
          const t = setTimeout(res, wait);
          const now = () => { if (document.visibilityState === 'visible') { clearTimeout(t); res(); } };
          document.addEventListener('visibilitychange', now, { once: true }); window.addEventListener('online', now, { once: true });
        });
        wait = Math.min(wait * 2, 15_000);
      }
    };
    loop();
    return { stop: () => { stopped = true; ctl?.abort(); onStatus?.('off'); }, seq: () => seq, setSeq: (s) => { seq = s; } };
  }
}
