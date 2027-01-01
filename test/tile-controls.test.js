import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OVERLAY_IDLE_MS,
  TILE_CONTROLS,
  TILE_ICON_PATHS,
  tileControlPresentation,
} from '../public/lib/tileControls.js';

test('tile controls are icon-only actions with a single volume icon', () => {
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
    assert.equal('activeIcon' in control, false, `${control.action}: no swapped icon`);
    assert.equal('text' in control, false, `${control.action}: no visible text label`);
    assert.notEqual(control.action, 'volume');
    assert.ok(Array.isArray(TILE_ICON_PATHS[control.icon]), `${control.action}: icon paths exist`);
    assert.ok(TILE_ICON_PATHS[control.icon].length > 0, `${control.action}: icon paths non-empty`);
  }
  assert.equal(TILE_CONTROLS.find((control) => control.action === 'listen').icon, 'volume');
  assert.equal(TILE_CONTROLS.find((control) => control.action === 'expand').icon, 'expand');
});

test('sound control keeps one volume icon and toggles its active state', () => {
  assert.deepEqual(tileControlPresentation('listen', { unmuted: false }), {
    icon: 'volume',
    title: 'Unmute this channel (M)',
    label: 'Unmute this channel',
    pressed: false,
  });
  assert.deepEqual(tileControlPresentation('listen', { unmuted: true }), {
    icon: 'volume',
    title: 'Mute this channel (M)',
    label: 'Mute this channel',
    pressed: true,
  });
});

test('expand control keeps one expand icon and toggles its active state', () => {
  assert.deepEqual(tileControlPresentation('expand', { expanded: false }), {
    icon: 'expand',
    title: 'Expand tile (E)',
    label: 'Expand tile',
    pressed: false,
  });
  assert.deepEqual(tileControlPresentation('expand', { expanded: true }), {
    icon: 'expand',
    title: 'Collapse tile (E)',
    label: 'Collapse tile',
    pressed: true,
  });
});

test('focus icon is visually distinct from the expand icon', () => {
  assert.ok(TILE_ICON_PATHS.focus.length > 0);
  assert.ok(TILE_ICON_PATHS.expand.length > 0);
  assert.notDeepEqual(TILE_ICON_PATHS.focus, TILE_ICON_PATHS.expand);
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
