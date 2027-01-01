// Pure wall/store state for the Newsroom Multiviewer v2.
// Shared by the browser and Node tests: no DOM access, no Node-only APIs.

export const MAX_SLOTS = 16;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE = /^(@[A-Za-z0-9._-]+|\/(c|user)\/[A-Za-z0-9._-]+)$/;

function gridAreas(cols, rows) {
  const out = [];
  let n = 0;
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) row.push(`s${n++}`);
    out.push(row.join(' '));
  }
  return out;
}

function gridLayout(id, label, cols, rows) {
  return { id, label, group: 'Grid', slots: cols * rows, cols, rows, areas: gridAreas(cols, rows) };
}

export const LAYOUTS = [
  gridLayout('grid-1', '1', 1, 1),
  gridLayout('grid-2', '2', 2, 1),
  gridLayout('grid-4', '2×2', 2, 2),
  gridLayout('grid-6', '3×2', 3, 2),
  gridLayout('grid-9', '3×3', 3, 3),
  gridLayout('grid-12', '4×3', 4, 3),
  gridLayout('grid-16', '4×4', 4, 4),
  {
    id: 'focus-4',
    label: 'Focus 4',
    group: 'Focus',
    slots: 4,
    cols: 4,
    rows: 3,
    areas: ['s0 s0 s0 s1', 's0 s0 s0 s2', 's0 s0 s0 s3'],
  },
  {
    id: 'focus-6',
    label: 'Focus 6',
    group: 'Focus',
    slots: 6,
    cols: 3,
    rows: 3,
    areas: ['s0 s0 s1', 's0 s0 s2', 's3 s4 s5'],
  },
  {
    id: 'focus-9',
    label: 'Focus 9',
    group: 'Focus',
    slots: 9,
    cols: 4,
    rows: 3,
    areas: ['s0 s0 s1 s2', 's0 s0 s3 s4', 's5 s6 s7 s8'],
  },
];

export const LAYOUT_IDS = LAYOUTS.map((l) => l.id);

const LAYOUT_MAP = new Map(LAYOUTS.map((l) => [l.id, l]));

export function getLayout(id) {
  return (typeof id === 'string' && LAYOUT_MAP.get(id)) || null;
}

const FOCUS_FOR_GRID = new Map([
  ['grid-4', 'focus-4'],
  ['grid-6', 'focus-6'],
  ['grid-9', 'focus-9'],
]);

export function canMakeFocus(layoutId, slot) {
  const layout = getLayout(layoutId);
  if (!layout) return false;
  if (!Number.isInteger(slot) || slot < 0 || slot >= layout.slots) return false;
  if (layout.group === 'Focus') return slot !== 0;
  return FOCUS_FOR_GRID.has(layout.id);
}

export function emptyWall(layout = 'focus-4') {
  const id = getLayout(layout) ? layout : 'focus-4';
  return {
    layout: id,
    slots: Array(MAX_SLOTS).fill(null),
    selected: 0,
    expanded: null,
    unmuted: null,
  };
}

export const QUALITY_OPTIONS = ['auto', '1080p', '720p'];

export function normalizeQuality(value) {
  if (value === '1080p' || value === '720p') return value;
  return 'auto';
}

export function emptyState() {
  return {
    version: 2,
    current: emptyWall(),
    walls: [],
    custom: [],
    favorites: [],
    autoUpdate: true,
    volume: 100,
    quality: 'auto',
    homeCountry: null,
    ui: { collapsed: false },
  };
}

export function isValidSource(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return false;
  if (source.type === 'youtubeVideo') {
    return typeof source.videoId === 'string' && VIDEO_ID.test(source.videoId);
  }
  if (source.type === 'youtubeChannel') {
    if (typeof source.channelId === 'string' && CHANNEL_ID.test(source.channelId)) return true;
    return typeof source.handle === 'string' && HANDLE.test(source.handle);
  }
  return false;
}

/** Return a clean copy of a valid source (only known keys), or null. */
export function sanitizeSource(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  if (source.type === 'youtubeVideo') {
    if (typeof source.videoId === 'string' && VIDEO_ID.test(source.videoId)) {
      return { type: 'youtubeVideo', videoId: source.videoId };
    }
    return null;
  }
  if (source.type === 'youtubeChannel') {
    if (typeof source.channelId === 'string' && CHANNEL_ID.test(source.channelId)) {
      return { type: 'youtubeChannel', channelId: source.channelId };
    }
    if (typeof source.handle === 'string' && HANDLE.test(source.handle)) {
      return { type: 'youtubeChannel', handle: source.handle };
    }
  }
  return null;
}

function sameSource(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === 'youtubeVideo') return a.videoId === b.videoId;
  if (a.type === 'youtubeChannel') {
    return (a.channelId ?? null) === (b.channelId ?? null) && (a.handle ?? null) === (b.handle ?? null);
  }
  return false;
}

function cloneSnapshot(snap) {
  if (!snap) return null;
  return {
    channelId: snap.channelId,
    source: snap.source && typeof snap.source === 'object' ? { ...snap.source } : snap.source,
    name: snap.name,
    nameBn: snap.nameBn ?? null,
  };
}

function sameSnapshot(a, b) {
  return (
    !!a &&
    !!b &&
    a.channelId === b.channelId &&
    a.name === b.name &&
    (a.nameBn ?? null) === (b.nameBn ?? null) &&
    sameSource(a.source, b.source)
  );
}

export function toSnapshot(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const source = sanitizeSource(entry.source);
  return {
    channelId: entry.id,
    source: source ?? (entry.source && typeof entry.source === 'object' ? { ...entry.source } : null),
    name: entry.name,
    nameBn: entry.nameBn ?? null,
  };
}

export function sanitizeSnapshot(value, { nameMax = 80 } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { channelId, name, nameBn, source } = value;
  if (typeof channelId !== 'string' || !channelId.trim()) return null;
  if (typeof name !== 'string') return null;
  const cleanName = name.trim().slice(0, nameMax);
  if (!cleanName) return null;
  if (nameBn !== undefined && nameBn !== null && typeof nameBn !== 'string') return null;
  let cleanNameBn = null;
  if (typeof nameBn === 'string') {
    const bn = nameBn.trim().slice(0, nameMax);
    cleanNameBn = bn ? bn : null;
  }
  const cleanSource = sanitizeSource(source);
  if (!cleanSource) return null;
  return { channelId, source: cleanSource, name: cleanName, nameBn: cleanNameBn };
}

function clampSelected(selected, visible) {
  if (!Number.isInteger(selected)) return 0;
  return Math.min(Math.max(selected, 0), visible - 1);
}

function validPointer(visible, slots, v) {
  return Number.isInteger(v) && v >= 0 && v < visible && slots[v] != null ? v : null;
}

export function sanitizeWall(value, { lenient = true } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  let layout = getLayout(value.layout);
  if (!layout) {
    if (!lenient) return null;
    layout = getLayout('focus-4');
  }
  if (!lenient && !Array.isArray(value.slots)) return null;
  const rawSlots = Array.isArray(value.slots) ? value.slots : [];
  const slots = Array.from({ length: MAX_SLOTS }, (_, i) => sanitizeSnapshot(rawSlots[i]));
  const visible = layout.slots;
  return {
    layout: layout.id,
    slots,
    selected: clampSelected(value.selected, visible),
    expanded: validPointer(visible, slots, value.expanded),
    unmuted: validPointer(visible, slots, value.unmuted),
  };
}

export function newId(prefix) {
  const bytes = new Uint8Array(4);
  let filled = false;
  try {
    const c = globalThis.crypto;
    if (c && typeof c.getRandomValues === 'function') {
      c.getRandomValues(bytes);
      filled = true;
    }
  } catch {
    filled = false;
  }
  let hex = '';
  if (filled) {
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  } else {
    for (let i = 0; i < 8; i++) hex += Math.floor(Math.random() * 16).toString(16);
  }
  return `${prefix}-${hex}`;
}

function prunePointers(wall) {
  const layout = getLayout(wall.layout);
  const visible = layout ? layout.slots : 0;
  const unmuted = validPointer(visible, wall.slots, wall.unmuted);
  const expanded = validPointer(visible, wall.slots, wall.expanded);
  if (unmuted === wall.unmuted && expanded === wall.expanded) return wall;
  return { ...wall, unmuted, expanded };
}

function swapInWall(wall, a, b) {
  const slots = wall.slots.slice();
  const tmp = slots[a];
  slots[a] = slots[b];
  slots[b] = tmp;
  const move = (v) => (v === a ? b : v === b ? a : v);
  const layout = getLayout(wall.layout);
  const visible = layout ? layout.slots : 0;
  return {
    layout: wall.layout,
    slots,
    selected: clampSelected(move(wall.selected), visible),
    unmuted: move(wall.unmuted),
    expanded: move(wall.expanded),
  };
}

function wallSnapshot(wall) {
  return {
    layout: wall.layout,
    slots: Array.from({ length: MAX_SLOTS }, (_, i) => cloneSnapshot(wall.slots[i])),
  };
}

function pruneCurrentState(state, nextWall) {
  const pruned = prunePointers(nextWall);
  if (pruned === nextWall) return state;
  return { ...state, current: pruned };
}

export function reduce(state, action) {
  if (!state || typeof state !== 'object' || !action || typeof action !== 'object') return state;
  const wall = state.current;
  switch (action.type) {
    case 'select': {
      const { slot } = action;
      const layout = getLayout(wall.layout);
      const visible = layout ? layout.slots : 0;
      if (!Number.isInteger(slot) || slot < 0 || slot >= visible || slot === wall.selected) return state;
      return { ...state, current: { ...wall, selected: slot } };
    }
    case 'assign': {
      const { slot, channel } = action;
      if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_SLOTS) return state;
      if (!channel || typeof channel !== 'object') return state;
      const snapshot = sanitizeSnapshot(toSnapshot(channel));
      if (!snapshot) return state;
      const existing = wall.slots[slot];
      const same = sameSnapshot(existing, snapshot);
      if (same && wall.unmuted !== slot) return state;
      const slots = wall.slots.map((s, i) => (i === slot ? snapshot : s));
      const nextWall = {
        ...wall,
        slots,
        unmuted: wall.unmuted === slot ? null : wall.unmuted,
      };
      return { ...state, current: prunePointers(nextWall) };
    }
    case 'remove': {
      const { slot } = action;
      if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_SLOTS) return state;
      if (wall.slots[slot] == null && wall.unmuted !== slot && wall.expanded !== slot) return state;
      const slots = wall.slots.map((s, i) => (i === slot ? null : s));
      const nextWall = {
        ...wall,
        slots,
        unmuted: wall.unmuted === slot ? null : wall.unmuted,
        expanded: wall.expanded === slot ? null : wall.expanded,
      };
      return { ...state, current: prunePointers(nextWall) };
    }
    case 'swap': {
      const { a, b } = action;
      const ok = (v) => Number.isInteger(v) && v >= 0 && v < MAX_SLOTS;
      if (!ok(a) || !ok(b) || a === b) return state;
      if (wall.slots[a] === wall.slots[b] && wall.selected !== a && wall.selected !== b && wall.unmuted !== a && wall.unmuted !== b && wall.expanded !== a && wall.expanded !== b) {
        return state;
      }
      const nextWall = prunePointers(swapInWall(wall, a, b));
      const unchanged =
        nextWall.selected === wall.selected &&
        nextWall.unmuted === wall.unmuted &&
        nextWall.expanded === wall.expanded &&
        nextWall.slots.every((s, i) => s === wall.slots[i]);
      if (unchanged) return state;
      return { ...state, current: nextWall };
    }
    case 'makeFocus': {
      const { slot } = action;
      const layout = getLayout(wall.layout);
      if (!layout) return state;
      let targetLayout = null;
      if (layout.group === 'Focus') targetLayout = layout.id;
      else if (FOCUS_FOR_GRID.has(layout.id)) targetLayout = FOCUS_FOR_GRID.get(layout.id);
      if (!targetLayout) return state;
      if (!Number.isInteger(slot) || slot < 0 || slot >= layout.slots) return state;
      if (wall.slots[slot] == null) return state;
      if (targetLayout === layout.id) {
        if (slot === 0) return state;
        const nextWall = prunePointers(swapInWall(wall, 0, slot));
        return { ...state, current: nextWall };
      }
      // Grid 4/6/9 -> matching Focus layout (same slot count).
      if (slot === 0) {
        const nextWall = prunePointers({ ...wall, layout: targetLayout });
        return { ...state, current: nextWall };
      }
      const switched = { ...wall, layout: targetLayout };
      const nextWall = prunePointers(swapInWall(switched, 0, slot));
      return { ...state, current: nextWall };
    }
    case 'setLayout': {
      const { layout: layoutId } = action;
      const layout = getLayout(layoutId);
      if (!layout || layoutId === wall.layout) return state;
      const visible = layout.slots;
      const slots = wall.slots;
      const nextWall = {
        ...wall,
        layout: layoutId,
        selected: clampSelected(wall.selected, visible),
        expanded: validPointer(visible, slots, wall.expanded),
        unmuted: validPointer(visible, slots, wall.unmuted),
      };
      return { ...state, current: nextWall };
    }
    case 'toggleExpand': {
      const { slot } = action;
      const layout = getLayout(wall.layout);
      const visible = layout ? layout.slots : 0;
      if (!Number.isInteger(slot) || slot < 0 || slot >= visible || wall.slots[slot] == null) return state;
      const expanded = wall.expanded === slot ? null : slot;
      if (expanded === wall.expanded) return state;
      return { ...state, current: { ...wall, expanded } };
    }
    case 'toggleMute': {
      const { slot } = action;
      const layout = getLayout(wall.layout);
      const visible = layout ? layout.slots : 0;
      if (!Number.isInteger(slot) || slot < 0 || slot >= visible || wall.slots[slot] == null) return state;
      const unmuted = wall.unmuted === slot ? null : slot;
      if (unmuted === wall.unmuted) return state;
      return { ...state, current: { ...wall, unmuted } };
    }
    case 'setVolume': {
      const { volume } = action;
      if (!Number.isInteger(volume) || volume < 0 || volume > 100 || volume === state.volume) return state;
      return { ...state, volume };
    }
    case 'setQuality': {
      const quality = normalizeQuality(action.quality);
      if (quality === (state.quality || 'auto')) return state;
      return { ...state, quality };
    }
    case 'toggleAutoUpdate':
      return { ...state, autoUpdate: !state.autoUpdate };
    case 'toggleCollapsed': {
      const ui = state.ui && typeof state.ui === 'object' ? state.ui : {};
      return { ...state, ui: { ...ui, collapsed: !ui.collapsed } };
    }
    case 'setHomeCountry': {
      const { country } = action;
      if (country === null) {
        if (state.homeCountry === null) return state;
        return { ...state, homeCountry: null };
      }
      if (typeof country !== 'string') return state;
      const code = country.toUpperCase();
      if (!/^[A-Z]{2}$/.test(code)) return state;
      if (state.homeCountry === code) return state;
      return { ...state, homeCountry: code };
    }
    case 'toggleFavorite': {
      const { id } = action;
      if (typeof id !== 'string') return state;
      const favId = id.trim();
      if (!favId) return state;
      const favorites = Array.isArray(state.favorites) ? state.favorites : [];
      if (favorites.includes(favId)) {
        return { ...state, favorites: favorites.filter((f) => f !== favId) };
      }
      if (favorites.length >= 200) return state;
      return { ...state, favorites: [...favorites, favId] };
    }
    case 'addCustom': {
      const { record } = action;
      if (!record || typeof record !== 'object' || Array.isArray(record)) return state;
      const { id, name } = record;
      if (typeof id !== 'string' || !/^custom-\S+$/.test(id)) return state;
      if (typeof name !== 'string') return state;
      const cleanName = name.trim();
      if (!cleanName || cleanName.length > 60) return state;
      const source = sanitizeSource(record.source);
      if (!source) return state;
      const custom = Array.isArray(state.custom) ? state.custom : [];
      if (custom.length >= 100) return state;
      if (custom.some((c) => c.id === id)) return state;
      return { ...state, custom: [...custom, { id, name: cleanName, source }] };
    }
    case 'deleteCustom': {
      const { id } = action;
      if (typeof id !== 'string' || !id) return state;
      const custom = Array.isArray(state.custom) ? state.custom : [];
      const customNext = custom.filter((c) => c.id !== id);
      let changed = customNext.length !== custom.length;

      const purgeSlots = (slots) => {
        let slotsChanged = false;
        const next = slots.map((s) => {
          if (s && s.channelId === id) {
            slotsChanged = true;
            return null;
          }
          return s;
        });
        return slotsChanged ? next : null;
      };

      let current = wall;
      const purgedCurrent = purgeSlots(wall.slots);
      if (purgedCurrent) {
        changed = true;
        current = prunePointers({ ...wall, slots: purgedCurrent });
      }
      const walls = Array.isArray(state.walls) ? state.walls : [];
      let wallsChanged = false;
      const wallsNext = walls.map((entry) => {
        if (!entry || !entry.wall || !Array.isArray(entry.wall.slots)) return entry;
        const purged = purgeSlots(entry.wall.slots);
        if (!purged) return entry;
        wallsChanged = true;
        return { ...entry, wall: { ...entry.wall, slots: purged } };
      });
      if (wallsChanged) changed = true;
      if (!changed) return state;
      const nextState = { ...state, current, custom: customNext };
      if (wallsChanged) nextState.walls = wallsNext;
      return nextState;
    }
    case 'hydrate': {
      const catalog = Array.isArray(action.catalog) ? action.catalog : [];
      const custom = Array.isArray(action.custom) ? action.custom : [];
      const fresh = new Map();
      for (const entry of [...catalog, ...custom]) {
        if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id) continue;
        const snap = sanitizeSnapshot(toSnapshot(entry));
        if (snap) fresh.set(entry.id, snap);
      }

      const hydrateSlots = (slots) => {
        let slotsChanged = false;
        const next = slots.map((current) => {
          if (!current) return null;
          const updated = fresh.get(current.channelId);
          if (!updated) return current;
          if (sameSnapshot(current, updated)) return current;
          slotsChanged = true;
          return cloneSnapshot(updated);
        });
        return slotsChanged ? next : null;
      };

      const currentSlots = hydrateSlots(wall.slots);
      let nextCurrent = wall;
      if (currentSlots) {
        nextCurrent = prunePointers({ ...wall, slots: currentSlots });
      } else {
        nextCurrent = prunePointers(wall);
      }
      let currentChanged = nextCurrent !== wall;

      const walls = Array.isArray(state.walls) ? state.walls : [];
      let wallsChanged = false;
      const wallsNext = walls.map((entry) => {
        if (!entry || !entry.wall || !Array.isArray(entry.wall.slots)) return entry;
        const nextSlots = hydrateSlots(entry.wall.slots);
        if (!nextSlots) return entry;
        wallsChanged = true;
        return { ...entry, wall: { ...entry.wall, slots: nextSlots } };
      });

      if (!currentChanged && !wallsChanged) return state;
      const nextState = { ...state, current: nextCurrent };
      if (wallsChanged) nextState.walls = wallsNext;
      return nextState;
    }
    case 'saveWall': {
      const { name: rawName, id: suppliedId, now: suppliedNow } = action;
      if (typeof rawName !== 'string') return state;
      const name = rawName.trim();
      if (!name || name.length > 60) return state;
      const now = Number.isFinite(suppliedNow) ? suppliedNow : Date.now();
      const walls = Array.isArray(state.walls) ? state.walls : [];
      const lower = name.toLowerCase();
      const existingIndex = walls.findIndex((w) => w && typeof w.name === 'string' && w.name.toLowerCase() === lower);
      const wallData = wallSnapshot(wall);
      if (existingIndex >= 0) {
        const existing = walls[existingIndex];
        const wallsNext = walls.map((w, i) =>
          i === existingIndex ? { ...existing, name, savedAt: now, wall: wallData } : w,
        );
        return { ...state, walls: wallsNext };
      }
      if (walls.length >= 30) return state;
      const id = typeof suppliedId === 'string' && suppliedId ? suppliedId : newId('wall');
      return { ...state, walls: [...walls, { id, name, savedAt: now, wall: wallData }] };
    }
    case 'deleteWall': {
      const { id } = action;
      if (typeof id !== 'string' || !id) return state;
      const walls = Array.isArray(state.walls) ? state.walls : [];
      const wallsNext = walls.filter((w) => !w || w.id !== id);
      if (wallsNext.length === walls.length) return state;
      return { ...state, walls: wallsNext };
    }
    case 'openWall': {
      const { id } = action;
      if (typeof id !== 'string' || !id) return state;
      const walls = Array.isArray(state.walls) ? state.walls : [];
      const entry = walls.find((w) => w && w.id === id);
      if (!entry || !entry.wall) return state;
      const saved = sanitizeWall(entry.wall);
      if (!saved) return state;
      const nextWall = {
        layout: saved.layout,
        slots: Array.from({ length: MAX_SLOTS }, (_, i) => cloneSnapshot(saved.slots[i])),
        selected: 0,
        expanded: null,
        unmuted: null,
      };
      return { ...state, current: nextWall };
    }
    case 'replaceWall': {
      const saved = sanitizeWall(action.wall);
      if (!saved) return state;
      const nextWall = {
        layout: saved.layout,
        slots: saved.slots,
        selected: 0,
        expanded: null,
        unmuted: null,
      };
      return { ...state, current: nextWall };
    }
    default:
      return state;
  }
}

