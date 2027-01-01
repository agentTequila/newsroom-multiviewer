import test from 'node:test';
import assert from 'node:assert/strict';

import { createStatusChecker } from '../public/lib/status.js';

const cid = (n) => 'UC' + String(n).padStart(22, '0');
const vid = (n) => ('v' + String(n).padStart(10, '0')).slice(0, 11);
const channelSource = (n) => ({ type: 'youtubeChannel', channelId: cid(n) });
const handleSource = (handle) => ({ type: 'youtubeChannel', handle });
const videoSource = (n) => ({ type: 'youtubeVideo', videoId: vid(n) });

const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('check: calls checkLive, caches result/at and returns it', async () => {
  let nowValue = 1000;
  const calls = [];
  const live = { status: 'live', videoId: vid(1) };
  const checker = createStatusChecker({
    checkLive: async (source) => {
      calls.push(source);
      return live;
    },
    now: () => nowValue,
  });

  const src = channelSource(1);
  assert.equal(checker.get(src), null);
  assert.equal(checker.isFresh(src), false);

  const result = await checker.check(src);
  assert.deepEqual(result, live);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], src);
  const entry = checker.get(src);
  assert.deepEqual(Object.keys(entry).sort(), ['at', 'fresh', 'result']);
  assert.deepEqual(entry.result, live);
  assert.equal(entry.at, 1000);
  assert.equal(entry.fresh, true);
  assert.equal(checker.isFresh(src), true);

  // Fresh cache hit avoids checkLive.
  assert.deepEqual(await checker.check(src), live);
  assert.equal(calls.length, 1);
});

test('TTL: live 180s, offline 60s, error 20s freshness boundaries', async () => {
  let t = 0;
  let calls = 0;
  const checker = createStatusChecker({
    checkLive: async () => {
      calls++;
      return { status: 'live', videoId: vid(1) };
    },
    now: () => t,
  });
  const liveSrc = channelSource(1);
  const offlineSrc = channelSource(2);
  const errorSrc = channelSource(3);

  await checker.check(liveSrc);
  t = 179999;
  assert.equal(checker.isFresh(liveSrc), true);
  assert.equal(checker.get(liveSrc).fresh, true);
  assert.equal((await checker.check(liveSrc)).status, 'live');
  assert.equal(calls, 1);
  t = 180000;
  assert.equal(checker.isFresh(liveSrc), false);
  assert.equal(checker.get(liveSrc).fresh, false);
  assert.equal(checker.get(liveSrc).at, 0);
  assert.equal((await checker.check(liveSrc)).status, 'live');
  assert.equal(calls, 2);
  assert.equal(checker.get(liveSrc).at, 180000);
  assert.equal(checker.isFresh(liveSrc), true);

  t = 0;
  checker.update(offlineSrc, { status: 'offline' });
  checker.update(errorSrc, { status: 'error', message: 'YouTube lookup failed' });
  t = 19999;
  assert.equal(checker.isFresh(errorSrc), true);
  assert.equal(checker.isFresh(offlineSrc), true);
  t = 20000;
  assert.equal(checker.isFresh(errorSrc), false);
  assert.equal(checker.isFresh(offlineSrc), true);
  t = 59999;
  assert.equal(checker.isFresh(offlineSrc), true);
  t = 60000;
  assert.equal(checker.isFresh(offlineSrc), false);
});

test('ttl option: partial overrides merge with defaults', async () => {
  let t = 0;
  let calls = 0;
  const checker = createStatusChecker({
    checkLive: async () => {
      calls++;
      return { status: 'live', videoId: vid(1) };
    },
    now: () => t,
    ttl: { live: 1000 },
  });
  const src = channelSource(1);
  await checker.check(src);
  t = 999;
  assert.equal(checker.isFresh(src), true);
  t = 1000;
  assert.equal(checker.isFresh(src), false);
  await checker.check(src);
  assert.equal(calls, 2);

  // Offline TTL unaffected by the live override.
  checker.update(channelSource(2), { status: 'offline' });
  // t is 1000 at update.
  t = 60999;
  assert.equal(checker.isFresh(channelSource(2)), true);
  t = 61000;
  assert.equal(checker.isFresh(channelSource(2)), false);
});

test('force: bypasses fresh cache; non-force returns cached value', async () => {
  let t = 10;
  let calls = 0;
  const checker = createStatusChecker({
    checkLive: async () => {
      calls++;
      return { status: 'offline' };
    },
    now: () => t,
  });
  checker.update(channelSource(1), { status: 'live', videoId: vid(2) });
  const cached = await checker.check(channelSource(1));
  assert.deepEqual(cached, { status: 'live', videoId: vid(2) });
  assert.equal(calls, 0);

  t = 20;
  const forced = await checker.check(channelSource(1), { force: true });
  assert.deepEqual(forced, { status: 'offline' });
  assert.equal(calls, 1);
  assert.equal(checker.get(channelSource(1)).at, 20);

  // After force, the normal (fresh) path is cached again.
  assert.deepEqual(await checker.check(channelSource(1)), { status: 'offline' });
  assert.equal(calls, 1);
});

test('check: while in flight returns the same promise and dedupes checkLive', async () => {
  const gate = deferred();
  let calls = 0;
  const checker = createStatusChecker({
    checkLive: () => {
      calls++;
      return gate.promise;
    },
  });
  const src = channelSource(1);
  const p1 = checker.check(src);
  const p2 = checker.check(src);
  assert.equal(p1, p2);
  const p3 = checker.check(src, { force: true });
  assert.equal(p1, p3);
  await tick();
  assert.equal(calls, 1);
  gate.resolve({ status: 'live', videoId: vid(1) });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { status: 'live', videoId: vid(1) });
  assert.equal(r1, r2);
  assert.equal(calls, 1);

  // In-flight entry cleared after completion.
  const nextGate = deferred();
  const checker2 = createStatusChecker({ checkLive: () => nextGate.promise });
  const a = checker2.check(src);
  nextGate.resolve({ status: 'offline' });
  await a;
  // With default TTL the cached offline result is fresh, so check returns it without a new call.
  const b = checker2.check(src);
  assert.notEqual(a, b);
  assert.deepEqual(await b, { status: 'offline' });
});

test('concurrency: limits concurrent checkLive calls and runs queue FIFO', async () => {
  let active = 0;
  let maxActive = 0;
  const started = [];
  const gates = new Map();
  const checker = createStatusChecker({
    concurrency: 2,
    checkLive: (source) => {
      active++;
      maxActive = Math.max(maxActive, active);
      started.push(source.channelId);
      const gate = deferred();
      gates.set(source.channelId, gate);
      return gate.promise.then(
        (value) => {
          active--;
          return value;
        },
        (err) => {
          active--;
          throw err;
        },
      );
    },
  });

  const sources = [1, 2, 3, 4, 5].map(channelSource);
  const promises = sources.map((s) => checker.check(s));
  await tick();
  assert.equal(active, 2);
  assert.equal(maxActive, 2);
  assert.deepEqual(started, [cid(1), cid(2)]);
  assert.equal(checker.isFresh(sources[0]), false);
  assert.equal(checker.get(sources[4]), null);

  // Finish the first job -> third starts.
  gates.get(cid(1)).resolve({ status: 'offline' });
  await tick();
  assert.deepEqual(started, [cid(1), cid(2), cid(3)]);
  assert.equal(active, 2);
  assert.equal(maxActive, 2);
  assert.deepEqual(await promises[0], { status: 'offline' });

  // Finish the second -> fourth starts; then finish third -> fifth starts.
  gates.get(cid(2)).resolve({ status: 'live', videoId: vid(2) });
  await tick();
  assert.deepEqual(started, [cid(1), cid(2), cid(3), cid(4)]);
  assert.equal(maxActive, 2);
  gates.get(cid(3)).resolve({ status: 'offline' });
  await tick();
  assert.deepEqual(started, [cid(1), cid(2), cid(3), cid(4), cid(5)]);

  gates.get(cid(4)).resolve({ status: 'offline' });
  gates.get(cid(5)).resolve({ status: 'live', videoId: vid(5) });
  const results = await Promise.all(promises);
  assert.equal(maxActive, 2);
  assert.equal(active, 0);
  assert.equal(results[0].status, 'offline');
  assert.deepEqual(results[1], { status: 'live', videoId: vid(2) });
  assert.equal(results[2].status, 'offline');
  assert.equal(results[3].status, 'offline');
  assert.deepEqual(results[4], { status: 'live', videoId: vid(5) });
  for (const s of sources) assert.equal(checker.isFresh(s), true);
});

test('concurrency: default limit is 3', async () => {
  let active = 0;
  let maxActive = 0;
  const gates = [];
  const checker = createStatusChecker({
    checkLive: () => {
      active++;
      maxActive = Math.max(maxActive, active);
      const gate = deferred();
      gates.push(gate);
      return gate.promise.then((v) => {
        active--;
        return v;
      });
    },
  });
  const promises = [1, 2, 3, 4, 5, 6].map((n) => checker.check(channelSource(n)));
  await tick();
  assert.equal(active, 3);
  assert.equal(gates.length, 3);
  while (gates.length > 0) {
    const gate = gates.shift();
    gate.resolve({ status: 'offline' });
    await tick();
  }
  await Promise.all(promises);
  assert.equal(maxActive, 3);
  assert.equal(active, 0);
});

test('check: checkLive rejections, throws and invalid results become cached error results', async () => {
  // Rejected promise.
  let t = 0;
  let calls = 0;
  const rejecting = createStatusChecker({
    checkLive: async () => {
      calls++;
      throw new Error('network down');
    },
    now: () => t,
  });
  const src = channelSource(1);
  const res = await rejecting.check(src);
  assert.deepEqual(res, { status: 'error', message: 'Lookup failed' });
  assert.equal(calls, 1);
  assert.deepEqual(rejecting.get(src), {
    result: { status: 'error', message: 'Lookup failed' },
    at: 0,
    fresh: true,
  });
  assert.equal(rejecting.isFresh(src), true);

  // Cached error is reused while fresh, then retried after the 20s error TTL.
  assert.deepEqual(await rejecting.check(src), res);
  assert.equal(calls, 1);
  t = 20000;
  assert.equal(rejecting.isFresh(src), false);
  await rejecting.check(src);
  assert.equal(calls, 2);
  assert.equal(rejecting.get(src).at, 20000);

  // Synchronous throw.
  let syncCalls = 0;
  const throwing = createStatusChecker({
    checkLive: () => {
      syncCalls++;
      throw new Error('sync boom');
    },
  });
  assert.deepEqual(await throwing.check(src), { status: 'error', message: 'Lookup failed' });
  assert.equal(syncCalls, 1);

  // Invalid result shapes.
  for (const raw of [null, undefined, 'live', 42, {}, [], { status: 'unknown' }, { status: 1 }]) {
    const checker = createStatusChecker({ checkLive: async () => raw });
    assert.deepEqual(await checker.check(src), { status: 'error', message: 'Lookup failed' }, `raw=${JSON.stringify(raw)}`);
    assert.equal(checker.isFresh(src), true);
  }

  // A valid error result keeps its message; a missing message gets the default.
  const custom = createStatusChecker({ checkLive: async () => ({ status: 'error', message: 'YouTube lookup failed' }) });
  assert.deepEqual(await custom.check(src), { status: 'error', message: 'YouTube lookup failed' });
  const bare = createStatusChecker({ checkLive: async () => ({ status: 'error' }) });
  assert.deepEqual(await bare.check(src), { status: 'error', message: 'Lookup failed' });

  // Synchronous (non-promise) results are accepted.
  const syncOk = createStatusChecker({ checkLive: () => ({ status: 'offline' }) });
  assert.deepEqual(await syncOk.check(src), { status: 'offline' });
});

test('check: a failing lookup does not stall the queue', async () => {
  const seen = [];
  const checker = createStatusChecker({
    concurrency: 1,
    checkLive: async (source) => {
      seen.push(source.channelId);
      if (source.channelId === cid(1)) throw new Error('nope');
      return { status: 'offline' };
    },
  });
  const p1 = checker.check(channelSource(1));
  const p2 = checker.check(channelSource(2));
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { status: 'error', message: 'Lookup failed' });
  assert.deepEqual(r2, { status: 'offline' });
  assert.deepEqual(seen, [cid(1), cid(2)]);
  assert.equal(checker.get(channelSource(2)).result.status, 'offline');
});

test('check/get/isFresh/update: invalid sources are handled without calling checkLive', async () => {
  let calls = 0;
  const checker = createStatusChecker({
    checkLive: async () => {
      calls++;
      return { status: 'offline' };
    },
  });
  const invalid = [
    null, undefined, 'x', 42, true, [], {},
    { type: 'other', channelId: cid(1) },
    { type: 'youtubeChannel' },
    { type: 'youtubeChannel', channelId: '' },
    { type: 'youtubeChannel', channelId: 42 },
    { type: 'youtubeChannel', handle: '' },
    { type: 'youtubeChannel', handle: 42 },
    { type: 'youtubeVideo' },
    { type: 'youtubeVideo', videoId: '' },
    { type: 'youtubeVideo', videoId: 42 },
  ];
  for (const src of invalid) {
    assert.deepEqual(await checker.check(src), { status: 'error', message: 'Lookup failed' });
    assert.deepEqual(await checker.check(src, { force: true }), { status: 'error', message: 'Lookup failed' });
    assert.equal(checker.get(src), null);
    assert.equal(checker.isFresh(src), false);
    assert.equal(checker.update(src, { status: 'live', videoId: vid(1) }), null);
  }
  assert.equal(calls, 0);
});

test('source keys: video, channelId and handle sources cache independently', async () => {
  let calls = 0;
  const checker = createStatusChecker({
    checkLive: async () => {
      calls++;
      return { status: 'offline' };
    },
  });
  const c1 = channelSource(1);
  const c2 = channelSource(2);
  const h1 = handleSource('@one');
  const h2 = handleSource('@two');
  const v1 = videoSource(1);
  const v2 = videoSource(2);

  checker.update(c1, { status: 'live', videoId: vid(1) });
  checker.update(c2, { status: 'offline' });
  checker.update(h1, { status: 'error', message: 'm' });
  checker.update(h2, { status: 'offline' });
  checker.update(v1, { status: 'live', videoId: vid(2) });
  checker.update(v2, { status: 'offline' });

  assert.deepEqual(await checker.check(c1), { status: 'live', videoId: vid(1) });
  assert.deepEqual(await checker.check(c2), { status: 'offline' });
  assert.deepEqual(await checker.check(h1), { status: 'error', message: 'm' });
  assert.deepEqual(await checker.check(h2), { status: 'offline' });
  assert.deepEqual(await checker.check(v1), { status: 'live', videoId: vid(2) });
  assert.deepEqual(await checker.check(v2), { status: 'offline' });
  assert.equal(calls, 0);

  // A source with both channelId and handle is keyed by channelId (matches youtube.js sourceKey).
  const both = { type: 'youtubeChannel', channelId: cid(1), handle: '@something-else' };
  assert.deepEqual(checker.get(both).result, { status: 'live', videoId: vid(1) });
  assert.deepEqual(await checker.check(both), { status: 'live', videoId: vid(1) });
  assert.equal(calls, 0);
  // Updating via the combined source updates the channelId entry only.
  checker.update(both, { status: 'offline' });
  assert.equal(checker.get(c1).result.status, 'offline');
  assert.equal(checker.get(h1).result.status, 'error'); // handle-only entry untouched
});

test('update: normalises results, stores at now(), ignores invalid results', async () => {
  let t = 500;
  let calls = 0;
  const checker = createStatusChecker({
    checkLive: async () => {
      calls++;
      return { status: 'offline' };
    },
    now: () => t,
  });
  const src = channelSource(1);

  const live = checker.update(src, { status: 'live', videoId: vid(3), stale: true, junk: 1 });
  assert.deepEqual(live, { status: 'live', videoId: vid(3), stale: true });
  assert.equal('junk' in live, false);
  assert.deepEqual(checker.get(src), {
    result: { status: 'live', videoId: vid(3), stale: true },
    at: 500,
    fresh: true,
  });
  assert.equal(checker.isFresh(src), true);

  // Offline replaces the entry at the new timestamp.
  t = 700;
  const offline = checker.update(src, { status: 'offline', extra: 'drop' });
  assert.deepEqual(offline, { status: 'offline' });
  assert.equal(checker.get(src).at, 700);
  assert.deepEqual(checker.get(src).result, { status: 'offline' });

  // Error normalisation.
  const err = checker.update(src, { status: 'error', message: 'Custom failure', extra: 1 });
  assert.deepEqual(err, { status: 'error', message: 'Custom failure' });
  const bareErr = checker.update(src, { status: 'error' });
  assert.deepEqual(bareErr, { status: 'error', message: 'Lookup failed' });
  const badMsg = checker.update(src, { status: 'error', message: 42 });
  assert.deepEqual(badMsg, { status: 'error', message: 'Lookup failed' });

  // Live without a string videoId still normalises to a live result.
  assert.deepEqual(checker.update(src, { status: 'live', videoId: 42, stale: 'yes' }), { status: 'live' });

  // Invalid results are ignored and leave the cached entry alone.
  t = 900;
  const before = checker.get(src);
  for (const bad of [null, undefined, 'live', 42, true, {}, [], { status: 'ok' }, { status: 'LIVE' }, { status: 1 }]) {
    assert.equal(checker.update(src, bad), null, `bad=${JSON.stringify(bad)}`);
    assert.deepEqual(checker.get(src), before);
  }
  assert.equal(calls, 0);

  // update() makes check() a cache hit.
  assert.deepEqual(await checker.check(src), { status: 'live' });
  assert.equal(calls, 0);
});

test('get/isFresh: freshness follows now() and unknown sources return null/false', () => {
  let t = 1000;
  const checker = createStatusChecker({
    checkLive: async () => ({ status: 'offline' }),
    now: () => t,
  });
  const src = channelSource(1);
  const unknown = channelSource(99);

  assert.equal(checker.get(unknown), null);
  assert.equal(checker.isFresh(unknown), false);

  checker.update(src, { status: 'live', videoId: vid(4) });
  assert.deepEqual(checker.get(src), {
    result: { status: 'live', videoId: vid(4) },
    at: 1000,
    fresh: true,
  });
  assert.equal(checker.isFresh(src), true);

  t = 180999; // 179999 elapsed
  assert.equal(checker.isFresh(src), true);
  t = 181000; // 180000 elapsed exactly
  assert.equal(checker.isFresh(src), false);
  const stale = checker.get(src);
  assert.equal(stale.fresh, false);
  assert.equal(stale.at, 1000);
  assert.equal(stale.result.status, 'live');
  // A stale entry is still returned by get (just marked not fresh).
  assert.notEqual(stale, null);

  checker.update(src, { status: 'error', message: 'x' });
  t += 19999;
  assert.equal(checker.isFresh(src), true);
  t += 1;
  assert.equal(checker.isFresh(src), false);
});

test('status: check never rejects and dedupes queued identical sources', async () => {
  const gates = [];
  let calls = 0;
  const checker = createStatusChecker({
    concurrency: 1,
    checkLive: () => {
      calls++;
      const gate = deferred();
      gates.push(gate);
      return gate.promise;
    },
  });
  const s1 = channelSource(1);
  const s2 = channelSource(2);

  const p1 = checker.check(s1);
  const p1b = checker.check(s1); // deduped while queued/running
  const p2 = checker.check(s2);
  const p2b = checker.check(s2, { force: true }); // deduped too while s2 is queued
  assert.equal(p1, p1b);
  assert.equal(p2, p2b);
  assert.notEqual(p1, p2);

  await tick();
  assert.equal(calls, 1); // only s1 has started
  gates[0].reject(new Error('fail s1'));
  await tick();
  assert.equal(calls, 2); // s2 started after s1 failed
  gates[1].resolve({ status: 'live', videoId: vid(9) });

  const [r1, r1b, r2, r2b] = await Promise.all([p1, p1b, p2, p2b]);
  assert.deepEqual(r1, { status: 'error', message: 'Lookup failed' });
  assert.equal(r1, r1b);
  assert.deepEqual(r2, { status: 'live', videoId: vid(9) });
  assert.equal(r2, r2b);
  assert.equal(calls, 2);

  // Errors/results are cached; fresh checks don't call checkLive again.
  const again = await checker.check(s2);
  assert.deepEqual(again, { status: 'live', videoId: vid(9) });
  assert.equal(calls, 2);
});

