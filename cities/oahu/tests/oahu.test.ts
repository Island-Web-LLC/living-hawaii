import { describe, expect, it } from 'vitest';
import { Intelligence } from '../../../server/src/intel/engine.ts';
import { Store } from '../../../server/src/core/store.ts';
import type { CityEvent } from '../../../shared/model.ts';
import { tsunamiEvent } from '../adapters/env/tsunami.ts';
import { RULES } from '../rules.ts';

const now = Date.now(), iso = new Date(now - 6e5).toISOString();
const entry = `<title>NEAR COAST OF JAPAN</title><updated>${iso}</updated><summary><strong>Category:</strong> Information<br/></summary>`;
const bulletin = 'WEHW40 PHEB\nHIZ001>028-\nTSUNAMI INFORMATION STATEMENT NUMBER 1\n\n...NO TSUNAMI THREAT TO HAWAII...\n\nAN EARTHQUAKE HAS OCCURRED.';

describe('tsunami', () => {
  it('reads a Hawaiʻi information statement as no threat', () => {
    const e = tsunamiEvent(entry, bulletin, now)!;
    expect(e.title).toBe('Tsunami information: No tsunami threat to Hawaiʻi');
    expect([e.severity, e.props.threat]).toEqual([0, false]);
  });
  it('skips messages for elsewhere and entries without a category', () => {
    expect(tsunamiEvent(entry, bulletin.replace(/HAWAII|HIZ001/g, 'GUAM'), now)).toBeNull();
    expect(tsunamiEvent('<updated>garbage</updated>', bulletin, now)).toBeNull();
  });
});

describe('notices', () => {
  const run = (f: (s: Store) => void) => { const s = new Store(); f(s); new Intelligence(s, null, RULES).tick(now); return [...s.observations.values()]; };
  const surf: CityEvent = { id: 'nws-alerts:x', kind: 'weather-alert', source: 'nws-alerts', title: 'High surf advisory until Thu 6:00 PM', t: now - 6e5, end: now + 864e5, severity: 1, basis: 'estimated', props: { event: 'High Surf Advisory' } };
  it('links high surf, a high tide and the Waimea buoy as correlation', () => {
    const o = run((s) => { s.putEvent(surf); s.setEnv({ key: 'tide', value: { next: [{ t: now + 2 * 3600e3, type: 'H', m: 0.19 }] }, t: now, source: 'tide-honolulu', basis: 'observed' }); s.setEnv({ key: 'sea', value: { waveM: 2, periodS: 11 }, t: now, source: 'ndbc', basis: 'observed' }); });
    const n = o.find((x) => x.id.startsWith('surf-tide'));
    expect(n?.certainty).toBe('correlation'); expect(n?.text).toMatch(/high tide at .* Waimea buoy reads 2 m waves every 11 s/);
  });
  it('says nothing on a quiet day', () => expect(run((s) => s.setEnv({ key: 'sea', value: { waveM: 1, periodS: 8 }, t: now, source: 'ndbc', basis: 'observed' }))).toEqual([]));
});
