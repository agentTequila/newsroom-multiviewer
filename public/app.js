// Newsroom Multiviewer v2 — browser app.
// All personal data stays in this browser's localStorage. The only network
// calls are the static catalogue and the same-origin /api/* Function.

import { LAYOUTS, getLayout, canMakeFocus, toSnapshot, newId, reduce } from './lib/state.js';
import { loadInitial, saveToStorage, exportBackup, importBackup } from './lib/storage.js';
import { encodeShare, decodeShare } from './lib/share.js';
import { createStatusChecker } from './lib/status.js';
import { PRESETS, buildSidebar, customList, countries, countryName, buildPreset } from './lib/catalog.js';
import { parseYouTubeInput, isValidSource, sourceKey } from './lib/youtube.js';
import { OVERLAY_IDLE_MS, TILE_CONTROLS, TILE_ICON_PATHS, tileControlPresentation } from './lib/tileControls.js';
import { createTile } from './tiles.js';

// ---------------------------------------------------------------------------
// Tiny DOM helpers (all user/catalogue text goes through textContent)
// ---------------------------------------------------------------------------
const byId = (id) => document.getElementById(id);

function appendChildren(node, children) {
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'attrs') {
      for (const [ak, av] of Object.entries(v)) {
        if (av === undefined || av === null || av === false) continue;
        node.setAttribute(ak, av === true ? '' : String(av));
      }
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k in node) {
      try { node[k] = v; } catch { node.setAttribute(k, String(v)); }
    } else {
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  appendChildren(node, children);
  return node;
}

function monogram(name) {
  const chars = Array.from(String(name || '').trim());
  return chars.length ? chars[0].toUpperCase() : '?';
}

function setSelectOptions(select, items, firstLabel) {
  const sig = JSON.stringify(items);
  if (select.dataset.sig !== sig) {
    const first = h('option', { value: '', text: firstLabel });
    select.replaceChildren(first, ...items.map((it) => h('option', { value: it.code, text: it.name })));
    select.dataset.sig = sig;
  }
}

// ---------------------------------------------------------------------------
// In-memory app context
// ---------------------------------------------------------------------------
let store = null;
let screen = 'picker';
let catalog = null;
let catalogError = false;
let detectedCountry = null;
let sidebar = { query: '', category: 'all', country: '' };
let presetBusy = null;
let pickerNoticeText = '';
let sharedWall = null;
let wallNoticeText = '';
let wallNoticeTimer = null;
let dragPayload = null;
let dragHoverTile = null;
let sidebarDotTimer = null;
let sidebarStatusTimer = null;
let toastTimer = null;
let storageWarned = false;
let tiles = [];
let tileStates = Array.from({ length: 16 }, () => ({ visible: false, key: null }));
let statusChecker = null;
let autoDefaultPending = false;
let autoDefaultStarted = false;
let geoDone = false;
const defaultDescriptions = new Map();
const LOCAL_FOCUS_CHANNEL_ID = 'channel-one-news';
const LOCAL_DEFAULT_LAYOUT = 'focus-6';
const LOCAL_DEFAULT_SLOTS = 6;

const layoutDef = () => getLayout(store.current.layout);
const visibleSlotCount = () => layoutDef().slots;
const hasAssigned = () => store.current.slots.some(Boolean);
const isNarrow = () => window.matchMedia('(max-width: 900px)').matches;
const snapshotKey = (snap) => JSON.stringify([snap.channelId, snap.name, snap.nameBn ?? null, snap.source]);

function showToast(text, ms = 4500) {
  const node = byId('toast');
  node.textContent = text;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, ms);
}

function persist() {
  if (saveToStorage(window.localStorage, store)) return;
  if (!storageWarned) {
    storageWarned = true;
    showToast("This browser can't save changes — your wall will be lost when you close this tab.", 7000);
  }
}

function setImportError(text) {
  for (const id of ['import-error', 'backup-error']) {
    const node = byId(id);
    if (!node) continue;
    node.textContent = text || '';
    node.hidden = !text;
  }
}

function clearHash() {
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Function API calls (same-origin, stateless)
// ---------------------------------------------------------------------------
async function apiLive(source, { force = false } = {}) {
  try {
    const res = await fetch('/api/live', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source, force: force === true }),
    });
    if (!res.ok) return { status: 'error', message: `Lookup failed (${res.status})` };
    const data = await res.json();
    if (!data || typeof data !== 'object') return { status: 'error', message: 'Lookup failed' };
    if (data.status === 'live' && typeof data.videoId === 'string' && data.videoId) {
      return { status: 'live', videoId: data.videoId, ...(data.stale === true ? { stale: true } : {}) };
    }
    if (data.status === 'offline') return { status: 'offline' };
    return { status: 'error', message: typeof data.message === 'string' ? data.message : 'Lookup failed' };
  } catch {
    return { status: 'error', message: 'Network error' };
  }
}

async function apiVideoChannel(videoId) {
  try {
    const res = await fetch('/api/video-channel', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ videoId }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const src = data && data.source;
    if (!src || src.type !== 'youtubeChannel') return null;
    if (typeof src.channelId === 'string' && /^UC[A-Za-z0-9_-]{22}$/.test(src.channelId)) {
      return { type: 'youtubeChannel', channelId: src.channelId };
    }
    if (typeof src.handle === 'string' && /^(@[A-Za-z0-9._-]+|\/(c|user)\/[A-Za-z0-9._-]+)$/.test(src.handle)) {
      return { type: 'youtubeChannel', handle: src.handle };
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Tiles (16 fixed slots; hidden slots keep assignments but lose their players)
// ---------------------------------------------------------------------------
const SVG_NS = 'http://www.w3.org/2000/svg';

function iconSvg(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.dataset.icon = name;
  for (const d of TILE_ICON_PATHS[name] || []) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function setControlView(tile, action, view) {
  const btn = tile.buttons[action];
  if (!btn || !view) return;
  btn.title = view.title;
  btn.setAttribute('aria-label', view.label);
  if (view.pressed !== undefined) {
    btn.setAttribute('aria-pressed', view.pressed ? 'true' : 'false');
    btn.classList.toggle('is-on', view.pressed === true);
  }
}

function buildTiles() {
  const grid = byId('grid');
  grid.replaceChildren();
  tiles = [];
  for (let i = 0; i < 16; i++) {
    const statusEl = h('span', { class: 'cover-status', attrs: { 'aria-live': 'polite' } });
    const detailEl = h('span', { class: 'cover-detail' });
    const coverEl = h('div', { class: 'tile-cover' }, statusEl, detailEl);
    const playerHostEl = h('div', { class: 'tile-player' });
    const shieldEl = h('div', { class: 'tile-shield', attrs: { 'aria-hidden': 'true' } });
    const flashEl = h('div', { class: 'tile-flash', hidden: true });
    const nameEl = h('span', { class: 'tile-name' });
    const buttons = {};
    for (const control of TILE_CONTROLS) {
      const view = tileControlPresentation(control.action, {});
      const attrs = { title: view.title, 'aria-label': view.label };
      if (view.pressed !== undefined) attrs['aria-pressed'] = view.pressed ? 'true' : 'false';
      buttons[control.action] = h('button', {
        class: 'tile-btn', type: 'button', dataset: { action: control.action }, attrs,
      }, iconSvg(view.icon));
    }
    const overlayEl = h('div', { class: 'tile-overlay' },
      h('div', { class: 'tile-overlay-top' },
        nameEl,
        h('div', { class: 'tile-overlay-actions' }, TILE_CONTROLS.map((control) => buttons[control.action])),
      ));
    const root = h('div', {
      class: 'tile', hidden: true,
      dataset: { slot: String(i), status: 'placeholder' },
      attrs: { role: 'group', 'aria-label': `Tile ${i + 1}` },
    }, playerHostEl, shieldEl, coverEl, flashEl, overlayEl);
    // Fade controls to 50% after idle so they stay out of the way; wake on interaction.
    let overlayIdleTimer = null;
    const wakeOverlay = () => {
      overlayEl.classList.remove('is-idle');
      if (overlayIdleTimer) clearTimeout(overlayIdleTimer);
      overlayIdleTimer = setTimeout(() => { overlayEl.classList.add('is-idle'); }, OVERLAY_IDLE_MS);
    };
    root.addEventListener('pointermove', wakeOverlay);
    root.addEventListener('pointerdown', wakeOverlay);
    root.addEventListener('focusin', wakeOverlay);
    root.addEventListener('keydown', wakeOverlay);
    wakeOverlay();
    grid.appendChild(root);

    const ctrl = createTile({
      tileEl: root, playerHostEl, coverEl, statusEl, detailEl, flashEl,
      resolveSource: async (snapshot, { force }) => apiLive(snapshot.source, { force }),
      getAutoUpdate: () => store.autoUpdate,
      getQuality: () => store.quality || 'auto',
    });
    tiles.push({ root, playerHostEl, coverEl, statusEl, detailEl, flashEl, nameEl, buttons, focusBtn: buttons.focus, overlayEl, ctrl });
  }
}

// ---------------------------------------------------------------------------
// Lookups and static rendering
// ---------------------------------------------------------------------------
function findEntry(id) {
  if (catalog) {
    const found = catalog.find((c) => c.id === id);
    if (found) return found;
  }
  return store.custom.find((c) => c.id === id) || null;
}

function localNewsCountries() {
  return countries((catalog || []).filter((c) => Array.isArray(c.categories) && c.categories.includes('news')));
}

function effectiveHomeCountry() {
  const covered = new Set(localNewsCountries().map((c) => c.code));
  if (store.homeCountry) return store.homeCountry;
  if (detectedCountry && covered.has(detectedCountry)) return detectedCountry;
  return null;
}

function renderLocalSelect() {
  const sel = byId('local-country');
  const items = localNewsCountries();
  setSelectOptions(sel, items, 'Choose country');
  const wanted = effectiveHomeCountry();
  sel.value = wanted && items.some((i) => i.code === wanted) ? wanted : '';
  sel.disabled = !!presetBusy;
}

function renderPicker() {
  renderLocalSelect();
  const lastBtn = byId('open-last-wall-btn');
  const lastSummary = byId('last-wall-summary');
  const assignedCount = store.current.slots.filter(Boolean).length;
  lastBtn.hidden = assignedCount === 0;
  if (assignedCount > 0) {
    lastSummary.textContent = `${assignedCount} channel${assignedCount === 1 ? '' : 's'} · ${layoutDef().label}`;
  } else {
    lastSummary.textContent = '';
  }

  const shared = byId('shared-card');
  shared.hidden = !sharedWall;
  if (sharedWall) {
    const n = sharedWall.slots.filter(Boolean).length;
    byId('shared-summary').textContent = `${n} channel${n === 1 ? '' : 's'} · ${getLayout(sharedWall.layout).label}`;
  }

  for (const btn of document.querySelectorAll('.preset-button')) {
    const busyHere = presetBusy === btn.dataset.preset;
    btn.disabled = !!presetBusy;
    btn.setAttribute('aria-busy', busyHere ? 'true' : 'false');
    const desc = btn.querySelector('.preset-desc');
    if (desc) desc.textContent = busyHere ? 'Finding live channels…' : (defaultDescriptions.get(btn) || '');
  }

  const notice = byId('picker-notice');
  notice.hidden = !pickerNoticeText;
  notice.textContent = pickerNoticeText;
  byId('catalog-error').hidden = !catalogError;
}

function renderHeader() {
  const def = layoutDef();
  byId('layout-btn').textContent = `${def.label} ▾`;
  const auto = byId('auto-update-btn');
  auto.textContent = `Auto-update: ${store.autoUpdate ? 'On' : 'Off'}`;
  auto.setAttribute('aria-pressed', store.autoUpdate ? 'true' : 'false');
  auto.classList.toggle('is-on', store.autoUpdate);
  const qSel = byId('quality-select');
  if (qSel) qSel.value = store.quality || 'auto';
  byId('sidebar-toggle-btn').setAttribute('aria-expanded', store.ui.collapsed ? 'false' : 'true');
  const fs = !!document.fullscreenElement;
  const fsBtn = byId('fullscreen-btn');
  fsBtn.textContent = fs ? '⤢' : '⛶';
  fsBtn.setAttribute('aria-label', fs ? 'Exit fullscreen' : 'Enter fullscreen');
  fsBtn.title = fs ? 'Exit fullscreen' : 'Fullscreen';
  const shareBtn = byId('share-btn');
  shareBtn.disabled = !hasAssigned();
  shareBtn.title = hasAssigned() ? 'Copy a link to this wall' : 'Add a channel to the wall before sharing';
  for (const opt of document.querySelectorAll('#layout-popover .layout-option')) {
    const active = opt.dataset.layoutId === def.id;
    opt.classList.toggle('active', active);
    opt.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function buildLayoutPopover() {
  for (const def of LAYOUTS) {
    const mini = h('span', { class: 'mini', attrs: { 'aria-hidden': 'true' } });
    mini.style.gridTemplateColumns = `repeat(${def.cols}, 1fr)`;
    mini.style.gridTemplateRows = `repeat(${def.rows}, 1fr)`;
    mini.style.gridTemplateAreas = def.areas.map((r) => `"${r}"`).join(' ');
    for (let i = 0; i < def.slots; i++) {
      const cell = h('span');
      cell.style.gridArea = `s${i}`;
      mini.appendChild(cell);
    }
    const btn = h('button', {
      class: 'layout-option', type: 'button', dataset: { layoutId: def.id },
      attrs: { title: `${def.group} · ${def.label}` },
    }, mini, h('span', { text: def.label }));
    (def.group === 'Focus' ? byId('layout-focus-options') : byId('layout-grid-options')).appendChild(btn);
  }
}

function openPopover() {
  byId('layout-popover').hidden = false;
  byId('layout-btn').setAttribute('aria-expanded', 'true');
}

function closePopover() {
  const pop = byId('layout-popover');
  if (!pop.hidden) {
    pop.hidden = true;
    byId('layout-btn').setAttribute('aria-expanded', 'false');
  }
}

function renderScreen() {
  byId('app').dataset.screen = screen;
  byId('picker').hidden = screen !== 'picker';
  byId('wall').hidden = screen !== 'wall';
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------
function statusClassFor(source) {
  const entry = statusChecker ? statusChecker.get(source) : null;
  const s = entry && entry.result ? entry.result.status : null;
  return s === 'live' || s === 'offline' || s === 'error' ? `status-${s}` : 'status-unknown';
}

function statusTitleFor(source) {
  const entry = statusChecker ? statusChecker.get(source) : null;
  const s = entry && entry.result ? entry.result.status : null;
  if (s === 'live') return 'Live now';
  if (s === 'offline') return 'Offline';
  if (s === 'error') return "Couldn't check live status";
  return 'Status unknown';
}

function updateDotsForSource(source) {
  const key = sourceKey(source);
  const cls = statusClassFor(source);
  const title = statusTitleFor(source);
  for (const dot of document.querySelectorAll('.status-dot')) {
    if (dot.dataset.statusKey !== key) continue;
    dot.className = `status-dot ${cls}`;
    dot.title = title;
    dot.setAttribute('aria-label', title);
  }
}

function makeLogo(entry) {
  const logo = h('span', { class: 'row-logo', text: monogram(entry.name) });
  if (entry.logo && /^https:\/\//.test(entry.logo)) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('load', () => { logo.textContent = ''; logo.appendChild(img); });
    img.addEventListener('error', () => { img.remove(); logo.textContent = monogram(entry.name); });
    img.src = entry.logo;
  }
  return logo;
}

function makeStatusDot(source) {
  const title = statusTitleFor(source);
  return h('span', {
    class: `status-dot ${statusClassFor(source)}`,
    dataset: { statusKey: sourceKey(source) },
    attrs: { title, role: 'img', 'aria-label': title },
  });
}

function makeOnWallMark() {
  return h('span', {
    class: 'on-wall',
    attrs: { title: 'On this wall', role: 'img', 'aria-label': 'On this wall' },
  });
}

function makeBuiltinRow(entry) {
  const fav = store.favorites.includes(entry.id);
  const onWall = store.current.slots.some((s) => s && s.channelId === entry.id);
  const nameParts = [h('span', { class: 'row-name', text: entry.name })];
  if (entry.nameBn) nameParts.push(h('span', { class: 'row-bn', text: entry.nameBn }));
  const star = h('button', {
    class: `star-btn${fav ? ' active' : ''}`, type: 'button', text: fav ? '★' : '☆',
    attrs: {
      'aria-pressed': fav ? 'true' : 'false',
      'aria-label': fav ? `Remove ${entry.name} from favourites` : `Add ${entry.name} to favourites`,
      title: fav ? 'Remove from favourites' : 'Add to favourites',
    },
  });
  return h('div', {
    class: 'channel-row', tabIndex: 0, draggable: true,
    dataset: { channelId: entry.id, kind: 'builtin' },
    attrs: { title: entry.nameBn ? `${entry.name} — ${entry.nameBn}` : entry.name },
  },
    makeLogo(entry),
    h('span', { class: 'row-main' }, nameParts),
    h('span', { class: 'row-meta' }, makeStatusDot(entry.source), onWall ? makeOnWallMark() : null, star));
}

function makeCustomRow(entry) {
  const onWall = store.current.slots.some((s) => s && s.channelId === entry.id);
  return h('div', {
    class: 'channel-row', tabIndex: 0, draggable: true,
    dataset: { channelId: entry.id, kind: 'custom' },
    attrs: { title: entry.name },
  },
    h('span', { class: 'row-logo custom-logo', text: monogram(entry.name) }),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-name', text: entry.name }),
      h('span', { class: 'row-bn', text: 'Custom link' })),
    h('span', { class: 'row-meta' },
      makeStatusDot(entry.source), onWall ? makeOnWallMark() : null,
      h('button', {
        class: 'custom-delete-btn', type: 'button', text: '×',
        attrs: { 'aria-label': `Delete ${entry.name}`, title: 'Delete custom link' },
      })));
}

function renderSidebar() {
  for (const chip of document.querySelectorAll('#category-chips .chip')) {
    const active = chip.dataset.category === sidebar.category;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  const channels = catalog || [];
  const countrySelect = byId('country-filter');
  setSelectOptions(countrySelect, countries(channels), 'All countries');
  if (countrySelect.value !== sidebar.country) {
    countrySelect.value = sidebar.country;
    if (countrySelect.value !== sidebar.country) sidebar.country = '';
  }

  const { favorites, builtins } = buildSidebar(channels, {
    query: sidebar.query, category: sidebar.category, country: sidebar.country, favorites: store.favorites,
  });
  byId('favorites-section').hidden = favorites.length === 0;
  byId('favorites-list').replaceChildren(...favorites.map(makeBuiltinRow));
  byId('channels-list').replaceChildren(...builtins.map(makeBuiltinRow));

  const anyFilter = sidebar.query.trim() !== '' || sidebar.category !== 'all' || sidebar.country !== '';
  byId('no-matches').hidden = !(anyFilter && favorites.length === 0 && builtins.length === 0);

  const custom = customList(store.custom, sidebar.query);
  byId('custom-list').replaceChildren(...custom.map(makeCustomRow));
  const customEmpty = byId('custom-empty');
  if (store.custom.length === 0) {
    customEmpty.textContent = 'No custom links yet. Add any YouTube channel or live video; it stays in this browser.';
    customEmpty.hidden = false;
  } else if (custom.length === 0) {
    const query = sidebar.query.trim();
    customEmpty.textContent = query
      ? `No custom links match “${query}”.`
      : 'No custom links match the current search.';
    customEmpty.hidden = false;
  } else {
    customEmpty.hidden = true;
  }

  renderSidebarControls();
  scheduleVisibleChecks();
  syncSidebarVisibility();
}

function renderSidebarControls() {
  const shareBtn = byId('share-btn');
  shareBtn.disabled = !hasAssigned();
  shareBtn.title = hasAssigned() ? 'Copy a link to this wall' : 'Add a channel to the wall before sharing';
}

function syncSidebarVisibility() {
  byId('wall').classList.toggle('sidebar-collapsed', store.ui.collapsed);
  byId('sidebar-backdrop').hidden = !(screen === 'wall' && isNarrow() && !store.ui.collapsed);
  byId('sidebar-toggle-btn').setAttribute('aria-expanded', store.ui.collapsed ? 'false' : 'true');
  if (screen === 'wall' && !store.ui.collapsed) scheduleVisibleChecks();
}

// ---------------------------------------------------------------------------
// Lazy, bounded live-status dots (visible rows only; max 12 per pass)
// ---------------------------------------------------------------------------
function scheduleVisibleChecks() {
  clearTimeout(sidebarDotTimer);
  sidebarDotTimer = setTimeout(runVisibleChecks, 70);
}

function runVisibleChecks() {
  if (screen !== 'wall' || store.ui.collapsed || !statusChecker) return;
  const list = byId('sidebar-list');
  const listRect = list.getBoundingClientRect();
  if (listRect.height === 0) return;
  const pending = [];
  for (const row of list.querySelectorAll('.channel-row')) {
    const rect = row.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (rect.bottom < listRect.top || rect.top > listRect.bottom) continue;
    const entry = findEntry(row.dataset.channelId);
    if (!entry || !isValidSource(entry.source)) continue;
    if (statusChecker.isFresh(entry.source)) continue;
    pending.push(entry);
    if (pending.length >= 12) break;
  }
  if (pending.length === 0) return;
  const jobs = pending.map((entry) =>
    Promise.resolve(statusChecker.check(entry.source))
      .then(() => updateDotsForSource(entry.source))
      .catch(() => {}),
  );
  // Check the next batch once this one settles so tall sidebars do not stop
  // after the first 12 visible rows. Fresh rows are skipped on the next pass.
  Promise.all(jobs).then(() => {
    if (screen === 'wall' && !store.ui.collapsed) scheduleVisibleChecks();
  }).catch(() => {});
}

function startSidebarStatusTimer() {
  if (sidebarStatusTimer !== null) return;
  // TTLs expire (errors after 20 s, offline after 60 s, live after 3 min).
  // A lightweight pass lets dots recover without requiring scroll/filter input.
  sidebarStatusTimer = setInterval(() => {
    if (screen !== 'wall' || store.ui.collapsed || document.hidden) return;
    scheduleVisibleChecks();
  }, 30_000);
}

// ---------------------------------------------------------------------------
// Wall view sync: layout geometry, visible/hidden players, overlays, audio
// ---------------------------------------------------------------------------
function syncWall() {
  const def = layoutDef();
  const grid = byId('grid');
  const cur = store.current;
  grid.dataset.layout = def.id;
  grid.style.gridTemplateColumns = `repeat(${def.cols}, minmax(0, 1fr))`;
  grid.style.gridTemplateRows = `repeat(${def.rows}, minmax(0, 1fr))`;
  grid.style.gridTemplateAreas = def.areas.map((r) => `"${r}"`).join(' ');
  if (cur.expanded !== null) grid.dataset.expanded = String(cur.expanded);
  else delete grid.dataset.expanded;

  const wallVisible = screen === 'wall';
  for (let i = 0; i < 16; i++) {
    const tile = tiles[i];
    const prev = tileStates[i];
    const visible = wallVisible && i < def.slots;
    const snapshot = cur.slots[i] || null;

    tile.ctrl.setAutoUpdate(store.autoUpdate);
    if (visible) {
      const key = snapshot ? snapshotKey(snapshot) : null;
      if (!prev.visible || prev.key !== key) {
        tile.ctrl.setChannel(snapshot);
        prev.key = key;
      }
      tile.ctrl.setAudio({ unmuted: cur.unmuted === i, volume: 100 });
    } else if (prev.visible) {
      tile.ctrl.setChannel(null);
      prev.key = null;
    }
    prev.visible = visible;

    tile.root.hidden = !visible;
    tile.root.style.gridArea = visible ? `s${i}` : '';
    tile.root.draggable = visible && !!snapshot;
    tile.root.classList.toggle('is-selected', visible && cur.selected === i);
    tile.root.classList.toggle('is-expanded', visible && cur.expanded === i);
    tile.root.classList.toggle('is-empty', !snapshot);
    tile.root.classList.toggle('is-unmuted', visible && cur.unmuted === i);
    tile.root.setAttribute('aria-label', `Tile ${i + 1}: ${snapshot ? snapshot.name : 'empty'}`);

    tile.overlayEl.hidden = !snapshot;
    tile.nameEl.textContent = snapshot ? snapshot.name : '';
    const unmutedHere = visible && cur.unmuted === i;
    const isFocusZero = def.group === 'Focus' && i === 0;
    for (const control of TILE_CONTROLS) {
      setControlView(tile, control.action, tileControlPresentation(control.action, {
        unmuted: unmutedHere,
        expanded: cur.expanded === i,
      }));
    }
    tile.focusBtn.hidden = !(snapshot && canMakeFocus(def.id, i) && !isFocusZero);
    tile.buttons.resync.disabled = !snapshot;
    tile.buttons.remove.disabled = !snapshot;
  }
}

function renderAll() {
  renderScreen();
  renderHeader();
  renderPicker();
  renderSidebar();
  syncWall();
  syncSidebarVisibility();
}

function enterWall() {
  if (isNarrow() && !store.ui.collapsed) {
    store = reduce(store, { type: 'toggleCollapsed' });
    persist();
  }
  screen = 'wall';
  closePopover();
  renderAll();
}

function enterPicker() {
  screen = 'picker';
  closePopover();
  pickerNoticeText = '';
  renderScreen();
  renderHeader();
  renderPicker();
  syncWall();
  syncSidebarVisibility();
}

// ---------------------------------------------------------------------------
// State changes, wall actions, assignment
// ---------------------------------------------------------------------------
function afterStateChange(prev, { sidebar: wantSidebar = false } = {}) {
  renderHeader();
  renderPicker();
  if (wantSidebar) renderSidebar();
  else renderSidebarControls();
  syncWall();
  syncSidebarVisibility();
}

function dispatch(action, opts = {}) {
  const prev = store;
  const next = reduce(prev, action);
  if (next === prev) return false;
  store = next;
  persist();
  afterStateChange(prev, opts);
  return true;
}

function setWallNotice(text, ms = 12000) {
  wallNoticeText = text || '';
  clearTimeout(wallNoticeTimer);
  byId('wall-notice-text').textContent = wallNoticeText;
  byId('wall-notice').hidden = !wallNoticeText;
  if (wallNoticeText) {
    wallNoticeTimer = setTimeout(() => { byId('wall-notice').hidden = true; }, ms);
  }
}

async function handlePresetClick(presetId, { auto = false } = {}) {
  if (!auto) autoDefaultPending = false;
  if (presetBusy) return;
  if (!catalog) {
    pickerNoticeText = catalogError ? "Couldn't load channels — press Retry." : 'Channels are still loading — one moment.';
    renderPicker();
    return;
  }
  if (hasAssigned()) {
    const ok = window.confirm('Replace the wall on screen? Saved My Walls are not affected.');
    if (!ok) return;
  }
  presetBusy = presetId;
  pickerNoticeText = '';
  renderPicker();
  try {
    const homeCountryForBuild = presetId === 'local' ? (store.homeCountry || detectedCountry || null) : null;
    const isLocalDefault = presetId === 'local';
    const buildLayout = isLocalDefault ? LOCAL_DEFAULT_LAYOUT : 'focus-4';
    const buildSlots = isLocalDefault ? LOCAL_DEFAULT_SLOTS : 4;
    const focusChannelId = isLocalDefault ? LOCAL_FOCUS_CHANNEL_ID : null;
    const result = await buildPreset({
      preset: presetId,
      channels: catalog,
      homeCountry: homeCountryForBuild,
      countryLabel: homeCountryForBuild ? countryName(homeCountryForBuild) : null,
      checkLive: async (channel) => apiLive(channel.source, { force: false }),
      // The local default needs deterministic ordering (Bangladesh lineup or
      // top-ranked channels); sequential checks stop lower ranks jumping ahead.
      concurrency: isLocalDefault ? 1 : 4,
      cap: 16,
      target: buildSlots,
      layout: buildLayout,
      slotCount: buildSlots,
      focusChannelId,
      onResult: (channel, res) => {
        if (!res || !['live', 'offline', 'error'].includes(res.status)) return;
        try { statusChecker.update(channel.source, res); } catch { /* ignore */ }
        updateDotsForSource(channel.source);
      },
    });
    presetBusy = null;
    if (result.needsCountry) {
      pickerNoticeText = result.notice || 'Choose a country for Local News';
      renderPicker();
      byId('local-country').focus();
      return;
    }
    if (!result.wall) {
      pickerNoticeText = 'No channels are available for that pick yet.';
      renderPicker();
      return;
    }
    store = reduce(store, { type: 'replaceWall', wall: result.wall });
    persist();
    pickerNoticeText = '';
    sharedWall = null;
    clearHash();
    setWallNotice(result.notice || '');
    enterWall();
  } catch {
    presetBusy = null;
    pickerNoticeText = "Couldn't build that wall. Please try again.";
    renderPicker();
  }
}

function resyncSlot(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= visibleSlotCount()) return;
  const snap = store.current.slots[slot];
  if (!snap) return;
  tiles[slot].ctrl.resync();
  showToast(snap.name ? `Resyncing ${snap.name}…` : 'Resyncing channel…');
}

function resyncAllVisible() {
  let count = 0;
  for (let i = 0; i < visibleSlotCount(); i++) {
    if (store.current.slots[i]) { tiles[i].ctrl.resync(); count++; }
  }
  if (count) showToast(count === 1 ? 'Resyncing 1 channel…' : `Resyncing ${count} channels…`);
}

function handleTileAction(slot, action) {
  const assigned = !!store.current.slots[slot];
  switch (action) {
    case 'listen':
      if (assigned) dispatch({ type: 'toggleMute', slot });
      break;
    case 'resync':
      resyncSlot(slot);
      break;
    case 'focus':
      if (assigned) dispatch({ type: 'makeFocus', slot });
      break;
    case 'expand':
      if (assigned) dispatch({ type: 'toggleExpand', slot });
      break;
    case 'remove':
      if (assigned) dispatch({ type: 'remove', slot }, { sidebar: true });
      break;
    default:
      break;
  }
}

function selectSlot(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= visibleSlotCount()) return;
  if (store.current.selected === slot) return;
  dispatch({ type: 'select', slot });
}

function closeSidebarAfterPick() {
  if (isNarrow() && !store.ui.collapsed) dispatch({ type: 'toggleCollapsed' });
}

function assignEntryToSlot(entry, slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= visibleSlotCount()) return false;
  const fresh = findEntry(entry.id) || entry;
  const snapshot = toSnapshot(fresh);
  const current = store.current.slots[slot];
  if (current && current.channelId === snapshot.channelId) {
    if (store.current.selected !== slot) dispatch({ type: 'select', slot });
    tiles[slot].ctrl.resync();
    return true;
  }
  if (store.current.selected !== slot) dispatch({ type: 'select', slot });
  return dispatch({ type: 'assign', slot, channel: fresh }, { sidebar: true });
}

function assignEntryFromClick(entry) {
  assignEntryToSlot(entry, store.current.selected);
  closeSidebarAfterPick();
}

function assignSnapshotToSlot(snapshot, slot) {
  if (!snapshot) return;
  assignEntryToSlot({ id: snapshot.channelId, name: snapshot.name, nameBn: snapshot.nameBn, source: snapshot.source }, slot);
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------
function openDialog(dlg) {
  if (!dlg) return;
  if (typeof dlg.showModal === 'function') {
    if (!dlg.open) {
      try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); }
    }
  } else {
    dlg.setAttribute('open', '');
  }
}

function closeDialog(dlg) {
  if (!dlg) return;
  try {
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.removeAttribute('open');
  } catch { dlg.removeAttribute('open'); }
}

function closeAllDialogs() {
  for (const dlg of document.querySelectorAll('dialog[open]')) closeDialog(dlg);
}

// ---------------------------------------------------------------------------
// Add custom link
// ---------------------------------------------------------------------------
let customSubmitting = false;

function setCustomError(text) {
  const node = byId('custom-error');
  node.textContent = text || '';
  node.hidden = !text;
}

function updateFollowVisibility() {
  const source = parseYouTubeInput(byId('custom-url').value);
  byId('custom-follow-wrap').hidden = !(source && source.type === 'youtubeVideo');
}

function openAddCustom() {
  if (store.custom.length >= 100) {
    showToast('Custom link limit reached (100).');
    return;
  }
  byId('add-custom-form').reset();
  byId('custom-follow').checked = true;
  setCustomError('');
  updateFollowVisibility();
  openDialog(byId('add-custom-dialog'));
  byId('custom-name').focus();
}

async function handleAddCustomSubmit(event) {
  event.preventDefault();
  if (customSubmitting) return;
  setCustomError('');
  const name = byId('custom-name').value.trim();
  const parsed = parseYouTubeInput(byId('custom-url').value);
  const follow = byId('custom-follow').checked;
  if (!name) { setCustomError('Give this link a name.'); return; }
  if (name.length > 60) { setCustomError('Name must be 60 characters or fewer.'); return; }
  if (!parsed) { setCustomError('Enter a valid YouTube channel or video link.'); return; }
  if (store.custom.length >= 100) { setCustomError('Custom link limit reached (100).'); return; }

  let source = parsed;
  let fallbackNotice = false;
  if (parsed.type === 'youtubeVideo' && follow) {
    customSubmitting = true;
    const btn = byId('custom-submit');
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Finding channel…';
    try {
      const identified = await apiVideoChannel(parsed.videoId);
      if (identified) source = identified;
      else fallbackNotice = true;
    } catch {
      fallbackNotice = true;
    } finally {
      btn.disabled = false;
      btn.textContent = oldText;
      customSubmitting = false;
    }
    if (store.custom.length >= 100) { setCustomError('Custom link limit reached (100).'); return; }
  }

  let id = newId('custom');
  for (let n = 0; n < 5 && store.custom.some((c) => c.id === id); n++) id = newId('custom');
  const record = { id, name, source };
  if (!dispatch({ type: 'addCustom', record }, { sidebar: true })) {
    setCustomError('Custom link limit reached (100).');
    return;
  }
  closeDialog(byId('add-custom-dialog'));
  if (fallbackNotice) {
    showToast("Added as a fixed video — couldn't find its channel to auto-follow.", 6000);
  }
}

// ---------------------------------------------------------------------------
// My Walls
// ---------------------------------------------------------------------------
function formatSavedAt(ms) {
  try {
    return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function setWallDialogError(text) {
  const node = byId('wall-error');
  node.textContent = text || '';
  node.hidden = !text;
}

function renderWallsList() {
  const list = byId('my-walls-list');
  if (store.walls.length === 0) {
    list.replaceChildren(h('p', { class: 'muted small-note', text: 'No saved walls yet. Build a wall and save it here.' }));
    return;
  }
  const items = [...store.walls]
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
    .map((wall) => {
      const def = getLayout(wall.wall.layout);
      const count = wall.wall.slots.filter(Boolean).length;
      return h('div', { class: 'wall-item', dataset: { wallId: wall.id } },
        h('div', { class: 'wall-item-main' },
          h('span', { class: 'wall-item-name', text: wall.name }),
          h('span', { class: 'wall-item-meta', text: `${def.label} · ${count} channel${count === 1 ? '' : 's'} · ${formatSavedAt(wall.savedAt)}` })),
        h('div', { class: 'wall-item-actions' },
          h('button', { class: 'btn small', type: 'button', text: 'Open', dataset: { wallAction: 'open' } }),
          h('button', { class: 'btn small ghost', type: 'button', text: 'Delete', dataset: { wallAction: 'delete' } })));
    });
  list.replaceChildren(...items);
}

function openMyWalls() {
  setWallDialogError('');
  byId('save-wall-name').value = '';
  renderWallsList();
  openDialog(byId('my-walls-dialog'));
}

function handleSaveWallSubmit(event) {
  event.preventDefault();
  setWallDialogError('');
  const name = byId('save-wall-name').value.trim();
  if (!name) { setWallDialogError('Give the wall a name.'); return; }
  if (name.length > 60) { setWallDialogError('Wall names must be 60 characters or fewer.'); return; }
  const existing = store.walls.find((w) => w.name.trim().toLowerCase() === name.toLowerCase());
  if (existing) {
    if (!window.confirm(`Overwrite saved wall "${existing.name}"?`)) return;
  } else if (store.walls.length >= 30) {
    setWallDialogError('Saved wall limit reached (30).');
    return;
  }
  const id = existing ? existing.id : newId('wall');
  if (!dispatch({ type: 'saveWall', name, id, now: Date.now() })) {
    setWallDialogError('Could not save that wall. You may have reached the limit of 30 saved walls.');
    return;
  }
  byId('save-wall-name').value = '';
  renderWallsList();
  showToast(`Saved "${name}".`, 2500);
}

// ---------------------------------------------------------------------------
// Backup export / import
// ---------------------------------------------------------------------------
function openBackup() {
  setImportError('');
  openDialog(byId('backup-dialog'));
}

function exportBackupFile() {
  try {
    const backup = exportBackup(store, Date.now());
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const day = new Date().toISOString().slice(0, 10);
    const a = h('a', { href: url, download: `newsroom-multiviewer-backup-${day}.json`, hidden: true });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('Backup downloaded.', 2500);
  } catch {
    setImportError('Could not create the backup file.');
  }
}

function resetImportInput() {
  byId('import-file').value = '';
}

function chooseImportFile() {
  resetImportInput();
  byId('import-file').click();
}

async function handleImportFile(file) {
  setImportError('');
  if (!file) return;
  if (file.size > 1048576) {
    setImportError('Backup file is too large (max 1 MiB).');
    resetImportInput();
    return;
  }
  let text;
  try { text = await file.text(); } catch { setImportError('Could not read that file.'); resetImportInput(); return; }
  const res = importBackup(text);
  if (!res.ok) {
    setImportError(res.error || 'That file is not a valid backup.');
    resetImportInput();
    return;
  }
  const ok = window.confirm('Replace all local data with this backup?');
  if (!ok) { resetImportInput(); return; }

  store = res.state;
  persist();
  setImportError('');
  sharedWall = null;
  clearHash();
  pickerNoticeText = '';
  presetBusy = null;
  sidebar = { query: '', category: 'all', country: '' };
  byId('search-input').value = '';
  closeAllDialogs();
  screen = 'picker';
  setWallNotice('');
  renderAll();
  showToast('Backup imported. Your wall is ready under "Open my last wall".', 5500);
  resetImportInput();
}

// ---------------------------------------------------------------------------
// Share link, shared-wall preview, home
// ---------------------------------------------------------------------------
async function handleShare() {
  if (!hasAssigned()) {
    showToast('Add a channel before sharing this wall.');
    return;
  }
  let hash = '';
  try { hash = encodeShare(store.current); } catch { hash = ''; }
  if (!hash) {
    showToast('Could not create a share link for this wall.');
    return;
  }
  if (hash.length > 16000) {
    showToast('This wall is too large to fit in a share link. Use Export backup instead.', 6000);
    return;
  }
  const link = `${location.origin}${location.pathname}#w=${hash}`;
  let copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(link);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (copied) {
    showToast('Wall link copied. Anyone with the link can open this wall.');
    return;
  }
  const input = byId('share-link-input');
  input.value = link;
  openDialog(byId('share-dialog'));
  try { input.focus(); input.select(); } catch { /* ignore */ }
}

function openSharedWall() {
  if (!sharedWall) return;
  if (hasAssigned()) {
    const ok = window.confirm('Open the shared wall? It replaces the wall on screen; your saved My Walls are kept.');
    if (!ok) return;
  }
  const wall = sharedWall;
  sharedWall = null;
  clearHash();
  store = reduce(store, { type: 'replaceWall', wall });
  persist();
  pickerNoticeText = '';
  setWallNotice('');
  enterWall();
}

function dismissSharedWall() {
  sharedWall = null;
  clearHash();
  renderPicker();
}

function openLastWall() {
  if (!hasAssigned()) return;
  pickerNoticeText = '';
  setWallNotice('');
  enterWall();
}

function goHome() {
  if (screen === 'picker') return;
  enterPicker();
}

// ---------------------------------------------------------------------------
// Fullscreen and help
// ---------------------------------------------------------------------------
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await byId('app').requestFullscreen();
  } catch {
    showToast("Fullscreen isn't available in this browser.");
  }
}

function openHelp() {
  openDialog(byId('help-dialog'));
}

// ---------------------------------------------------------------------------
// Drag and drop: sidebar row -> tile assigns; tile -> tile swaps
// ---------------------------------------------------------------------------
function clearDragClasses() {
  for (const tile of tiles) tile.root.classList.remove('drop-target', 'drop-hover');
  dragHoverTile = null;
}

function endDrag() {
  dragPayload = null;
  clearDragClasses();
  byId('grid').classList.remove('is-dragging');
}

function beginDrag(payload) {
  dragPayload = payload;
  clearDragClasses();
  const limit = visibleSlotCount();
  for (let i = 0; i < limit; i++) {
    if (payload.kind === 'tile' && payload.slot === i) continue;
    tiles[i].root.classList.add('drop-target');
  }
  byId('grid').classList.add('is-dragging');
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts
// ---------------------------------------------------------------------------
function isTypingTarget(target) {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function moveSelection(direction) {
  const limit = visibleSlotCount();
  const sel = store.current.selected;
  if (!(sel >= 0 && sel < limit)) return;
  const rects = tiles.slice(0, limit).map((t) => t.root.getBoundingClientRect());
  const from = rects[sel];
  if (!from || (from.width === 0 && from.height === 0)) return;
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < limit; i++) {
    if (i === sel) continue;
    const r = rects[i];
    if (r.width === 0 && r.height === 0) continue;
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    let inDirection = false;
    if (direction === 'left') inDirection = dx < -1;
    else if (direction === 'right') inDirection = dx > 1;
    else if (direction === 'up') inDirection = dy < -1;
    else if (direction === 'down') inDirection = dy > 1;
    if (!inDirection) continue;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) { bestDist = dist; best = i; }
  }
  if (best >= 0) selectSlot(best);
}

function toggleAutoUpdate() {
  dispatch({ type: 'toggleAutoUpdate' });
}

function setQuality(value) {
  const quality = value === '1080p' || value === '720p' ? value : 'auto';
  dispatch({ type: 'setQuality', quality });
  for (const t of tiles) t.ctrl.setQuality(quality);
}

function toggleSidebar() {
  dispatch({ type: 'toggleCollapsed' });
}

function closeSidebarOverlay() {
  if (!isNarrow() || store.ui.collapsed) return;
  toggleSidebar();
  const toggle = byId('sidebar-toggle-btn');
  if (toggle) toggle.focus({ preventScroll: true });
}

function clearSidebarSearch() {
  const input = byId('search-input');
  if (!input || document.activeElement !== input || !input.value) return false;
  input.value = '';
  sidebar.query = '';
  renderSidebar();
  input.focus();
  return true;
}

function handleGlobalKeydown(e) {
  const key = e.key;
  const openDialogEl = document.querySelector('dialog[open]');

  if (key === 'Escape') {
    if (openDialogEl) return; // native dialog cancel handles Esc
    if (!byId('layout-popover').hidden) { closePopover(); return; }
    if (dragPayload) { endDrag(); return; }
    if (document.fullscreenElement) return; // browser exits fullscreen first
    if (screen === 'wall' && clearSidebarSearch()) {
      e.preventDefault();
      return;
    }
    if (screen === 'wall' && isNarrow() && !store.ui.collapsed) {
      e.preventDefault();
      closeSidebarOverlay();
      return;
    }
    if (screen === 'wall' && store.current.expanded !== null) {
      e.preventDefault();
      dispatch({ type: 'toggleExpand', slot: store.current.expanded });
    }
    return;
  }

  if (openDialogEl) return;
  if (screen !== 'wall') return;
  if (isTypingTarget(e.target)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (key === '?') {
    e.preventDefault();
    openHelp();
    return;
  }
  if (key === 'ArrowLeft') { e.preventDefault(); moveSelection('left'); return; }
  if (key === 'ArrowRight') { e.preventDefault(); moveSelection('right'); return; }
  if (key === 'ArrowUp') { e.preventDefault(); moveSelection('up'); return; }
  if (key === 'ArrowDown') { e.preventDefault(); moveSelection('down'); return; }

  const lower = key.length === 1 ? key.toLowerCase() : key;
  const sel = store.current.selected;
  const assigned = Number.isInteger(sel) && sel >= 0 && sel < visibleSlotCount() && !!store.current.slots[sel];

  if (lower === 'm') { if (assigned) { e.preventDefault(); handleTileAction(sel, 'listen'); } return; }
  if (lower === 'e') { if (assigned) { e.preventDefault(); handleTileAction(sel, 'expand'); } return; }
  if (lower === 'f') { if (assigned) { e.preventDefault(); handleTileAction(sel, 'focus'); } return; }
  if (lower === 'r') {
    e.preventDefault();
    if (e.shiftKey) resyncAllVisible();
    else if (assigned) resyncSlot(sel);
    return;
  }
  if (lower === 'u') { e.preventDefault(); toggleAutoUpdate(); return; }
  if (lower === 'b') { e.preventDefault(); toggleSidebar(); return; }
}

// ---------------------------------------------------------------------------
// Catalog / geo loading
// ---------------------------------------------------------------------------
function hydrateFromCatalog() {
  if (!catalog) return;
  const next = reduce(store, { type: 'hydrate', catalog, custom: store.custom });
  if (next !== store) {
    store = next;
    persist();
  }
  if (screen === 'wall') {
    syncWall();
    renderSidebar();
  } else {
    renderPicker();
  }
}

function maybeAutoDefault() {
  if (!autoDefaultPending || autoDefaultStarted) return;
  if (!catalog || !geoDone) return;
  if (screen !== 'picker' || sharedWall || hasAssigned()) return;
  autoDefaultStarted = true;
  autoDefaultPending = false;
  handlePresetClick('local', { auto: true });
}

async function loadCatalog() {
  catalogError = false;
  renderPicker();
  try {
    const res = await fetch('./data/channels.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Catalogue ${res.status}`);
    const data = await res.json();
    if (!data || !Array.isArray(data.channels)) throw new Error('Bad catalogue shape');
    const valid = data.channels.filter((c) => c && typeof c.id === 'string' && c.id && isValidSource(c.source));
    if (valid.length === 0) throw new Error('Empty catalogue');
    catalog = valid;
    catalogError = false;
    hydrateFromCatalog();
    renderSidebar();
    renderPicker();
    maybeAutoDefault();
  } catch {
    catalog = null;
    catalogError = true;
    renderPicker();
    if (screen === 'wall') renderSidebar();
  }
}

async function loadGeo() {
  try {
    const res = await fetch('/api/geo', { headers: { accept: 'application/json' } });
    if (res.ok) {
      const data = await res.json();
      const code = data && typeof data.country === 'string' ? data.country : null;
      if (code && /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') {
        detectedCountry = code;
        renderPicker();
      }
    }
  } catch { /* geo failure is silent */ } finally {
    geoDone = true;
    maybeAutoDefault();
  }
}

// ---------------------------------------------------------------------------
// Event wiring
// ---------------------------------------------------------------------------
function initEvents() {
  for (const btn of document.querySelectorAll('.preset-button')) {
    const desc = btn.querySelector('.preset-desc');
    if (desc) defaultDescriptions.set(btn, desc.textContent);
    btn.addEventListener('click', () => handlePresetClick(btn.dataset.preset));
  }
  byId('local-country').addEventListener('change', (e) => {
    pickerNoticeText = '';
    dispatch({ type: 'setHomeCountry', country: e.target.value || null });
    renderPicker();
  });
  byId('open-last-wall-btn').addEventListener('click', openLastWall);
  byId('open-shared-btn').addEventListener('click', openSharedWall);
  byId('dismiss-shared-btn').addEventListener('click', dismissSharedWall);
  byId('catalog-retry-btn').addEventListener('click', loadCatalog);
  byId('picker-import-btn').addEventListener('click', chooseImportFile);
  byId('import-file').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    handleImportFile(file);
  });

  // Wall header
  byId('home-btn').addEventListener('click', goHome);
  byId('layout-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    if (byId('layout-popover').hidden) openPopover();
    else closePopover();
  });
  byId('layout-popover').addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const opt = e.target.closest('.layout-option');
    if (!opt) return;
    closePopover();
    dispatch({ type: 'setLayout', layout: opt.dataset.layoutId });
  });
  document.addEventListener('click', (e) => {
    if (byId('layout-popover').hidden) return;
    if (!(e.target instanceof Element) || !e.target.closest('.layout-wrap')) closePopover();
  });
  byId('auto-update-btn').addEventListener('click', toggleAutoUpdate);
  const qSel = byId('quality-select');
  if (qSel) qSel.addEventListener('change', (e) => setQuality(e.target.value));
  byId('resync-all-btn').addEventListener('click', resyncAllVisible);
  byId('fullscreen-btn').addEventListener('click', toggleFullscreen);
  byId('sidebar-toggle-btn').addEventListener('click', toggleSidebar);
  byId('sidebar-backdrop').addEventListener('click', closeSidebarOverlay);
  byId('wall-notice-close').addEventListener('click', () => {
    clearTimeout(wallNoticeTimer);
    byId('wall-notice').hidden = true;
  });
  if (byId('help-btn')) byId('help-btn').addEventListener('click', openHelp);
  document.addEventListener('fullscreenchange', renderHeader);

  // Grid interaction
  byId('grid').addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const tileEl = e.target.closest('.tile');
    if (!tileEl) return;
    const slot = Number(tileEl.dataset.slot);
    const actionBtn = e.target.closest('button[data-action]');
    if (actionBtn) {
      e.stopPropagation();
      handleTileAction(slot, actionBtn.dataset.action);
      return;
    }
    selectSlot(slot);
  });
  byId('grid').addEventListener('dblclick', (e) => {
    if (!(e.target instanceof Element) || e.target.closest('button')) return;
    const tileEl = e.target.closest('.tile');
    if (!tileEl) return;
    const slot = Number(tileEl.dataset.slot);
    if (slot < visibleSlotCount() && store.current.slots[slot]) dispatch({ type: 'toggleExpand', slot });
  });
  byId('grid').addEventListener('dragstart', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('input, button, select, label, a, textarea')) { e.preventDefault(); return; }
    const tileEl = e.target.closest('.tile');
    if (!tileEl) return;
    const slot = Number(tileEl.dataset.slot);
    if (!(slot < visibleSlotCount()) || !store.current.slots[slot]) { e.preventDefault(); return; }
    beginDrag({ kind: 'tile', slot });
    try {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `tile:${slot}`);
    } catch { /* ignore */ }
  });
  byId('grid').addEventListener('dragover', (e) => {
    if (!dragPayload) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = dragPayload.kind === 'tile' ? 'move' : 'copy'; } catch { /* ignore */ }
    let tileEl = null;
    if (e.target instanceof Element) tileEl = e.target.closest('.tile');
    let valid = false;
    if (tileEl) {
      const slot = Number(tileEl.dataset.slot);
      valid = slot >= 0 && slot < visibleSlotCount() && !(dragPayload.kind === 'tile' && slot === dragPayload.slot);
    }
    const target = valid ? tileEl : null;
    if (dragHoverTile && dragHoverTile !== target) dragHoverTile.classList.remove('drop-hover');
    if (target) target.classList.add('drop-hover');
    dragHoverTile = target;
  });
  byId('grid').addEventListener('drop', (e) => {
    if (!dragPayload) return;
    e.preventDefault();
    let tileEl = null;
    if (e.target instanceof Element) tileEl = e.target.closest('.tile');
    const payload = dragPayload;
    endDrag();
    if (!tileEl) return;
    const slot = Number(tileEl.dataset.slot);
    if (!(slot >= 0 && slot < visibleSlotCount())) return;
    if (payload.kind === 'tile') {
      if (payload.slot === slot) return;
      dispatch({ type: 'swap', a: payload.slot, b: slot }, { sidebar: true });
      selectSlot(slot);
    } else if (payload.kind === 'channel') {
      selectSlot(slot);
      assignSnapshotToSlot(payload.snapshot, slot);
      closeSidebarAfterPick();
    }
  });
  window.addEventListener('dragend', () => { if (dragPayload) endDrag(); });
  window.addEventListener('keydown', handleGlobalKeydown);

  initSidebarEvents();
  initDialogEvents();

  window.addEventListener('resize', () => {
    syncSidebarVisibility();
    scheduleVisibleChecks();
  });
  document.addEventListener('visibilitychange', () => {
    if (screen !== 'wall') return;
    const visible = !document.hidden;
    for (let i = 0; i < visibleSlotCount(); i++) {
      if (store.current.slots[i]) tiles[i].ctrl.handleVisibility(visible);
    }
    if (visible && !store.ui.collapsed) scheduleVisibleChecks();
  });
}

// ---------------------------------------------------------------------------
// Sidebar events
// ---------------------------------------------------------------------------
function handleRowActivate(row) {
  const id = row.dataset.channelId;
  const entry = findEntry(id);
  if (!entry) return;
  assignEntryFromClick(entry);
}

function handleSidebarClick(e) {
  if (!(e.target instanceof Element)) return;
  const row = e.target.closest('.channel-row');
  if (!row) return;
  const entry = findEntry(row.dataset.channelId);
  if (!entry) return;

  const star = e.target.closest('.star-btn');
  if (star) {
    e.stopPropagation();
    dispatch({ type: 'toggleFavorite', id: entry.id }, { sidebar: true });
    return;
  }
  const del = e.target.closest('.custom-delete-btn');
  if (del) {
    e.stopPropagation();
    const ok = window.confirm(`Delete custom link "${entry.name}"? It will be removed from this wall and all saved walls.`);
    if (!ok) return;
    dispatch({ type: 'deleteCustom', id: entry.id }, { sidebar: true });
    return;
  }
  handleRowActivate(row);
}

function handleSidebarKeydown(e) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const target = e.target;
  if (!(target instanceof Element) || !target.classList.contains('channel-row')) return;
  e.preventDefault();
  handleRowActivate(target);
}

function handleSidebarDragStart(e) {
  if (!(e.target instanceof Element)) return;
  const row = e.target.closest('.channel-row');
  if (!row) return;
  const entry = findEntry(row.dataset.channelId);
  if (!entry || !isValidSource(entry.source)) {
    e.preventDefault();
    return;
  }
  const snapshot = toSnapshot(entry);
  beginDrag({ kind: 'channel', snapshot });
  try {
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('text/plain', `channel:${entry.id}`);
  } catch { /* ignore */ }
}

function clearSidebarFilters() {
  sidebar = { query: '', category: 'all', country: '' };
  byId('search-input').value = '';
  renderSidebar();
}

function initSidebarEvents() {
  byId('search-input').addEventListener('input', (e) => {
    sidebar.query = e.target.value;
    renderSidebar();
  });
  for (const chip of document.querySelectorAll('#category-chips .chip')) {
    chip.addEventListener('click', () => {
      sidebar.category = chip.dataset.category || 'all';
      renderSidebar();
    });
  }
  byId('country-filter').addEventListener('change', (e) => {
    sidebar.country = e.target.value || '';
    renderSidebar();
  });
  byId('clear-filters-btn').addEventListener('click', clearSidebarFilters);
  const list = byId('sidebar-list');
  list.addEventListener('click', handleSidebarClick);
  list.addEventListener('keydown', handleSidebarKeydown);
  list.addEventListener('dragstart', handleSidebarDragStart);
  list.addEventListener('scroll', scheduleVisibleChecks, { passive: true });

  byId('my-walls-btn').addEventListener('click', openMyWalls);
  byId('share-btn').addEventListener('click', handleShare);
  byId('backup-btn').addEventListener('click', openBackup);
  byId('add-custom-btn').addEventListener('click', openAddCustom);
}

// ---------------------------------------------------------------------------
// Dialog events
// ---------------------------------------------------------------------------
function initDialogEvents() {
  for (const btn of document.querySelectorAll('[data-close-dialog]')) {
    btn.addEventListener('click', () => {
      const dlg = btn.closest('dialog');
      if (dlg) closeDialog(dlg);
    });
  }
  for (const dlg of document.querySelectorAll('dialog')) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) closeDialog(dlg);
    });
  }

  byId('add-custom-form').addEventListener('submit', handleAddCustomSubmit);
  byId('custom-url').addEventListener('input', updateFollowVisibility);

  byId('save-wall-form').addEventListener('submit', handleSaveWallSubmit);
  byId('my-walls-list').addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest('[data-wall-action]');
    if (!btn) return;
    const item = btn.closest('.wall-item');
    if (!item) return;
    const id = item.dataset.wallId;
    const entry = store.walls.find((w) => w.id === id);
    if (!entry) return;
    if (btn.dataset.wallAction === 'delete') {
      const ok = window.confirm(`Delete saved wall "${entry.name}"?`);
      if (!ok) return;
      dispatch({ type: 'deleteWall', id });
      renderWallsList();
      return;
    }
    if (btn.dataset.wallAction === 'open') {
      if (hasAssigned()) {
        const ok = window.confirm(`Open \"${entry.name}\"? This replaces the wall on screen; your other saved walls are kept.`);
        if (!ok) return;
      }
      if (!dispatch({ type: 'openWall', id }, { sidebar: true })) return;
      closeDialog(byId('my-walls-dialog'));
      setWallNotice('');
      clearHash();
      sharedWall = null;
      enterWall();
    }
  });

  byId('export-backup-btn').addEventListener('click', exportBackupFile);
  byId('import-backup-btn').addEventListener('click', chooseImportFile);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function loadSharedFromHash() {
  const hash = location.hash || '';
  if (!hash || hash === '#') return;
  const result = decodeShare(hash);
  if (result && result.ok) {
    sharedWall = result.wall;
    pickerNoticeText = '';
  } else {
    sharedWall = null;
    pickerNoticeText = 'This wall link is invalid or incomplete.';
    clearHash();
  }
}

function handleHashChange() {
  if (!location.hash || location.hash === '#') return;
  loadSharedFromHash();
  if (screen !== 'picker') {
    screen = 'picker';
    closePopover();
  }
  pickerNoticeText = pickerNoticeText || '';
  renderAll();
}

window.addEventListener('hashchange', handleHashChange);

function boot() {
  try {
    store = loadInitial(window.localStorage);
  } catch {
    store = null;
  }
  if (!store) {
    // loadInitial never throws by contract, but guard anyway.
    store = {
      version: 2,
      current: { layout: 'focus-6', slots: Array(16).fill(null), selected: 0, expanded: null, unmuted: null },
      walls: [],
      custom: [],
      favorites: [],
      autoUpdate: true,
      volume: 100,
      homeCountry: null,
      ui: { collapsed: false },
    };
  }

  statusChecker = createStatusChecker({
    checkLive: (source) => apiLive(source, { force: false }),
    concurrency: 3,
  });
  startSidebarStatusTimer();

  loadSharedFromHash();
  autoDefaultPending = !hasAssigned() && store.walls.length === 0 && !sharedWall
    && (!location.hash || location.hash === '#');
  if (isNarrow() && !store.ui.collapsed) {
    // Start narrow screens with the sidebar collapsed so the wall is visible.
    store = reduce(store, { type: 'toggleCollapsed' });
    persist();
  }

  buildTiles();
  buildLayoutPopover();
  initEvents();
  screen = 'picker';
  renderAll();

  loadCatalog();
  loadGeo();
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
