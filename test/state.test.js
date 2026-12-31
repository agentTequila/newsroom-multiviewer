import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY, MAX_SLOTS, LAYOUTS, LAYOUT_GRID,
  emptyState, toSnapshot, createInitialState, reduce, loadState, serializeState, sourceKey, sameSource,
} from '../public/state.js';

const vid = (n) => ({ type: 'youtubeVideo', videoId: `vid${String(n).padStart(8, '0')}` });
const ch = (n, section = 'bd-news', extra = {}) => ({
  id: `ch-${n}`, name: `Channel ${n}`, nameBn: null, section, source: vid(n), ...extra,
});
const catalog = {
  sections: [
    { id: 'intl-news', label: 'International — News', channels: [
      { id: 'intl-1', name: 'Intl One', nameBn: null, section: 'intl-1', source: vid(99) },
    ] },
    { id: 'bd-news', label: 'Bangladesh — News', channels: [ch(1), ch(2), ch(3), ch(4), ch(5)] },
    { id: 'bd-more', label: 'Bangladesh — More', channels: [] },
  ],
  custom: [],
};
const snap = (id, name, source, nameBn = null) => ({ channelId: id, name, nameBn, source });

test('constants', () => {
  assert.equal(STORAGE_KEY, 'newsroom-multiviewer/v1');
  assert.equal(MAX_SLOTS, 9);
  assert.deepEqual(LAYOUTS, [1, 2, 4, 6, 9]);
  assert.deepEqual(LAYOUT_GRID, { 1: [1, 1], 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] });
});

test('createInitialState fills the first four BD news channels into a 2x2 wall', () => {
  const s = createInitialState(catalog);
  assert.equal(s.layout, 4);
  assert.deepEqual(s.slots.slice(0, 4), [1, 2, 3, 4].map((n) => toSnapshot(ch(n))));
  assert.deepEqual(s.slots.slice(4), [null, null, null, null, null]);
  assert.equal(s.selected, 0);
  assert.equal(s.expanded, null);
  assert.equal(s.collapsed, false);
  assert.equal(s.unmuted, null);
});

test('createInitialState leaves empty tiles when fewer than four BD news channels exist', () => {
  const small = { sections: [{ id: 'bd-news', label: 'x', channels: [ch(1), ch(2)] }], custom: [] };
  const s = createInitialState(small);
  assert.deepEqual(s.slots.slice(0, 4), [toSnapshot(ch(1)), toSnapshot(ch(2)), null, null]);
});

test('select sets the selected tile only within the visible layout', () => {
  let s = createInitialState(catalog);
  s = reduce(s, { type: 'select', slot: 3 });
  assert.equal(s.selected, 3);
  assert.equal(reduce(s, { type: 'select', slot: 4 }), s);
  assert.equal(reduce(s, { type: 'select', slot: -1 }), s);
  assert.equal(reduce(s, { type: 'select', slot: 1.5 }), s);
});

test('assign snapshots a channel into the selected tile without mutating the old state', () => {
  let s = createInitialState(catalog);
  s = reduce(s, { type: 'toggleMute', slot: 1 });
  assert.equal(s.unmuted, 1);
  const before = s;
  const next = reduce(s, { type: 'assign', slot: 1, channel: ch(5) });
  assert.deepEqual(next.slots[1], toSnapshot(ch(5)));
  assert.equal(next.unmuted, null);
  assert.deepEqual(before.slots[1], toSnapshot(ch(2)));
  assert.equal(before.unmuted, 1);
  assert.equal(next.slots[0], before.slots[0]);
});

test('remove empties the tile and clears audio and expand focus on it', () => {
  let s = createInitialState(catalog);
  s = reduce(s, { type: 'toggleMute', slot: 2 });
  s = reduce(s, { type: 'toggleExpand', slot: 2 });
  s = reduce(s, { type: 'remove', slot: 2 });
  assert.equal(s.slots[2], null);
  assert.equal(s.unmuted, null);
  assert.equal(s.expanded, null);
  assert.equal(s.slots[0].channelId, 'ch-1');

  let t = createInitialState(catalog);
  t = reduce(t, { type: 'toggleMute', slot: 1 });
  t = reduce(t, { type: 'remove', slot: 0 });
  assert.equal(t.unmuted, 1);
});

test('setLayout keeps assignments and clamps focus to the visible tiles', () => {
  let s = createInitialState(catalog);
  s = reduce(s, { type: 'select', slot: 3 });
  s = reduce(s, { type: 'toggleMute', slot: 3 });
  s = reduce(s, { type: 'toggleExpand', slot: 3 });

  const small = reduce(s, { type: 'setLayout', layout: 2 });
  assert.equal(small.layout, 2);
  assert.deepEqual(small.slots, s.slots);
  assert.equal(small.selected, 1);
  assert.equal(small.unmuted, null);
  assert.equal(small.expanded, null);

  const six = reduce(s, { type: 'setLayout', layout: 6 });
  assert.equal(six.selected, 3);
  assert.equal(six.unmuted, 3);
  assert.equal(six.expanded, 3);

  assert.equal(reduce(s, { type: 'setLayout', layout: 5 }), s);
  assert.equal(reduce(small, { type: 'setLayout', layout: 9 }).slots.length, 9);
  assert.equal(reduce(small, { type: 'setLayout', layout: 9 }).slots[3].channelId, 'ch-4');
});

test('expand, mute and collapse toggles flip on and off', () => {
  let s = createInitialState(catalog);
  s = reduce(s, { type: 'toggleExpand', slot: 1 });
  assert.equal(s.expanded, 1);
  s = reduce(s, { type: 'toggleExpand', slot: 1 });
  assert.equal(s.expanded, null);
  s = reduce(s, { type: 'toggleMute', slot: 0 });
  assert.equal(s.unmuted, 0);
  s = reduce(s, { type: 'toggleMute', slot: 2 });
  assert.equal(s.unmuted, 2);
  s = reduce(s, { type: 'toggleMute', slot: 2 });
  assert.equal(s.unmuted, null);
  s = reduce(s, { type: 'toggleCollapsed' });
  assert.equal(s.collapsed, true);
  s = reduce(s, { type: 'toggleCollapsed' });
  assert.equal(s.collapsed, false);
});

test('toggleMute is ignored on empty or hidden slots', () => {
  const s = createInitialState(catalog);
  assert.equal(reduce(s, { type: 'toggleMute', slot: 4 }), s);
  assert.equal(reduce(s, { type: 'toggleMute', slot: 8 }), s);
  const two = reduce(s, { type: 'setLayout', layout: 2 });
  assert.equal(reduce(two, { type: 'toggleMute', slot: 3 }), two);
  assert.equal(reduce(s, { type: 'select', slot: 5 }), s);
});

test('hydrate clears deleted custom links, refreshes known channels and keeps unknown built-ins', () => {
  const live = {
    sections: [
      { id: 'bd-news', label: 'BD', channels: [
        { id: 'ch-2', name: 'Channel Two (renamed)', nameBn: 'চ্যানেল ২', section: 'bd-news', source: vid(22) },
      ] },
    ],
    custom: [{ id: 'custom-1', name: 'My Custom', source: vid(7) }],
  };
  let s = {
    ...emptyState(),
    slots: [
      snap('custom-1', 'Old Custom Name', vid(1)),
      snap('custom-gone', 'Deleted', vid(2)),
      snap('ch-2', 'Channel 2 old', vid(2)),
      snap('legacy', 'Legacy Built-in', vid(3)),
      null, null, null, null, null,
    ],
    unmuted: 1,
    expanded: 1,
  };
  s = reduce(s, { type: 'hydrate', catalog: live });
  assert.equal(s.slots[1], null);
  assert.equal(s.unmuted, null);
  assert.equal(s.expanded, null);
  assert.deepEqual(s.slots[0], snap('custom-1', 'My Custom', vid(7)));
  assert.deepEqual(s.slots[2], snap('ch-2', 'Channel Two (renamed)', vid(22), 'চ্যানেল ২'));
  assert.deepEqual(s.slots[3], snap('legacy', 'Legacy Built-in', vid(3)));

  let t = { ...emptyState(), slots: [snap('custom-1', 'Old', vid(1)), null, null, null, null, null, null, null, null], unmuted: 0, expanded: 0 };
  t = reduce(t, { type: 'hydrate', catalog: live });
  assert.equal(t.unmuted, 0);
  assert.equal(t.expanded, 0);

  const again = reduce(t, { type: 'hydrate', catalog: live });
  assert.equal(again, t);
});

test('loadState rejects missing or malformed storage', () => {
  for (const raw of [null, undefined, '{bad', '[]', '42', '"x"', 'null']) {
    assert.equal(loadState(raw), null, String(raw));
  }
});

test('loadState sanitises out-of-range fields and bad snapshots', () => {
  const clean = loadState(JSON.stringify({ layout: 7, slots: [], selected: 99, expanded: 99, unmuted: 3, collapsed: 'no' }));
  assert.deepEqual(clean, { layout: 4, slots: Array(9).fill(null), selected: 0, expanded: null, unmuted: null, collapsed: false });

  const good = toSnapshot(ch(1));
  const dirty = {
    layout: 2,
    slots: [
      good,
      { channelId: 'bad-1', name: 'Bad', nameBn: null, source: { type: 'hls', url: 'https://x' } },
      { channelId: 'bad-2', name: 'Bad', nameBn: null, source: { type: 'youtubeChannel', handle: 'no-at-sign' } },
      { name: 'No id', nameBn: null, source: vid(3) },
      { channelId: 'bad-3', name: 42, nameBn: null, source: vid(4) },
      { channelId: 'bad-4', name: 'Bad', nameBn: 7, source: vid(5) },
      null, null, null, null, null,
    ],
    selected: 1, expanded: 1, unmuted: 4, collapsed: false,
  };
  const s = loadState(JSON.stringify(dirty));
  assert.deepEqual(s.slots, [good, null, null, null, null, null, null, null, null]);
  assert.equal(s.layout, 2);
  assert.equal(s.selected, 1);
  assert.equal(s.expanded, null);
  assert.equal(s.unmuted, null);
  assert.equal(s.collapsed, false);
});

test('serializeState and loadState round-trip valid state', () => {
  let s = createInitialState(catalog);
  s = reduce(s, { type: 'select', slot: 2 });
  s = reduce(s, { type: 'toggleMute', slot: 2 });
  s = reduce(s, { type: 'toggleExpand', slot: 0 });
  s = reduce(s, { type: 'toggleCollapsed' });
  assert.deepEqual(loadState(serializeState(s)), s);
});

test('sourceKey and sameSource compare only source identity', () => {
  assert.equal(sourceKey(vid(1)), 'video:vid00000001');
  assert.equal(sourceKey({ type: 'youtubeChannel', channelId: 'UCxHoBXkY88Tb8z1Ssj6CWsQ' }), 'channel:UCxHoBXkY88Tb8z1Ssj6CWsQ');
  assert.equal(sourceKey({ type: 'youtubeChannel', handle: '@somoy' }), 'handle:@somoy');
  assert.equal(sameSource(vid(1), { ...vid(1), extra: true }), true);
  assert.equal(sameSource(vid(1), vid(2)), false);
});
