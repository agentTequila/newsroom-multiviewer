import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const css = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');

test('credits show Md Sujon Mia without the Developed by label', () => {
  const header = html.match(/<div class="header-credit"[\s\S]*?<\/div>/)?.[0] || '';
  assert.ok(header, 'header credit exists');
  assert.ok(!header.includes('Developed by'), 'header credit has no Developed by label');
  assert.match(header, /<strong>Md Sujon Mia<\/strong>/);

  const picker = html.match(/<a class="picker-credit"[\s\S]*?<\/a>/)?.[0] || '';
  assert.ok(picker, 'picker credit exists');
  assert.ok(!picker.includes('Developed by'), 'picker credit has no Developed by label');
  assert.ok(!picker.includes('>Sujon<'), 'picker credit uses the full name');
  assert.ok(picker.includes('Md Sujon Mia'));
});

test('tile overlay idles at 50% and uses small transparent icon controls', () => {
  assert.match(css, /\.tile-overlay\.is-idle[^{]*\{[^}]*opacity:\s*0\.5\b/);
  const btn = css.match(/\.tile-btn\s*\{([^}]*)\}/)?.[1] || '';
  assert.ok(btn, '.tile-btn rule exists');
  assert.match(btn, /background:\s*transparent/);
  assert.match(btn, /border:\s*0/);
  assert.match(btn, /width:\s*24px/);
  assert.match(btn, /height:\s*24px/);
  assert.doesNotMatch(css, /\.tile-volume/);
});

test('active tile controls glow without swapping icons', () => {
  assert.match(css, /\.tile-btn\.is-on[^{]*\{[^}]*color:/);
  assert.match(css, /\.tile-btn\.is-on[^{]*\{[^}]*drop-shadow/);
});
