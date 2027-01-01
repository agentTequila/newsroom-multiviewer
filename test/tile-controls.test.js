import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OVERLAY_IDLE_MS,
  TILE_CONTROLS,
  tileControlPresentation,
} from '../public/lib/tileControls.js';

test('tile controls are icon-only actions with mute-only sound', () => {
  assert.equal(OVERLAY_IDLE_MS, 3000);
  assert.deepEqual(
    TILE_CONTROLS.map((control) => control.action),
    ['listen', 'resync', 'focus', 'expand', 'remove'],
  );
  for (const control of TILE_CONTROLS) {
    assert.equal(typeof control.icon, 'string');
    assert.ok(control.icon.length > 0, `${control.action}: icon`);
    assert.equal(typeof control.title, 'string');
    assert.ok(control.title.length > 0, `${control.action}: title`);
    assert.equal('text' in control, false, `${control.action}: no visible text label`);
    assert.notEqual(control.action, 'volume');
  }
});

test('sound control toggles between unmute and mute', () => {
  const muted = tileControlPresentation('listen', { unmuted: false });
  assert.equal(muted.icon, 'soundOff');
  assert.equal(muted.title, 'Unmute this channel (M)');
  assert.equal(muted.label, 'Unmute this channel');
  assert.equal(muted.pressed, false);

  const unmuted = tileControlPresentation('listen', { unmuted: true });
  assert.equal(unmuted.icon, 'soundOn');
  assert.equal(unmuted.title, 'Mute this channel (M)');
  assert.equal(unmuted.label, 'Mute this channel');
  assert.equal(unmuted.pressed, true);
});

test('expand control reflects the expanded tile state', () => {
  assert.equal(tileControlPresentation('expand', { expanded: false }).icon, 'expand');
  assert.equal(tileControlPresentation('expand', { expanded: false }).title, 'Expand tile (E)');
  assert.equal(tileControlPresentation('expand', { expanded: true }).icon, 'collapse');
  assert.equal(tileControlPresentation('expand', { expanded: true }).title, 'Collapse tile (E)');
});

test('static tile controls expose accessible titles and labels', () => {
  for (const action of ['resync', 'focus', 'remove']) {
    const view = tileControlPresentation(action, {});
    assert.equal(view.icon, action);
    assert.ok(view.title.length > 0, `${action}: title`);
    assert.ok(view.label.length > 0, `${action}: aria-label`);
    assert.equal(view.pressed, undefined);
  }
});
