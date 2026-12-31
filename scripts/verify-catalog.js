// Verify that every built-in channel currently resolves to a live video.
// Usage: npm run verify-catalog   (exit code 1 if any channel fails)

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createResolver } from '../src/resolver.js';
import { createCatalog } from '../src/catalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = createCatalog({
  channelsFile: path.join(root, 'data', 'channels.json'),
  customFile: path.join(root, 'data', 'custom-channels.json'),
});
const resolver = createResolver();

const sections = await catalog.getSections();
const channels = sections.flatMap((section) => section.channels);
const results = new Array(channels.length);

let next = 0;
async function worker() {
  while (next < channels.length) {
    const index = next++;
    const channel = channels[index];
    let result;
    try {
      result = await resolver.resolve(channel.source);
    } catch (err) {
      result = { status: 'error', message: err && err.message ? err.message : String(err) };
    }
    results[index] = { channel, result };
  }
}

await Promise.all(Array.from({ length: 4 }, worker));

let ok = 0;
let failed = 0;
for (const { channel, result } of results) {
  if (result.status === 'live') {
    ok++;
    console.log(`OK   ${channel.name} (${channel.section}) ${result.videoId}`);
  } else {
    failed++;
    console.log(`FAIL ${channel.name} (${channel.section}) ${result.status}${result.message ? ' ' + result.message : ''}`);
  }
}

console.log(`\nSummary: ${ok} OK, ${failed} FAIL (${channels.length} channels)`);
process.exit(failed > 0 ? 1 : 0);
