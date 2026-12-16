import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Store } from './store.ts';
import { MPS_PER_KNOT } from './adapter.ts';

/** A log of ship draft and destination changes, kept in its own file and never pruned.
 *  Draft is how deep a ship sits: a drop between arriving and leaving a port means it unloaded there. */
export interface ShipRow {
  t: number; mmsi: string; imo: string | null; name: string | null; flag: string; type: string | null; draft: number;
  dest: string | null; lat: number; lon: number; sog: number | null; status: string | null; source: string;
}

export class ShipLog {
  db: Database.Database;
  private last = new Map<string, { draft: number; dest: string }>();
  constructor(readonly path: string, cityId: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL'); this.db.pragma('synchronous = NORMAL');
    this.db.exec(`
      create table if not exists ship_obs(t integer, mmsi text, imo text, name text, flag text, type text, draft real, dest text, lat real, lon real, sog real, status text, source text);
      create index if not exists ship_obs_mmsi on ship_obs(mmsi, t);
      create index if not exists ship_obs_t on ship_obs(t);
      create table if not exists meta(k text primary key, v text);
    `);
    const was = (this.db.prepare("select v from meta where k='city'").get() as { v: string } | undefined)?.v;
    if (was && was !== cityId) { this.db.close(); throw new CityMismatch(path, was, cityId); }
    if (!was) this.db.prepare("insert into meta values('city', ?)").run(cityId);
    // restart without duplicates: start from each ship's last logged state
    const rows = this.db.prepare('select mmsi, draft, dest from ship_obs where rowid in (select max(rowid) from ship_obs group by mmsi)').all() as { mmsi: string; draft: number; dest: string | null }[];
    for (const r of rows) this.last.set(r.mmsi, { draft: r.draft, dest: r.dest ?? '' });
  }

  /** Writes a row for each live ship whose draft or destination changed, or that is new. Returns rows written. */
  tick(store: Store, now = Date.now()): number {
    const rows: ShipRow[] = [];
    for (const e of store.entities.values()) {
      if (e.kind !== 'vessel') continue;
      const p = e.props, mmsi = typeof p.mmsi === 'string' ? p.mmsi : '', draft = Number(p.draft);
      if (!/^\d{9}$/.test(mmsi) || !Number.isFinite(draft) || draft <= 0) continue;
      const dest = typeof p.dest === 'string' ? p.dest : '', was = this.last.get(mmsi);
      if (was && was.draft === draft && was.dest === dest) continue;
      this.last.set(mmsi, { draft, dest });
      rows.push({
        t: now, mmsi, imo: p.imo != null ? String(p.imo) : null, name: e.label || null, flag: mmsi.slice(0, 3),
        type: typeof p.type === 'string' ? p.type : null, draft, dest: dest || null, lat: e.lat, lon: e.lon,
        sog: e.speed != null ? +(e.speed / MPS_PER_KNOT).toFixed(1) : null, status: typeof p.status === 'string' ? p.status : null, source: e.source,
      });
    }
    if (!rows.length) return 0;
    const ins = this.db.prepare('insert into ship_obs values(@t,@mmsi,@imo,@name,@flag,@type,@draft,@dest,@lat,@lon,@sog,@status,@source)');
    this.db.transaction(() => { for (const r of rows) ins.run(r); })();
    return rows.length;
  }

  stats(now = Date.now()) {
    const g = (sql: string, ...a: unknown[]) => this.db.prepare(sql).get(...a) as any;
    const t = g('select count(*) n, count(distinct mmsi) ships, max(t) last from ship_obs');
    return {
      rows: t.n as number, ships: t.ships as number, last: (t.last ?? 0) as number,
      hour: g('select count(*) n from ship_obs where t > ?', now - 3600e3).n as number,
      day: g('select count(*) n from ship_obs where t > ?', now - 864e5).n as number,
      sources: this.db.prepare('select source, count(*) n from ship_obs group by source order by n desc').all() as { source: string; n: number }[],
    };
  }
  ships() {
    return this.db.prepare(`select mmsi, flag, max(name) name, max(type) type, count(*) changes, min(t) first, max(t) last,
      (select draft from ship_obs o where o.mmsi = s.mmsi order by t desc, rowid desc limit 1) draft from ship_obs s group by mmsi`).all() as
      { mmsi: string; flag: string; name: string | null; type: string | null; changes: number; first: number; last: number; draft: number }[];
  }
  ship(mmsi: string) { return this.db.prepare('select * from ship_obs where mmsi = ? order by t, rowid').all(mmsi) as ShipRow[]; }
  latest(n = 20) { return this.db.prepare('select * from ship_obs order by t desc, rowid desc limit ?').all(n) as ShipRow[]; }
  loggedMmsi() { return new Set((this.db.prepare('select distinct mmsi from ship_obs').all() as { mmsi: string }[]).map((r) => r.mmsi)); }
  close() { this.db.close(); }
}

export class CityMismatch extends Error {
  constructor(path: string, was: string, now: string) { super(`${path} holds the ship log of "${was}", and this is "${now}". Set DATA_DIR to another folder, or remove it.`); }
}

/** Loopback or private-network peer (IPv4, IPv6, or IPv4 mapped into IPv6). */
export function isPrivateAddr(a: string | undefined): boolean {
  if (!a) return false;
  const v = a.toLowerCase().replace(/^::ffff:/, '');
  const m = v.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (m) { const x = +m[1], y = +m[2]; return x === 127 || x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168); }
  return v === '::1' || /^f[cd][0-9a-f]{2}:/.test(v) || /^fe[89ab][0-9a-f]:/.test(v);
}
