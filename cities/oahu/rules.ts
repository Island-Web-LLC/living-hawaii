import type { CityEvent } from '../../shared/model.ts';
import type { Rule } from '../../server/src/intel/engine.ts';

const T = (t: number) => new Date(t).toLocaleTimeString('en-US', { timeZone: 'Pacific/Honolulu', hour: 'numeric', minute: '2-digit' });
const H = 3600e3, NORTH_SHORE = { lat: 21.6419, lon: -158.0661 }, HONOLULU = { lat: 21.3033, lon: -157.8645 };
const live = (e: CityEvent, now: number) => (!e.start || e.start < now + 6 * H) && (!e.end || e.end > now);
const strip = (s: string) => s.replace(/\.$/, '');

export const RULES: Rule[] = [
  { id: 'surf-tide', run(c) {
    // High Surf alert + a high tide soon + what the Waimea buoy measures: three facts side by side, not a forecast.
    const a = c.events('weather-alert').find((e) => e.source === 'nws-alerts' && /High Surf/.test(String(e.props.event)) && live(e, c.now)); if (!a) return;
    const hi = (c.env('tide')?.next ?? []).find((x: any) => x.type === 'H' && x.t > c.now && x.t - c.now < 6 * H), sea = c.env('sea'), buoy = c.entities('buoy').find((e) => e.id === 'ndbc:51201');
    const bits = [hi && `high tide at ${T(hi.t)}`, sea?.waveM != null && `the Waimea buoy reads ${sea.waveM} m waves every ${sea.periodS ?? '?'} s`].filter(Boolean);
    if (bits.length) c.emit({ id: 'surf-tide:' + a.id, kind: 'ocean', text: `${strip(a.title)}, with ${bits.join(', and ')}.`, certainty: 'correlation', ...NORTH_SHORE, weight: 0.85, evidence: [a, ...(buoy ? [buoy] : [])], sources: hi ? ['tide-honolulu'] : [] });
  } },
  { id: 'swell', run(c) {
    // A big long-period swell at Waimea with no surf alert yet: a guess about what the shore will see.
    const sea = c.env('sea'); if (!(sea?.waveM >= 3 && sea?.periodS >= 13)) return;
    if (c.events('weather-alert').some((e) => /High Surf/.test(String(e.props.event)) && live(e, c.now))) return;
    c.emit({ id: 'swell', kind: 'ocean', text: `The Waimea buoy reads ${sea.waveM} m waves every ${sea.periodS} s. Surf on north-facing shores is likely building.`, certainty: 'inferred', ...NORTH_SHORE, weight: 0.6, sources: ['ndbc'] });
  } },
  { id: 'tsunami', run(c) {
    for (const e of c.events('weather-alert').filter((x) => x.source === 'tsunami' && c.now - x.t < 24 * H))
      c.emit({ id: 'tsunami:' + e.id, kind: 'earth', text: `${strip(e.title)}${e.props.threat ? '' : '. The Pacific Tsunami Warning Center says Hawaiʻi is not threatened'}.`, certainty: 'observed', ...HONOLULU, weight: e.props.threat ? 1 : 0.6, evidence: [e] });
  } },
  { id: 'tropical', run(c) {
    for (const e of c.events('weather-alert').filter((x) => x.source === 'nws-alerts' && /Hurricane|Tropical Storm/.test(String(x.props.event)) && live(x, c.now)))
      c.emit({ id: 'tropical:' + e.id, kind: 'weather', text: `${strip(e.title)} for ${e.place ?? 'Oʻahu'}.`, certainty: 'observed', ...HONOLULU, weight: /Warning/.test(String(e.props.event)) ? 1 : 0.9, evidence: [e] });
  } },
  { id: 'flash-flood', run(c) {
    // A Flash Flood Warning and a spotter's report of heavy rain or flooding on the island within six hours.
    const w = c.events('flood').find((e) => e.source === 'nws-alerts' && /Flash Flood Warning/.test(String(e.props.event)) && live(e, c.now)); if (!w) return;
    const r = c.events('flood').filter((e) => e.source === 'storm-reports' && c.now - e.t < 6 * H); if (!r.length) return;
    c.emit({ id: 'flash-flood:' + w.id, kind: 'weather', text: `${strip(w.title)}; ${strip(r[0].title)}${r.length > 1 ? ` and ${r.length - 1} more reports` : ''}.`, certainty: 'correlation', lat: r[0].lat, lon: r[0].lon, weight: 0.95, evidence: [w, ...r.slice(0, 4)] });
  } },
];
