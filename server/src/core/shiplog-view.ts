import { statSync } from 'node:fs';
import type { ShipLog, ShipRow } from './shiplog.ts';
import type { Store } from './store.ts';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const when = (t: number) => t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) + 'Z' : '-';
const CSS = `body{font:14px system-ui,sans-serif;margin:20px;background:#fafafa;color:#222}table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #ccc;padding:3px 8px;text-align:left}
th a{color:inherit}h1{font-size:20px}h2{font-size:16px;margin-top:24px}.bad{color:#c00;font-weight:600}.k{display:inline-block;margin-right:24px}.k b{display:block;font-size:20px}`;
const page = (title: string, body: string) => `<!doctype html><meta charset=utf-8><meta name=robots content=noindex><title>${esc(title)}</title><style>${CSS}</style>${body}`;
const rowsTable = (rows: ShipRow[]) => `<table><tr><th>time<th>mmsi<th>name<th>type<th>draft<th>dest<th>lat<th>lon<th>kn<th>status<th>source</tr>${rows.map((r) =>
  `<tr><td>${when(r.t)}<td><a href="?mmsi=${esc(r.mmsi)}">${esc(r.mmsi)}</a><td>${esc(r.name)}<td>${esc(r.type)}<td>${r.draft}<td>${esc(r.dest)}<td>${r.lat.toFixed(3)}<td>${r.lon.toFixed(3)}<td>${r.sog ?? ''}<td>${esc(r.status)}<td>${esc(r.source)}`).join('')}</table>`;

function chart(rows: ShipRow[]) {
  if (rows.length < 2) return '<p>Not enough points for a chart.</p>';
  const W = 640, H = 200, P = 36, t0 = rows[0].t, t1 = rows[rows.length - 1].t || t0 + 1;
  const hi = Math.max(...rows.map((r) => r.draft)), lo = Math.min(...rows.map((r) => r.draft)), span = hi - lo || 1;
  const x = (t: number) => P + ((t - t0) / (t1 - t0 || 1)) * (W - P - 8), y = (d: number) => H - 20 - ((d - lo) / span) * (H - 40);
  // a step line: draft holds until the next change
  let d = ''; rows.forEach((r, i) => { d += `${i ? 'L' : 'M'}${x(r.t).toFixed(1)},${(i ? y(rows[i - 1].draft) : y(r.draft)).toFixed(1)}L${x(r.t).toFixed(1)},${y(r.draft).toFixed(1)}`; });
  return `<svg width=${W} height=${H} style="background:#fff;border:1px solid #ccc"><path d="${d}" fill=none stroke="#06c" stroke-width=2 />
    <text x=4 y=${y(hi) + 4} font-size=11>${hi} m</text><text x=4 y=${y(lo) + 4} font-size=11>${lo} m</text>
    <text x=${P} y=${H - 4} font-size=11>${when(t0)}</text><text x=${W - 150} y=${H - 4} font-size=11>${when(t1)}</text></svg>`;
}

/** The dashboard, or one ship's page when `mmsi` is given. */
export function shiplogPage(log: ShipLog, store: Store, q: URLSearchParams, now = Date.now()): string {
  const mmsi = q.get('mmsi');
  if (mmsi) {
    const rows = log.ship(mmsi.replace(/\D/g, '').slice(0, 9));
    return page('Ship ' + mmsi, `<h1>${esc(rows[rows.length - 1]?.name ?? mmsi)} (${esc(mmsi)})</h1><p><a href="?">back</a></p>${chart(rows)}${rowsTable([...rows].reverse())}`);
  }
  const s = log.stats(now), age = now - s.last, stale = !s.last || age > 10 * 60e3;
  let size = 0; try { size = statSync(log.path).size; } catch { /* in-memory */ }
  const sort = q.get('sort') ?? 'last', cols = ['name', 'flag', 'type', 'draft', 'changes', 'first', 'last'];
  const key = (cols.includes(sort) ? sort : 'last') as 'name' | 'flag' | 'type' | 'draft' | 'changes' | 'first' | 'last';
  const ships = log.ships().sort((a, b) => typeof a[key] === 'string' || typeof b[key] === 'string' ? String(a[key] ?? '').localeCompare(String(b[key] ?? '')) : (b[key] as number) - (a[key] as number));
  const logged = log.loggedMmsi(), live = new Map<string, { name: string; draft: number }>();
  for (const e of store.entities.values()) if (e.kind === 'vessel' && typeof e.props.mmsi === 'string') live.set(e.props.mmsi, { name: e.label, draft: Number(e.props.draft) });
  const missing = [...live].filter(([m, v]) => v.draft > 0 && !logged.has(m)), zero = [...live].filter(([, v]) => v.draft === 0), gone = [...logged].filter((m) => !live.has(m));
  const list = (a: [string, { name: string; draft: number }][]) => a.length ? `<ul>${a.slice(0, 50).map(([m, v]) => `<li>${esc(v.name)} (${esc(m)})`).join('')}</ul>` : '<p>none</p>';
  return page('Ship log', `<h1>Ship log</h1>
<div><span class=k><b>${s.rows}</b>rows</span><span class=k><b>${s.ships}</b>ships</span><span class=k><b>${s.hour}</b>last hour</span><span class=k><b>${s.day}</b>last 24 h</span>
<span class=k><b class="${stale ? 'bad' : ''}">${when(s.last)}</b>last write${stale ? ' (STALE)' : ''}</span><span class=k><b>${(size / 1e6).toFixed(2)} MB</b>harbor.db</span></div>
<p>By source: ${s.sources.map((r) => `${esc(r.source)} ${r.n}`).join(', ') || 'none'}</p>
<h2>Ships</h2><table><tr>${cols.map((c) => `<th><a href="?sort=${c}">${c}</a>`).join('')}</tr>${ships.map((r) =>
    `<tr><td><a href="?mmsi=${esc(r.mmsi)}">${esc(r.name ?? r.mmsi)}</a><td>${esc(r.flag)}<td>${esc(r.type)}<td>${r.draft}<td>${r.changes}<td>${when(r.first)}<td>${when(r.last)}`).join('')}</table>
<h2>Checks</h2><p>Live with a draft but not in the log (${missing.length}):</p>${list(missing)}<p>Live with draft 0 (${zero.length}):</p>${list(zero)}
<p>In the log but not live now: ${gone.length}</p>
<h2>Newest 20 rows</h2>${rowsTable(log.latest(20))}`);
}
