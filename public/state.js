// Pure UI state for the multiviewer wall: defaults, reducer, persistence.
// No DOM access here, so this module is also exercised directly by Node tests.

export const STORAGE_KEY = 'newsroom-multiviewer/v1';
export const MAX_SLOTS = 9;
export const LAYOUTS = [1, 2, 4, 6, 9];
// cols, rows for each layout value
export const LAYOUT_GRID = { 1: [1, 1], 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE = /^(@[A-Za-z0-9._-]+|\/(c|user)\/[A-Za-z0-9._-]+)$/;

export function emptyState() {
  return {
    layout: 4,
    slots: Array(MAX_SLOTS).fill(null),
    selected: 0,
    expanded: null,
    collapsed: false,
    unmuted: null,
  };
}

export function toSnapshot(channel) {
  return {
    channelId: channel.id,
    source: { ...channel.source },
    name: channel.name,
    nameBn: channel.nameBn ?? null,
  };
}

export function createInitialState(catalog) {
  const state = emptyState();
  const section = catalog?.sections?.find((s) => s.id === 'bd-news');
  const first = section?.channels ?? [];
  first.slice(0, 4).forEach((channel, i) => {
    state.slots[i] = toSnapshot(channel);
  });
  return state;
}

function isValidSourceShape(source) {
  if (!source || typeof source !== 'object') return false;
  if (source.type === 'youtubeVideo') {
    return typeof source.videoId === 'string' && VIDEO_ID.test(source.videoId);
  }
  if (source.type === 'youtubeChannel') {
    if (typeof source.channelId === 'string' && CHANNEL_ID.test(source.channelId)) return true;
    return typeof source.handle === 'string' && HANDLE.test(source.handle);
  }
  return false;
}

function sanitizeSource(source) {
  if (source.type === 'youtubeVideo') return { type: 'youtubeVideo', videoId: source.videoId };
  if (typeof source.channelId === 'string') return { type: 'youtubeChannel', channelId: source.channelId };
  return { type: 'youtubeChannel', handle: source.handle };
}

export function sourceKey(source) {
  if (source.type === 'youtubeVideo') return `video:${source.videoId}`;
  if (typeof source.channelId === 'string' && source.channelId) return `channel:${source.channelId}`;
  return `handle:${source.handle}`;
}

export function sameSource(a, b) {
  return !!a && !!b && sourceKey(a) === sourceKey(b);
}

function sameSnapshot(a, b) {
  return (
    a.channelId === b.channelId &&
    a.name === b.name &&
    a.nameBn === b.nameBn &&
    sameSource(a.source, b.source)
  );
}

function hasChannel(state, slot) {
  return Number.isInteger(slot) && slot >= 0 && slot < state.layout && state.slots[slot] != null;
}

export function reduce(state, action) {
  switch (action?.type) {
    case 'select': {
      const { slot } = action;
      if (!Number.isInteger(slot) || slot < 0 || slot >= state.layout || slot === state.selected) return state;
      return { ...state, selected: slot };
    }
    case 'assign': {
      const { slot, channel } = action;
      if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_SLOTS || !channel) return state;
      const snapshot = toSnapshot(channel);
      return {
        ...state,
        slots: state.slots.map((s, i) => (i === slot ? snapshot : s)),
        unmuted: state.unmuted === slot ? null : state.unmuted,
      };
    }
    case 'remove': {
      const { slot } = action;
      if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_SLOTS || state.slots[slot] == null) return state;
      return {
        ...state,
        slots: state.slots.map((s, i) => (i === slot ? null : s)),
        unmuted: state.unmuted === slot ? null : state.unmuted,
        expanded: state.expanded === slot ? null : state.expanded,
      };
    }
    case 'setLayout': {
      const { layout } = action;
      if (!LAYOUTS.includes(layout) || layout === state.layout) return state;
      return {
        ...state,
        layout,
        selected: Math.min(state.selected, layout - 1),
        expanded: state.expanded !== null && state.expanded >= layout ? null : state.expanded,
        unmuted: state.unmuted !== null && state.unmuted >= layout ? null : state.unmuted,
      };
    }
    case 'toggleExpand': {
      const { slot } = action;
      if (!hasChannel(state, slot)) return state;
      return { ...state, expanded: state.expanded === slot ? null : slot };
    }
    case 'toggleCollapsed':
      return { ...state, collapsed: !state.collapsed };
    case 'toggleMute': {
      const { slot } = action;
      if (!hasChannel(state, slot)) return state;
      return { ...state, unmuted: state.unmuted === slot ? null : slot };
    }
    case 'hydrate': {
      const { catalog } = action;
      if (!catalog) return state;
      const custom = catalog.custom ?? [];
      const customIds = new Set(custom.map((c) => c.id));
      const map = new Map();
      for (const section of catalog.sections ?? []) {
        for (const channel of section.channels ?? []) map.set(channel.id, channel);
      }
      for (const record of custom) map.set(record.id, record);

      let changed = false;
      const slots = state.slots.map((current) => {
        if (!current) return null;
        if (current.channelId.startsWith('custom-') && !customIds.has(current.channelId)) {
          changed = true;
          return null;
        }
        const fresh = map.get(current.channelId);
        if (!fresh) return current;
        const next = toSnapshot(fresh);
        if (sameSnapshot(current, next)) return current;
        changed = true;
        return next;
      });
      if (!changed) return state;

      let { unmuted, expanded } = state;
      if (unmuted !== null && slots[unmuted] == null) unmuted = null;
      if (expanded !== null && slots[expanded] == null) expanded = null;
      return { ...state, slots, unmuted, expanded };
    }
    default:
      return state;
  }
}

function sanitizeSnapshot(value) {
  if (!value || typeof value !== 'object') return null;
  const { channelId, name, nameBn, source } = value;
  if (typeof channelId !== 'string' || !channelId) return null;
  if (typeof name !== 'string') return null;
  if (nameBn !== undefined && nameBn !== null && typeof nameBn !== 'string') return null;
  if (!isValidSourceShape(source)) return null;
  return { channelId, source: sanitizeSource(source), name, nameBn: nameBn ?? null };
}

export function loadState(raw) {
  if (typeof raw !== 'string') return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const layout = LAYOUTS.includes(parsed.layout) ? parsed.layout : 4;
  const rawSlots = Array.isArray(parsed.slots) ? parsed.slots : [];
  const slots = Array.from({ length: MAX_SLOTS }, (_, i) => sanitizeSnapshot(rawSlots[i]));

  const visibleIndex = (v) => {
    if (!Number.isInteger(v) || v < 0 || v >= layout) return null;
    return slots[v] != null ? v : null;
  };

  return {
    layout,
    slots,
    selected: Number.isInteger(parsed.selected) && parsed.selected >= 0 && parsed.selected < layout
      ? parsed.selected
      : 0,
    expanded: visibleIndex(parsed.expanded),
    collapsed: parsed.collapsed === true,
    unmuted: visibleIndex(parsed.unmuted),
  };
}

export function serializeState(state) {
  return JSON.stringify(state);
}
