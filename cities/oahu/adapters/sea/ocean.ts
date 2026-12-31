import { defineAdapter } from '../../../../server/src/core/adapter.ts';
import type { Entity } from '../../../../shared/model.ts';
import { readings } from '../../../../server/src/adapters/env/_readings.ts';

/** The tide at Honolulu Harbor (NOAA 1612340). The scene's water rises and falls with `levelMsl`. */
const STATION = 1612340, AT = { lat: 21.3033, lon: -157.8645 };
const coops = (p: Record<string, string>) => 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?' + new URLSearchParams({ station: String(STATION), datum: 'MSL', units: 'metric', time_zone: 'gmt', format: 'json', application: 'open-data-client', ...p });
const utc = (s: string) => Date.parse(s.replace(' ', 'T') + ':00Z');

const tide = defineAdapter({
  id: 'tide-honolulu',
  intervalMs: 6 * 60e3,
  staleAfterMs: 45 * 60e3,
  async poll(ctx) {
    const d = await ctx.json<{ data?: { t: string; v: string }[]; error?: { message: string } }>(coops({ product: 'water_level', range: '2' }));
    const rows = (d.data ?? []).map((r) => ({ t: utc(r.t), v: parseFloat(r.v) })).filter((r) => Number.isFinite(r.t) && Number.isFinite(r.v));
    const last = rows.at(-1); if (!last) throw new Error('CO-OPS water level: ' + (d.error?.message ?? 'no observations'));
    let next = ctx.cacheGet<{ t: number; type: 'H' | 'L'; m: number }[]>('hilo');
    if (!next) {
      const p = await ctx.json<{ predictions?: { t: string; v: string; type: string }[] }>(coops({ product: 'predictions', interval: 'hilo', begin_date: new Date().toISOString().slice(0, 10).replace(/-/g, ''), range: '72' }));
      if (!p.predictions) throw new Error('CO-OPS predictions missing');
      next = p.predictions.map((x) => ({ t: utc(x.t), type: x.type[0] === 'H' ? 'H' : 'L', m: +x.v }));
      ctx.cacheSet('hilo', next, 6 * 3600e3);
    }
    // against the reading about half an hour earlier, so a ripple is not called a turn of the tide
    const before = [...rows].reverse().find((r) => last.t - r.t >= 30 * 60e3), rate = before ? (last.v - before.v) / ((last.t - before.t) / 3600e3) : 0;
    const trend = Math.abs(rate) < 0.02 ? 'slack' : rate > 0 ? 'rising' : 'falling';
    ctx.env('tide', { levelMsl: +last.v.toFixed(3), trend, rateMPerH: +rate.toFixed(2), next: next.filter((x) => x.t > Date.now()).slice(0, 5), datum: 'MSL', station: `NOAA ${STATION} Honolulu` }, last.t);
    ctx.setEntities([{
      id: `tide-honolulu:${STATION}`, kind: 'gauge', source: 'tide-honolulu', basis: 'observed', label: 'Honolulu Harbor tide gauge', ...AT, t: last.t,
      props: { readings: readings([['Water level', last.v, 'm above mean sea level'], ['Change', rate, 'm an hour']]), status: trend, url: `https://tidesandcurrents.noaa.gov/stationhome.html?id=${STATION}` },
    }]);
  },
});

/** CDIP wave buoys around Oʻahu, from NDBC's latest observations. 51201 (Waimea) also sets the island's `sea` state. */
const BUOYS: Record<string, string> = { '51201': 'Waimea Bay buoy', '51202': 'Mōkapu Point buoy', '51211': 'Pearl Harbor entrance buoy', '51212': 'Barbers Point buoy' };
const mm = (v: string | undefined) => (v === undefined || v === 'MM' ? undefined : +v);
const ndbc = defineAdapter({
  id: 'ndbc',
  intervalMs: 10 * 60e3,
  async poll(ctx) {
    const L = (await ctx.text('https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt')).split('\n'), h = L[0].replace('#', '').trim().split(/\s+/);
    const out: Entity[] = [];
    for (const l of L.slice(2)) {
      const o: Record<string, string> = Object.fromEntries(l.trim().split(/\s+/).map((v, i) => [h[i], v])), name = BUOYS[o.STN]; if (!name) continue;
      const t = Date.UTC(+o.YYYY, +o.MM - 1, +o.DD, +o.hh, +o.mm); if (Date.now() - t > 4 * 3600e3) continue;
      const wave = { waveM: mm(o.WVHT), periodS: mm(o.DPD), dirDeg: mm(o.MWD), waterTempC: mm(o.WTMP) };
      if (o.STN === '51201') ctx.env('sea', JSON.parse(JSON.stringify({ ...wave, station: 'NDBC 51201, Waimea Bay' })), t);
      out.push({ id: 'ndbc:' + o.STN, kind: 'buoy', source: 'ndbc', basis: 'observed', label: name, lat: +o.LAT, lon: +o.LON, t, props: { readings: readings([['Waves', wave.waveM, 'm'], ['Wave period', wave.periodS, 's'], ['Wave direction', wave.dirDeg, '°'], ['Air', mm(o.ATMP), '°C'], ['Water', wave.waterTempC, '°C']]), status: 'Station ' + o.STN, url: `https://www.ndbc.noaa.gov/station_page.php?station=${o.STN}` } });
    }
    if (!out.length) throw new Error('no Oʻahu buoys in NDBC latest observations');
    ctx.setEntities(out);
  },
});

export default [tide, ndbc];
