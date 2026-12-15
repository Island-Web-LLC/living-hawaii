/** What a ship is doing in plain words, for the ships panel. It reads only the city's `ships` settings. */
import type { City } from './city.ts';
import type { Entity } from './model.ts';

/** metres per second */
const KNOT = 0.514444;

export type ShipGroup = 'goods' | 'fuel' | 'passengers' | 'other' | 'small';
export type ShipActivity = 'underway' | 'waiting' | 'mooring' | 'dock' | 'stopped';
export interface ShipView {
  /** the AIS class, or 'towing' and 'cargotug' for tugs that bring goods */
  kind: string;
  group: ShipGroup;
  activity: ShipActivity;
  /** plain name of the kind of ship */
  type: string;
  operator?: string;
  /** what a ship of this kind usually carries. Never a record of what is on board. */
  typical?: string;
}

export const ACTIVITY: Record<ShipActivity, string> = { underway: 'Under way', waiting: 'Waiting offshore', mooring: 'At offshore mooring', dock: 'At the dock', stopped: 'Stopped offshore' };

/** Where each activity is listed when ships are grouped by what they are doing. */
export const ACTIVITY_GROUP: Record<ShipActivity, 'docked' | 'waiting' | 'moving'> = { dock: 'docked', mooring: 'docked', waiting: 'waiting', stopped: 'waiting', underway: 'moving' };

const TYPE: Record<string, string> = { container: 'Container ship', cargo: 'Cargo ship', tanker: 'Tanker', cargotug: 'Tug, usually tows cargo barges', towing: 'Tug, reporting a tow', cruise: 'Cruise ship', passenger: 'Passenger vessel', ferry: 'Ferry' };
const TYPICAL: Record<string, string> = {
  container: 'Container ships usually carry packaged consumer goods, food and building supplies.',
  cargo: 'Cargo ships may carry vehicles, building materials or bulk goods. It varies widely.',
  tanker: 'Tankers usually carry crude oil or refined fuels.',
  cargotug: 'A tug of this kind usually moves cargo barges. The feed reports the tug, not what it is towing.',
  towing: 'Tows are often cargo or fuel barges, but can also be equipment or another vessel. The feed does not say which.',
};
/** Order within a group: the ships that carry the most come first. */
const RANK = ['container', 'cargotug', 'towing', 'cargo', 'tanker'];
export const shipRank = (kind: string) => { const i = RANK.indexOf(kind); return i < 0 ? RANK.length : i; };

export function classify(e: Entity, ships: City['ships']): ShipView {
  const p = e.props as { class?: string; type?: string; status?: string; imo?: number; length?: number };
  const name = e.label.toLowerCase();
  const op = ships?.operators?.find((o) => (p.imo != null && o.imo?.includes(p.imo)) || o.names?.some((n) => n.toLowerCase() === name));
  const cls = e.kind === 'ferry' ? 'ferry' : String(p.class ?? 'other');
  const kind = cls === 'tug' && op?.goods ? 'cargotug' : cls === 'tug' && /towing/i.test(p.status ?? '') ? 'towing' : cls;

  const group: ShipGroup = ['container', 'cargo', 'cargotug', 'towing'].includes(kind) ? 'goods'
    : kind === 'tanker' ? 'fuel'
    : ['cruise', 'passenger', 'ferry'].includes(kind) ? 'passengers'
    : ['tug', 'pilot', 'fishing', 'pleasure', 'sailing'].includes(kind) || (kind === 'other' && (p.length ?? 0) < 24) ? 'small'
    : 'other';

  // speed first: crews set the reported status by hand, and a ship "moored" at 10 knots is not moored
  const inside = (k: 'dock' | 'mooring') => ships?.places?.some(({ kind: pk, box: [s, w, n, east] }) => pk === k && e.lat >= s && e.lat <= n && e.lon >= w && e.lon <= east);
  const activity: ShipActivity = (e.speed ?? 0) >= 1.5 * KNOT ? 'underway'
    : p.status === 'At anchor' ? 'waiting'
    : inside('mooring') ? 'mooring'
    : inside('dock') || p.status === 'Moored' ? 'dock'
    : 'stopped';

  return { kind, group, activity, type: TYPE[kind] ?? String(p.type ?? 'Vessel'), operator: op?.name, typical: (kind === 'cargotug' ? op?.note : undefined) ?? TYPICAL[kind] };
}
