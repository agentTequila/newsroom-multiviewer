// Built-in channel catalog (read-only JSON) and shared custom links
// (runtime JSON file written atomically through a serialized queue).

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { HttpError } from './errors.js';
import { parseYouTubeInput } from './youtube.js';

export const SECTIONS = [
  { id: 'bd-news', label: 'Bangladesh — News' },
  { id: 'intl-news', label: 'International — News' },
  { id: 'bd-more', label: 'Bangladesh — More' },
];

const MAX_NAME = 60;
const MAX_URL = 500;
const ID_TRIES = 5;

const defaultIdGen = () => 'custom-' + randomBytes(4).toString('hex');

export function createCatalog({ channelsFile, customFile, idGen = defaultIdGen }) {
  let queue = Promise.resolve();

  async function readCustom() {
    let raw;
    try {
      raw = await readFile(customFile, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') return [];
      throw err;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  }

  async function writeCustom(records) {
    await mkdir(dirname(customFile), { recursive: true });
    const tmp = `${customFile}.tmp`;
    await writeFile(tmp, JSON.stringify(records, null, 2), 'utf8');
    await rename(tmp, customFile);
  }

  // Run one read-modify-write at a time; a failed task must not block the queue.
  function enqueue(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  async function getSections() {
    const entries = JSON.parse(await readFile(channelsFile, 'utf8'));
    const list = Array.isArray(entries) ? entries : [];
    return SECTIONS.map((section) => ({
      id: section.id,
      label: section.label,
      channels: list
        .filter((e) => e && e.section === section.id)
        .map((e) => ({
          id: e.id,
          name: e.name,
          nameBn: e.nameBn ?? null,
          section: e.section,
          source: e.source,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
    }));
  }

  async function listCustom() {
    const records = await readCustom();
    return records.map((r) => ({ id: r.id, name: r.name, source: r.source }));
  }

  async function addCustom({ name, url } = {}) {
    if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'Name is required');
    const cleanName = name.trim();
    if (cleanName.length > MAX_NAME) {
      throw new HttpError(400, `Name is too long (max ${MAX_NAME} characters)`);
    }
    if (typeof url !== 'string' || !url.trim()) {
      throw new HttpError(400, 'Enter a YouTube video or channel link');
    }
    const cleanUrl = url.trim();
    if (cleanUrl.length > MAX_URL) {
      throw new HttpError(400, `Link is too long (max ${MAX_URL} characters)`);
    }
    const source = parseYouTubeInput(cleanUrl);
    if (!source) throw new HttpError(400, 'Enter a YouTube video or channel link');

    return enqueue(async () => {
      const records = await readCustom();
      const existing = new Set(records.map((r) => r.id));
      let id = null;
      for (let i = 0; i < ID_TRIES; i++) {
        const candidate = idGen();
        if (typeof candidate === 'string' && candidate && !existing.has(candidate)) {
          id = candidate;
          break;
        }
      }
      if (!id) throw new HttpError(500, 'Could not generate a unique link id');

      const record = { id, name: cleanName, source };
      records.push(record);
      await writeCustom(records);
      return { id: record.id, name: record.name, source: record.source };
    });
  }

  async function removeCustom(id) {
    return enqueue(async () => {
      const records = await readCustom();
      const idx = records.findIndex((r) => r.id === id);
      if (idx === -1) throw new HttpError(404, 'Link not found');
      records.splice(idx, 1);
      await writeCustom(records);
      return undefined;
    });
  }

  return { getSections, listCustom, addCustom, removeCustom };
}
