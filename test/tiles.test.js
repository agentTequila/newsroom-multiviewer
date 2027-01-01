import test from 'node:test';
import assert from 'node:assert/strict';
import { createTile } from '../public/tiles.js';

test('tile client embed fallback mounts an iframe when lookup fails and cleans it up', async () => {
  const oldDocument = globalThis.document;
  const oldWindow = globalThis.window;
  const appended = [];
  const host = {
    appendChild(el) {
      appended.push(el);
      return el;
    },
  };
  globalThis.window = { location: { origin: 'https://multi-view.pages.dev' } };
  globalThis.document = {
    hidden: false,
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        style: {},
        removed: false,
        remove() {
          this.removed = true;
        },
      };
    },
  };

  try {
    const ctrl = createTile({
      tileEl: { dataset: {} },
      playerHostEl: host,
      coverEl: {},
      statusEl: {},
      detailEl: {},
      flashEl: {},
      resolveSource: async () => ({ status: 'error' }),
      getAutoUpdate: () => false,
    });
    ctrl.setChannel({
      channelId: 'test-ch',
      name: 'Test Channel',
      source: { type: 'youtubeChannel', channelId: 'UC0123456789012345678901' },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(appended.length, 1);
    assert.match(
      appended[0].src,
      /^https:\/\/www\.youtube\.com\/embed\/live_stream\?channel=UC0123456789012345678901/,
    );
    assert.equal(ctrl.getStatus(), 'loading');

    appended[0].onload();
    assert.equal(ctrl.getStatus(), 'playing');

    ctrl.destroy();
    assert.equal(appended[0].removed, true);
  } finally {
    globalThis.document = oldDocument;
    globalThis.window = oldWindow;
  }
});
