import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STORAGE_KEY,
  V1_KEY,
  loadInitial,
  saveToStorage,
  serializeState,
  sanitizeState,
  migrateV1,
  exportBackup,
  importBackup,
} from '../public/lib/storage.js';
import { emptyState, emptyWall, sanitizeWall } from '../public/lib/state.js';

const cid = (n) => 'UC' + String(n).padStart(22, '0');
const vid = (n) => ('v' + String(n).padStart(10, '0')).slice(0, 11);
const snap = (n, extra = {}) => ({
  channelId: `ch-${n}`,
  source: { type: 'youtubeChannel', channelId: cid(n) },
  name: `Channel ${n}`,
  nameBn: null,
  ...extra,
});

function slots16(...entries) {
  return Array.from({ length: 16 }, (_, i) => entries[i] ?? null);
}

function validState() {
  const state = emptyState();
  const cur = Array(16).fill(null);
  cur[0] = snap(1);
  cur[2] = snap(2, { nameBn: 'টু' });
  state.current = { layout: 'focus-4', slots: cur, selected: 2, expanded: 0, unmuted: 2 };
  state.walls = [
    { id: 'wall-1', name: 'Morning', savedAt: 100, wall: { layout: 'grid-6', slots: slots16(snap(1), snap(2)) } },
  ];
  state.custom = [{ id: 'custom-1', name: 'My link', source: { type: 'youtubeVideo', videoId: vid(1) } }];
  state.favorites = ['ch-1', 'ch-2'];
  state.autoUpdate = false;
  state.volume = 42;
  state.homeCountry = 'BD';
  state.ui = { collapsed: true };
  return state;
}

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const writes = [];
  return {
    map,
    writes,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      writes.push([key, value]);
      map.set(key, String(value));
    },
  };
}

// ---------------------------------------------------------------------------
// Constants and sanitizeState
// ---------------------------------------------------------------------------

test('storage keys match the spec', () => {
  assert.equal(STORAGE_KEY, 'newsroom-multiviewer/v2');
  assert.equal(V1_KEY, 'newsroom-multiviewer/v1');
});

test('sanitizeState: rejects non-objects and arrays', () => {
  for (const value of [null, undefined, 0, 1, 'x', true, [], [validState()], () => {}]) {
    assert.equal(sanitizeState(value), null);
  }
});

test('sanitizeState: empty object yields full defaults and drops extra fields', () => {
  const state = sanitizeState({});
  assert.deepEqual(state, emptyState());
  assert.notEqual(state, emptyState());
  assert.equal(state.current.slots.length, 16);

  const extra = sanitizeState({
    version: 99,
    evil: true,
    current: { layout: 'focus-4', slots: [], extra: 1 },
    other: 'drop',
  });
  assert.deepEqual(Object.keys(extra).sort(), [
    'autoUpdate', 'current', 'custom', 'favorites', 'homeCountry', 'quality', 'ui', 'version', 'volume', 'walls',
  ]);
  assert.equal(extra.version, 2);
  assert.equal('evil' in extra, false);
  assert.equal('other' in extra, false);
  assert.deepEqual(Object.keys(extra.current).sort(), ['expanded', 'layout', 'selected', 'slots', 'unmuted']);
  assert.deepEqual(extra.ui, { collapsed: false });
});

test('sanitizeState: round-trips a valid state unchanged', () => {
  const state = validState();
  assert.deepEqual(sanitizeState(state), state);
  assert.deepEqual(sanitizeState(JSON.parse(JSON.stringify(state))), state);
});

test('sanitizeState: sanitises current wall leniently', () => {
  assert.deepEqual(sanitizeState({ current: 'bad' }).current, emptyWall());
  assert.deepEqual(sanitizeState({ current: [] }).current, emptyWall());
  assert.deepEqual(sanitizeState({ current: null }).current, emptyWall());

  const w = sanitizeState({
    current: {
      layout: 'nope',
      slots: [...Array.from({ length: 20 }, (_, i) => snap(i + 1)), 'junk'],
      selected: 99,
      expanded: 12,
      unmuted: 3,
    },
  }).current;
  assert.equal(w.layout, 'focus-4');
  assert.equal(w.slots.length, 16);
  assert.equal(w.slots[0].channelId, 'ch-1');
  assert.equal(w.slots[15].channelId, 'ch-16');
  assert.equal(w.selected, 3);
  assert.equal(w.unmuted, 3);
  assert.equal(w.expanded, null); // hidden slot 12 in focus-4

  const s = sanitizeState({
    current: { layout: 'grid-4', slots: [snap(1), { channelId: 'bad' }, snap(3)], selected: -4, expanded: 1 },
  }).current;
  assert.equal(s.slots[0].channelId, 'ch-1');
  assert.equal(s.slots[1], null);
  assert.equal(s.slots[2].channelId, 'ch-3');
  assert.equal(s.selected, 0);
  assert.equal(s.expanded, null); // points at empty slot

  // Snapshot names are trimmed/capped, sources cleaned.
  const cleaned = sanitizeState({
    current: {
      layout: 'focus-4',
      slots: [{ channelId: 'x', name: '  ' + 'a'.repeat(120) + '  ', nameBn: '', source: { type: 'youtubeChannel', handle: '@x', junk: 1 } }],
    },
  }).current.slots[0];
  assert.equal(cleaned.name.length, 80);
  assert.equal(cleaned.nameBn, null);
  assert.deepEqual(cleaned.source, { type: 'youtubeChannel', handle: '@x' });
  assert.equal('junk' in cleaned.source, false);
});

test('sanitizeState: walls — limits, validation, cleaning and unique ids', () => {
  assert.deepEqual(sanitizeState({ walls: 'nope' }).walls, []);
  assert.deepEqual(sanitizeState({ walls: {} }).walls, []);

  const validWall = (i, overrides = {}) => ({
    id: `wall-${i}`,
    name: `Wall ${i}`,
    savedAt: i * 1000,
    wall: { layout: 'grid-6', slots: slots16(snap(i + 1)) },
    ...overrides,
  });
  const many = sanitizeState({ walls: Array.from({ length: 35 }, (_, i) => validWall(i)) }).walls;
  assert.equal(many.length, 30);
  assert.equal(many[0].id, 'wall-0');
  assert.equal(many[29].id, 'wall-29');

  const invalidWalls = [
    null, 'x', [],
    validWall(1, { name: '' }),
    validWall(1, { name: '   ' }),
    validWall(1, { name: 'x'.repeat(61) }),
    validWall(1, { name: 42 }),
    validWall(1, { savedAt: NaN }),
    validWall(1, { savedAt: Infinity }),
    validWall(1, { savedAt: '100' }),
    validWall(1, { wall: null }),
    validWall(1, { wall: [] }),
    validWall(1, { wall: { layout: 'nope', slots: [] } }),
  ];
  assert.deepEqual(sanitizeState({ walls: invalidWalls }).walls, []);

  const cleaned = sanitizeState({
    walls: [{
      id: ' keep-me ',
      name: '  Trimmed  ',
      savedAt: 5,
      extra: 'drop',
      wall: {
        layout: 'grid-4',
        slots: [snap(1), { bad: true }, ...Array(20).fill(snap(2))],
        selected: 2,
        expanded: 0,
        unmuted: 0,
        extraWall: true,
      },
    }],
  }).walls;
  assert.equal(cleaned.length, 1);
  assert.deepEqual(Object.keys(cleaned[0]).sort(), ['id', 'name', 'savedAt', 'wall']);
  assert.equal(cleaned[0].id, 'keep-me');
  assert.equal(cleaned[0].name, 'Trimmed');
  assert.equal(cleaned[0].savedAt, 5);
  assert.deepEqual(Object.keys(cleaned[0].wall).sort(), ['layout', 'slots']);
  assert.equal(cleaned[0].wall.slots.length, 16);
  assert.equal(cleaned[0].wall.slots[1], null);
  assert.equal(cleaned[0].wall.slots[2].channelId, 'ch-2');
  assert.equal('selected' in cleaned[0].wall, false);

  // Walls without slots still get 16 null slots.
  const noSlots = sanitizeState({ walls: [{ id: 'w', name: 'N', savedAt: 1, wall: { layout: 'focus-6' } }] }).walls;
  assert.equal(noSlots[0].wall.slots.length, 16);
  assert.ok(noSlots[0].wall.slots.every((s) => s === null));

  // Duplicate and missing ids are repaired so all ids are non-empty and unique.
  const ids = sanitizeState({
    walls: [
      { id: 'dup', name: 'A', savedAt: 1, wall: { layout: 'grid-1', slots: [] } },
      { id: 'dup', name: 'B', savedAt: 2, wall: { layout: 'grid-1', slots: [] } },
      { name: 'C', savedAt: 3, wall: { layout: 'grid-1', slots: [] } },
      { id: '', name: 'D', savedAt: 4, wall: { layout: 'grid-1', slots: [] } },
    ],
  }).walls;
  assert.equal(ids.length, 4);
  assert.equal(ids[0].id, 'dup');
  for (const w of ids) assert.ok(typeof w.id === 'string' && w.id.length > 0);
  assert.equal(new Set(ids.map((w) => w.id)).size, 4);
  assert.match(ids[2].id, /^wall-[0-9a-f]{8}$/);
  assert.match(ids[3].id, /^wall-[0-9a-f]{8}$/);
});

test('sanitizeState: custom links — validation, cleaning, dedupe and limit', () => {
  assert.deepEqual(sanitizeState({ custom: 'nope' }).custom, []);
  const valid = sanitizeState({
    custom: [
      {
        id: 'custom-abc',
        name: '  My link  ',
        source: { type: 'youtubeChannel', handle: '@mine', extra: 1 },
        extra: 'drop',
      },
      { id: 'custom-vid', name: 'Fixed', source: { type: 'youtubeVideo', videoId: vid(2) } },
    ],
  }).custom;
  assert.deepEqual(valid, [
    { id: 'custom-abc', name: 'My link', source: { type: 'youtubeChannel', handle: '@mine' } },
    { id: 'custom-vid', name: 'Fixed', source: { type: 'youtubeVideo', videoId: vid(2) } },
  ]);
  assert.equal('extra' in valid[0], false);

  const bad = [
    null, 'x', [],
    { id: 'other-1', name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-', name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-a b', name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 42, name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-1', name: '', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-1', name: '   ', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-1', name: 'x'.repeat(61), source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-1', name: 'X', source: null },
    { id: 'custom-1', name: 'X', source: { type: 'youtubeChannel', channelId: 'bad' } },
  ];
  assert.deepEqual(sanitizeState({ custom: bad }).custom, []);

  const deduped = sanitizeState({
    custom: [
      { id: 'custom-1', name: 'First', source: { type: 'youtubeVideo', videoId: vid(1) } },
      { id: 'custom-1', name: 'Second', source: { type: 'youtubeVideo', videoId: vid(2) } },
    ],
  }).custom;
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].name, 'First');

  const many = sanitizeState({
    custom: Array.from({ length: 130 }, (_, i) => ({
      id: `custom-${i}`, name: `C${i}`, source: { type: 'youtubeVideo', videoId: vid(i % 10) },
    })),
  }).custom;
  assert.equal(many.length, 100);
  assert.equal(many[0].id, 'custom-0');
  assert.equal(many[99].id, 'custom-99');
});

test('sanitizeState: favorites, scalars and ui', () => {
  assert.deepEqual(sanitizeState({ favorites: 'nope' }).favorites, []);
  assert.deepEqual(
    sanitizeState({ favorites: [' b ', 'a', 'b', '', '   ', 42, null, ['x'], 'a'] }).favorites,
    ['b', 'a'],
  );
  const manyFavs = sanitizeState({
    favorites: [...Array.from({ length: 220 }, (_, i) => `id-${i}`), 'id-0'],
  }).favorites;
  assert.equal(manyFavs.length, 200);
  assert.equal(manyFavs[0], 'id-0');
  assert.equal(manyFavs[199], 'id-199');

  // autoUpdate
  assert.equal(sanitizeState({}).autoUpdate, true);
  assert.equal(sanitizeState({ autoUpdate: false }).autoUpdate, false);
  assert.equal(sanitizeState({ autoUpdate: true }).autoUpdate, true);
  for (const bad of ['false', 0, 1, null, {}]) {
    assert.equal(sanitizeState({ autoUpdate: bad }).autoUpdate, true);
  }

  // volume
  assert.equal(sanitizeState({}).volume, 100);
  assert.equal(sanitizeState({ volume: 0 }).volume, 0);
  assert.equal(sanitizeState({ volume: 100 }).volume, 100);
  assert.equal(sanitizeState({ volume: 55 }).volume, 55);
  for (const bad of [-1, 101, 50.5, '50', null, NaN, Infinity]) {
    assert.equal(sanitizeState({ volume: bad }).volume, 100);
  }

  // homeCountry
  assert.equal(sanitizeState({}).homeCountry, null);
  assert.equal(sanitizeState({ homeCountry: 'BD' }).homeCountry, 'BD');
  assert.equal(sanitizeState({ homeCountry: 'GB' }).homeCountry, 'GB');
  for (const bad of ['bd', 'USA', 'B', '', '  ', 'B1', null, 42, []]) {
    assert.equal(sanitizeState({ homeCountry: bad }).homeCountry, null);
  }

  // ui.collapsed
  assert.deepEqual(sanitizeState({}).ui, { collapsed: false });
  assert.deepEqual(sanitizeState({ ui: { collapsed: true } }).ui, { collapsed: true });
  assert.deepEqual(sanitizeState({ ui: { collapsed: false, extra: 1 } }).ui, { collapsed: false });
  for (const bad of [{ collapsed: 'true' }, { collapsed: 1 }, 'true', null, []]) {
    assert.deepEqual(sanitizeState({ ui: bad }).ui, { collapsed: false });
  }
});

test('sanitizeState: hostile JSON cannot pollute prototypes or leak extra keys', () => {
  const raw = JSON.parse(
    '{"__proto__":{"polluted":true},"version":2,"current":{"__proto__":{"polluted":true},"layout":"grid-1","slots":[{"__proto__":{"polluted":true},"channelId":"c","name":"N","source":{"__proto__":{"polluted":true},"type":"youtubeVideo","videoId":"abcdefghijk"}}]}}',
  );
  const state = sanitizeState(raw);
  assert.equal({}.polluted, undefined);
  assert.equal(state.current.slots[0].channelId, 'c');
  assert.deepEqual(state.current.slots[0].source, { type: 'youtubeVideo', videoId: 'abcdefghijk' });
  assert.equal(Object.prototype.hasOwnProperty.call(state, '__proto__'), false);
});

// ---------------------------------------------------------------------------
// Saving and loading
// ---------------------------------------------------------------------------

test('serializeState and saveToStorage: writes JSON under the v2 key', () => {
  const state = validState();
  assert.equal(serializeState(state), JSON.stringify(state));

  const storage = memoryStorage();
  assert.equal(saveToStorage(storage, state), true);
  assert.equal(storage.writes.length, 1);
  assert.equal(storage.writes[0][0], STORAGE_KEY);
  assert.deepEqual(JSON.parse(storage.writes[0][1]), state);

  // Saving overwrites the previous value.
  const state2 = { ...state, volume: 7 };
  assert.equal(saveToStorage(storage, state2), true);
  assert.equal(JSON.parse(storage.map.get(STORAGE_KEY)).volume, 7);

  assert.equal(saveToStorage(null, state), false);
  assert.equal(saveToStorage({}, state), false);
  assert.equal(saveToStorage({ setItem() { throw new Error('QuotaExceeded'); } }, state), false);
  assert.equal(saveToStorage({ setItem() { return true; } }, undefined), false);
  const circular = {};
  circular.self = circular;
  assert.equal(saveToStorage(memoryStorage(), circular), false);
});

test('loadInitial: empty storage returns emptyState', () => {
  assert.deepEqual(loadInitial(memoryStorage()), emptyState());
  assert.deepEqual(loadInitial(null), emptyState());
  assert.deepEqual(loadInitial({}), emptyState());
});

test('loadInitial: reads and sanitises v2 state', () => {
  const state = validState();
  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ ...state, evil: 1 }) });
  assert.deepEqual(loadInitial(storage), state);
  assert.equal(storage.writes.length, 0);
});

test('loadInitial: corrupt, missing or non-object v2 falls back to emptyState', () => {
  for (const raw of ['not json', '{', 'null', '[]', '"string"', '42', JSON.stringify([1, 2])]) {
    const storage = memoryStorage({ [STORAGE_KEY]: raw });
    assert.deepEqual(loadInitial(storage), emptyState(), `raw=${raw}`);
  }
  // v2 null is not valid -> fall through (no v1) -> empty.
  assert.deepEqual(loadInitial(memoryStorage({ [STORAGE_KEY]: null })), emptyState());
});

test('loadInitial: migrates v1 when v2 is absent or corrupt and writes v2 once', () => {
  const v1 = {
    layout: 9,
    slots: [snap(1), snap(2), null, snap(4)],
    selected: 3,
    expanded: 0,
    collapsed: true,
    unmuted: 0,
  };

  const absent = memoryStorage({ [V1_KEY]: JSON.stringify(v1) });
  const migrated = loadInitial(absent);
  assert.equal(migrated.version, 2);
  assert.equal(migrated.current.layout, 'grid-9');
  assert.equal(migrated.current.selected, 3);
  assert.equal(migrated.current.expanded, 0);
  assert.equal(migrated.current.unmuted, 0);
  assert.deepEqual(migrated.ui, { collapsed: true });
  assert.equal(absent.writes.length, 1);
  assert.equal(absent.writes[0][0], STORAGE_KEY);
  assert.deepEqual(JSON.parse(absent.writes[0][1]), migrated);
  // Subsequent loads read the written v2 value.
  assert.deepEqual(loadInitial(absent), migrated);
  assert.equal(absent.writes.length, 1);

  // Corrupt v2 also falls back to v1 and replaces it.
  const corrupt = memoryStorage({ [STORAGE_KEY]: '{"broken"', [V1_KEY]: JSON.stringify(v1) });
  assert.deepEqual(loadInitial(corrupt), migrated);
  assert.equal(corrupt.writes.length, 1);
  assert.equal(corrupt.writes[0][0], STORAGE_KEY);

  // Valid v2 wins over v1.
  const both = memoryStorage({ [STORAGE_KEY]: JSON.stringify(validState()), [V1_KEY]: JSON.stringify(v1) });
  assert.deepEqual(loadInitial(both), validState());
  assert.equal(both.writes.length, 0);
});

test('loadInitial: v1 migration survives write failures and corrupt v1', () => {
  const v1 = JSON.stringify({ layout: 4, slots: [snap(1)] });
  const storage = memoryStorage({ [V1_KEY]: v1 });
  storage.setItem = () => { throw new Error('QuotaExceeded'); };
  const state = loadInitial(storage);
  assert.equal(state.current.layout, 'grid-4');
  assert.equal(state.current.slots[0].channelId, 'ch-1');

  for (const bad of ['not json', 'null', '[]', '{}', JSON.stringify({ layout: 3 })]) {
    const s = memoryStorage({ [V1_KEY]: bad });
    assert.deepEqual(loadInitial(s), emptyState(), `bad v1: ${bad}`);
    assert.equal(s.writes.length, 0);
  }
  // Valid v1 with no slots migrates to an empty grid-4 wall.
  const noSlots = memoryStorage({ [V1_KEY]: JSON.stringify({ layout: 4, slots: [] }) });
  const noSlotsState = loadInitial(noSlots);
  assert.equal(noSlotsState.current.layout, 'grid-4');
  assert.equal(noSlots.writes.length, 1);
});

test('loadInitial: throwing storage accessors never throw', () => {
  const throwingGet = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  assert.deepEqual(loadInitial(throwingGet), emptyState());

  // v2 read fails -> empty without touching v1 again.
  let calls = 0;
  const g2 = {
    getItem(key) {
      calls++;
      if (key === STORAGE_KEY) throw new Error('boom');
      return JSON.stringify({ layout: 4, slots: [] });
    },
  };
  assert.deepEqual(loadInitial(g2), emptyState());
  assert.equal(calls, 1);

  // v1 read fails after missing v2.
  const g1 = {
    getItem(key) {
      if (key === STORAGE_KEY) return null;
      throw new Error('boom');
    },
  };
  assert.deepEqual(loadInitial(g1), emptyState());
});

// ---------------------------------------------------------------------------
// v1 migration
// ---------------------------------------------------------------------------

test('migrateV1: maps every v1 layout number to its grid id', () => {
  for (const [num, id] of [[1, 'grid-1'], [2, 'grid-2'], [4, 'grid-4'], [6, 'grid-6'], [9, 'grid-9']]) {
    const migrated = migrateV1({ layout: num, slots: [snap(1), snap(2)] });
    assert.equal(migrated.current.layout, id);
    assert.equal(migrated.current.slots.length, 16);
    assert.equal(migrated.current.slots[0].channelId, 'ch-1');
    assert.equal(migrated.current.slots[1].channelId, 'ch-2');
    assert.equal(migrated.current.slots[2], null);
    assert.equal(migrated.current.selected, 0);
    assert.deepEqual(migrated.walls, []);
    assert.deepEqual(migrated.custom, []);
    assert.deepEqual(migrated.favorites, []);
    assert.equal(migrated.autoUpdate, true);
    assert.equal(migrated.volume, 100);
    assert.equal(migrated.homeCountry, null);
    assert.deepEqual(migrated.ui, { collapsed: false });
    assert.equal(migrated.version, 2);
  }
});

test('migrateV1: copies up to 9 snapshots and sanitises invalid entries', () => {
  const v1Slots = [
    { channelId: 'a', name: '  A  ', nameBn: 'এ', source: { type: 'youtubeChannel', channelId: cid(1), junk: 1 }, extra: 1 },
    { channelId: 'b', name: 'B', source: { type: 'youtubeVideo', videoId: vid(1) } },
    null,
    {},
    { channelId: 'bad', name: 'Bad', source: { type: 'youtubeVideo', videoId: 'nope' } },
    { channelId: 'no-name', source: { type: 'youtubeVideo', videoId: vid(2) } },
    { channelId: 'c', name: '   ', source: { type: 'youtubeVideo', videoId: vid(3) } },
    { channelId: 'd', name: 'D', nameBn: '', source: { type: 'youtubeChannel', handle: '@dd' } },
    { channelId: 'e', name: 'E', source: { type: 'youtubeChannel', handle: '/c/ee' } },
    { channelId: 'ten', name: 'Ten', source: { type: 'youtubeChannel', handle: '@ten' } },
  ];
  const m = migrateV1({ layout: 9, slots: v1Slots });
  assert.equal(m.current.slots.length, 16);
  assert.deepEqual(m.current.slots[0], {
    channelId: 'a',
    name: 'A',
    nameBn: 'এ',
    source: { type: 'youtubeChannel', channelId: cid(1) },
  });
  assert.equal(m.current.slots[1].channelId, 'b');
  assert.equal(m.current.slots[1].nameBn, null);
  assert.equal(m.current.slots[2], null);
  assert.equal(m.current.slots[3], null);
  assert.equal(m.current.slots[4], null);
  assert.equal(m.current.slots[5], null);
  assert.equal(m.current.slots[6], null);
  assert.equal(m.current.slots[7].channelId, 'd');
  assert.equal(m.current.slots[7].nameBn, null);
  assert.equal(m.current.slots[8].channelId, 'e');
  // Only the first 9 v1 slots are considered; later entries and hidden slots stay null.
  for (let i = 9; i < 16; i++) assert.equal(m.current.slots[i], null);
  assert.equal(m.current.slots.some((s) => s && s.channelId === 'ten'), false);
});

test('migrateV1: selected/expanded/unmuted validity, collapsed and slots fallback', () => {
  const slots = [snap(1), snap(2), null, snap(4)];
  const m = migrateV1({
    layout: 4,
    slots,
    selected: 3,
    expanded: 3,
    unmuted: 0,
    collapsed: true,
    extra: 'ignored',
  });
  assert.equal(m.current.selected, 3);
  assert.equal(m.current.expanded, 3);
  assert.equal(m.current.unmuted, 0);
  assert.deepEqual(m.ui, { collapsed: true });

  for (const selected of [4, 16, -1, 1.5, '2', null, undefined]) {
    assert.equal(migrateV1({ layout: 4, slots, selected }).current.selected, 0, `selected=${selected}`);
  }
  assert.equal(migrateV1({ layout: 4, slots, expanded: 2 }).current.expanded, null); // empty slot
  assert.equal(migrateV1({ layout: 4, slots, expanded: 5 }).current.expanded, null); // hidden
  assert.equal(migrateV1({ layout: 4, slots, expanded: 0 }).current.expanded, 0);
  assert.equal(migrateV1({ layout: 4, slots, unmuted: 1 }).current.unmuted, 1);
  assert.equal(migrateV1({ layout: 4, slots, unmuted: 2 }).current.unmuted, null);
  assert.equal(migrateV1({ layout: 4, slots, unmuted: '1' }).current.unmuted, null);
  assert.equal(migrateV1({ layout: 4, slots, expanded: 5 }).current.expanded, null);
  for (const collapsed of [undefined, null, 1, 'true', false]) {
    assert.deepEqual(migrateV1({ layout: 4, slots, collapsed }).ui, { collapsed: false });
  }
  // Missing/non-array slots become 16 nulls.
  const noSlots = migrateV1({ layout: 2, slots: 'nope' });
  assert.equal(noSlots.current.layout, 'grid-2');
  assert.equal(noSlots.current.slots.length, 16);
  assert.ok(noSlots.current.slots.every((s) => s === null));
});

test('migrateV1: rejects invalid raw values and layouts', () => {
  for (const raw of [
    null, undefined, 0, 'x', [], [{}],
    { layout: 3 }, { layout: 0 }, { layout: 7 }, { layout: '4' }, { layout: null }, { layout: undefined },
    {}, 'not json', '{', '[]', 'null', '42',
  ]) {
    assert.equal(migrateV1(raw), null, `raw=${JSON.stringify(raw)}`);
  }
  // Accepts a JSON string form too.
  const m = migrateV1(JSON.stringify({ layout: 1, slots: [snap(1)], selected: 0 }));
  assert.equal(m.current.layout, 'grid-1');
  assert.equal(m.current.slots[0].channelId, 'ch-1');
});

// ---------------------------------------------------------------------------
// Backup export / import
// ---------------------------------------------------------------------------

test('exportBackup: envelope shape, timestamp and sanitised data', () => {
  const backup = exportBackup(validState(), 1767225600000);
  assert.deepEqual(Object.keys(backup).sort(), ['app', 'data', 'exportedAt', 'version']);
  assert.equal(backup.app, 'newsroom-multiviewer');
  assert.equal(backup.version, 2);
  assert.equal(backup.exportedAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(backup.data, sanitizeState(validState()));

  // Invalid/extra state fields are sanitised away, not exported raw.
  const dirty = { ...validState(), evil: 'drop', volume: 999, walls: [{ bad: true }] };
  const cleaned = exportBackup(dirty, 0);
  assert.equal(cleaned.exportedAt, '1970-01-01T00:00:00.000Z');
  assert.equal('evil' in cleaned.data, false);
  assert.equal(cleaned.data.volume, 100);
  assert.deepEqual(cleaned.data.walls, []);

  // Non-object state falls back to defaults.
  for (const bad of [null, undefined, 'x', [], 42]) {
    assert.deepEqual(exportBackup(bad, 0).data, emptyState());
  }

  // Default and invalid now values still produce a valid ISO timestamp.
  const before = Date.now();
  const auto = exportBackup(validState());
  const t = Date.parse(auto.exportedAt);
  assert.ok(Number.isFinite(t) && t >= before - 1000 && t <= Date.now() + 1000);
  for (const badNow of [NaN, Infinity, 'yesterday', {}, null]) {
    const b = exportBackup(validState(), badNow);
    assert.ok(Number.isFinite(Date.parse(b.exportedAt)), `now=${String(badNow)}`);
  }
});

test('importBackup: round-trips an exported backup', () => {
  const state = validState();
  const backup = exportBackup(state, 1767225600000);
  const result = importBackup(JSON.stringify(backup));
  assert.equal(result.ok, true);
  assert.deepEqual(result.state, state);
  assert.equal(result.error, undefined);
});

test('importBackup: rejects non-text and invalid JSON with exact messages', () => {
  for (const bad of [null, undefined, 42, true, {}, [], () => {}]) {
    const res = importBackup(bad);
    assert.equal(res.ok, false);
    assert.equal(typeof res.error, 'string');
    assert.ok(res.error.length > 0);
  }
  for (const text of ['', '   ', '{not json', '{"app":', 'undefined', 'NaN', '{"app":"newsroom-multiviewer",}']) {
    const res = importBackup(text);
    assert.equal(res.ok, false);
    assert.equal(res.error, 'That file is not valid JSON.', `text=${JSON.stringify(text)}`);
  }
});

test('importBackup: rejects wrong envelope fields and invalid data', () => {
  const data = validState();
  const cases = [
    { app: 'other', version: 2, data },
    { version: 2, data },
    { app: 'newsroom-multiviewer', data },
    { app: 'newsroom-multiviewer', version: 1, data },
    { app: 'newsroom-multiviewer', version: 3, data },
    { app: 'newsroom-multiviewer', version: '2', data },
    { app: 'newsroom-multiviewer', version: 2 },
    { app: 'newsroom-multiviewer', version: 2, data: null },
    { app: 'newsroom-multiviewer', version: 2, data: [] },
    { app: 'newsroom-multiviewer', version: 2, data: 'nope' },
    { app: 'newsroom-multiviewer', version: 2, data: 42 },
    null,
    [],
    'string',
    42,
  ];
  for (const payload of cases) {
    const res = importBackup(JSON.stringify(payload));
    assert.equal(res.ok, false, `payload=${JSON.stringify(payload)}`);
    assert.equal(typeof res.error, 'string');
    assert.ok(res.error.length > 0);
  }
});

test('importBackup: sanitises backup data, ignores extra keys, accepts an empty data object', () => {
  const raw = {
    app: 'newsroom-multiviewer',
    version: 2,
    exportedAt: 'whatever',
    extraTopLevel: true,
    data: {
      version: 1,
      evil: true,
      current: { layout: 'grid-4', slots: [snap(1), { bad: true }], selected: 9, unmuted: 0, expanded: 1 },
      walls: Array.from({ length: 40 }, (_, i) => ({
        id: `w-${i}`, name: `W${i}`, savedAt: i, wall: { layout: 'grid-4', slots: [snap(1)] },
      })),
      custom: [
        { id: 'custom-ok', name: 'Fine', source: { type: 'youtubeVideo', videoId: vid(1) } },
        { id: 'bad', name: 'Bad', source: { type: 'youtubeVideo', videoId: vid(1) } },
      ],
      favorites: Array.from({ length: 250 }, (_, i) => `fav-${i}`),
      autoUpdate: 'yes',
      volume: 999,
      homeCountry: 'bd',
      ui: { collapsed: 'yes' },
    },
  };
  const res = importBackup(JSON.stringify(raw));
  assert.equal(res.ok, true);
  const state = res.state;
  assert.equal(state.version, 2);
  assert.equal('evil' in state, false);
  assert.equal(state.current.layout, 'grid-4');
  assert.equal(state.current.selected, 3);
  assert.equal(state.current.expanded, null);
  assert.equal(state.current.unmuted, 0);
  assert.equal(state.current.slots[1], null);
  assert.equal(state.walls.length, 30);
  assert.equal(state.custom.length, 1);
  assert.equal(state.custom[0].id, 'custom-ok');
  assert.equal(state.favorites.length, 200);
  assert.equal(state.autoUpdate, true);
  assert.equal(state.volume, 100);
  assert.equal(state.homeCountry, null);
  assert.deepEqual(state.ui, { collapsed: false });

  const empty = importBackup(JSON.stringify({ app: 'newsroom-multiviewer', version: 2, data: {} }));
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.state, emptyState());
});

test('importBackup: BOM, prototype pollution and never-throw behaviour', () => {
  const json = JSON.stringify(exportBackup(validState(), 0));
  const bom = importBackup('\uFEFF' + json);
  assert.equal(bom.ok, true);
  assert.deepEqual(bom.state, validState());

  const polluted = JSON.stringify({
    app: 'newsroom-multiviewer',
    version: 2,
    data: JSON.parse('{"__proto__":{"polluted":true},"current":{"__proto__":{"polluted":true},"layout":"focus-4","slots":[]}}'),
  });
  const res = importBackup(polluted);
  assert.equal(res.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(res.state.current.layout, 'focus-4');

  // Arbitrary strings never throw.
  for (const text of ['\u0000', '{"a":1}', '\\u0000', '{'.repeat(1000), 'null', 'true', '[]']) {
    const r = importBackup(text);
    assert.equal(typeof r.ok, 'boolean');
    if (!r.ok) assert.equal(typeof r.error, 'string');
  }
});

test('importBackup: enforces the 1 MiB byte limit with exact error message', () => {
  const exactError = 'Backup file is too large (max 1 MiB).';
  const overAscii = importBackup('x'.repeat(1048577));
  assert.deepEqual(overAscii, { ok: false, error: exactError });

  // Multi-byte UTF-8 counts by bytes, not JS string length.
  const multibyte = 'é'.repeat(600000); // 600k chars, 1.2M bytes
  assert.ok(multibyte.length < 1048576);
  assert.deepEqual(importBackup(multibyte), { ok: false, error: exactError });

  // Exactly 1 MiB is accepted (padded with JSON whitespace), one byte more is rejected.
  const asciiState = sanitizeState({
    current: {
      layout: 'focus-4',
      slots: [{ channelId: 'c', name: 'X', source: { type: 'youtubeChannel', handle: '@x' } }],
    },
  });
  const json = JSON.stringify(exportBackup(asciiState, 0));
  assert.equal(json.length, new TextEncoder().encode(json).length);
  const atLimit = json + ' '.repeat(1048576 - json.length);
  assert.equal(new TextEncoder().encode(atLimit).length, 1048576);
  const ok = importBackup(atLimit);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.state, asciiState);

  const over = importBackup(atLimit + ' ');
  assert.deepEqual(over, { ok: false, error: exactError });
});

