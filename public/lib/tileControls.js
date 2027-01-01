// Pure presentation metadata for the icon-only controls on each tile overlay.
// Shared by the browser and Node tests: no DOM access, no state.

export const OVERLAY_IDLE_MS = 3000;

// Order matters: these render left-to-right in the tile overlay.
export const TILE_CONTROLS = Object.freeze([
  Object.freeze({ action: 'listen', icon: 'soundOff', activeIcon: 'soundOn', title: 'Unmute this channel (M)' }),
  Object.freeze({ action: 'resync', icon: 'resync', title: 'Resync this tile (R)' }),
  Object.freeze({ action: 'focus', icon: 'focus', title: 'Make focus (F)' }),
  Object.freeze({ action: 'expand', icon: 'expand', activeIcon: 'collapse', title: 'Expand tile (E)' }),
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
        ? { icon: 'soundOn', title: 'Mute this channel (M)', label: 'Mute this channel', pressed: true }
        : { icon: 'soundOff', title: 'Unmute this channel (M)', label: 'Unmute this channel', pressed: false };
    case 'resync':
      return { icon: 'resync', title: 'Resync this tile (R)', label: 'Resync this tile' };
    case 'focus':
      return { icon: 'focus', title: 'Make focus (F)', label: 'Make focus' };
    case 'expand':
      return expanded
        ? { icon: 'collapse', title: 'Collapse tile (E)', label: 'Collapse tile' }
        : { icon: 'expand', title: 'Expand tile (E)', label: 'Expand tile' };
    case 'remove':
      return { icon: 'remove', title: 'Remove from this tile', label: 'Remove from this tile' };
    default:
      return null;
  }
}
