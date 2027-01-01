// Manual wall share links: compact base64url payload encode/decode.
// Browser + Node safe: uses TextEncoder/TextDecoder and pure-JS base64url.

import { MAX_SLOTS, getLayout, sanitizeSnapshot } from './state.js';

const MAX_HASH_LENGTH = 16000;
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_LOOKUP = new Map([...B64URL].map((ch, i) => [ch, i]));

function bytesToBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += B64URL[b0 >> 2];
    out += B64URL[((b0 & 3) << 4) | (b1 >> 4)];
    if (has1) out += B64URL[((b1 & 15) << 2) | (b2 >> 6)];
    if (has2) out += B64URL[b2 & 63];
  }
  return out;
}

function base64UrlToBytes(str) {
  if (typeof str !== 'string') return null;
  if (!/^[A-Za-z0-9_-]*$/.test(str)) return null;
  const len = str.length;
  if (len % 4 === 1) return null;
  const bytes = new Uint8Array(Math.floor((len * 3) / 4));
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = B64URL_LOOKUP.get(str[i]);
    const c1 = i + 1 < len ? B64URL_LOOKUP.get(str[i + 1]) : undefined;
    const c2 = i + 2 < len ? B64URL_LOOKUP.get(str[i + 2]) : undefined;
    const c3 = i + 3 < len ? B64URL_LOOKUP.get(str[i + 3]) : undefined;
    if (c0 === undefined || c1 === undefined) return null;
    bytes[o++] = (c0 << 2) | (c1 >> 4);
    if (c2 !== undefined) {
      bytes[o++] = ((c1 & 15) << 4) | (c2 >> 2);
      if (c3 !== undefined) bytes[o++] = ((c2 & 3) << 6) | c3;
    }
  }
  return bytes.subarray(0, o);
}

export function encodeShare(wall) {
  try {
    if (!wall || typeof wall !== 'object' || Array.isArray(wall)) return '';
    if (!getLayout(wall.layout)) return '';
    if (!Array.isArray(wall.slots)) return '';
    const slots = [];
    for (let i = 0; i < MAX_SLOTS; i++) {
      const snap = sanitizeSnapshot(wall.slots[i]);
      slots.push(snap ? [snap.channelId, snap.name, snap.nameBn, snap.source] : null);
    }
    let last = -1;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] !== null) last = i;
    }
    if (last < 0) return '';
    const trimmed = slots.slice(0, last + 1);
    const payload = { v: 1, l: wall.layout, s: trimmed };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const encoded = bytesToBase64Url(bytes);
    if (encoded.length > MAX_HASH_LENGTH) return '';
    return encoded;
  } catch {
    return '';
  }
}

function fail(error) {
  return { ok: false, error };
}

export function decodeShare(hash) {
  try {
    if (typeof hash !== 'string') return fail('This wall link is missing its data.');
    let s = hash.trim();
    if (s.startsWith('#')) s = s.slice(1);
    if (s.startsWith('w=')) s = s.slice(2);
    if (!s) return fail('This wall link is missing its data.');
    if (s.length > MAX_HASH_LENGTH) return fail('This wall link is too long.');
    const bytes = base64UrlToBytes(s);
    if (!bytes) return fail('This wall link is not valid.');
    let json;
    try {
      json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return fail('This wall link is not valid.');
    }
    let payload;
    try {
      payload = JSON.parse(json);
    } catch {
      return fail('This wall link is not valid.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return fail('This wall link is not valid.');
    }
    if (payload.v !== 1) return fail('This wall link uses an unsupported version.');
    if (typeof payload.l !== 'string' || !getLayout(payload.l)) {
      return fail('This wall link uses an unknown layout.');
    }
    if (!Array.isArray(payload.s) || payload.s.length > MAX_SLOTS) {
      return fail('This wall link is invalid or incomplete.');
    }
    const slots = Array(MAX_SLOTS).fill(null);
    for (let i = 0; i < payload.s.length; i++) {
      const entry = payload.s[i];
      if (entry === null) continue;
      if (!Array.isArray(entry) || entry.length !== 4) {
        return fail('This wall link is invalid or incomplete.');
      }
      const [channelId, name, nameBn, source] = entry;
      if (typeof channelId !== 'string' || !channelId.trim()) {
        return fail('This wall link is invalid or incomplete.');
      }
      if (typeof name !== 'string') return fail('This wall link is invalid or incomplete.');
      if (!(nameBn === null || typeof nameBn === 'string')) {
        return fail('This wall link is invalid or incomplete.');
      }
      if (!source || typeof source !== 'object' || Array.isArray(source)) {
        return fail('This wall link is invalid or incomplete.');
      }
      const snap = sanitizeSnapshot({ channelId, name, nameBn, source });
      if (!snap) return fail('This wall link is invalid or incomplete.');
      slots[i] = snap;
    }
    return {
      ok: true,
      wall: {
        layout: payload.l,
        slots,
        selected: 0,
        expanded: null,
        unmuted: null,
      },
    };
  } catch {
    return fail('This wall link is not valid.');
  }
}
