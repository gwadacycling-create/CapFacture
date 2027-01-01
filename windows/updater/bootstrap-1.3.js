'use strict';

const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

const root = join(__dirname, '..', '..');
const updater = join(root, 'CapFacture-Updates.exe');
const legacy = join(__dirname, 'server.js');

if (existsSync(updater)) {
  spawnSync(updater, ['--check'], { windowsHide: true, timeout: 9500, stdio: 'ignore' });
}

let state;
try { state = JSON.parse(readFileSync(join(root, 'version-active.json'), 'utf8')); }
catch { state = {}; }
const version = value => typeof value === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value);
const paths = [state.current, state.previous].filter(version).map(value => join(root, 'Programmes', value, 'server.js'));
paths.push(legacy);
let server;
let startupError;
for (const path of new Set(paths)) {
  try {
    if (existsSync(path)) {
      server = require(path).createServer();
      break;
    }
  } catch (error) {
    startupError = error;
  }
}
if (!server) throw startupError || new Error('Aucune version de CapFacture ne peut démarrer.');

server.once('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(0, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}/`);
});
