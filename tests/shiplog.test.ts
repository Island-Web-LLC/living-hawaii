import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/src/core/store.ts';
import { isPrivateAddr, ShipLog } from '../server/src/core/shiplog.ts';
import type { Entity } from '../shared/model.ts';

const ship = (id: string, props: Record<string, unknown>): Entity => ({ id, kind: 'vessel', source: 'openwaters', label: 'Test Ship', lat: 21.3, lon: -157.9, t: 1, basis: 'observed', props });
const put = (s: Store, ...e: Entity[]) => e.forEach((x) => s.putEntity(x));
const count = (l: ShipLog) => (l.db.prepare('select count(*) n from ship_obs').get() as any).n as number;

describe('shiplog', () => {
  it('logs first sight, then only changes in draft or destination', () => {
    const s = new Store(), l = new ShipLog(':memory:', 'oahu');
    put(s, ship('a', { mmsi: '710025780', draft: 15, dest: 'Honolulu' }));
    expect(l.tick(s)).toBe(1); expect(l.tick(s)).toBe(0);
    put(s, ship('a', { mmsi: '710025780', draft: 9, dest: 'Honolulu' })); expect(l.tick(s)).toBe(1);
    put(s, ship('a', { mmsi: '710025780', draft: 9, dest: 'Kahului' })); expect(l.tick(s)).toBe(1);
    expect(count(l)).toBe(3);
    expect((l.db.prepare('select flag from ship_obs').get() as any).flag).toBe('710');
  });
  it('ignores missing or zero draft, and vessels without an MMSI', () => {
    const s = new Store(), l = new ShipLog(':memory:', 'oahu');
    put(s, ship('a', { mmsi: '710025780' }), ship('b', { mmsi: '710025781', draft: 0 }), ship('c', { mmsi: '710025782', draft: NaN }), ship('d', { draft: 12 }));
    expect(l.tick(s)).toBe(0);
  });
  it('does not duplicate rows after a restart, and refuses another city', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'shiplog-')), 'harbor.db'), s = new Store();
    put(s, ship('a', { mmsi: '710025780', draft: 15, dest: 'X' }));
    const a = new ShipLog(path, 'oahu'); a.tick(s); a.close();
    const b = new ShipLog(path, 'oahu'); expect(b.tick(s)).toBe(0); b.close();
    expect(() => new ShipLog(path, 'boston')).toThrow(/ship log of "oahu"/);
  });
  it('knows private addresses', () => {
    for (const a of ['127.0.0.1', '::1', '::ffff:192.168.1.5', '10.0.0.2', '172.20.1.1', 'fd12::1']) expect(isPrivateAddr(a)).toBe(true);
    for (const a of ['8.8.8.8', '172.32.0.1', '2607:f8b0::1', undefined]) expect(isPrivateAddr(a)).toBe(false);
  });
});
