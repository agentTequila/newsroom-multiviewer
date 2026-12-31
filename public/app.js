// Newsroom Multiviewer frontend: state, sidebar, wall, and wiring.
// All user-controlled text is rendered with createElement + textContent.

import {
  STORAGE_KEY,
  LAYOUTS,
  LAYOUT_GRID,
  loadState,
  serializeState,
  emptyState,
  createInitialState,
  reduce,
  sameSource,
  toSnapshot,
} from './state.js';
import { createTileController } from './tiles.js';

const appEl = document.getElementById('app');
const wallEl = document.getElementById('wall');
const channelListEl = document.getElementById('channel-list');
const addLinkBtn = document.getElementById('add-link-btn');
const searchInput = document.getElementById('search-input');
const pillsEl = document.getElementById('layout-pills');
const menuBtn = document.getElementById('menu-btn');
const fullscreenBtn = document.getElementById('fullscreen-btn');
const addDialog = document.getElementById('add-dialog');
const addForm = document.getElementById('add-form');
const addName = document.getElementById('add-name');
const addUrl = document.getElementById('add-url');
const addError = document.getElementById('add-error');
const addSubmit = document.getElementById('add-submit');
const addCancelBtn = document.getElementById('add-cancel');

const LAYOUT_LABELS = { 1: '1', 2: '2', 4: '2×2', 6: '3×2', 9: '3×3' };

// ---------- App state ----------
let state = loadState(readStorage());
let firstRunPending = false;
if (!state) {
  state = emptyState();
  firstRunPending = true;
}
let catalog = null;
let query = '';
let refreshSeq = 0;

const controllers = new Map(); // slot -> tile controller
const tileEls = new Map();     // slot -> tile element

function readStorage() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, serializeState(state));
  } catch {
    /* storage unavailable or full — the wall still works for this session */
  }
}

// ---------- API ----------
async function request(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    throw new Error('Network error — is the server running?');
  }
  if (res.status === 204) return null;
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    throw new Error((body && body.error) || `Request failed (${res.status})`);
  }
  return body;
}

const api = {
  catalog: () => request('/api/catalog'),
  live: (source, opts = {}) =>
    request('/api/live', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source, force: opts.force === true }),
    }),
  addCustom: (name, url) =>
    request('/api/custom', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, url }),
    }),
  deleteCustom: (id) =>
    request('/api/custom/' + encodeURIComponent(id), { method: 'DELETE' }),
};

// ---------- Core actions ----------
function dispatch(action) {
  state = reduce(state, action);
  persist();
  renderAll();
}

async function refreshCatalog() {
  const mySeq = ++refreshSeq;
  let next;
  try {
    next = await api.catalog();
  } catch {
    return; // keep the current UI on catalog failures
  }
  if (mySeq !== refreshSeq) return;

  catalog = next;
  if (firstRunPending) {
    firstRunPending = false;
    state = createInitialState(catalog);
    persist();
  } else {
    const hydrated = reduce(state, { type: 'hydrate', catalog });
    if (hydrated !== state) {
      state = hydrated;
      persist();
    }
  }
  renderAll();
}

function findChannel(channelId) {
  if (!catalog) return null;
  for (const section of catalog.sections ?? []) {
    for (const channel of section.channels ?? []) {
      if (channel.id === channelId) return channel;
    }
  }
  for (const record of catalog.custom ?? []) {
    if (record.id === channelId) return record;
  }
  return null;
}

function assignChannel(channelId) {
  const channel = findChannel(channelId);
  if (!channel) return;
  const slot = state.selected;
  const current = state.slots[slot];
  if (current && current.channelId === channel.id && sameSource(current.source, channel.source)) {
    const controller = controllers.get(slot);
    if (controller) controller.resync();
    return;
  }
  dispatch({ type: 'assign', slot, channel });
}

// ---------- Rendering ----------
function renderAll() {
  renderAppClasses();
  renderPills();
  renderSidebar();
  renderWall();
}

function renderAppClasses() {
  appEl.classList.toggle('sidebar-collapsed', state.collapsed);
}

function buildPills() {
  pillsEl.replaceChildren();
  for (const layout of LAYOUTS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'layout-pill';
    btn.dataset.layout = String(layout);
    btn.textContent = LAYOUT_LABELS[layout];
    btn.title = `Layout ${LAYOUT_LABELS[layout]}`;
    pillsEl.appendChild(btn);
  }
}

function renderPills() {
  for (const btn of pillsEl.querySelectorAll('.layout-pill')) {
    const active = Number(btn.dataset.layout) === state.layout;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
}

function matchesQuery(item, q) {
  if (!q) return true;
  const name = typeof item.name === 'string' ? item.name.toLowerCase() : '';
  const nameBn = typeof item.nameBn === 'string' ? item.nameBn.toLowerCase() : '';
  return name.includes(q) || nameBn.includes(q);
}

function channelButton(item, onWallIds) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'channel';
  btn.dataset.channelId = item.id;

  const name = document.createElement('span');
  name.className = 'channel-name';
  name.textContent = item.name;
  btn.appendChild(name);

  if (item.nameBn) {
    const bn = document.createElement('span');
    bn.className = 'channel-bn';
    bn.textContent = item.nameBn;
    btn.appendChild(bn);
  }

  if (onWallIds.has(item.id)) {
    const dot = document.createElement('span');
    dot.className = 'on-wall';
    dot.title = 'On wall';
    dot.setAttribute('aria-label', 'On wall');
    btn.appendChild(dot);
  }
  return btn;
}

function sectionEl(label) {
  const section = document.createElement('section');
  section.className = 'channel-section';
  const header = document.createElement('h3');
  header.className = 'section-header';
  header.textContent = label;
  section.appendChild(header);
  return { section, header };
}

function renderSidebar() {
  const scrollTop = channelListEl.scrollTop;
  const onWallIds = new Set();
  for (let i = 0; i < state.layout; i++) {
    const snap = state.slots[i];
    if (snap) onWallIds.add(snap.channelId);
  }

  const fragment = document.createDocumentFragment();

  if (!catalog) {
    const loading = document.createElement('p');
    loading.className = 'channel-empty';
    loading.textContent = 'Loading channels…';
    fragment.appendChild(loading);
  } else {
    for (const section of catalog.sections ?? []) {
      const channels = (section.channels ?? []).filter((ch) => matchesQuery(ch, query));
      if (channels.length === 0) continue;
      const { section: el } = sectionEl(section.label);
      for (const channel of channels) el.appendChild(channelButton(channel, onWallIds));
      fragment.appendChild(el);
    }
  }

  // Custom links section: header + Add button stay visible; rows are filtered.
  const { section: customSection, header: customHeader } = sectionEl('Custom');
  customHeader.appendChild(addLinkBtn);
  const customRecords = (catalog?.custom ?? []).filter((rec) => matchesQuery(rec, query));
  for (const record of customRecords) {
    const row = document.createElement('div');
    row.className = 'custom-row';
    row.appendChild(channelButton({ ...record, nameBn: null }, onWallIds));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'delete-custom';
    del.dataset.action = 'delete-custom';
    del.dataset.id = record.id;
    del.title = 'Remove custom link';
    del.setAttribute('aria-label', `Remove ${record.name}`);
    del.textContent = '✕';
    row.appendChild(del);
    customSection.appendChild(row);
  }
  if (catalog && (catalog.custom ?? []).length === 0 && !query) {
    const hint = document.createElement('p');
    hint.className = 'channel-empty';
    hint.textContent = 'No custom links yet. Added links are shared with everyone on the office network.';
    customSection.appendChild(hint);
  }
  fragment.appendChild(customSection);

  channelListEl.replaceChildren(fragment);
  channelListEl.scrollTop = scrollTop;
}

function actionButton(action, glyph, label) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.action = action;
  btn.textContent = glyph;
  btn.setAttribute('aria-label', label);
  btn.title = label;
  return btn;
}

function createTile(slot) {
  const tile = document.createElement('div');
  tile.className = 'tile';
  tile.dataset.slot = String(slot);

  const video = document.createElement('div');
  video.className = 'tile-video';

  const status = document.createElement('div');
  status.className = 'tile-status';
  status.dataset.state = 'placeholder';
  status.textContent = 'Select a channel';

  const overlay = document.createElement('div');
  overlay.className = 'tile-overlay';
  overlay.hidden = true;

  const name = document.createElement('span');
  name.className = 'tile-name';

  const actions = document.createElement('div');
  actions.className = 'tile-actions';
  actions.append(
    actionButton('listen', '🔇', 'Listen'),
    actionButton('expand', '⛶', 'Expand'),
    actionButton('remove', '✕', 'Remove'),
  );

  overlay.append(name, actions);
  tile.append(video, status, overlay);
  wallEl.appendChild(tile);

  const controller = createTileController(tile, {
    resolve: (source, opts) => api.live(source, opts),
  });
  tileEls.set(slot, tile);
  controllers.set(slot, controller);
}

function renderWall() {
  const visible = state.layout;

  for (let slot = 0; slot < visible; slot++) {
    if (!tileEls.has(slot)) createTile(slot);
  }
  for (const slot of [...tileEls.keys()]) {
    if (slot >= visible) {
      const tile = tileEls.get(slot);
      const controller = controllers.get(slot);
      if (controller) controller.destroy();
      if (tile && tile.parentNode) tile.parentNode.removeChild(tile);
      tileEls.delete(slot);
      controllers.delete(slot);
    }
  }

  const [cols, rows] = LAYOUT_GRID[state.layout];
  wallEl.style.setProperty('--cols', String(cols));
  wallEl.style.setProperty('--rows', String(rows));
  if (state.expanded !== null) wallEl.dataset.expandedSlot = String(state.expanded);
  else delete wallEl.dataset.expandedSlot;

  for (let slot = 0; slot < visible; slot++) {
    const tile = tileEls.get(slot);
    const controller = controllers.get(slot);
    if (!tile || !controller) continue;

    const assignment = state.slots[slot];
    tile.classList.toggle('selected', state.selected === slot);
    tile.classList.toggle('expanded', state.expanded === slot);
    tile.dataset.empty = assignment ? 'false' : 'true';

    const overlay = tile.querySelector('.tile-overlay');
    overlay.hidden = !assignment;
    tile.querySelector('.tile-name').textContent = assignment ? assignment.name : '';

    const listenBtn = tile.querySelector('[data-action="listen"]');
    const unmuted = !!assignment && state.unmuted === slot;
    const listenLabel = unmuted ? 'Mute' : 'Listen';
    listenBtn.textContent = unmuted ? '🔊' : '🔇';
    listenBtn.setAttribute('aria-pressed', String(unmuted));
    listenBtn.setAttribute('aria-label', listenLabel);
    listenBtn.title = listenLabel;

    const expandBtn = tile.querySelector('[data-action="expand"]');
    const expanded = state.expanded === slot;
    const expandLabel = expanded ? 'Collapse' : 'Expand';
    expandBtn.setAttribute('aria-pressed', String(expanded));
    expandBtn.setAttribute('aria-label', expandLabel);
    expandBtn.title = expandLabel;

    controller.setAssignment(assignment);
    controller.setMuted(state.unmuted !== slot);
  }
}

// ---------- Events ----------
wallEl.addEventListener('click', (e) => {
  const tile = e.target.closest('.tile');
  if (!tile) return;
  const slot = Number(tile.dataset.slot);
  const actionBtn = e.target.closest('[data-action]');
  if (actionBtn) {
    const action = actionBtn.dataset.action;
    if (action === 'listen') dispatch({ type: 'toggleMute', slot });
    else if (action === 'expand') dispatch({ type: 'toggleExpand', slot });
    else if (action === 'remove') dispatch({ type: 'remove', slot });
    return;
  }
  dispatch({ type: 'select', slot });
});

wallEl.addEventListener('dblclick', (e) => {
  if (e.target.closest('[data-action]')) return;
  const tile = e.target.closest('.tile');
  if (!tile) return;
  dispatch({ type: 'toggleExpand', slot: Number(tile.dataset.slot) });
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (addDialog.open) return;
  if (state.expanded === null) return;
  dispatch({ type: 'toggleExpand', slot: state.expanded });
});

channelListEl.addEventListener('click', async (e) => {
  const deleteBtn = e.target.closest('[data-action="delete-custom"]');
  if (deleteBtn) {
    const id = deleteBtn.dataset.id;
    const record = (catalog?.custom ?? []).find((rec) => rec.id === id);
    const name = record ? record.name : 'this link';
    if (!window.confirm(`Remove "${name}" from custom links?`)) return;
    try {
      await api.deleteCustom(id);
    } catch (err) {
      window.alert(err && err.message ? err.message : 'Could not remove link');
    }
    await refreshCatalog();
    return;
  }
  const channelBtn = e.target.closest('.channel[data-channel-id]');
  if (channelBtn) assignChannel(channelBtn.dataset.channelId);
});

pillsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-layout]');
  if (!btn) return;
  dispatch({ type: 'setLayout', layout: Number(btn.dataset.layout) });
});

menuBtn.addEventListener('click', () => {
  dispatch({ type: 'toggleCollapsed' });
});

fullscreenBtn.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    /* fullscreen blocked — ignore */
  }
});

document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;
  fullscreenBtn.setAttribute('aria-pressed', String(on));
  fullscreenBtn.title = on ? 'Exit fullscreen' : 'Fullscreen';
});

searchInput.addEventListener('input', () => {
  query = searchInput.value.trim().toLowerCase();
  renderSidebar();
});

addLinkBtn.addEventListener('click', () => {
  addForm.reset();
  addError.textContent = '';
  addSubmit.disabled = false;
  addDialog.showModal();
  addName.focus();
});

addCancelBtn.addEventListener('click', () => {
  addDialog.close();
});

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (addSubmit.disabled) return;
  addError.textContent = '';
  addSubmit.disabled = true;
  try {
    await api.addCustom(addName.value, addUrl.value);
    addDialog.close();
    await refreshCatalog();
  } catch (err) {
    addError.textContent = err && err.message ? err.message : 'Could not add link';
  } finally {
    addSubmit.disabled = false;
  }
});

// ---------- Boot ----------
buildPills();
renderAll();
refreshCatalog();
setInterval(refreshCatalog, 30_000);
window.addEventListener('focus', () => {
  refreshCatalog();
});
