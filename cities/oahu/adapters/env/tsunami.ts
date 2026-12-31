import { defineAdapter, ts, plain, xmlAll, xmlText } from '../../../../server/src/core/adapter.ts';
import type { CityEvent } from '../../../../shared/model.ts';

const FEED = 'https://www.tsunami.gov/events/xml/PHEBAtom.xml';

/** One PTWC Atom entry plus its bulletin text, as an event; null when it is old or not about Hawaiʻi (Guam, Samoa...). */
export function tsunamiEvent(entry: string, bulletin: string, now = Date.now()): CityEvent | null {
  const t = ts(xmlText(entry, 'updated')), cat = /Category:\s*(Warning|Watch|Advisory|Information|Threat)/i.exec(plain(entry, 4000))?.[1];
  if (!t || !cat || now - t > 864e5 || !/HAWAII|\bHIZ\d/i.test(bulletin)) return null;
  const head = /^\s*\.\.\.(.+?)\.\.\.\s*$/m.exec(bulletin)?.[1]?.trim() ?? xmlText(entry, 'title').trim(), calm = /NO TSUNAMI THREAT|NOT EXPECTED|NO DESTRUCTIVE/i.test(head);
  const severity = /Warning/i.test(cat) ? 3 : /Watch|Advisory|Threat/i.test(cat) ? 2 : calm ? 0 : 1;
  return {
    id: 'tsunami:' + t, kind: 'weather-alert', source: 'tsunami', title: `Tsunami ${cat.toLowerCase()}: ${head[0] + head.slice(1).toLowerCase().replace(/hawaii/g, 'Hawaiʻi')}`,
    detail: plain(bulletin.replace(/\s+/g, ' '), 400), t, severity, basis: 'observed', url: 'https://www.tsunami.gov/', expires: t + 864e5,
    props: { category: cat, threat: !calm, region: xmlText(entry, 'title').trim() },
  };
}

export default defineAdapter({
  id: 'tsunami',
  intervalMs: 5 * 60e3,
  async poll(ctx) {
    const x = await ctx.text(FEED), ev: CityEvent[] = [];
    if (!/<feed/.test(x)) throw new Error('tsunami feed is not Atom');
    for (const e of xmlAll(x, 'entry')) {
      const t = ts(xmlText(e.inner, 'updated')), link = /href="([^"]+\.txt)"/.exec(e.inner)?.[1];
      if (!t || Date.now() - t > 864e5 || !link) continue; // only fetch bulletins from the last day
      const m = tsunamiEvent(e.inner, await ctx.text(link)); if (m) ev.push(m);
    }
    ctx.setEvents(ev);
    ctx.env('tsunami', { active: ev.length, latest: xmlText(x, 'title').trim() }, ts(xmlText(x, 'updated')) ?? Date.now());
  },
});
