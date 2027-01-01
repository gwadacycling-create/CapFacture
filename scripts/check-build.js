'use strict';

const { readdirSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const root = join(__dirname, '..');
const files = ['server.js'];
for (const directory of ['lib','public','windows']) {
  for (const file of readdirSync(join(root, directory))) {
    if (/\.(js|mjs)$/.test(file)) files.push(join(directory,file));
  }
}
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', join(root,file)], { stdio:'inherit', windowsHide:true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(1);
}
console.log('CapFacture : ' + files.length + ' fichiers JavaScript contrôlés. Les fichiers statiques sont prêts à servir.');