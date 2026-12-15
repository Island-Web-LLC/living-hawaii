import { describe, expect, it } from 'vitest';
import { check, CITY, type City } from '../shared/city.ts';
import type { Entity } from '../shared/model.ts';
import { classify } from '../shared/ships.ts';

const ships: City['ships'] = {
  operators: [{ name: 'Box Line', imo: [9719056] }, { name: 'Barge Co', names: ['Old Faithful'], goods: true, note: 'Tows barges.' }],
  places: [{ kind: 'dock', box: [10, 20, 11, 21] }, { kind: 'mooring', box: [12, 20, 13, 21] }],
};
const ship = (props: Record<string, unknown> = {}, o: Partial<Entity> = {}): Entity => ({ id: 'a', kind: 'vessel', source: 's', label: 'Test', lat: 0, lon: 0, t: 0, basis: 'observed', props, ...o });
const view = (props: Record<string, unknown> = {}, o: Partial<Entity> = {}) => classify(ship(props, o), ships);

describe('what a ship brings', () => {
  it('groups by class', () => {
    expect(['container', 'cargo', 'tanker', 'cruise', 'research'].map((c) => view({ class: c, length: 90 }).group)).toEqual(['goods', 'goods', 'fuel', 'passengers', 'other']);
  });
  it('counts a towing tug as goods, and a tug that is not towing as small craft', () => {
    for (const status of ['Towing astern', 'Pushing ahead or towing alongside']) expect(view({ class: 'tug', status })).toMatchObject({ kind: 'towing', group: 'goods' });
    expect(view({ class: 'tug', status: 'Under way' }).group).toBe('small');
  });
  it('counts a tug of a goods operator as goods, whatever it reports, and uses the operator note', () => {
    expect(view({ class: 'tug' }, { label: 'OLD FAITHFUL' })).toMatchObject({ kind: 'cargotug', group: 'goods', operator: 'Barge Co', typical: 'Tows barges.' });
  });
  it('knows an operator by IMO number', () => {
    expect(view({ class: 'container', imo: 9719056 }).operator).toBe('Box Line');
    expect(view({ class: 'container', imo: 1111111 }).operator).toBeUndefined();
  });
  it('keeps a large vessel of unknown class out of the small craft', () => {
    expect(view({ class: 'other', length: 10 }).group).toBe('small');
    expect(view({ class: 'other', length: 80 }).group).toBe('other');
  });
  it('says nothing about cargo for a passenger ship', () => {
    expect(view({ class: 'cruise' }).typical).toBeUndefined();
  });
  it('works for a city with no local knowledge', () => {
    expect(classify(ship({ class: 'tanker' }), {})).toMatchObject({ group: 'fuel', activity: 'stopped' });
  });
});

describe('what a ship is doing', () => {
  const docked = { lat: 10.5, lon: 20.5 };
  it('trusts speed over the reported status', () => {
    expect(view({ status: 'Moored' }, { ...docked, speed: 5 }).activity).toBe('underway');
  });
  it('reads anchor, mooring, dock and open water in that order', () => {
    expect(view({ status: 'At anchor' }, docked).activity).toBe('waiting');
    expect(view({}, { lat: 12.5, lon: 20.5 }).activity).toBe('mooring');
    expect(view({}, docked).activity).toBe('dock');
    expect(view({ status: 'Moored' }).activity).toBe('dock');
    expect(view().activity).toBe('stopped');
  });
});

describe('the ships setting', () => {
  const bad = (s: unknown) => () => check({ ...CITY, ships: s }, CITY.id);
  it('accepts an empty one and a full one', () => {
    expect(bad({})).not.toThrow();
    expect(bad(ships)).not.toThrow();
  });
  it('refuses a short IMO number, an unnamed operator and a box inside out', () => {
    expect(bad({ operators: [{ name: 'A', imo: [1] }] })).toThrow(/ships/);
    expect(bad({ operators: [{}] })).toThrow(/ships/);
    expect(bad({ places: [{ kind: 'dock', box: [11, 20, 10, 21] }] })).toThrow(/ships/);
    expect(bad({ places: [{ kind: 'pier', box: [10, 20, 11, 21] }] })).toThrow(/ships/);
  });
});
