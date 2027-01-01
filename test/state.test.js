import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_SLOTS,
  LAYOUTS,
  LAYOUT_IDS,
  getLayout,
  canMakeFocus,
  emptyWall,
  emptyState,
  toSnapshot,
  sanitizeSnapshot,
  sanitizeWall,
  newId,
  reduce,
} from '../public/lib/state.js';

const cid = (n) => 'UC' + String(n).padStart(22, '0');
const vid = (n) => ('v' + String(n).padStart(10, '0')).slice(0, 11);

function channel(n, extra = {}) {
  return {
    id: `ch-${n}`,
    name: `Channel ${n}`,
    source: { type: 'youtubeChannel', channelId: cid(n) },
    ...extra,
  };
}

function videoChannel(n, extra = {}) {
  return {
    id: `vid-${n}`,
    name: `Video ${n}`,
    source: { type: 'youtubeVideo', videoId: vid(n) },
    ...extra,
  };
}

function buildState(layout, channels = [], extra = {}) {
  let state = emptyState();
  state = reduce(state, { type: 'setLayout', layout });
  channels.forEach((ch, i) => {
    if (ch) state = reduce(state, { type: 'assign', slot: i, channel: ch });
  });
  for (const action of Object.values(extra)) {
    state = reduce(state, action);
  }
  return state;
}

// ---------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------

test('layouts: ids, labels, groups, slot counts and grid geometry', () => {
  assert.equal(MAX_SLOTS, 16);
  assert.deepEqual(LAYOUT_IDS, [
    'grid-1', 'grid-2', 'grid-4', 'grid-6', 'grid-9', 'grid-12', 'grid-16',
    'focus-4', 'focus-6', 'focus-9',
  ]);
  assert.equal(LAYOUTS.length, LAYOUT_IDS.length);

  const expected = [
    ['grid-1', '1', 'Grid', 1, 1, 1],
    ['grid-2', '2', 'Grid', 2, 2, 1],
    ['grid-4', '2×2', 'Grid', 4, 2, 2],
    ['grid-6', '3×2', 'Grid', 6, 3, 2],
    ['grid-9', '3×3', 'Grid', 9, 3, 3],
    ['grid-12', '4×3', 'Grid', 12, 4, 3],
    ['grid-16', '4×4', 'Grid', 16, 4, 4],
    ['focus-4', 'Focus 4', 'Focus', 4, 4, 3],
    ['focus-6', 'Focus 6', 'Focus', 6, 3, 3],
    ['focus-9', 'Focus 9', 'Focus', 9, 4, 3],
  ];
  for (const [id, label, group, slots, cols, rows] of expected) {
    const layout = getLayout(id);
    assert.ok(layout, `layout ${id} exists`);
    assert.equal(layout.id, id);
    assert.equal(layout.label, label);
    assert.equal(layout.group, group);
    assert.equal(layout.slots, slots);
    assert.equal(layout.cols, cols);
    assert.equal(layout.rows, rows);
    assert.equal(layout.areas.length, rows);
    for (const row of layout.areas) assert.equal(row.split(' ').length, cols);
  }
  assert.equal(getLayout('nope'), null);
  assert.equal(getLayout(undefined), null);
  assert.equal(getLayout('__proto__'), null);
});

test('layouts: grid areas are reading order s0..sN-1', () => {
  for (const layout of LAYOUTS.filter((l) => l.group === 'Grid')) {
    const names = layout.areas.join(' ').split(' ');
    assert.equal(names.length, layout.slots);
    assert.deepEqual(names, Array.from({ length: layout.slots }, (_, i) => `s${i}`));
  }
  assert.deepEqual(getLayout('grid-4').areas, ['s0 s1', 's2 s3']);
  assert.deepEqual(getLayout('grid-6').areas, ['s0 s1 s2', 's3 s4 s5']);
  assert.deepEqual(getLayout('grid-12').areas, ['s0 s1 s2 s3', 's4 s5 s6 s7', 's8 s9 s10 s11']);
  assert.deepEqual(getLayout('grid-16').areas, [
    's0 s1 s2 s3', 's4 s5 s6 s7', 's8 s9 s10 s11', 's12 s13 s14 s15',
  ]);
});

test('layouts: focus areas match the spec geometry', () => {
  assert.deepEqual(getLayout('focus-4').areas, ['s0 s0 s0 s1', 's0 s0 s0 s2', 's0 s0 s0 s3']);
  assert.deepEqual(getLayout('focus-6').areas, ['s0 s0 s1', 's0 s0 s2', 's3 s4 s5']);
  assert.deepEqual(getLayout('focus-9').areas, ['s0 s0 s1 s2', 's0 s0 s3 s4', 's5 s6 s7 s8']);

  // s0 spans a 2x2 block in Focus 4/6/9; all other slots appear exactly once.
  assert.equal(getLayout('focus-4').areas.flatMap((r) => r.split(' ')).filter((x) => x === 's0').length, 9);
  assert.equal(getLayout('focus-6').areas.flatMap((r) => r.split(' ')).filter((x) => x === 's0').length, 4);
  assert.equal(getLayout('focus-9').areas.flatMap((r) => r.split(' ')).filter((x) => x === 's0').length, 4);
});

test('canMakeFocus: allowed layouts and visible non-focus slots', () => {
  for (const slot of [0, 1, 2, 3]) assert.equal(canMakeFocus('grid-4', slot), true);
  for (const slot of [0, 1, 2, 3, 4, 5]) assert.equal(canMakeFocus('grid-6', slot), true);
  for (const slot of [0, 1, 2, 3, 4, 5, 6, 7, 8]) assert.equal(canMakeFocus('grid-9', slot), true);
  assert.equal(canMakeFocus('grid-4', 4), false);
  assert.equal(canMakeFocus('grid-6', 6), false);
  assert.equal(canMakeFocus('grid-9', 9), false);
  for (const id of ['grid-1', 'grid-2', 'grid-12', 'grid-16', 'nope', null, undefined]) {
    assert.equal(canMakeFocus(id, 0), false);
    assert.equal(canMakeFocus(id, 1), false);
  }
  assert.equal(canMakeFocus('focus-4', 0), false);
  for (const slot of [1, 2, 3]) assert.equal(canMakeFocus('focus-4', slot), true);
  assert.equal(canMakeFocus('focus-4', 4), false);
  assert.equal(canMakeFocus('focus-6', 5), true);
  assert.equal(canMakeFocus('focus-6', 6), false);
  assert.equal(canMakeFocus('focus-9', 8), true);
  assert.equal(canMakeFocus('focus-9', 9), false);
  assert.equal(canMakeFocus('focus-4', 1.5), false);
  assert.equal(canMakeFocus('focus-4', '1'), false);
  assert.equal(canMakeFocus('focus-4', -1), false);
});

// ---------------------------------------------------------------------------
// Defaults, snapshots, sanitising, ids
// ---------------------------------------------------------------------------

test('emptyWall and emptyState return fresh defaults', () => {
  const wall = emptyWall();
  assert.deepEqual(wall, {
    layout: 'focus-4',
    slots: Array(16).fill(null),
    selected: 0,
    expanded: null,
    unmuted: null,
  });
  assert.equal(wall.slots.length, MAX_SLOTS);

  const custom = emptyWall('not-a-layout');
  assert.equal(custom.layout, 'focus-4');
  assert.equal(emptyWall('grid-16').layout, 'grid-16');
  assert.equal(emptyWall('grid-16').slots.length, 16);

  const s1 = emptyState();
  const s2 = emptyState();
  assert.deepEqual(s1, {
    version: 2,
    current: emptyWall(),
    walls: [],
    custom: [],
    favorites: [],
    autoUpdate: true,
    volume: 100,
    quality: 'auto',
    homeCountry: null,
    ui: { collapsed: false },
  });
  assert.notEqual(s1, s2);
  assert.notEqual(s1.current, s2.current);
  assert.notEqual(s1.current.slots, s2.current.slots);
  assert.notEqual(s1.ui, s2.ui);
});

test('toSnapshot: catalogue and custom entries, clean source copy', () => {
  const entry = {
    id: 'somoy-tv',
    name: 'Somoy TV',
    nameBn: 'সময় টিভি',
    aliases: ['Somoy'],
    source: { type: 'youtubeChannel', channelId: cid(1), extra: 'drop-me' },
    logo: 'https://example.test/logo.png',
  };
  const snap = toSnapshot(entry);
  assert.deepEqual(snap, {
    channelId: 'somoy-tv',
    source: { type: 'youtubeChannel', channelId: cid(1) },
    name: 'Somoy TV',
    nameBn: 'সময় টিভি',
  });
  assert.equal('extra' in snap.source, false);
  assert.equal('aliases' in snap, false);

  const custom = { id: 'custom-12345678', name: 'My link', source: { type: 'youtubeVideo', videoId: vid(2) } };
  assert.deepEqual(toSnapshot(custom), {
    channelId: 'custom-12345678',
    source: { type: 'youtubeVideo', videoId: vid(2) },
    name: 'My link',
    nameBn: null,
  });
  assert.equal(toSnapshot({ id: 'x', name: 'X', source: { type: 'youtubeChannel', handle: '@news' } }).source.handle, '@news');
});

test('sanitizeSnapshot: accepts valid snapshots and cleans fields', () => {
  const good = {
    channelId: 'ch-1',
    name: '  Channel One  ',
    nameBn: '  বাংলা  ',
    source: { type: 'youtubeChannel', channelId: cid(1), junk: true },
    junk: 'ignored',
  };
  assert.deepEqual(sanitizeSnapshot(good), {
    channelId: 'ch-1',
    source: { type: 'youtubeChannel', channelId: cid(1) },
    name: 'Channel One',
    nameBn: 'বাংলা',
  });
  assert.equal('junk' in sanitizeSnapshot(good), false);

  const handle = sanitizeSnapshot({
    channelId: 'c', name: 'H', nameBn: '   ', source: { type: 'youtubeChannel', handle: '@some.handle' },
  });
  assert.equal(handle.nameBn, null);
  assert.deepEqual(handle.source, { type: 'youtubeChannel', handle: '@some.handle' });

  const userHandle = sanitizeSnapshot({
    channelId: 'c', name: 'H', source: { type: 'youtubeChannel', handle: '/user/SomeName' },
  });
  assert.deepEqual(userHandle.source, { type: 'youtubeChannel', handle: '/user/SomeName' });
  const cHandle = sanitizeSnapshot({
    channelId: 'c', name: 'H', source: { type: 'youtubeChannel', handle: '/c/SomeName' },
  });
  assert.deepEqual(cHandle.source, { type: 'youtubeChannel', handle: '/c/SomeName' });

  const video = sanitizeSnapshot({
    channelId: 'c', name: 'V', nameBn: null, source: { type: 'youtubeVideo', videoId: vid(3), junk: 1 },
  });
  assert.deepEqual(video, {
    channelId: 'c',
    name: 'V',
    nameBn: null,
    source: { type: 'youtubeVideo', videoId: vid(3) },
  });

  // Missing nameBn defaults to null; non-string nameBn invalidates the snapshot.
  assert.equal(sanitizeSnapshot({ channelId: 'c', name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } }).nameBn, null);
  assert.equal(sanitizeSnapshot({ channelId: 'c', name: 'X', nameBn: 42, source: { type: 'youtubeVideo', videoId: vid(1) } }), null);
  assert.equal(sanitizeSnapshot({ channelId: 'c', name: 'X', nameBn: {}, source: { type: 'youtubeVideo', videoId: vid(1) } }), null);
});

test('sanitizeSnapshot: caps names and nameMax option', () => {
  const long = 'a'.repeat(200);
  const bn = 'খ'.repeat(200);
  const snap = sanitizeSnapshot({
    channelId: 'c', name: long, nameBn: bn, source: { type: 'youtubeVideo', videoId: vid(1) },
  });
  assert.equal(snap.name.length, 80);
  assert.equal(snap.nameBn.length, 80);

  const short = sanitizeSnapshot({
    channelId: 'c', name: 'abcdefghij', nameBn: 'abcdefghij', source: { type: 'youtubeVideo', videoId: vid(1) },
  }, { nameMax: 4 });
  assert.equal(short.name, 'abcd');
  assert.equal(short.nameBn, 'abcd');
});

test('sanitizeSnapshot: rejects hostile/invalid values', () => {
  const source = { type: 'youtubeVideo', videoId: vid(1) };
  const bad = [
    null, undefined, 0, 'str', [], [source],
    { channelId: 'c', name: 'X' }, // no source
    { name: 'X', source }, // no channelId
    { channelId: '', name: 'X', source },
    { channelId: '   ', name: 'X', source },
    { channelId: 42, name: 'X', source },
    { channelId: 'c', name: '', source },
    { channelId: 'c', name: '   ', source },
    { channelId: 'c', name: 42, source },
    { channelId: 'c', name: null, source },
    { channelId: 'c', name: 'X', source: null },
    { channelId: 'c', name: 'X', source: 'youtubeVideo' },
    { channelId: 'c', name: 'X', source: [] },
    { channelId: 'c', name: 'X', source: { type: 'youtubeVideo', videoId: 'short' } },
    { channelId: 'c', name: 'X', source: { type: 'youtubeVideo', videoId: 'abcdefghijkl' } }, // 12 chars
    { channelId: 'c', name: 'X', source: { type: 'youtubeVideo', videoId: 'abcdefghij!1' } },
    { channelId: 'c', name: 'X', source: { type: 'youtubeChannel', channelId: 'UC123' } },
    { channelId: 'c', name: 'X', source: { type: 'youtubeChannel', channelId: 'uc' + 'a'.repeat(22) } },
    { channelId: 'c', name: 'X', source: { type: 'youtubeChannel', handle: 'noat' } },
    { channelId: 'c', name: 'X', source: { type: 'youtubeChannel', handle: '@bad handle' } },
    { channelId: 'c', name: 'X', source: { type: 'youtubeChannel', handle: '/c/' } },
    { channelId: 'c', name: 'X', source: { type: 'youtubeChannel', handle: '/channel/UC123' } },
    { channelId: 'c', name: 'X', source: { type: 'other', channelId: cid(1) } },
    { channelId: 'c', name: 'X', source: { type: 'youtubeChannel' } },
  ];
  for (const value of bad) {
    assert.equal(sanitizeSnapshot(value), null, `should reject ${JSON.stringify(value)}`);
  }
});

test('sanitizeWall: lenient defaults, clamping and pointer validation', () => {
  assert.equal(sanitizeWall(null), null);
  assert.equal(sanitizeWall(undefined), null);
  assert.equal(sanitizeWall('x'), null);
  assert.equal(sanitizeWall([]), null);

  const empty = sanitizeWall({});
  assert.deepEqual(empty, emptyWall());
  assert.notEqual(empty, emptyWall());

  const fallback = sanitizeWall({ layout: 'nope', slots: 'bad', selected: 99 });
  assert.equal(fallback.layout, 'focus-4');
  assert.equal(fallback.slots.length, 16);
  assert.equal(fallback.selected, 3); // clamped to visible-1 of fallback layout
  assert.equal(fallback.expanded, null);
  assert.equal(fallback.unmuted, null);

  assert.equal(sanitizeWall({ layout: 'nope' }, { lenient: false }), null);
  assert.equal(sanitizeWall({ layout: 'focus-4', slots: 'x' }, { lenient: false }), null);
  assert.ok(sanitizeWall({ layout: 'focus-4', slots: [] }, { lenient: false }));

  const s = toSnapshot(channel(1));
  const rawSlots = [s, s, null, s, s, s, s, s, s, s, s, s, s, s, s, s, s, 'junk'];
  const wall = sanitizeWall({
    layout: 'focus-4',
    slots: rawSlots,
    selected: 10,
    expanded: 3,
    unmuted: 2, // empty slot
  });
  assert.equal(wall.slots.length, 16);
  assert.equal(wall.slots[0].channelId, 'ch-1');
  assert.equal(wall.slots[2], null);
  assert.equal(wall.slots[3].channelId, 'ch-1');
  assert.equal(wall.slots[16 - 1].channelId, 'ch-1');
  assert.equal(wall.selected, 3); // clamped to visible-1
  assert.equal(wall.expanded, 3);
  assert.equal(wall.unmuted, null);

  assert.equal(sanitizeWall({ selected: -5 }).selected, 0);
  assert.equal(sanitizeWall({ selected: 1.5 }).selected, 0);
  assert.equal(sanitizeWall({ selected: '2' }).selected, 0);
  assert.equal(sanitizeWall({ selected: 2, layout: 'grid-2' }).selected, 1);
  assert.equal(sanitizeWall({ expanded: 1 }).expanded, null); // empty
  assert.equal(sanitizeWall({ slots: [s], expanded: 0 }).expanded, 0);
  assert.equal(sanitizeWall({ slots: [s], unmuted: 0 }).unmuted, 0);
  assert.equal(sanitizeWall({ slots: [s], layout: 'grid-1', unmuted: 1 }).unmuted, null); // hidden
  assert.equal(sanitizeWall({ slots: [s], layout: 'focus-4', expanded: '0' }).expanded, null);

  // Saved-wall shape (layout + slots only) still produces a usable wall.
  const saved = sanitizeWall({ layout: 'grid-6', slots: [s, s] });
  assert.equal(saved.layout, 'grid-6');
  assert.equal(saved.selected, 0);
  assert.equal(saved.expanded, null);
  assert.equal(saved.unmuted, null);
  assert.equal(saved.slots[0].channelId, 'ch-1');
  assert.equal(saved.slots[2], null);
});

test('newId: prefix, 8 lowercase hex, random', () => {
  const ids = new Set();
  for (let i = 0; i < 20; i++) {
    const id = newId('wall');
    assert.match(id, /^wall-[0-9a-f]{8}$/);
    ids.add(id);
  }
  assert.ok(ids.size > 1);
  assert.match(newId('custom'), /^custom-[0-9a-f]{8}$/);
  assert.match(newId(''), /^-[0-9a-f]{8}$/);
});

// ---------------------------------------------------------------------------
// Reducer: selection, assignment, removal
// ---------------------------------------------------------------------------

test('reduce: unknown action and invalid input return the same state object', () => {
  const state = emptyState();
  assert.equal(reduce(state, { type: 'nope' }), state);
  assert.equal(reduce(state, null), state);
  assert.equal(reduce(state, undefined), state);
  assert.equal(reduce(state, {}), state);
});

test('select: valid visible slots only; no-op keeps state identity', () => {
  let state = buildState('focus-4', [channel(1), channel(2)]);
  state = reduce(state, { type: 'select', slot: 3 });
  assert.equal(state.current.selected, 3);
  assert.equal(reduce(state, { type: 'select', slot: 3 }), state);
  for (const slot of [-1, 4, 16, 1.5, '1', null, undefined]) {
    assert.equal(reduce(state, { type: 'select', slot }), state);
  }
  state = reduce(state, { type: 'setLayout', layout: 'grid-2' });
  assert.equal(reduce(state, { type: 'select', slot: 2 }), state);
  assert.equal(reduce(state, { type: 'select', slot: 1 }).current.selected, 1);
  // Empty tiles are selectable.
  const empty = buildState('focus-4', []);
  assert.equal(reduce(empty, { type: 'select', slot: 2 }).current.selected, 2);
});

test('assign: stores a sanitised snapshot without changing selection', () => {
  let state = buildState('focus-4', []);
  state = reduce(state, { type: 'select', slot: 2 });
  const ch = channel(1, { name: '  News One  ', nameBn: 'নিউজ', source: { type: 'youtubeChannel', channelId: cid(1), x: 1 } });
  state = reduce(state, { type: 'assign', slot: 0, channel: ch });
  assert.equal(state.current.selected, 2);
  assert.deepEqual(state.current.slots[0], {
    channelId: 'ch-1',
    source: { type: 'youtubeChannel', channelId: cid(1) },
    name: 'News One',
    nameBn: 'নিউজ',
  });
  assert.equal(state.current.slots[1], null);
  // Assigning to the same slot replaces the snapshot.
  state = reduce(state, { type: 'assign', slot: 0, channel: channel(2) });
  assert.equal(state.current.slots[0].channelId, 'ch-2');
  // Hidden slots can be assigned too.
  state = reduce(state, { type: 'assign', slot: 15, channel: channel(3) });
  assert.equal(state.current.slots[15].channelId, 'ch-3');
  // Custom/video sources work as well.
  state = reduce(state, { type: 'assign', slot: 3, channel: videoChannel(4) });
  assert.deepEqual(state.current.slots[3].source, { type: 'youtubeVideo', videoId: vid(4) });
});

test('assign: clears unmuted on that slot, keeps expanded, rejects invalid', () => {
  let state = buildState('focus-4', [channel(1), channel(2), channel(3)]);
  state = reduce(state, { type: 'toggleMute', slot: 1 });
  state = reduce(state, { type: 'toggleExpand', slot: 1 });
  assert.equal(state.current.unmuted, 1);
  assert.equal(state.current.expanded, 1);

  // Reassigning the unmuted slot clears unmuted but leaves expansion.
  const reassigned = reduce(state, { type: 'assign', slot: 1, channel: channel(9) });
  assert.equal(reassigned.current.unmuted, null);
  assert.equal(reassigned.current.expanded, 1);
  assert.equal(reassigned.current.slots[1].channelId, 'ch-9');

  // Assigning another slot leaves unmuted alone.
  const other = reduce(state, { type: 'assign', slot: 2, channel: channel(8) });
  assert.equal(other.current.unmuted, 1);

  // Assigning the same snapshot without unmuted is a no-op (same state object).
  let plain = buildState('focus-4', [channel(1)]);
  assert.equal(reduce(plain, { type: 'assign', slot: 0, channel: channel(1) }), plain);
  // Same channel but unmuted on that slot still clears unmuted.
  plain = reduce(plain, { type: 'toggleMute', slot: 0 });
  assert.equal(reduce(plain, { type: 'assign', slot: 0, channel: channel(1) }).current.unmuted, null);

  // Invalid assigns.
  for (const action of [
    { type: 'assign', slot: 0, channel: null },
    { type: 'assign', slot: 0, channel: {} },
    { type: 'assign', slot: 0, channel: { id: 'x', name: 'X', source: { type: 'youtubeVideo', videoId: 'bad' } } },
    { type: 'assign', slot: 0, channel: { id: 'x', name: '   ', source: { type: 'youtubeVideo', videoId: vid(1) } } },
    { type: 'assign', slot: 0, channel: { name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } } },
    { type: 'assign', slot: -1, channel: channel(1) },
    { type: 'assign', slot: 16, channel: channel(1) },
    { type: 'assign', slot: 1.2, channel: channel(1) },
  ]) {
    assert.equal(reduce(state, action), state);
  }
});

test('remove: clears snapshot and unmuted/expanded pointers', () => {
  let state = buildState('focus-4', [channel(1), channel(2), channel(3)]);
  state = reduce(state, { type: 'toggleMute', slot: 1 });
  state = reduce(state, { type: 'toggleExpand', slot: 1 });
  const removed = reduce(state, { type: 'remove', slot: 1 });
  assert.equal(removed.current.slots[1], null);
  assert.equal(removed.current.unmuted, null);
  assert.equal(removed.current.expanded, null);
  assert.equal(removed.current.slots[0].channelId, 'ch-1');
  assert.equal(removed.current.slots[2].channelId, 'ch-3');

  // Removing an empty slot without pointers is a no-op.
  assert.equal(reduce(removed, { type: 'remove', slot: 1 }), removed);
  for (const slot of [-1, 16, '1', 1.5]) {
    assert.equal(reduce(state, { type: 'remove', slot }), state);
  }
  // Removing a different slot keeps pointers.
  const other = reduce(state, { type: 'remove', slot: 2 });
  assert.equal(other.current.unmuted, 1);
  assert.equal(other.current.expanded, 1);
});

// ---------------------------------------------------------------------------
// Reducer: swap and make focus
// ---------------------------------------------------------------------------

test('swap: exchanges snapshots and carries selected/unmuted/expanded with channels', () => {
  let state = buildState('focus-4', [channel(1), channel(2), channel(3), channel(4)]);
  state = reduce(state, { type: 'select', slot: 1 });
  state = reduce(state, { type: 'toggleMute', slot: 2 });
  state = reduce(state, { type: 'toggleExpand', slot: 3 });

  const swapped = reduce(state, { type: 'swap', a: 1, b: 2 });
  assert.equal(swapped.current.slots[1].channelId, 'ch-3');
  assert.equal(swapped.current.slots[2].channelId, 'ch-2');
  assert.equal(swapped.current.selected, 2); // carried with ch-2
  assert.equal(swapped.current.unmuted, 1); // carried with ch-3
  assert.equal(swapped.current.expanded, 3); // untouched

  // Expanded slot swapped.
  const swapped2 = reduce(swapped, { type: 'swap', a: 3, b: 0 });
  assert.equal(swapped2.current.slots[0].channelId, 'ch-4');
  assert.equal(swapped2.current.slots[3].channelId, 'ch-1');
  assert.equal(swapped2.current.expanded, 0);
  // Pointers that were inside the pair move; others stay.
  assert.equal(swapped2.current.selected, 2);
  assert.equal(swapped2.current.unmuted, 1);
});

test('swap: moving into an empty slot, both pointers follow assigned channels', () => {
  let state = buildState('focus-4', [channel(1), channel(2)]);
  // slots: 0 ch-1, 1 ch-2, 2 empty, 3 empty
  state = reduce(state, { type: 'select', slot: 0 });
  state = reduce(state, { type: 'toggleMute', slot: 0 });
  state = reduce(state, { type: 'toggleExpand', slot: 0 });
  // Drag slot 0 (channel + selection + audio + expansion) onto empty slot 2.
  const moved = reduce(state, { type: 'swap', a: 0, b: 2 });
  assert.equal(moved.current.slots[0], null);
  assert.equal(moved.current.slots[2].channelId, 'ch-1');
  assert.equal(moved.current.selected, 2);
  assert.equal(moved.current.unmuted, 2);
  assert.equal(moved.current.expanded, 2);

  // Swapping the empty slot 2 with an assigned slot keeps pointers on the channel.
  const movedBack = reduce(moved, { type: 'swap', a: 2, b: 1 });
  assert.equal(movedBack.current.slots[1].channelId, 'ch-1');
  assert.equal(movedBack.current.slots[2].channelId, 'ch-2');
  assert.equal(movedBack.current.unmuted, 1);
  assert.equal(movedBack.current.expanded, 1);
  assert.equal(movedBack.current.selected, 1);

  // Swapping an assigned unmuted slot into an empty slot carries audio to the new position.
  let s2 = buildState('focus-4', [channel(1)]);
  s2 = reduce(s2, { type: 'toggleMute', slot: 0 });
  const movedEmpty = reduce(s2, { type: 'swap', a: 0, b: 3 });
  assert.equal(movedEmpty.current.unmuted, 3);
  assert.equal(movedEmpty.current.slots[3].channelId, 'ch-1');
});

test('swap: clears pointers that become hidden or empty; no-ops return same state', () => {
  let state = buildState('focus-4', [channel(1), channel(2)]);
  state = reduce(state, { type: 'toggleMute', slot: 0 });
  state = reduce(state, { type: 'toggleExpand', slot: 0 });
  // Slot 8 is hidden in focus-4: the channel moves there and audio/expansion drop.
  const hidden = reduce(state, { type: 'swap', a: 0, b: 8 });
  assert.equal(hidden.current.slots[8].channelId, 'ch-1');
  assert.equal(hidden.current.unmuted, null);
  assert.equal(hidden.current.expanded, null);

  // Both empty slots: no-op.
  let emptySlots = buildState('focus-4', [channel(1)]);
  assert.equal(reduce(emptySlots, { type: 'swap', a: 1, b: 2 }), emptySlots);
  // Same slot or invalid index: no-op.
  const assigned = buildState('focus-4', [channel(1), channel(2)]);
  assert.equal(reduce(assigned, { type: 'swap', a: 0, b: 0 }), assigned);
  for (const [a, b] of [[-1, 0], [0, 16], [0, 1.5], ['0', 1], [null, 1]]) {
    assert.equal(reduce(assigned, { type: 'swap', a, b }), assigned);
  }
});

test('makeFocus: focus layouts swap with slot 0 and carry pointers', () => {
  let state = buildState('focus-4', [channel(1), channel(2), channel(3), channel(4)]);
  state = reduce(state, { type: 'select', slot: 0 });
  state = reduce(state, { type: 'toggleMute', slot: 2 });
  state = reduce(state, { type: 'toggleExpand', slot: 2 });

  const promoted = reduce(state, { type: 'makeFocus', slot: 2 });
  assert.equal(promoted.current.layout, 'focus-4');
  assert.equal(promoted.current.slots[0].channelId, 'ch-3');
  assert.equal(promoted.current.slots[2].channelId, 'ch-1');
  assert.equal(promoted.current.selected, 2);
  assert.equal(promoted.current.unmuted, 0);
  assert.equal(promoted.current.expanded, 0);
  assert.equal(promoted.current.slots[1].channelId, 'ch-2');

  // Slot 0 is already focus: no-op.
  assert.equal(reduce(promoted, { type: 'makeFocus', slot: 0 }), promoted);
  // Empty slot: no-op.
  let sparse = buildState('focus-4', [channel(1), null, channel(3)]);
  assert.equal(reduce(sparse, { type: 'makeFocus', slot: 1 }), sparse);
  // Hidden / invalid slots: no-op.
  assert.equal(reduce(state, { type: 'makeFocus', slot: 4 }), state);
  assert.equal(reduce(state, { type: 'makeFocus', slot: -1 }), state);
  assert.equal(reduce(state, { type: 'makeFocus', slot: '2' }), state);
});

test('makeFocus: grid-4/6/9 switch to matching focus layout and swap slot 0', () => {
  for (const [gridId, focusId, count] of [
    ['grid-4', 'focus-4', 4],
    ['grid-6', 'focus-6', 6],
    ['grid-9', 'focus-9', 9],
  ]) {
    const channels = Array.from({ length: count }, (_, i) => channel(i + 1));
    let state = buildState(gridId, channels);
    state = reduce(state, { type: 'select', slot: 2 });
    state = reduce(state, { type: 'toggleMute', slot: 2 });
    state = reduce(state, { type: 'toggleExpand', slot: 2 });
    const promoted = reduce(state, { type: 'makeFocus', slot: 2 });
    assert.equal(promoted.current.layout, focusId);
    assert.equal(promoted.current.slots.length, 16);
    assert.equal(promoted.current.slots[0].channelId, 'ch-3');
    assert.equal(promoted.current.slots[2].channelId, 'ch-1');
    assert.equal(promoted.current.slots[1].channelId, 'ch-2');
    // Selection/audio/expansion follow the swapped channels: slot 2's channel moved to slot 0.
    assert.equal(promoted.current.selected, 0);
    assert.equal(promoted.current.unmuted, 0);
    assert.equal(promoted.current.expanded, 0);
    // Hidden slots beyond the visible count are retained.
    if (count < 16) {
      let withHidden = reduce(state, { type: 'assign', slot: 15, channel: channel(99) });
      withHidden = reduce(withHidden, { type: 'makeFocus', slot: 3 });
      assert.equal(withHidden.current.slots[15].channelId, 'ch-99');
    }
  }
});

test('makeFocus: grid slot 0 switches layout without swapping; unsupported layouts no-op', () => {
  let state = buildState('grid-4', [channel(1), channel(2)]);
  const switched = reduce(state, { type: 'makeFocus', slot: 0 });
  assert.equal(switched.current.layout, 'focus-4');
  assert.equal(switched.current.slots[0].channelId, 'ch-1');
  assert.equal(switched.current.selected, 0);

  for (const layout of ['grid-1', 'grid-2', 'grid-12', 'grid-16']) {
    const s = buildState(layout, [channel(1), channel(2)]);
    assert.equal(reduce(s, { type: 'makeFocus', slot: 0 }), s);
    assert.equal(reduce(s, { type: 'makeFocus', slot: 1 }), s);
  }
  // Grid slot 0 empty: no-op.
  const empty0 = buildState('grid-4', [null, channel(2)]);
  assert.equal(reduce(empty0, { type: 'makeFocus', slot: 0 }), empty0);
  // Grid 6 slot 0 is assigned and switches layout.
  const g6 = buildState('grid-6', [channel(1), channel(2)]);
  assert.equal(reduce(g6, { type: 'makeFocus', slot: 0 }).current.layout, 'focus-6');
});

test('makeFocus: focus layouts 6 and 9 promote into slot 0', () => {
  let f6 = buildState('focus-6', [channel(1), channel(2), channel(3)]);
  assert.equal(reduce(f6, { type: 'makeFocus', slot: 5 }), f6); // slot 5 empty -> no-op
  f6 = buildState('focus-6', Array.from({ length: 6 }, (_, i) => channel(i + 1)));
  f6 = reduce(f6, { type: 'makeFocus', slot: 5 });
  assert.equal(f6.current.layout, 'focus-6');
  assert.equal(f6.current.slots[0].channelId, 'ch-6');
  assert.equal(f6.current.slots[5].channelId, 'ch-1');

  let f9 = buildState('focus-9', Array.from({ length: 9 }, (_, i) => channel(i + 1)));
  f9 = reduce(f9, { type: 'makeFocus', slot: 8 });
  assert.equal(f9.current.slots[0].channelId, 'ch-9');
  assert.equal(f9.current.slots[8].channelId, 'ch-1');
  assert.equal(f9.current.slots[7].channelId, 'ch-8');
});

test('setLayout: keeps all 16 assignments and clamps/clears pointers', () => {
  let state = buildState('grid-16', Array.from({ length: 16 }, (_, i) => channel(i + 1)));
  state = reduce(state, { type: 'select', slot: 12 });
  state = reduce(state, { type: 'toggleMute', slot: 12 });
  state = reduce(state, { type: 'toggleExpand', slot: 15 });

  const small = reduce(state, { type: 'setLayout', layout: 'focus-4' });
  assert.equal(small.current.layout, 'focus-4');
  assert.equal(small.current.slots.length, 16);
  for (let i = 0; i < 16; i++) assert.equal(small.current.slots[i].channelId, `ch-${i + 1}`);
  assert.equal(small.current.selected, 3);
  assert.equal(small.current.unmuted, null); // 12 hidden
  assert.equal(small.current.expanded, null); // 15 hidden

  // Valid pointers in the new layout are kept, including hidden-slot assignments.
  let s2 = buildState('grid-16', [channel(1), channel(2), channel(3), channel(4)]);
  s2 = reduce(s2, { type: 'toggleMute', slot: 1 });
  s2 = reduce(s2, { type: 'toggleExpand', slot: 3 });
  const toFocus = reduce(s2, { type: 'setLayout', layout: 'focus-4' });
  assert.equal(toFocus.current.unmuted, 1);
  assert.equal(toFocus.current.expanded, 3);

  // Pointer on a slot that is empty in the new layout is cleared.
  let sparse = buildState('grid-16', [channel(1), null, channel(3), channel(4)]);
  sparse = reduce(sparse, { type: 'toggleMute', slot: 1 }); // empty -> no-op
  sparse = reduce(sparse, { type: 'toggleExpand', slot: 1 }); // empty -> no-op
  sparse = reduce(sparse, { type: 'assign', slot: 0, channel: channel(1) });
  const toGrid2 = reduce(sparse, { type: 'setLayout', layout: 'grid-2' });
  assert.equal(toGrid2.current.selected, 0);

  // Switching to the same or unknown layout is a no-op.
  assert.equal(reduce(s2, { type: 'setLayout', layout: 'grid-16' }), s2);
  assert.equal(reduce(s2, { type: 'setLayout', layout: 'nope' }), s2);
  assert.equal(reduce(s2, { type: 'setLayout', layout: null }), s2);

  // Expanded pointing at an assigned hidden slot in the new layout clears when out of range.
  let e = buildState('focus-4', [channel(1), channel(2)]);
  e = reduce(e, { type: 'toggleExpand', slot: 1 });
  const g1 = reduce(e, { type: 'setLayout', layout: 'grid-1' });
  assert.equal(g1.current.expanded, null);
  assert.equal(g1.current.slots[1].channelId, 'ch-2');
});

// ---------------------------------------------------------------------------
// Reducer: expand, mute, settings, favourites
// ---------------------------------------------------------------------------

test('toggleExpand / toggleMute: valid visible assigned slots only', () => {
  let state = buildState('focus-4', [channel(1), channel(2)]);
  state = reduce(state, { type: 'toggleExpand', slot: 1 });
  assert.equal(state.current.expanded, 1);
  state = reduce(state, { type: 'toggleExpand', slot: 1 });
  assert.equal(state.current.expanded, null);

  let m = buildState('focus-4', [channel(1), channel(2)]);
  m = reduce(m, { type: 'toggleMute', slot: 0 });
  assert.equal(m.current.unmuted, 0);
  // Listen is exclusive.
  m = reduce(m, { type: 'toggleMute', slot: 1 });
  assert.equal(m.current.unmuted, 1);
  m = reduce(m, { type: 'toggleMute', slot: 1 });
  assert.equal(m.current.unmuted, null);

  for (const slot of [2, 5, -1, 1.5, '1', null]) {
    assert.equal(reduce(state, { type: 'toggleExpand', slot }), state);
    assert.equal(reduce(state, { type: 'toggleMute', slot }), state);
  }
});

test('setVolume bounds and integers', () => {
  let state = emptyState();
  state = reduce(state, { type: 'setVolume', volume: 0 });
  assert.equal(state.volume, 0);
  state = reduce(state, { type: 'setVolume', volume: 37 });
  assert.equal(state.volume, 37);
  assert.equal(reduce(state, { type: 'setVolume', volume: 37 }), state);
  state = reduce(state, { type: 'setVolume', volume: 100 });
  assert.equal(state.volume, 100);
  for (const volume of [-1, 101, 50.5, NaN, Infinity, '50', null, undefined]) {
    assert.equal(reduce(state, { type: 'setVolume', volume }), state);
  }
});

test('toggleAutoUpdate and toggleCollapsed', () => {
  let state = emptyState();
  const off = reduce(state, { type: 'toggleAutoUpdate' });
  assert.equal(off.autoUpdate, false);
  assert.equal(reduce(off, { type: 'toggleAutoUpdate' }).autoUpdate, true);

  const collapsed = reduce(state, { type: 'toggleCollapsed' });
  assert.equal(collapsed.ui.collapsed, true);
  assert.equal(reduce(collapsed, { type: 'toggleCollapsed' }).ui.collapsed, false);
  assert.notEqual(collapsed.ui, state.ui);
  assert.equal(state.ui.collapsed, false);
});

test('setHomeCountry: uppercases valid ISO2, rejects invalid, allows null', () => {
  let state = emptyState();
  state = reduce(state, { type: 'setHomeCountry', country: 'bd' });
  assert.equal(state.homeCountry, 'BD');
  assert.equal(reduce(state, { type: 'setHomeCountry', country: 'BD' }), state);
  assert.equal(reduce(state, { type: 'setHomeCountry', country: 'gb' }).homeCountry, 'GB');
  for (const country of ['USA', '', '  ', 'B', 'B1', '12', 42, undefined, {}, ['BD']]) {
    assert.equal(reduce(state, { type: 'setHomeCountry', country }), state);
  }
  const cleared = reduce(state, { type: 'setHomeCountry', country: null });
  assert.equal(cleared.homeCountry, null);
  assert.equal(reduce(cleared, { type: 'setHomeCountry', country: null }), cleared);
});

test('toggleFavorite: add/remove, uniqueness, limits', () => {
  let state = emptyState();
  state = reduce(state, { type: 'toggleFavorite', id: 'somoy-tv' });
  assert.deepEqual(state.favorites, ['somoy-tv']);
  state = reduce(state, { type: 'toggleFavorite', id: 'prothom-alo' });
  assert.deepEqual(state.favorites, ['somoy-tv', 'prothom-alo']);
  state = reduce(state, { type: 'toggleFavorite', id: 'somoy-tv' });
  assert.deepEqual(state.favorites, ['prothom-alo']);

  for (const id of ['', '   ', null, 42, {}]) {
    assert.equal(reduce(state, { type: 'toggleFavorite', id }), state);
  }

  const full = { ...emptyState(), favorites: Array.from({ length: 200 }, (_, i) => `id-${i}`) };
  assert.equal(reduce(full, { type: 'toggleFavorite', id: 'one-more' }), full);
  const removed = reduce(full, { type: 'toggleFavorite', id: 'id-0' });
  assert.equal(removed.favorites.length, 199);
  assert.equal(removed.favorites.includes('id-0'), false);
});

// ---------------------------------------------------------------------------
// Reducer: custom links and delete purge
// ---------------------------------------------------------------------------

test('addCustom: validates, trims and cleans records; enforces limits', () => {
  let state = emptyState();
  const record = {
    id: 'custom-abcd1234',
    name: '  My Channel  ',
    source: { type: 'youtubeChannel', handle: '@mychannel', extra: true },
    extra: 'drop',
  };
  state = reduce(state, { type: 'addCustom', record });
  assert.equal(state.custom.length, 1);
  assert.deepEqual(state.custom[0], {
    id: 'custom-abcd1234',
    name: 'My Channel',
    source: { type: 'youtubeChannel', handle: '@mychannel' },
  });
  assert.equal('extra' in state.custom[0], false);

  // Duplicate id rejected.
  assert.equal(reduce(state, { type: 'addCustom', record: { ...record, name: 'Other' } }), state);
  // Custom video source accepted.
  const withVideo = reduce(state, {
    type: 'addCustom',
    record: { id: 'custom-vid1', name: 'Fixed', source: { type: 'youtubeVideo', videoId: vid(1) } },
  });
  assert.equal(withVideo.custom.length, 2);

  const invalidRecords = [
    null, 'x', [],
    { id: 'not-custom', name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-', name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-a b', name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-12345678', name: '', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-12345678', name: '   ', source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-12345678', name: 'x'.repeat(61), source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-12345678', name: 42, source: { type: 'youtubeVideo', videoId: vid(1) } },
    { id: 'custom-12345678', name: 'X', source: null },
    { id: 'custom-12345678', name: 'X', source: { type: 'youtubeVideo', videoId: 'bad' } },
    { id: 42, name: 'X', source: { type: 'youtubeVideo', videoId: vid(1) } },
  ];
  for (const bad of invalidRecords) {
    assert.equal(reduce(state, { type: 'addCustom', record: bad }), state);
  }

  // 60-char name is allowed.
  const maxName = reduce(withVideo, {
    type: 'addCustom',
    record: { id: 'custom-60', name: 'n'.repeat(60), source: { type: 'youtubeChannel', channelId: cid(1) } },
  });
  assert.equal(maxName.custom.length, 3);

  // Limit 100.
  const base = { ...emptyState(), custom: Array.from({ length: 99 }, (_, i) => ({
    id: `custom-${i}`, name: `C${i}`, source: { type: 'youtubeVideo', videoId: vid(1) },
  })) };
  const at100 = reduce(base, {
    type: 'addCustom',
    record: { id: 'custom-100', name: 'C100', source: { type: 'youtubeVideo', videoId: vid(1) } },
  });
  assert.equal(at100.custom.length, 100);
  assert.equal(reduce(at100, {
    type: 'addCustom',
    record: { id: 'custom-101', name: 'C101', source: { type: 'youtubeVideo', videoId: vid(1) } },
  }), at100);
});

test('deleteCustom: removes record and purges current and saved walls', () => {
  const record = (n) => ({ id: `custom-${n}`, name: `Custom ${n}`, source: { type: 'youtubeVideo', videoId: vid(n) } });
  let state = buildState('focus-4', [
    channel(1),
    record(1), // custom-1
    channel(2),
    record(2), // custom-2
  ]);
  state = reduce(state, { type: 'toggleMute', slot: 1 });
  state = reduce(state, { type: 'toggleExpand', slot: 1 });
  state = reduce(state, { type: 'saveWall', name: 'Saved A', id: 'wall-a', now: 100 });
  state = reduce(state, { type: 'saveWall', name: 'Saved B', id: 'wall-b', now: 200 });
  state = reduce(state, { type: 'addCustom', record: record(1) });
  state = reduce(state, { type: 'addCustom', record: record(2) });

  const before = structuredClone(state);
  const after = reduce(state, { type: 'deleteCustom', id: 'custom-1' });
  assert.deepEqual(after.custom.map((c) => c.id), ['custom-2']);
  assert.equal(after.current.slots[0].channelId, 'ch-1');
  assert.equal(after.current.slots[1], null);
  assert.equal(after.current.slots[2].channelId, 'ch-2');
  assert.equal(after.current.slots[3].channelId, 'custom-2');
  assert.equal(after.current.unmuted, null);
  assert.equal(after.current.expanded, null);

  const wallA = after.walls.find((w) => w.id === 'wall-a');
  const wallB = after.walls.find((w) => w.id === 'wall-b');
  assert.equal(wallA.name, 'Saved A');
  assert.equal(wallA.savedAt, 100);
  assert.equal(wallA.wall.layout, 'focus-4');
  assert.equal(wallA.wall.slots[0].channelId, 'ch-1');
  assert.equal(wallA.wall.slots[1], null);
  assert.equal(wallA.wall.slots[3].channelId, 'custom-2');
  assert.equal(wallB.wall.slots[1], null);
  // Input state was not mutated.
  assert.deepEqual(state, before);

  // Deleting something that is not present anywhere is a no-op.
  assert.equal(reduce(after, { type: 'deleteCustom', id: 'custom-zzz' }), after);
  for (const id of ['', null, 42]) {
    assert.equal(reduce(after, { type: 'deleteCustom', id }), after);
  }

  // A shared/custom id that only exists in snapshots is still purged.
  const onlySnapshots = {
    ...emptyState(),
    current: { ...emptyWall(), slots: [toSnapshot({ id: 'custom-ghost', name: 'Ghost', source: { type: 'youtubeVideo', videoId: vid(1) } }), ...Array(15).fill(null)] },
  };
  const purged = reduce(onlySnapshots, { type: 'deleteCustom', id: 'custom-ghost' });
  assert.equal(purged.current.slots[0], null);
});

// ---------------------------------------------------------------------------
// Reducer: hydrate
// ---------------------------------------------------------------------------

test('hydrate: refreshes known snapshots in current and saved walls, keeps unknown ones', () => {
  let state = buildState('focus-4', [channel(1)]);
  state = reduce(state, {
    type: 'assign', slot: 2,
    channel: { id: 'custom-abc', name: 'Old custom', source: { type: 'youtubeVideo', videoId: vid(1) } },
  });
  state = reduce(state, {
    type: 'assign', slot: 3,
    channel: { id: 'unknown-shared', name: 'Shared', source: { type: 'youtubeChannel', handle: '@shared' } },
  });
  state = reduce(state, { type: 'addCustom', record: { id: 'custom-abc', name: 'Old custom', source: { type: 'youtubeVideo', videoId: vid(1) } } });
  state = reduce(state, { type: 'saveWall', name: 'Hydrated wall', id: 'wall-h', now: 10 });
  state = reduce(state, { type: 'toggleMute', slot: 0 });
  state = reduce(state, { type: 'toggleExpand', slot: 2 });

  const catalog = [
    { id: 'ch-1', name: 'Channel One Updated', nameBn: 'আপডেট', source: { type: 'youtubeChannel', channelId: cid(1) } },
    { id: 'bad-entry', name: '', source: { type: 'nope' } },
    null,
  ];
  const custom = [
    { id: 'custom-abc', name: 'New custom', source: { type: 'youtubeChannel', handle: '@newchannel' } },
  ];
  const hydrated = reduce(state, { type: 'hydrate', catalog, custom });

  assert.equal(hydrated.current.slots[0].name, 'Channel One Updated');
  assert.equal(hydrated.current.slots[0].nameBn, 'আপডেট');
  assert.equal(hydrated.current.slots[2].name, 'New custom');
  assert.deepEqual(hydrated.current.slots[2].source, { type: 'youtubeChannel', handle: '@newchannel' });
  assert.equal(hydrated.current.slots[3].channelId, 'unknown-shared');
  assert.equal(hydrated.current.slots[3].name, 'Shared');
  assert.equal(hydrated.current.selected, 0);
  assert.equal(hydrated.current.unmuted, 0);
  assert.equal(hydrated.current.expanded, 2);

  const saved = hydrated.walls[0].wall;
  assert.equal(saved.layout, 'focus-4');
  assert.equal(saved.slots[0].name, 'Channel One Updated');
  assert.equal(saved.slots[2].name, 'New custom');
  assert.equal(saved.slots[3].channelId, 'unknown-shared');
  assert.equal('selected' in saved, false);
  // Deep copies: current and saved wall snapshots are distinct objects.
  assert.notEqual(hydrated.current.slots[0], saved.slots[0]);
  assert.notEqual(hydrated.current.slots[2], saved.slots[2]);
  // The custom list itself is not rewritten by hydrate.
  assert.equal(hydrated.custom[0].name, 'Old custom');

  // Hydrating again with the same data is a no-op (same state object).
  assert.equal(reduce(hydrated, { type: 'hydrate', catalog, custom }), hydrated);
});

test('hydrate: keeps custom snapshots missing from custom list, clears empty pointers, ignores bad data', () => {
  let state = buildState('focus-4', [channel(1)]);
  state = reduce(state, {
    type: 'assign', slot: 1,
    channel: { id: 'custom-gone', name: 'Gone from list', source: { type: 'youtubeVideo', videoId: vid(2) } },
  });
  assert.equal(reduce(state, { type: 'hydrate', catalog: [], custom: [] }), state);
  const withUnknown = reduce(state, { type: 'hydrate', catalog: [channel(1)], custom: [] });
  assert.equal(withUnknown.current.slots[1].channelId, 'custom-gone');
  assert.equal(withUnknown.current.slots[1].name, 'Gone from list');

  // Refreshing a snapshot with a removed nameBn sets it to null.
  const noBn = reduce(state, {
    type: 'hydrate',
    catalog: [{ id: 'ch-1', name: 'Channel 1', source: { type: 'youtubeChannel', channelId: cid(1) } }],
    custom: [],
  });
  assert.equal(noBn.current.slots[0].nameBn, null);

  // A catalogue entry with a changed source replaces the stored source.
  const moved = reduce(state, {
    type: 'hydrate',
    catalog: [{ id: 'ch-1', name: 'Channel 1', source: { type: 'youtubeChannel', handle: '@moved' } }],
    custom: [],
  });
  assert.deepEqual(moved.current.slots[0].source, { type: 'youtubeChannel', handle: '@moved' });

  // Pointers pointing at empty slots are cleared even without snapshot changes.
  const broken = {
    ...emptyState(),
    current: { ...emptyWall(), slots: [toSnapshot(channel(1)), ...Array(15).fill(null)], unmuted: 1, expanded: 1 },
  };
  const fixed = reduce(broken, { type: 'hydrate', catalog: [], custom: [] });
  assert.notEqual(fixed, broken);
  assert.equal(fixed.current.unmuted, null);
  assert.equal(fixed.current.expanded, null);

  // Non-array arguments are tolerated.
  const tolerated = reduce(state, { type: 'hydrate', catalog: 'bad', custom: null });
  assert.equal(tolerated.current.slots[0].channelId, 'ch-1');
});

// ---------------------------------------------------------------------------
// Reducer: My Walls
// ---------------------------------------------------------------------------

test('saveWall: stores layout+slots only, trims name, supports supplied id/now', () => {
  let state = buildState('focus-4', [channel(1), channel(2)]);
  state = reduce(state, { type: 'select', slot: 2 });
  state = reduce(state, { type: 'toggleMute', slot: 0 });
  state = reduce(state, { type: 'toggleExpand', slot: 1 });

  const saved = reduce(state, { type: 'saveWall', name: '  Morning Shift  ', id: 'wall-test1', now: 1000 });
  assert.equal(saved.walls.length, 1);
  const entry = saved.walls[0];
  assert.equal(entry.id, 'wall-test1');
  assert.equal(entry.name, 'Morning Shift');
  assert.equal(entry.savedAt, 1000);
  assert.deepEqual(Object.keys(entry.wall).sort(), ['layout', 'slots']);
  assert.equal(entry.wall.layout, 'focus-4');
  assert.equal(entry.wall.slots.length, 16);
  assert.equal(entry.wall.slots[0].channelId, 'ch-1');
  assert.equal(entry.wall.slots[1].channelId, 'ch-2');
  for (let i = 2; i < 16; i++) assert.equal(entry.wall.slots[i], null);
  assert.equal('selected' in entry.wall, false);
  assert.equal('expanded' in entry.wall, false);
  assert.equal('unmuted' in entry.wall, false);
  // Snapshot in the saved wall is a deep copy.
  assert.notEqual(entry.wall.slots[0], state.current.slots[0]);
  assert.notEqual(entry.wall.slots[0].source, state.current.slots[0].source);

  // Defaults for id and now.
  const auto = reduce(state, { type: 'saveWall', name: 'Auto' });
  assert.match(auto.walls[0].id, /^wall-[0-9a-f]{8}$/);
  assert.equal(typeof auto.walls[0].savedAt, 'number');
  assert.ok(auto.walls[0].savedAt > 0);
});

test('saveWall: overwrites case-insensitively in place, rejects invalid names', () => {
  let state = buildState('focus-4', [channel(1)]);
  state = reduce(state, { type: 'saveWall', name: 'Shift A', id: 'wall-a', now: 100 });
  state = reduce(state, { type: 'saveWall', name: 'Shift B', id: 'wall-b', now: 200 });
  state = reduce(state, { type: 'setLayout', layout: 'grid-6' });
  state = reduce(state, { type: 'assign', slot: 4, channel: channel(2) });

  const overwritten = reduce(state, { type: 'saveWall', name: '  shift a  ', id: 'wall-ignored', now: 300 });
  assert.equal(overwritten.walls.length, 2);
  assert.equal(overwritten.walls[0].id, 'wall-a');
  assert.equal(overwritten.walls[0].name, 'shift a');
  assert.equal(overwritten.walls[0].savedAt, 300);
  assert.equal(overwritten.walls[0].wall.layout, 'grid-6');
  assert.equal(overwritten.walls[0].wall.slots[4].channelId, 'ch-2');
  assert.equal(overwritten.walls[1].id, 'wall-b');
  assert.equal(overwritten.walls[1].name, 'Shift B');
  assert.equal(overwritten.walls[1].savedAt, 200);

  for (const name of ['', '   ', 'x'.repeat(61), 42, null, undefined]) {
    assert.equal(reduce(state, { type: 'saveWall', name }), state);
  }
  // 60-character names are accepted.
  const max = reduce(state, { type: 'saveWall', name: 'n'.repeat(60) });
  assert.equal(max.walls.length, 3);
  assert.equal(max.walls[2].name.length, 60);
});

test('saveWall: limit of 30, overwriting still allowed at limit', () => {
  let state = buildState('focus-4', [channel(1)]);
  for (let i = 0; i < 30; i++) {
    state = reduce(state, { type: 'saveWall', name: `Wall ${i}`, id: `wall-${i}`, now: i });
  }
  assert.equal(state.walls.length, 30);

  const refused = reduce(state, { type: 'saveWall', name: 'Wall 30', id: 'wall-30', now: 999 });
  assert.equal(refused, state);

  const overwritten = reduce(state, { type: 'saveWall', name: 'wall 5', id: 'new-id', now: 999 });
  assert.equal(overwritten.walls.length, 30);
  assert.equal(overwritten.walls[5].id, 'wall-5');
  assert.equal(overwritten.walls[5].name, 'wall 5');
  assert.equal(overwritten.walls[5].savedAt, 999);
});

test('deleteWall: removes by id; unknown id no-op', () => {
  let state = buildState('focus-4', [channel(1)]);
  state = reduce(state, { type: 'saveWall', name: 'A', id: 'wall-a', now: 1 });
  state = reduce(state, { type: 'saveWall', name: 'B', id: 'wall-b', now: 2 });
  const deleted = reduce(state, { type: 'deleteWall', id: 'wall-a' });
  assert.deepEqual(deleted.walls.map((w) => w.id), ['wall-b']);
  assert.equal(reduce(deleted, { type: 'deleteWall', id: 'wall-a' }), deleted);
  assert.equal(reduce(deleted, { type: 'deleteWall', id: '' }), deleted);
  assert.equal(reduce(deleted, { type: 'deleteWall', id: null }), deleted);
});

test('openWall: replaces current wall with a fresh copy and resets selection/audio/expansion', () => {
  let state = buildState('grid-6', [channel(1), channel(2), channel(3)]);
  state = reduce(state, { type: 'saveWall', name: 'Grid Six', id: 'wall-g6', now: 500 });
  // Change the live wall afterwards.
  state = reduce(state, { type: 'setLayout', layout: 'focus-4' });
  state = reduce(state, { type: 'remove', slot: 0 });
  state = reduce(state, { type: 'toggleMute', slot: 1 });
  state = reduce(state, { type: 'toggleExpand', slot: 1 });
  state = reduce(state, { type: 'select', slot: 2 });

  const opened = reduce(state, { type: 'openWall', id: 'wall-g6' });
  assert.equal(opened.current.layout, 'grid-6');
  assert.equal(opened.current.slots.length, 16);
  assert.equal(opened.current.slots[0].channelId, 'ch-1');
  assert.equal(opened.current.slots[2].channelId, 'ch-3');
  assert.equal(opened.current.slots[3], null);
  assert.equal(opened.current.selected, 0);
  assert.equal(opened.current.expanded, null);
  assert.equal(opened.current.unmuted, null);
  assert.notEqual(opened.current.slots[0], opened.walls[0].wall.slots[0]);
  assert.notEqual(opened.current.slots, opened.walls[0].wall.slots);
  assert.equal(opened.walls[0].wall.slots[0].channelId, 'ch-1');

  // Current edits do not leak into the saved wall.
  const edited = reduce(opened, { type: 'remove', slot: 0 });
  assert.equal(edited.current.slots[0], null);
  assert.equal(edited.walls[0].wall.slots[0].channelId, 'ch-1');
  assert.equal(reduce(edited, { type: 'openWall', id: 'wall-g6' }).current.slots[0].channelId, 'ch-1');

  assert.equal(reduce(state, { type: 'openWall', id: 'missing' }), state);
  assert.equal(reduce(state, { type: 'openWall', id: null }), state);
});

test('replaceWall: sanitises leniently and always resets selection/audio/expansion', () => {
  let state = buildState('grid-16', [channel(1)]);
  state = reduce(state, { type: 'toggleMute', slot: 0 });
  const snap = toSnapshot(channel(2));
  const wall = {
    layout: 'grid-6',
    slots: [snap, { channelId: 'x', name: 'X', source: { type: 'youtubeChannel', handle: '@x', junk: 1 } }],
    selected: 4,
    expanded: 0,
    unmuted: 0,
    extra: 'ignored',
  };
  wall.slots[10] = toSnapshot(channel(3));
  const replaced = reduce(state, { type: 'replaceWall', wall });
  assert.deepEqual(Object.keys(replaced.current).sort(), ['expanded', 'layout', 'selected', 'slots', 'unmuted']);
  assert.equal(replaced.current.layout, 'grid-6');
  assert.equal(replaced.current.selected, 0);
  assert.equal(replaced.current.expanded, null);
  assert.equal(replaced.current.unmuted, null);
  assert.equal(replaced.current.slots.length, 16);
  assert.equal(replaced.current.slots[0].channelId, 'ch-2');
  assert.deepEqual(replaced.current.slots[1].source, { type: 'youtubeChannel', handle: '@x' });
  assert.equal(replaced.current.slots[10].channelId, 'ch-3');
  assert.equal(replaced.current.slots[2], null);
  assert.deepEqual(replaced.walls, state.walls);
  assert.equal(replaced.volume, state.volume);

  // Lenient layout fallback for a bad layout object.
  const fallback = reduce(state, { type: 'replaceWall', wall: { layout: 'nope', slots: [snap], selected: 2 } });
  assert.equal(fallback.current.layout, 'focus-4');
  assert.equal(fallback.current.slots[0].channelId, 'ch-2');
  assert.equal(fallback.current.selected, 0);

  // Non-object walls are ignored.
  for (const bad of [null, undefined, 'grid-4', [], 42]) {
    assert.equal(reduce(state, { type: 'replaceWall', wall: bad }), state);
  }
});

// ---------------------------------------------------------------------------
// Reducer: immutability
// ---------------------------------------------------------------------------

test('reduce never mutates the input state (deep-frozen state stays usable)', () => {
  function deepFreeze(value) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    return value;
  }
  let state = buildState('grid-6', [channel(1), channel(2), channel(3)]);
  state = reduce(state, {
    type: 'assign', slot: 2,
    channel: { id: 'custom-abc', name: 'Custom', source: { type: 'youtubeVideo', videoId: vid(1) } },
  });
  state = reduce(state, { type: 'addCustom', record: { id: 'custom-abc', name: 'Custom', source: { type: 'youtubeVideo', videoId: vid(1) } } });
  state = reduce(state, { type: 'saveWall', name: 'Frozen', id: 'wall-f', now: 5 });
  state = reduce(state, { type: 'toggleMute', slot: 0 });
  state = reduce(state, { type: 'toggleExpand', slot: 0 });
  const before = JSON.stringify(state);
  deepFreeze(state);

  const actions = [
    { type: 'select', slot: 3 },
    { type: 'assign', slot: 4, channel: channel(9) },
    { type: 'remove', slot: 1 },
    { type: 'swap', a: 0, b: 4 },
    { type: 'makeFocus', slot: 2 },
    { type: 'setLayout', layout: 'focus-4' },
    { type: 'toggleExpand', slot: 2 },
    { type: 'toggleMute', slot: 2 },
    { type: 'setVolume', volume: 42 },
    { type: 'toggleAutoUpdate' },
    { type: 'toggleCollapsed' },
    { type: 'setHomeCountry', country: 'bd' },
    { type: 'toggleFavorite', id: 'ch-1' },
    { type: 'addCustom', record: { id: 'custom-zzz', name: 'Z', source: { type: 'youtubeVideo', videoId: vid(2) } } },
    { type: 'deleteCustom', id: 'custom-abc' },
    { type: 'hydrate', catalog: [channel(1, { name: 'Renamed' })], custom: [] },
    { type: 'saveWall', name: 'Second', id: 'wall-s', now: 6 },
    { type: 'openWall', id: 'wall-f' },
    { type: 'replaceWall', wall: { layout: 'grid-4', slots: [toSnapshot(channel(4))] } },
  ];
  let current = state;
  for (const action of actions) {
    current = reduce(current, action);
    assert.notEqual(current, state, `action ${action.type} should produce a new state`);
  }
  assert.equal(JSON.stringify(state), before);
});

