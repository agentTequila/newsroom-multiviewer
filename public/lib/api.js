// Pure API handler for /api/*. Uses Web Request/Response so it runs in
// Node tests and Cloudflare Pages Functions alike.

import { normalizeSource } from './youtube.js';

const MAX_BODY_BYTES = 4096;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const COUNTRY = /^[A-Z]{2}$/;

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}

function methodNotAllowed(allow) {
  return json(405, { error: 'Method not allowed' }, { Allow: allow });
}

async function readBody(request) {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
      return { error: json(413, { error: 'Request body too large' }) };
    }
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) {
    return { error: json(413, { error: 'Request body too large' }) };
  }
  return { bytes };
}

async function readJson(request) {
  const read = await readBody(request);
  if (read.error) return read;
  let value;
  try {
    value = JSON.parse(new TextDecoder().decode(read.bytes));
  } catch {
    return { error: json(400, { error: 'Invalid JSON body' }) };
  }
  return { value };
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validCountry(value) {
  if (typeof value !== 'string' || !COUNTRY.test(value)) return null;
  if (value === 'XX' || value === 'T1') return null;
  return value;
}

export async function handleApi(request, deps = {}) {
  try {
    const pathname = new URL(request.url).pathname;

    if (pathname === '/api/geo') {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      const raw = await deps.getCountry(request);
      return json(200, { country: validCountry(raw) }, { 'Cache-Control': 'no-store' });
    }

    if (pathname === '/api/live') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      const body = await readJson(request);
      if (body.error) return body.error;
      if (!isPlainObject(body.value)) return json(400, { error: 'Invalid source' });
      const source = normalizeSource(body.value.source);
      if (!source) return json(400, { error: 'Invalid source' });
      const result = await deps.resolver.resolve(source, { force: body.value.force === true });
      return json(200, result);
    }

    if (pathname === '/api/video-channel') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      const body = await readJson(request);
      if (body.error) return body.error;
      const videoId = isPlainObject(body.value) ? body.value.videoId : null;
      if (typeof videoId !== 'string' || !VIDEO_ID.test(videoId)) {
        return json(400, { error: 'Invalid videoId' });
      }
      let source = null;
      try {
        const identified = await deps.identify(videoId);
        const normalized = normalizeSource(identified);
        if (normalized && normalized.type === 'youtubeChannel') source = normalized;
      } catch {
        source = null;
      }
      return json(200, { source });
    }

    return json(404, { error: 'Not found' });
  } catch {
    return json(500, { error: 'Internal error' });
  }
}
