'use strict';

const { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { originalTheme, isHexColor } = require('../public/interface-theme.mjs');
const { ensure } = require('./domain');

function readPreferences(directory) {
  let stored;
  try { stored = JSON.parse(readFileSync(join(directory, 'apparence.json'), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const theme = Object.fromEntries(Object.entries(originalTheme).map(([key, fallback]) => [
    key, isHexColor(stored?.theme?.[key]) ? stored.theme[key].toLowerCase() : fallback
  ]));
  return { theme, showBanner: stored?.showBanner !== false };
}

function savePreferences(directory, change) {
  const current = readPreferences(directory);
  const theme = change.theme === undefined ? current.theme : Object.fromEntries(Object.keys(originalTheme).map(key => {
    const color = change.theme?.[key] ?? current.theme[key];
    ensure(isHexColor(color), 'Choisis des couleurs au format #RRGGBB.');
    return [key, color.toLowerCase()];
  }));
  ensure(change.showBanner === undefined || typeof change.showBanner === 'boolean', 'État du bandeau invalide.');
  const saved = { theme, showBanner: change.showBanner ?? current.showBanner };
  mkdirSync(directory, { recursive: true });
  const temp = join(directory, '.apparence-' + randomUUID());
  try {
    writeFileSync(temp, JSON.stringify(saved), { mode: 0o600, flag: 'wx' });
    renameSync(temp, join(directory, 'apparence.json'));
  } finally { rmSync(temp, { force: true }); }
  return saved;
}

module.exports = { readPreferences, savePreferences };
