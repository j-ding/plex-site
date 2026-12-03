// A small diary of what the app did (playback choices, stream errors, crashes),
// kept on this device so a problem can be saved to a file and looked at later.
import { state } from './state.js';
import { store } from './util.js';

const KEY = 'diag.log';
const MAX = 400;
let entries = store.get(KEY, []);
if (!Array.isArray(entries)) entries = [];
let saveTimer = null;

// Never write sign-in tokens into the log.
const scrub = s => String(s).replace(/((?:api_key|ApiKey|X-Plex-Token|Token|AccessToken)[=:]\s*"?)[^&"\s,]+/gi, '$1…');

function clip(v, depth = 0) {
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return scrub(v).slice(0, 600);
  if (v instanceof Error) return scrub(`${v.name}: ${v.message}`).slice(0, 600);
  if (depth > 3) return '…';
  if (Array.isArray(v)) return v.slice(0, 20).map(x => clip(x, depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v).slice(0, 30)) out[k] = clip(x, depth + 1);
  return out;
}

export function log(event, data) {
  entries.push({ t: new Date().toISOString(), event, ...(data ? { data: clip(data) } : {}) });
  if (entries.length > MAX) entries = entries.slice(-MAX);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.set(KEY, entries), 300);
}

export function clearLog() {
  entries = [];
  store.set(KEY, entries);
}

window.addEventListener('error', e => log('page error', { message: e.message, at: `${e.filename}:${e.lineno}:${e.colno}` }));
window.addEventListener('unhandledrejection', e => log('unhandled', { reason: e.reason }));

// For server owners: the end of Jellyfin's latest video-conversion (FFmpeg) log and its main log.
async function serverLogs() {
  const s = state.server;
  if (s?.kind !== 'jellyfin' || !s.admin) return '';
  try {
    const list = await s.api('/System/Logs');
    const files = Array.isArray(list) ? list : [];
    if (!files.length) return "\n(The server didn't list any logs.)";
    const newest = re => files.filter(f => re.test(f.Name)).sort((a, b) => Date.parse(b.DateModified) - Date.parse(a.DateModified))[0];
    const picks = [newest(/^FFmpeg\./i), newest(/^log_/i)].filter(Boolean);
    const parts = await Promise.all(picks.map(async f => {
      const text = await s.api('/System/Logs/Log', { params: { name: f.Name }, raw: true, timeout: 30000 });
      const lines = String(text || '').split('\n');
      return `\n===== Jellyfin ${f.Name} (last ${Math.min(lines.length, 250)} of ${lines.length} lines) =====\n${scrub(lines.slice(-250).join('\n'))}`;
    }));
    return parts.join('\n');
  } catch (err) {
    return `\n(Couldn't read the server's logs: ${err.message})`;
  }
}

export async function logText() {
  const s = state.server;
  const head = [
    `DingFlix log, saved ${new Date().toString()}`,
    `Page: ${location.origin}${location.pathname}${location.hash}`,
    `Browser: ${navigator.userAgent}`,
    `Server: ${s ? `${s.kind} ${s.name || ''} ${scrub(s.uri || '')}${s.admin ? ' (owner)' : ''}` : 'not signed in'}`,
    '',
  ];
  const body = entries.map(e => `${e.t}  ${e.event}${e.data ? `  ${JSON.stringify(e.data)}` : ''}`);
  return head.concat(body).join('\n') + (await serverLogs()) + '\n';
}

// Downloads the log as a text file (it lands in the Downloads folder).
export async function saveLog() {
  const text = await logText();
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = `dingflix-log-${stamp}.txt`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
