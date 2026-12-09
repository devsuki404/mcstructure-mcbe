// Where the MCStructure server lives.
// - Served by the local server itself (http://localhost:3517): same origin, SERVER = ''.
// - Hosted copy (GitHub Pages, built by scripts/build-pages.js): the page talks to the server running on the
//   user's own computer at http://127.0.0.1:<port>. The port can be changed with ?port= and is remembered.
export const HOSTED = document.querySelector('meta[name="mcb-mode"]')?.content === 'hosted';

const qp = new URLSearchParams(location.search).get('port');
if (qp && /^\d{2,5}$/.test(qp)) localStorage.setItem('mcb-port', qp);
export const PORT = Number(localStorage.getItem('mcb-port') || 3517);
export const SERVER = HOSTED ? `http://127.0.0.1:${PORT}` : '';

export function setPort(port) { localStorage.setItem('mcb-port', String(port)); location.reload(); }

/** GET /api/status, or null when no server answers. */
export async function serverStatus(timeoutMs = 2500) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(SERVER + '/api/status', { signal: ctl.signal, cache: 'no-store' });
    const j = await r.json();
    return j.app === 'mcstructure-mcbe' ? j : null;
  } catch { return null; } finally { clearTimeout(t); }
}
