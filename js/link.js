// Link devices with a QR code (no accounts) and send files directly between them.
// Uses WebRTC through PeerJS: the free PeerJS server only introduces the two
// devices; the files themselves travel device-to-device.

const PREFIX = 'pocketscan-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let peer = null;
let peerReady = null;
let ui = { toast: () => {}, onFiles: () => {}, onDevicesChanged: () => {} };
let acceptNewLinks = false;

/* ---------- identity & linked devices ---------- */

export function myCode() {
  let c = localStorage.getItem('deviceCode');
  if (!c) {
    const r = crypto.getRandomValues(new Uint8Array(8));
    c = [...r].map((b) => ALPHABET[b % ALPHABET.length]).join('');
    localStorage.setItem('deviceCode', c);
  }
  return c;
}

export function formatCode(c) { return `${c.slice(0, 4)}-${c.slice(4)}`; }
export function normalizeCode(s) { return (s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }

export function myName() {
  const saved = localStorage.getItem('deviceName');
  if (saved) return saved;
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/SM-|Samsung/i.test(ua)) return 'Samsung phone';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Macintosh/.test(ua)) return 'Mac';
  return 'Computer';
}
export function setMyName(n) { localStorage.setItem('deviceName', n.trim().slice(0, 40)); }

export function linkedDevices() {
  try { return JSON.parse(localStorage.getItem('linkedDevices') || '[]'); } catch { return []; }
}
function saveDevices(list) {
  localStorage.setItem('linkedDevices', JSON.stringify(list));
  ui.onDevicesChanged();
}
function rememberDevice(code, name) {
  const list = linkedDevices().filter((d) => d.code !== code);
  list.unshift({ code, name: name || 'Device', linkedAt: Date.now() });
  saveDevices(list);
}
export function forgetDevice(code) { saveDevices(linkedDevices().filter((d) => d.code !== code)); }

export function linkUrl() {
  const u = new URL(location.href);
  u.search = `?link=${myCode()}`;
  u.hash = '';
  return u.toString();
}

/* ---------- peer connection ---------- */

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.append(s);
  });
}

async function ensurePeer() {
  if (peer && !peer.destroyed) {
    if (peer.disconnected) peer.reconnect();
    return peerReady;
  }
  if (!window.Peer) await loadScript('vendor/peerjs.min.js');
  // A custom relay server can be set for testing: localStorage.peerServer = '{"host":"localhost","port":9000,"path":"/","secure":false}'
  let server = {};
  try { server = JSON.parse(localStorage.getItem('peerServer') || '{}') || {}; } catch { server = {}; }
  peer = new window.Peer(PREFIX + myCode().toLowerCase(), { debug: 0, ...server });
  peerReady = new Promise((resolve, reject) => {
    peer.on('open', () => resolve(peer));
    peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        // The app is already open in another tab/window on this device; that one receives.
        resolve(peer);
      } else if (err.type === 'peer-unavailable') {
        // handled per-connection
      } else {
        console.warn('peer error', err.type, err);
        reject(err);
      }
    });
  });
  peer.on('connection', handleIncoming);
  peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer && !peer.destroyed && peer.reconnect(), 2000); });
  peerReady.catch(() => {});
  return peerReady;
}

function handleIncoming(conn) {
  const fromCode = normalizeCode(conn.metadata && conn.metadata.code);
  conn.on('data', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    const known = linkedDevices().some((d) => d.code === fromCode);
    if (msg.kind === 'hello') {
      if (!known && !acceptNewLinks) { conn.send({ kind: 'refused' }); return; }
      rememberDevice(fromCode, msg.name);
      conn.send({ kind: 'welcome', name: myName() });
      ui.toast(`Linked with ${msg.name || 'device'}`);
    } else if (msg.kind === 'files') {
      if (!known) { conn.send({ kind: 'refused' }); return; }
      const files = (msg.files || []).map((f) => new File([f.data], f.name, { type: f.type }));
      conn.send({ kind: 'received', count: files.length });
      const dev = linkedDevices().find((d) => d.code === fromCode);
      ui.onFiles(files, dev ? dev.name : 'linked device');
    }
  });
}

function connect(code, timeoutMs = 15000) {
  return ensurePeer().then((p) => new Promise((resolve, reject) => {
    const conn = p.connect(PREFIX + code.toLowerCase(), {
      reliable: true, serialization: 'binary', metadata: { code: myCode() },
    });
    const timer = setTimeout(() => {
      conn.close();
      reject(new Error('The other device did not answer. Make sure Pocket Scanner is open on it.'));
    }, timeoutMs);
    const onErr = (err) => {
      if (err.type === 'peer-unavailable') {
        clearTimeout(timer);
        p.off('error', onErr);
        reject(new Error('The other device is not reachable. Open Pocket Scanner on it and try again.'));
      }
    };
    p.on('error', onErr);
    conn.on('open', () => { clearTimeout(timer); p.off('error', onErr); resolve(conn); });
    conn.on('error', (e) => { clearTimeout(timer); reject(e); });
  }));
}

function request(conn, msg, expect, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The other device stopped answering.')), timeoutMs);
    conn.on('data', (reply) => {
      if (!reply) return;
      if (reply.kind === 'refused') { clearTimeout(timer); reject(new Error('The other device refused. Link the devices again with the QR code.')); }
      if (reply.kind === expect) { clearTimeout(timer); resolve(reply); }
    });
    conn.send(msg);
  });
}

/* ---------- public actions ---------- */

export async function linkWith(code) {
  code = normalizeCode(code);
  if (code.length !== 8) throw new Error('That code does not look right. It has 8 letters and numbers.');
  if (code === myCode()) throw new Error('That is this device\'s own code. Scan it from the other device.');
  const conn = await connect(code);
  try {
    const reply = await request(conn, { kind: 'hello', name: myName() }, 'welcome', 10000);
    rememberDevice(code, reply.name);
    return reply.name;
  } finally {
    setTimeout(() => conn.close(), 500);
  }
}

export async function sendFiles(code, files, onProgress) {
  const conn = await connect(code);
  try {
    onProgress && onProgress('Sending…');
    const payload = await Promise.all(files.map(async (f) => ({ name: f.name, type: f.type, data: await f.arrayBuffer() })));
    const timeout = 30000 + files.reduce((s, f) => s + f.size, 0) / 50; // allow ~50 KB/s minimum
    await request(conn, { kind: 'files', files: payload }, 'received', timeout);
  } finally {
    setTimeout(() => conn.close(), 500);
  }
}

/** Let devices that do not know us yet link (only while our QR code is on screen). */
export function setAcceptNewLinks(on) {
  acceptNewLinks = on;
  if (on) return ensurePeer();
}

export function initLink(callbacks) {
  ui = { ...ui, ...callbacks };
  myCode();
  // Stay reachable for linked devices while the app is open.
  if (linkedDevices().length) ensurePeer().catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && linkedDevices().length) ensurePeer().catch(() => {});
  });
}

/* ---------- QR scanning ---------- */

export async function scanQr(video, onCode) {
  if (!window.jsQR) await loadScript('vendor/jsQR.js');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let stopped = false;
  const stop = () => { stopped = true; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  const tick = () => {
    if (stopped) return;
    if (video.videoWidth) {
      const s = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      c.width = Math.round(video.videoWidth * s);
      c.height = Math.round(video.videoHeight * s);
      ctx.drawImage(video, 0, 0, c.width, c.height);
      const res = window.jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
      if (res && res.data) {
        const m = res.data.match(/[?&]link=([A-Za-z0-9-]+)/);
        const code = normalizeCode(m ? m[1] : res.data);
        if (code.length === 8) { stop(); onCode(code); return; }
      }
    }
    setTimeout(tick, 150);
  };
  tick();
  return stop;
}
