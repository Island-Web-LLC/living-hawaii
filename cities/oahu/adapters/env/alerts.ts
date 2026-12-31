import { defineAdapter, ts, plain, redact } from '../../../../server/src/core/adapter.ts';
import { inBounds, type CityEvent } from '../../../../shared/model.ts';

/** Oʻahu land zones (Waiʻanae Coast to Koʻolau) and the coastal waters around it: Kauaʻi Channel, windward, leeward, Kaiwi Channel. */
const ZONES = 'HIZ006,HIZ007,HIZ009,HIZ010,HIZ011,HIZ032,HIZ033,HIZ034,HIZ035,HIZ036,PHZ113,PHZ114,PHZ115,PHZ116';
/** Non-weather messages belong to a civic emergency feed. */
const CIVIL = /child abduction|amber|blue alert|civil|law enforcement|911|local area emergency|evacuation|shelter|hazardous materials|nuclear|radiological|administrative|test|missing|ashanti|demo/i;
const sentence = (s: string) => s[0] + s.slice(1).toLowerCase();
const clock = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'Pacific/Honolulu', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(t);

const alerts = defineAdapter({
  id: 'nws-alerts',
  intervalMs: 60e3,
  staleAfterMs: 10 * 60e3,
  async poll(ctx) {
    const d = await ctx.json(`https://api.weather.gov/alerts/active?zone=${ZONES}`, { headers: { accept: 'application/geo+json' } });
    const ev: CityEvent[] = [], seen = new Set<string>();
    for (const f of d.features ?? []) {
      const p = f.properties; if (p.status !== 'Actual' || p.messageType === 'Cancel' || CIVIL.test(p.event)) continue;
      const end = ts(p.ends) ?? ts(p.expires); if (end && end < Date.now()) continue;
      const start = ts(p.onset) ?? ts(p.effective), name: string = p.event, where = plain(p.areaDesc, 120);
      const key = name + p.areaDesc + start; if (seen.has(key)) continue; seen.add(key);
      let sev: 0 | 1 | 2 | 3 = p.severity === 'Extreme' ? 3 : p.severity === 'Severe' ? 2 : p.severity === 'Moderate' ? 1 : 0;
      if (/Flash Flood Emergency|Hurricane Warning|Tsunami Warning/.test(name)) sev = 3;
      else if (/Warning$/.test(name) && sev < 2 && !/Small Craft|Gale/.test(name)) sev = 2;
      ev.push({
        id: 'nws-alerts:' + p.id, kind: /Flood/.test(name) ? 'flood' : 'weather-alert', source: 'nws-alerts',
        title: sentence(name) + (start && start > Date.now() + 3600e3 ? ` from ${clock(start)}` : '') + (end ? ` until ${clock(end)}` : ''),
        detail: plain([p.parameters?.NWSheadline?.[0], String(p.description ?? '').replace(/\n(?!\n)/g, ' ')].filter(Boolean).join('. '), 700),
        place: where, t: ts(p.sent) ?? Date.now(), start, end, severity: sev,
        basis: p.certainty === 'Observed' ? 'observed' : 'estimated', url: 'https://www.weather.gov/hfo/', expires: end ?? ts(p.expires),
        props: { event: name, urgency: p.urgency, certainty: p.certainty, office: p.senderName },
      });
    }
    ctx.setEvents(ev);
  },
});

/** NWS Honolulu local storm reports: heavy rain, flooding, wind damage seen by spotters. */
const lsr = defineAdapter({
  id: 'storm-reports',
  intervalMs: 10 * 60e3,
  async poll(ctx) {
    const iso = (t: number) => new Date(t).toISOString().slice(0, 16) + 'Z', now = Math.floor(Date.now() / 6e5) * 6e5;
    const d = await ctx.json(`https://mesonet.agron.iastate.edu/geojson/lsr.geojson?wfos=HFO&sts=${iso(now - 24 * 3600e3)}&ets=${iso(now + 6e5)}`, { timeoutMs: 40000 });
    const ev: CityEvent[] = [], seen = new Set<string>();
    for (const f of d.features ?? []) {
      const p = f.properties, [lon, lat] = f.geometry?.coordinates ?? []; if (lat == null || !inBounds(lat, lon, 0.05)) continue;
      const t = ts(p.valid), kind = String(p.typetext ?? ''), mag = p.magf ?? p.magnitude; if (!t) continue;
      const id = `storm-reports:${p.type}-${t}-${lat.toFixed(2)}-${lon.toFixed(2)}`; if (seen.has(id)) continue; seen.add(id);
      const q = mag ? ` ${mag} ${String(p.unit ?? '').toLowerCase() === 'inch' ? 'in' : String(p.unit ?? '').toLowerCase()}` : '';
      ev.push({ id, kind: /FLOOD|RAIN/.test(kind) ? 'flood' : 'weather-alert', source: 'storm-reports', title: `${sentence(kind.replace(/TSTM/, 'thunderstorm').replace(/WND/, 'wind').replace(/DMG/, 'damage').replace(/GST/, 'gust'))}${q} reported in ${String(p.city).replace(/^\d+(\.\d+)? [NSEW]+ /, '')}`, detail: redact(plain(p.remark, 300)) || undefined, lat, lon, place: p.city, t, severity: /DMG|FLOOD/.test(kind) ? 2 : 1, basis: 'observed', expires: t + 24 * 3600e3, props: { type: kind, magnitude: q.trim() || undefined, reporter: p.source } });
    }
    ctx.setEvents(ev);
  },
});

export default [alerts, lsr];
