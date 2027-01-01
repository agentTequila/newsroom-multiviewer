// Local storage load/save, state sanitising, v1 migration, and backup export/import.
// Shared by the browser and Node tests: no Node-only APIs beyond TextEncoder.

import {
  MAX_SLOTS,
  emptyState,
  emptyWall,
  getLayout,
  newId,
  normalizeQuality,
  sanitizeSnapshot,
  sanitizeSource,
  sanitizeWall,
} from './state.js';

export const STORAGE_KEY = 'newsroom-multiviewer/v2';
export const V1_KEY = 'newsroom-multiviewer/v1';

const MAX_BACKUP_BYTES = 1048576; // 1 MiB
const WALL_LIMIT = 30;
const CUSTOM_LIMIT = 100;
const FAVORITES_LIMIT = 200;

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function sanitizeWalls(raw) {
  const walls = [];
  if (!Array.isArray(raw)) return walls;
  const seenIds = new Set();
  const freshId = () => {
    let id;
    do {
      id = newId('wall');
    } while (seenIds.has(id));
    return id;
  };
  for (const item of raw) {
    if (walls.length >= WALL_LIMIT) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (typeof item.name !== 'string') continue;
    const name = item.name.trim();
    if (!name || name.length > 60) continue;
    if (typeof item.savedAt !== 'number' || !Number.isFinite(item.savedAt)) continue;
    const rw = item.wall;
    if (!rw || typeof rw !== 'object' || Array.isArray(rw)) continue;
    if (!getLayout(rw.layout)) continue;
    const rawSlots = Array.isArray(rw.slots) ? rw.slots : [];
    const slots = Array.from({ length: MAX_SLOTS }, (_, i) => sanitizeSnapshot(rawSlots[i]));
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : freshId();
    if (seenIds.has(id)) id = freshId();
    seenIds.add(id);
    walls.push({ id, name, savedAt: item.savedAt, wall: { layout: rw.layout, slots } });
  }
  return walls;
}

function sanitizeCustom(raw) {
  const custom = [];
  if (!Array.isArray(raw)) return custom;
  const seen = new Set();
  for (const item of raw) {
    if (custom.length >= CUSTOM_LIMIT) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = typeof item.id === 'string' ? item.id : '';
    if (!/^custom-\S+$/.test(id)) continue;
    if (seen.has(id)) continue;
    if (typeof item.name !== 'string') continue;
    const name = item.name.trim();
    if (!name || name.length > 60) continue;
    const source = sanitizeSource(item.source);
    if (!source) continue;
    seen.add(id);
    custom.push({ id, name, source });
  }
  return custom;
}

function sanitizeFavorites(raw) {
  const favorites = [];
  if (!Array.isArray(raw)) return favorites;
  const seen = new Set();
  for (const item of raw) {
    if (favorites.length >= FAVORITES_LIMIT) break;
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    favorites.push(id);
  }
  return favorites;
}

export function sanitizeState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const defaults = emptyState();
  const current = sanitizeWall(value.current) ?? emptyWall();

  const autoUpdate = typeof value.autoUpdate === 'boolean' ? value.autoUpdate : defaults.autoUpdate;
  const volume =
    Number.isInteger(value.volume) && value.volume >= 0 && value.volume <= 100
      ? value.volume
      : defaults.volume;
  const quality = normalizeQuality(value.quality);
  const homeCountry =
    typeof value.homeCountry === 'string' && /^[A-Z]{2}$/.test(value.homeCountry)
      ? value.homeCountry
      : null;
  let collapsed = false;
  if (value.ui && typeof value.ui === 'object' && !Array.isArray(value.ui)) {
    collapsed = value.ui.collapsed === true;
  }

  return {
    version: 2,
    current,
    walls: sanitizeWalls(value.walls),
    custom: sanitizeCustom(value.custom),
    favorites: sanitizeFavorites(value.favorites),
    autoUpdate,
    volume,
    quality,
    homeCountry,
    ui: { collapsed },
  };
}

export function serializeState(state) {
  return JSON.stringify(state);
}

export function saveToStorage(storage, state) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    const text = serializeState(state);
    if (typeof text !== 'string') return false;
    storage.setItem(STORAGE_KEY, text);
    return true;
  } catch {
    return false;
  }
}

const V1_LAYOUTS = { 1: 'grid-1', 2: 'grid-2', 4: 'grid-4', 6: 'grid-6', 9: 'grid-9' };

export function migrateV1(raw) {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.layout !== 'number' || !hasOwn(V1_LAYOUTS, value.layout)) return null;
  const layout = V1_LAYOUTS[value.layout];
  const layoutDef = getLayout(layout);
  if (!layoutDef) return null;
  const visible = layoutDef.slots;

  const rawSlots = Array.isArray(value.slots) ? value.slots.slice(0, 9) : [];
  const slots = Array.from({ length: MAX_SLOTS }, (_, i) => sanitizeSnapshot(rawSlots[i]));
  const pointer = (v) => (Number.isInteger(v) && v >= 0 && v < visible && slots[v] != null ? v : null);

  const state = emptyState();
  state.current = {
    layout,
    slots,
    selected:
      Number.isInteger(value.selected) && value.selected >= 0 && value.selected < visible
        ? value.selected
        : 0,
    expanded: pointer(value.expanded),
    unmuted: pointer(value.unmuted),
  };
  state.ui = { collapsed: value.collapsed === true };
  return state;
}

export function loadInitial(storage) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return emptyState();

    let raw2;
    try {
      raw2 = storage.getItem(STORAGE_KEY);
    } catch {
      return emptyState();
    }
    if (typeof raw2 === 'string') {
      try {
        const state = sanitizeState(JSON.parse(raw2));
        if (state) return state;
      } catch {
        // corrupt v2: treat as absent
      }
    }

    let raw1;
    try {
      raw1 = storage.getItem(V1_KEY);
    } catch {
      return emptyState();
    }
    if (typeof raw1 === 'string') {
      let migrated = null;
      try {
        migrated = migrateV1(JSON.parse(raw1));
      } catch {
        migrated = null;
      }
      if (migrated) {
        try {
          if (typeof storage.setItem === 'function') {
            storage.setItem(STORAGE_KEY, serializeState(migrated));
          }
        } catch {
          // best effort
        }
        return migrated;
      }
    }
    return emptyState();
  } catch {
    return emptyState();
  }
}

export function exportBackup(state, now = Date.now()) {
  const t = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
  let exportedAt;
  try {
    exportedAt = new Date(t).toISOString();
  } catch {
    exportedAt = new Date().toISOString();
  }
  return {
    app: 'newsroom-multiviewer',
    version: 2,
    exportedAt,
    data: sanitizeState(state) ?? emptyState(),
  };
}

export function importBackup(text) {
  try {
    if (typeof text !== 'string') return { ok: false, error: 'Backup file must be text.' };
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > MAX_BACKUP_BYTES) {
      return { ok: false, error: 'Backup file is too large (max 1 MiB).' };
    }
    let json = text;
    if (json.charCodeAt(0) === 0xfeff) json = json.slice(1);
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch {
      return { ok: false, error: 'That file is not valid JSON.' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'This is not a Newsroom Multiviewer backup file.' };
    }
    if (parsed.app !== 'newsroom-multiviewer') {
      return { ok: false, error: 'This is not a Newsroom Multiviewer backup file.' };
    }
    if (parsed.version !== 2) {
      return { ok: false, error: 'This backup version is not supported.' };
    }
    if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
      return { ok: false, error: 'The backup data is missing or invalid.' };
    }
    const state = sanitizeState(parsed.data);
    if (!state) return { ok: false, error: 'The backup data is missing or invalid.' };
    return { ok: true, state };
  } catch {
    return { ok: false, error: 'This backup file could not be read.' };
  }
}
