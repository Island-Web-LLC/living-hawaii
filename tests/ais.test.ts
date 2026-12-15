import { afterEach, describe, expect, it, vi } from 'vitest';
import { check, CITY } from '../shared/city.ts';
import type { AdapterContext } from '../server/src/core/adapter.ts';

// The AIS modules read the city once, when they load; each case loads them fresh.
async function load(containerShips?: number[]) {
  vi.resetModules();
  vi.doMock('../shared/city.ts', async (orig) => { const m = await orig<typeof import('../shared/city.ts')>(); return { ...m, CITY: { ...m.CITY, containerShips } }; });
  return { ...(await import('../server/src/adapters/sea/_ais.ts')), adapters: (await import('../server/src/adapters/sea/ais.ts')).default };
}
afterEach(() => { vi.useRealTimers(); vi.doUnmock('../shared/city.ts'); vi.resetModules(); });

describe('ship classes', () => {
  const ship = { type: 70, length: 260, name: 'DANIEL K. INOUYE', imo: 9719056 };
  it('knows a container ship by the IMO number the city lists', async () => {
    expect((await load([9719056])).shipClass(ship).class).toBe('container');
    expect((await load()).shipClass(ship).class).toBe('cargo');
  });
  it('leaves a ship that is not cargo as it is', async () => {
    expect((await load([9719056])).shipClass({ ...ship, type: 80 }).class).toBe('tanker');
  });
  it('accepts seven-digit IMO numbers only', () => {
    expect(() => check({ ...CITY, containerShips: [9719056] }, CITY.id)).not.toThrow();
    expect(() => check({ ...CITY, containerShips: ['9719056'] }, CITY.id)).toThrow(/containerShips/);
    expect(() => check({ ...CITY, containerShips: [971905] }, CITY.id)).toThrow(/containerShips/);
  });
});

describe('Open Waters', () => {
  it('saves what it learns about a ship, and keeps it over a later report that leaves it out', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 14) });
    const { adapters } = await load(), openwaters = adapters.find((a) => a.id === 'openwaters') as { poll(ctx: AdapterContext): Promise<void> };
    const kv = new Map<string, any>();
    let details: Record<string, unknown> = { name: 'EXAMPLE', imo: 9719056, type: 70, length: 200 };
    const ctx = {
      cacheGet: (k: string) => kv.get(k), cacheSet: (k: string, v: unknown) => void kv.set(k, v), secret: () => undefined, setEntities: () => {},
      json: async () => ({ type: 'FeatureCollection', features: [{ geometry: { coordinates: [CITY.center.lon, CITY.center.lat] }, properties: { mmsi: 369000000, seen: new Date().toISOString(), ...details } }] }),
    } as unknown as AdapterContext;
    await openwaters.poll(ctx);
    details = {};
    vi.advanceTimersByTime(130e3);
    await openwaters.poll(ctx);
    expect(new Map(kv.get('static')).get('369000000')).toMatchObject({ name: 'EXAMPLE', imo: 9719056 });
  });
});
