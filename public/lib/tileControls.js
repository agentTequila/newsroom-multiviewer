// Pure presentation metadata for the icon-only controls on each tile overlay.
// Shared by the browser and Node tests: no DOM access, no state.

export const OVERLAY_IDLE_MS = 3000;

// One persistent glyph per control. Active controls glow via CSS (.is-on)
// instead of swapping to a second icon.
export const TILE_ICON_PATHS = Object.freeze({
  volume: Object.freeze([
    'M11 5 6 9H3v6h3l5 4V5Z',
    'M15.5 8.5a5 5 0 0 1 0 7',
    'M18.5 5.5a9 9 0 0 1 0 13',
  ]),
  resync: Object.freeze([
    'M20 11a8 8 0 0 0-14.9-3',
    'M4 4v4h4',
    'M4 13a8 8 0 0 0 14.9 3',
    'M20 20v-4h-4',
  ]),
  focus: Object.freeze([
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z',
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
    'M12 1v4',
    'M12 19v4',
    'M1 12h4',
    'M19 12h4',
  ]),
  expand: Object.freeze([
    'M15 3h6v6',
    'M9 21H3v-6',
    'M21 3l-7 7',
    'M3 21l7-7',
  ]),
  remove: Object.freeze([
    'M6 6l12 12',
    'M18 6 6 18',
  ]),
});

// Order matters: these render left-to-right in the tile overlay.
export const TILE_CONTROLS = Object.freeze([
  Object.freeze({ action: 'listen', icon: 'volume', title: 'Unmute this channel (M)', toggle: true }),
  Object.freeze({ action: 'resync', icon: 'resync', title: 'Resync this tile (R)' }),
  Object.freeze({ action: 'focus', icon: 'focus', title: 'Make focus (F)' }),
  Object.freeze({ action: 'expand', icon: 'expand', title: 'Expand tile (E)', toggle: true }),
  Object.freeze({ action: 'remove', icon: 'remove', title: 'Remove from this tile' }),
]);

/**
 * Resolve the icon and accessible labels for a control in the current state.
 * Returns null for unknown actions.
 */
export function tileControlPresentation(action, { unmuted = false, expanded = false } = {}) {
  switch (action) {
    case 'listen':
      return unmuted
        ? { icon: 'volume', title: 'Mute this channel (M)', label: 'Mute this channel', pressed: true }
        : { icon: 'volume', title: 'Unmute this channel (M)', label: 'Unmute this channel', pressed: false };
    case 'resync':
      return { icon: 'resync', title: 'Resync this tile (R)', label: 'Resync this tile' };
    case 'focus':
      return { icon: 'focus', title: 'Make focus (F)', label: 'Make focus' };
    case 'expand':
      return expanded
        ? { icon: 'expand', title: 'Collapse tile (E)', label: 'Collapse tile', pressed: true }
        : { icon: 'expand', title: 'Expand tile (E)', label: 'Expand tile', pressed: false };
    case 'remove':
      return { icon: 'remove', title: 'Remove from this tile', label: 'Remove from this tile' };
    default:
      return null;
  }
}
