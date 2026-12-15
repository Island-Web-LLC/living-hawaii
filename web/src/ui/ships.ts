/** The ships panel: what is on the water now, what it is likely bringing, and where it is. Shown when the city has `ships`. */
import * as THREE from 'three';
import { CITY, type Pose } from '../../../shared/city.ts';
import { ACTIVITY, ACTIVITY_GROUP, classify, shipRank, type ShipView } from '../../../shared/ships.ts';
import type { Entity } from '../../../shared/model.ts';
import type { Engine } from '../engine/engine.ts';
import type { Fleet, Track } from '../live/fleet.ts';
import type { Live } from '../live/store.ts';
import { layer } from '../live/layers.ts';
import { iconPath } from '../live/world.ts';
import type { App } from './app.ts';
import type { Clock } from './clock.ts';
import { ago, h, svg } from './dom.ts';

type Mode = 'brings' | 'activity';
const GROUPS: Record<Mode, [string, string][]> = {
  brings: [['goods', 'Containers and goods'], ['fuel', 'Fuel'], ['passengers', 'Passengers'], ['other', 'Other vessels'], ['small', 'Harbor and small craft']],
  activity: [['docked', 'At the dock or mooring'], ['waiting', 'Waiting offshore'], ['moving', 'Coming or going'], ['small', 'Harbor and small craft']],
};
const COLOR: Record<string, string> = { goods: '#e8894a', fuel: '#d4607f', passengers: '#6ea8dc', other: '#9fb0b8', small: '#8a9299' };
const KEY = 'lb.shipsMode';
/** how far a ship the panel is not about is greyed */
const FADED = 0.3;
const cargo = (v: ShipView) => v.group === 'goods' || v.group === 'fuel';

export class ShipsPanel {
  private box = h('div', { class: 'ships' });
  private names = h('div', { class: 'shipnames', 'aria-hidden': 'true' });
  private mode: Mode = 'brings';
  private smallOpen = false;
  private drawn = '';
  private pool: HTMLElement[] = [];

  constructor(private en: Engine, private live: Live, private fleet: Fleet, private clock: Clock, private app: App) {
    try { if (localStorage.getItem(KEY) === 'activity') this.mode = 'activity'; } catch { /* private mode */ }
    const button = h('button', { class: 'ib', id: 'b-ships', title: 'Ships  B', 'aria-label': 'Ships', onclick: () => app.toggle('ships') }, svg(iconPath('boat')));
    app.root.querySelector('#b-layers')?.before(button);
    app.drawers.ships = (drawer) => { this.drawn = ''; drawer.append(this.box); this.render(); };
    app.vesselCard = (e) => this.card(e);
    fleet.emphasis = (t) => (!this.open || t.e.id === fleet.selected || !this.ship(t) || cargo(classify(t.e, CITY.ships)) ? 1 : FADED);
    document.body.insertBefore(this.names, app.root);
    en.onFrame.push(() => this.label());
    addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'b' && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as HTMLElement).closest('input,textarea')) app.toggle('ships'); });
    setInterval(() => this.render(), 2000);
  }

  /** close() empties the drawer, so being in the page is being open */
  private get open() { return this.box.isConnected; }
  private ship(x: { kind: string }) { return x.kind === 'vessel' || x.kind === 'ferry'; }

  private card(e: Entity) {
    const v = classify(e, CITY.ships);
    return {
      kick: v.type,
      rows: [['Operator', v.operator], ['Now', ACTIVITY[v.activity]]] as [string, string | undefined][],
      note: v.typical ? h('p', { class: 'typical' }, h('b', {}, 'Typically: '), v.typical, ' Not a record of what is on board.') : null,
    };
  }

  private render() {
    if (!this.open) return;
    if (!this.clock.isLive) { this.drawn = ''; this.box.replaceChildren(this.head(), h('p', { class: 'quiet' }, 'The ship list is live only. Return to now to see it.')); return; }
    const now = this.clock.now(), selected = this.app.sel?.t === 'entity' ? this.app.sel.id : null;
    const ships = [...this.live.entities.values()].filter((e) => this.ship(e)).map((e) => ({ e, v: classify(e, CITY.ships), age: ago(now - e.t) }));
    ships.sort((a, b) => shipRank(a.v.kind) - shipRank(b.v.kind) || a.e.label.localeCompare(b.e.label));
    const hidden = !layer('sea').on;
    // ages are shown to the minute, so a redraw is only needed when something a reader can see has changed
    const key = [this.mode, this.smallOpen, selected, hidden, ...ships.map((s) => `${s.e.id}|${s.e.label}|${s.v.group}|${s.v.activity}|${/s$/.test(s.age) ? '' : s.age}`)].join('¦');
    if (key === this.drawn) return;
    this.drawn = key;
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.key;
    const groups = GROUPS[this.mode].map(([id, title]) => {
      const list = ships.filter((s) => (id === 'small' ? s.v.group === 'small' : this.mode === 'brings' ? s.v.group === id : s.v.group !== 'small' && ACTIVITY_GROUP[s.v.activity] === id));
      const small = id === 'small', count = h('b', {}, String(list.length));
      const head = small
        ? h('button', { class: 'shiphead', 'data-key': 'small', 'aria-expanded': String(this.smallOpen), onclick: () => { this.smallOpen = !this.smallOpen; this.render(); } }, h('span', {}, `${this.smallOpen ? '▾' : '▸'} ${title}`), count)
        : h('h3', { class: 'shiphead' }, h('span', {}, title), count);
      if (small && !this.smallOpen) return [head];
      return [head, ...(list.length ? list.map((s) => this.line(s.e, s.v, s.age, selected)) : [h('p', { class: 'quiet' }, 'None heard right now.')])];
    });
    this.box.replaceChildren(this.head(), ...(hidden ? [h('p', { class: 'quiet' }, 'Ships are hidden on the map. Turn on the ferries and vessels layer under Layers.')] : []), ...(ships.length ? groups.flat() : [h('p', { class: 'quiet' }, 'No ships heard right now.')]));
    if (focused) this.box.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  private head() {
    const tab = (m: Mode, text: string) => h('button', { 'data-key': m, 'aria-pressed': String(this.mode === m), onclick: () => { this.mode = m; try { localStorage.setItem(KEY, m); } catch { /* private mode */ } this.render(); } }, text);
    return h('div', {}, h('div', { class: 'dh' }, h('h2', {}, `Ships around ${CITY.name}`)), h('div', { class: 'shipmode' }, tab('brings', 'By what it brings'), tab('activity', 'By activity')),
      CITY.ships?.views?.length ? h('div', { class: 'chips shipviews' }, ...CITY.ships.views.map(([n, p]) => h('button', { 'data-key': n, onclick: () => this.view(p) }, n))) : null);
  }

  private line(e: Entity, v: ShipView, age: string, selected: string | null) {
    return h('button', { class: 'ship' + (e.id === selected ? ' on' : ''), 'data-key': e.id, onclick: () => this.go(e.id) },
      h('i', { style: `--c:${COLOR[v.group]}` }), h('span', {}, e.label), h('em', { class: v.activity }, ACTIVITY[v.activity]),
      h('small', {}, [v.type, v.operator, `heard ${age} ago`].filter(Boolean).join(' · ')));
  }

  private view(p: Pose) {
    // a ship being followed would pull the camera straight back
    this.app.select(null);
    if (matchMedia('(max-width: 760px)').matches) this.app.close();
    this.en.rig.flyTo(p);
  }

  private go(id: string) {
    // on a phone the drawer covers the card, so it makes way
    if (matchMedia('(max-width: 760px)').matches) this.app.close();
    this.app.select({ t: 'entity', id }, true);
    this.render();
  }

  /** Names beside the cargo ships and tankers on the map. Names that would overlap become one count. */
  private label() {
    const marks: { x: number; y: number; n: number; text: string }[] = [];
    if (this.open && this.clock.isLive && layer('sea').on) {
      const cam = this.en.rig.cam, W = this.en.canvas.clientWidth, H = this.en.canvas.clientHeight, v = new THREE.Vector3();
      const list = [...this.fleet.tracks.values()].filter((t: Track) => this.ship(t) && (t.e.id === this.fleet.selected || cargo(classify(t.e, CITY.ships))));
      // the selected ship goes first and keeps its own name
      list.sort((a, b) => Number(b.e.id === this.fleet.selected) - Number(a.e.id === this.fleet.selected));
      // the panels are translucent, so a name under one would show through
      const covered = [...document.querySelectorAll<HTMLElement>('.drawer, .panel')].filter((p) => !p.hidden).map((p) => p.getBoundingClientRect());
      for (const t of list) {
        v.set(t.x, t.y, t.z).project(cam);
        if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
        const x = ((v.x + 1) / 2) * W, y = ((1 - v.y) / 2) * H;
        if (covered.some((r) => x > r.left - 100 && x < r.right && y > r.top && y < r.bottom)) continue;
        const near = marks.find((m, i) => !(i === 0 && list[0].e.id === this.fleet.selected) && Math.abs(m.x - x) < 90 && Math.abs(m.y - y) < 20);
        if (near) near.n++; else marks.push({ x, y, n: 1, text: t.e.label });
      }
    }
    while (this.pool.length < marks.length) this.pool.push(this.names.appendChild(h('div', {})));
    this.pool.forEach((el, i) => {
      const m = marks[i];
      el.hidden = !m;
      if (!m) return;
      const text = m.n > 1 ? `${m.n} cargo and fuel ships` : m.text;
      if (el.textContent !== text) el.textContent = text;
      el.style.transform = `translate(${m.x.toFixed(1)}px,${m.y.toFixed(1)}px) translate(12px,-50%)`;
    });
  }
}
