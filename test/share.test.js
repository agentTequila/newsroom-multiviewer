import test from 'node:test';
import assert from 'node:assert/strict';

import { encodeShare, decodeShare } from '../public/lib/share.js';
import { LAYOUT_IDS, sanitizeSnapshot } from '../public/lib/state.js';

const cid = (n) => 'UC' + String(n).padStart(22, '0');
const vid = (n) => ('v' + String(n).padStart(10, '0')).slice(0, 11);
const snap = (n, extra = {}) => ({
  channelId: `ch-${n}`,
  name: `Channel ${n}`,
  nameBn: null,
  source: { type: 'youtubeChannel', channelId: cid(n) },
  ...extra,
});

function slots16(...entries) {
  return Array.from({ length: 16 }, (_, i) => entries[i] ?? null);
}

function empty() {
  return Array(16).fill(null);
}

const b64url = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8').toString('base64url');

// ---------------------------------------------------------------------------
// encodeShare
// ---------------------------------------------------------------------------

test('encodeShare: returns empty string for invalid or empty walls', () => {
  for (const bad of [null, undefined, 'x', 42, [], () => {}]) {
    assert.equal(encodeShare(bad), '');
  }
  assert.equal(encodeShare({ layout: 'focus-4', slots: empty() }), '');
  assert.equal(encodeShare({ layout: 'focus-4', slots: [] }), '');
  assert.equal(encodeShare({ layout: 'focus-4' }), '');
  assert.equal(encodeShare({ layout: 'focus-4', slots: 'bad' }), '');
  assert.equal(encodeShare({ layout: 'nope', slots: slots16(snap(1)) }), '');
  assert.equal(encodeShare({ slots: slots16(snap(1)) }), '');
  // Only invalid snapshots -> nothing assigned.
  assert.equal(encodeShare({
    layout: 'focus-4',
    slots: [{ channelId: 'x', name: '   ', source: { type: 'youtubeVideo', videoId: vid(1) } }],
  }), '');
});

test('encodeShare: compact payload shape, trimmed slots and no leaked fields', () => {
  const wall = {
    layout: 'focus-6',
    slots: slots16(
      snap(1, { nameBn: 'চ্যানেল এক' }),
      null,
      snap(3, { source: { type: 'youtubeVideo', videoId: vid(9) } }),
    ),
    selected: 1,
    expanded: 0,
    unmuted: 2,
    walls: [{ id: 'wall-secret', name: 'Private' }],
    custom: [{ id: 'custom-secret' }],
    favorites: ['ch-1'],
    volume: 50,
  };
  const encoded = encodeShare(wall);
  assert.ok(encoded.length > 0);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.equal(encoded.includes('='), false);
  assert.equal(encoded.includes('+'), false);
  assert.equal(encoded.includes('/'), false);

  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  assert.deepEqual(Object.keys(payload).sort(), ['l', 's', 'v']);
  assert.equal(payload.v, 1);
  assert.equal(payload.l, 'focus-6');
  assert.deepEqual(payload.s, [
    ['ch-1', 'Channel 1', 'চ্যানেল এক', { type: 'youtubeChannel', channelId: cid(1) }],
    null,
    ['ch-3', 'Channel 3', null, { type: 'youtubeVideo', videoId: vid(9) }],
  ]);
  const json = JSON.stringify(payload);
  for (const leaked of ['wall-secret', 'Private', 'custom-secret', 'favorites', 'selected', 'expanded', 'unmuted', 'volume']) {
    assert.equal(json.includes(leaked), false, `payload must not leak ${leaked}`);
  }
});

test('encodeShare: keeps up to 16 slots and trims trailing nulls', () => {
  const full = [];
  for (let i = 0; i < 16; i++) full.push(snap(i + 1));
  const fullEncoded = encodeShare({ layout: 'grid-16', slots: full });
  const fullPayload = JSON.parse(Buffer.from(fullEncoded, 'base64url').toString('utf8'));
  assert.equal(fullPayload.l, 'grid-16');
  assert.equal(fullPayload.s.length, 16);
  assert.equal(fullPayload.s[15][0], 'ch-16');

  const last = slots16();
  last[15] = snap(16);
  const lastEncoded = encodeShare({ layout: 'grid-16', slots: last });
  const lastPayload = JSON.parse(Buffer.from(lastEncoded, 'base64url').toString('utf8'));
  assert.equal(lastPayload.s.length, 16);
  assert.equal(lastPayload.s[0], null);
  assert.equal(lastPayload.s[14], null);
  assert.equal(lastPayload.s[15][0], 'ch-16');

  const single = encodeShare({ layout: 'grid-1', slots: slots16(snap(1)) });
  const singlePayload = JSON.parse(Buffer.from(single, 'base64url').toString('utf8'));
  assert.equal(singlePayload.s.length, 1);
});

test('encodeShare: trims/caps snapshot names and cleans sources', () => {
  const encoded = encodeShare({
    layout: 'focus-4',
    slots: slots16({
      channelId: 'shared-1',
      name: '  ' + 'n'.repeat(200) + '  ',
      nameBn: '  ' + 'খ'.repeat(200) + '  ',
      source: { type: 'youtubeChannel', handle: '@shared', extra: 'drop' },
      extra: 'drop',
    }),
  });
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  const entry = payload.s[0];
  assert.equal(entry[0], 'shared-1');
  assert.equal(entry[1].length, 80);
  assert.equal(entry[2].length, 80);
  assert.deepEqual(entry[3], { type: 'youtubeChannel', handle: '@shared' });
  assert.equal('extra' in entry[3], false);
  assert.equal(entry.length, 4);

  const emptyBn = encodeShare({
    layout: 'focus-4',
    slots: slots16(snap(1, { nameBn: '   ' })),
  });
  const p2 = JSON.parse(Buffer.from(emptyBn, 'base64url').toString('utf8'));
  assert.equal(p2.s[0][2], null);
});

test('encodeShare: returns empty string when the encoded link exceeds 16,000 chars', () => {
  const huge = snap(1, { channelId: 'x'.repeat(13000) });
  const encoded = encodeShare({ layout: 'focus-4', slots: slots16(huge) });
  assert.equal(encoded, '');

  // Normal 16-slot walls stay under the cap.
  const normal = Array.from({ length: 16 }, (_, i) => snap(i + 1, { nameBn: 'বাংলা নাম ' + i }));
  const ok = encodeShare({ layout: 'grid-16', slots: normal });
  assert.ok(ok.length > 0 && ok.length <= 16000);
});

// ---------------------------------------------------------------------------
// Round trip
// ---------------------------------------------------------------------------

test('decodeShare: round-trips walls with Bangla names and custom sources', () => {
  const wall = {
    layout: 'focus-4',
    slots: slots16(
      snap(1, { name: 'সময় টিভি', nameBn: 'সময় টিভি' }),
      snap(2, {
        channelId: 'custom-handle',
        name: 'Custom Handle TV',
        nameBn: null,
        source: { type: 'youtubeChannel', handle: '@custom.tv' },
      }),
      null,
      snap(4, {
        channelId: 'custom-video',
        name: 'Fixed Video',
        source: { type: 'youtubeVideo', videoId: vid(7) },
      }),
    ),
  };
  const encoded = encodeShare(wall);
  assert.ok(encoded.length > 0);

  for (const hash of [encoded, '#' + encoded, 'w=' + encoded, '#w=' + encoded]) {
    const result = decodeShare(hash);
    assert.equal(result.ok, true, `hash form ${hash.slice(0, 3)}`);
    assert.deepEqual(result.wall, {
      layout: 'focus-4',
      slots: slots16(
        sanitizeSnapshot(wall.slots[0]),
        sanitizeSnapshot(wall.slots[1]),
        null,
        sanitizeSnapshot(wall.slots[3]),
      ),
      selected: 0,
      expanded: null,
      unmuted: null,
    });
    assert.equal(result.wall.slots.length, 16);
    assert.equal(result.wall.slots[0].name, 'সময় টিভি');
    assert.equal(result.wall.slots[0].nameBn, 'সময় টিভি');
    assert.equal(result.wall.slots[1].source.handle, '@custom.tv');
    assert.equal(result.wall.slots[3].source.videoId, vid(7));
    assert.equal('error' in result, false);
  }
});

test('decodeShare: resets selection/audio/expansion and ignores extra wall fields', () => {
  const encoded = encodeShare({
    layout: 'grid-4',
    slots: slots16(snap(1), snap(2), snap(3), snap(4)),
    selected: 3,
    expanded: 2,
    unmuted: 1,
    extra: 'nope',
  });
  const result = decodeShare('#w=' + encoded);
  assert.equal(result.ok, true);
  assert.equal(result.wall.selected, 0);
  assert.equal(result.wall.expanded, null);
  assert.equal(result.wall.unmuted, null);
  assert.deepEqual(Object.keys(result.wall).sort(), ['expanded', 'layout', 'selected', 'slots', 'unmuted']);
  assert.equal('extra' in result.wall, false);
  assert.equal(result.wall.slots[0].channelId, 'ch-1');
  assert.equal(result.wall.slots[3].channelId, 'ch-4');
});

test('encodeShare/decodeShare: all layout ids round-trip', () => {
  for (const layout of LAYOUT_IDS) {
    const encoded = encodeShare({ layout, slots: slots16(snap(1), snap(2)) });
    assert.ok(encoded.length > 0, layout);
    const result = decodeShare(encoded);
    assert.equal(result.ok, true, layout);
    assert.equal(result.wall.layout, layout);
    assert.equal(result.wall.slots[0].channelId, 'ch-1');
  }
});

test('decodeShare: caps/trims names and accepts sparse and empty slot arrays', () => {
  const payload = {
    v: 1,
    l: 'focus-4',
    s: [
      ['c1', '  ' + 'a'.repeat(100) + '  ', '  ' + 'খ'.repeat(100) + '  ', { type: 'youtubeChannel', handle: '@a' }],
      null,
      ['c2', 'Two', '', { type: 'youtubeVideo', videoId: vid(2) }],
    ],
  };
  const result = decodeShare(b64url(payload));
  assert.equal(result.ok, true);
  assert.equal(result.wall.slots[0].name.length, 80);
  assert.equal(result.wall.slots[0].nameBn.length, 80);
  assert.equal(result.wall.slots[1], null);
  assert.equal(result.wall.slots[2].nameBn, null);
  assert.equal(result.wall.slots[3], null);

  // All-null slots list decodes to an empty wall.
  const emptyResult = decodeShare(b64url({ v: 1, l: 'grid-1', s: [] }));
  assert.equal(emptyResult.ok, true);
  assert.deepEqual(emptyResult.wall, {
    layout: 'grid-1',
    slots: empty(),
    selected: 0,
    expanded: null,
    unmuted: null,
  });
  const nulls = decodeShare(b64url({ v: 1, l: 'grid-1', s: [null, null, null] }));
  assert.equal(nulls.ok, true);
  assert.deepEqual(nulls.wall.slots, empty());
});

// ---------------------------------------------------------------------------
// decodeShare rejections
// ---------------------------------------------------------------------------

function assertRejected(hash, label) {
  const result = decodeShare(hash);
  assert.equal(result.ok, false, label || String(hash));
  assert.equal(typeof result.error, 'string', label);
  assert.ok(result.error.length > 0, label);
  assert.equal('wall' in result, false, label);
}

test('decodeShare: rejects missing, non-string and empty hashes', () => {
  for (const hash of [null, undefined, 42, true, {}, [], () => {}, '', '   ', '#', 'w=', '#w=', '#w=   ']) {
    assertRejected(hash, `hash=${String(hash)}`);
  }
});

test('decodeShare: rejects invalid base64url, padding and bad lengths', () => {
  for (const hash of [
    '!!!!', 'abc$', 'ab+c', 'ab/c', 'ab=c', '====', 'ab cd', 'abc\ndef',
    'A', 'AAAAA', '#w=A', 'w=AAAAA', 'abc%20def', 'abc.', '_-_-_',
  ]) {
    assertRejected(hash, `hash=${hash}`);
  }
  // Invalid UTF-8 bytes.
  assertRejected(Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url'), 'bad utf8');
  assertRejected(Buffer.from([0xc3, 0x28]).toString('base64url'), 'bad utf8 2');
});

test('decodeShare: rejects invalid JSON and non-object payloads', () => {
  for (const raw of ['not json', '{', 'undefined', 'NaN', 'null', '[]', '"text"', '42', 'true', '']) {
    assertRejected(b64url(raw), `raw=${raw}`);
  }
});

test('decodeShare: rejects wrong version and unknown layouts', () => {
  for (const version of [undefined, 0, 2, 3, '1', null, true]) {
    const payload = { l: 'focus-4', s: [] };
    if (version !== undefined) payload.v = version;
    assertRejected(b64url(payload), `v=${String(version)}`);
  }
  for (const layout of [undefined, null, 42, '', 'nope', 'grid-3', 'focus-5', '__proto__', 'constructor']) {
    const payload = { v: 1, s: [] };
    if (layout !== undefined) payload.l = layout;
    assertRejected(b64url(payload), `layout=${String(layout)}`);
  }
});

test('decodeShare: rejects bad slots arrays', () => {
  for (const slots of [undefined, null, 'nope', {}, 42, true, Array(17).fill(null), [...Array(16).fill(null), ['c', 'N', null, { type: 'youtubeVideo', videoId: vid(1) }]]]) {
    const payload = { v: 1, l: 'focus-4' };
    if (slots !== undefined) payload.s = slots;
    assertRejected(b64url(payload), `slots=${JSON.stringify(slots)}`);
  }
});

test('decodeShare: rejects malformed entries and invalid snapshots', () => {
  const src = { type: 'youtubeChannel', channelId: cid(1) };
  const good = ['c', 'Name', null, src];
  const entries = [
    'string', 42, true, [], {}, [null],
    ['c', 'Name', null], // too short
    [...good, 'extra'], // too long
    [1, 'Name', null, src],
    [null, 'Name', null, src],
    ['', 'Name', null, src],
    ['   ', 'Name', null, src],
    ['c', '', null, src],
    ['c', '   ', null, src],
    ['c', null, null, src],
    ['c', 42, null, src],
    ['c', 'Name', 42, src],
    ['c', 'Name', {}, src],
    ['c', 'Name', true, src],
    ['c', 'Name', null, null],
    ['c', 'Name', null, 'youtubeVideo'],
    ['c', 'Name', null, []],
    ['c', 'Name', null, {}],
    ['c', 'Name', null, { type: 'other', channelId: cid(1) }],
    ['c', 'Name', null, { type: 'youtubeVideo', videoId: 'too-short' }],
    ['c', 'Name', null, { type: 'youtubeVideo', videoId: 'abcdefghij!1' }],
    ['c', 'Name', null, { type: 'youtubeChannel', channelId: 'UCbad' }],
    ['c', 'Name', null, { type: 'youtubeChannel', handle: 'no-at' }],
    ['c', 'Name', null, { type: 'youtubeChannel', handle: '@bad handle' }],
    ['c', 'Name', null, { type: 'youtubeChannel', handle: '/c/' }],
  ];
  for (const entry of entries) {
    // JSON.stringify drops undefined values; build the entry via explicit placeholders so lengths stay exact.
    const safe = entry && Array.isArray(entry) ? entry.map((x) => (x === undefined ? '__UNDEF__' : x)) : entry;
    assertRejected(b64url({ v: 1, l: 'focus-4', s: [safe] }), `entry=${JSON.stringify(entry)}`);
  }
});

test('decodeShare: rejects hashes longer than 16,000 characters', () => {
  for (const hash of [
    'A'.repeat(16001),
    '#w=' + 'A'.repeat(16001),
    'w=' + 'A'.repeat(20000),
    'A'.repeat(100000),
  ]) {
    const result = decodeShare(hash);
    assert.equal(result.ok, false);
    assert.match(result.error, /too long/i);
  }
  // At the length limit the hash is parsed (and fails on content, not length).
  const atLimit = decodeShare('A'.repeat(16000));
  assert.equal(atLimit.ok, false);
  assert.doesNotMatch(atLimit.error, /too long/i);
});

// ---------------------------------------------------------------------------
// decodeShare hardening
// ---------------------------------------------------------------------------

test('decodeShare: ignores extra payload keys and drops extra entry/source fields', () => {
  const raw = '{"v":1,"l":"grid-1","s":[["c1","Name",null,{"type":"youtubeChannel","handle":"@x","junk":1}]],"extra":"ignored","walls":[{"id":"secret"}]}';
  const result = decodeShare(b64url(raw));
  assert.equal(result.ok, true);
  assert.equal(result.wall.layout, 'grid-1');
  assert.equal(result.wall.slots[0].channelId, 'c1');
  assert.deepEqual(result.wall.slots[0].source, { type: 'youtubeChannel', handle: '@x' });
  assert.equal('junk' in result.wall.slots[0].source, false);
  assert.equal('extra' in result.wall, false);
  assert.equal('walls' in result.wall, false);
  assert.equal(result.wall.slots.length, 16);
});

test('decodeShare: prototype pollution is ignored', () => {
  const raw = '{"v":1,"l":"grid-1","s":[["c1","Name",null,{"type":"youtubeChannel","handle":"@x","__proto__":{"polluted":true}}]],"__proto__":{"polluted":true}}';
  const result = decodeShare(b64url(raw));
  assert.equal(result.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(result.wall, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.wall.slots[0].source, '__proto__'), false);
  assert.deepEqual(Object.keys(result.wall).sort(), ['expanded', 'layout', 'selected', 'slots', 'unmuted']);
  assert.deepEqual(result.wall.slots[0].source, { type: 'youtubeChannel', handle: '@x' });
});

test('share: handles multi-byte UTF-8 and near-limit payloads', () => {
  const bangla = 'বাংলাদেশ টেলিভিশন '.repeat(6); // > 80 chars, multi-byte
  const wall = {
    layout: 'focus-9',
    slots: slots16(
      snap(1, { name: bangla, nameBn: bangla }),
      snap(2, { channelId: 'custom-ক', name: 'বাংলা কাস্টম', source: { type: 'youtubeChannel', handle: '/user/BanglaTV' } }),
    ),
  };
  const encoded = encodeShare(wall);
  assert.ok(encoded.length > 0);
  const decoded = decodeShare('#w=' + encoded);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.wall.slots[0].name.length, 80);
  assert.equal(decoded.wall.slots[0].nameBn.length, 80);
  assert.equal(decoded.wall.slots[1].channelId, 'custom-ক');
  assert.equal(decoded.wall.slots[1].name, 'বাংলা কাস্টম');
  assert.equal(decoded.wall.slots[1].source.handle, '/user/BanglaTV');

  // A long but under-cap payload survives the round trip.
  const bigId = 'x'.repeat(11000);
  const bigEncoded = encodeShare({ layout: 'focus-4', slots: slots16(snap(1, { channelId: bigId })) });
  assert.ok(bigEncoded.length > 0 && bigEncoded.length <= 16000);
  const bigDecoded = decodeShare(bigEncoded);
  assert.equal(bigDecoded.ok, true);
  assert.equal(bigDecoded.wall.slots[0].channelId, bigId);
});

test('share: decode never throws on arbitrary strings', () => {
  const inputs = [
    '#w=', 'w=#', '##w=AAAA', '\u0000', '\uD800', 'A'.repeat(10) + '=', '#w=' + 'A'.repeat(16001),
    'w=' + b64url({ v: 1, l: 'focus-4', s: [['c', 'N', null, { type: 'youtubeChannel', handle: '@x' }]] }) + '&x=1',
  ];
  for (const input of inputs) {
    const res = decodeShare(input);
    assert.equal(typeof res.ok, 'boolean');
    if (res.ok) {
      assert.equal(res.wall.slots.length, 16);
    } else {
      assert.equal(typeof res.error, 'string');
    }
  }
});

