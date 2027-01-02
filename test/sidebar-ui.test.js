import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

function functionBody(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start !== -1, `function ${name} exists`);
  const open = app.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < app.length; i++) {
    if (app[i] === '{') depth++;
    else if (app[i] === '}') {
      depth--;
      if (depth === 0) return app.slice(open + 1, i);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

test('opening the sidebar schedules visible status checks', () => {
  const body = functionBody('syncSidebarVisibility');
  assert.match(body, /scheduleVisibleChecks\s*\(/);
});

test('visible status checks continue in batches and periodically refresh', () => {
  const run = functionBody('runVisibleChecks');
  assert.match(run, /Promise\.all\(/);
  assert.match(run, /scheduleVisibleChecks\s*\(/);

  const boot = functionBody('boot');
  assert.match(boot, /startSidebarStatusTimer\s*\(/);

  const timer = functionBody('startSidebarStatusTimer');
  assert.match(timer, /setInterval\s*\(/);
  assert.match(timer, /scheduleVisibleChecks\s*\(/);
});

test('status dots are labelled for assistive technology', () => {
  const body = functionBody('makeStatusDot');
  assert.doesNotMatch(body, /aria-hidden/);
  assert.match(body, /role:\s*'img'/);
  assert.match(body, /'aria-label':\s*title/);

  const updater = functionBody('updateDotsForSource');
  assert.match(updater, /setAttribute\('aria-label'/);
});

test('a custom-link search with no matches shows a dedicated empty state', () => {
  const body = functionBody('renderSidebar');
  assert.match(body, /No custom links match/i);
});

test('deleting a custom link keeps the sidebar open for more management', () => {
  const body = functionBody('handleSidebarClick');
  const deleteBranch = body.slice(body.indexOf("const del ="), body.indexOf('handleRowActivate(row);'));
  assert.match(deleteBranch, /deleteCustom/);
  assert.doesNotMatch(deleteBranch, /closeSidebarAfterPick/);
});

test('Escape clears a focused search first, then closes the narrow sidebar with focus restored', () => {
  const body = functionBody('handleGlobalKeydown');
  const escapeStart = body.indexOf("if (key === 'Escape')");
  const escapeEnd = body.indexOf("if (key === 'ArrowLeft')");
  const escapeBranch = body.slice(escapeStart, escapeEnd);
  assert.match(escapeBranch, /clearSidebarSearch\(\)/);
  assert.match(escapeBranch, /closeSidebarOverlay\(\)/);
  assert.ok(
    escapeBranch.indexOf('closeSidebarOverlay()') < escapeBranch.indexOf('expanded !== null'),
    'sidebar closes before expanded-tile Escape handling',
  );

  const closeBody = functionBody('closeSidebarOverlay');
  assert.match(closeBody, /toggleSidebar\(\)/);
  assert.match(closeBody, /sidebar-toggle-btn/);
  assert.match(closeBody, /\.focus\(/);

  const clearBody = functionBody('clearSidebarSearch');
  assert.match(clearBody, /document\.activeElement !== input/);
  assert.match(clearBody, /sidebar\.query = ''/);
  assert.match(clearBody, /renderSidebar\(\)/);

  assert.match(app, /sidebar-backdrop'\)\.addEventListener\('click', closeSidebarOverlay\)/);
});

test('sidebar toggle is linked to the sidebar and empty channel copy is clear', () => {
  assert.match(html, /id="sidebar-toggle-btn"[\s\S]*?aria-controls="sidebar"/);
  assert.match(html, /No channels match the current filters/);
});
