'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createServer } = require('../server');
const { contrast, originalTheme, themeTokens } = require('../public/interface-theme.mjs');
const { readJson, selectVersion, writeJson } = require('../windows/bootstrap');
const { createUpdates } = require('../lib/windows-updates');

function temporary(t) {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-1-4-'));
  t.after(() => rmSync(directory, { recursive:true, force:true }));
  return directory;
}

const bright = { sidebar:'#fff5a0', top:'#ffffff', page:'#fffbe8', banner:'#f3ffff', primary:'#ffab42' };
const dark = { sidebar:'#130b28', top:'#050b16', page:'#1b2b44', banner:'#102144', primary:'#103468' };

test('Les couleurs validées sont communes aux espaces et restent après redémarrage', async t => {
  const directory = temporary(t);
  const connect = async () => {
    const server = createServer({ directory });
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/';
    return { base, close:() => new Promise(resolve => server.close(resolve)) };
  };
  const send = (base, data) => fetch(base+'demo/appearance', {
    method:'PUT', headers:{ 'x-capfacture':'1', 'content-type':'application/json' }, body:JSON.stringify(data)
  });
  const first = await connect();
  try {
    assert.equal((await send(first.base,{ theme:{...bright,primary:'url(https://example.test/)'} })).status,400);
    assert.deepEqual(await (await send(first.base,{theme:dark, showBanner:false})).json(), {theme:dark,showBanner:false});
  } finally { await first.close(); }
  const second = await connect();
  try {
    for (const name of ['demo','live']) {
      const state = await (await fetch(second.base+name+'/state')).json();
      assert.deepEqual(state.appearance,{theme:dark,showBanner:false});
    }
    const updates = await (await fetch(second.base+'live/updates')).json();
    assert.equal(updates.version,require('../package.json').version);
  } finally { await second.close(); }
});

test('Un réglage enregistré avant le fond de page garde ses quatre couleurs', async t => {
  const directory = temporary(t);
  const { page, ...older } = dark;
  writeFileSync(join(directory,'apparence.json'), JSON.stringify({ theme:older, showBanner:true }));
  const server = createServer({ directory });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/demo/';
  try {
    const state = await (await fetch(base + 'state')).json();
    assert.deepEqual(state.appearance.theme, { ...older, page:originalTheme.page });
    const response = await fetch(base + 'appearance', { method:'PUT', headers:{ 'x-capfacture':'1', 'content-type':'application/json' },
      body:JSON.stringify({ theme:{ page } }) });
    assert.deepEqual((await response.json()).theme, dark);
    assert.deepEqual(JSON.parse(readFileSync(join(directory,'apparence.json'),'utf8')).theme, dark);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('Les couleurs extrêmes gardent un contraste de texte d’au moins 4,5:1', () => {
  const surfaces = [
    ['--side','--side-ink'], ['--side-hover','--side-hover-ink'], ['--top','--top-ink'],
    ['--top-hover','--top-hover-ink'], ['--hero','--hero-ink'],
    ['--canvas','--canvas-ink'], ['--canvas','--canvas-muted'], ['--canvas','--canvas-link'],
    ['--side-active','--side-active-ink'], ['--side-active-hover','--side-active-hover-ink'], ['--green','--on-primary'], ['--primary-hover','--on-primary-hover'], ['--tint','--link']
  ];
  for (const theme of [bright,dark, { ...dark, primary:'#777777' }, { ...bright, page:'#777777' }, { ...dark, primary:dark.sidebar }]) {
    const tokens = themeTokens(theme);
    assert.ok(contrast(tokens['--side'],tokens['--side-active']) >= 1.5, 'menu actif');
    for (const [bg,ink] of surfaces) assert.ok(contrast(tokens[bg],tokens[ink]) >= 4.5, bg);
    assert.ok(contrast(tokens['--link'],'#ffffff') >= 4.5);
  }
});

function demoDatabase(directory) {
  const path = join(directory, 'live.sqlite');
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE example (name TEXT); INSERT INTO example VALUES ('Donnée locale témoin'); PRAGMA user_version=2;");
  db.close();
  return path;
}

test('Une version prête démarre avec un instantané des données avant migration', async t => {
  const root = temporary(t);
  const data = join(root,'Donnees');
  mkdirSync(data);
  const path = demoDatabase(data);
  writeJson(join(root,'version-active.json'), { current:'1.4.0' });
  writeJson(join(root,'version-prete.json'), { current:'1.5.0', previous:'1.4.0' });
  const result = await selectVersion(root, data, async (_, __, version) => {
    assert.equal(version,'1.5.0');
    const backups = join(root,'Sauvegardes');
    const [backup] = readdirSync(backups);
    const db = new DatabaseSync(join(backups,backup,'live.sqlite'),{readOnly:true});
    try { assert.equal(db.prepare('SELECT name FROM example').get().name,'Donnée locale témoin'); }
    finally { db.close(); }
    const probe = new DatabaseSync(path);
    try { assert.equal(probe.prepare('PRAGMA user_version').get().user_version,2); }
    finally { probe.close(); }
    return {};
  });
  assert.equal(result.version,'1.5.0');
  assert.equal(readJson(join(root,'version-active.json')).current,'1.5.0');
  assert.equal(existsSync(join(root,'version-prete.json')),false);
});

test('Une migration qui échoue remet en service la version précédente et ses données compatibles', async t => {
  const root = temporary(t);
  const data = join(root,'Donnees');
  mkdirSync(data);
  const path = demoDatabase(data);
  writeJson(join(root,'version-active.json'), { current:'1.4.0' });
  writeJson(join(root,'version-prete.json'), { current:'1.5.0', previous:'1.4.0' });
  const attempts = [];
  const result = await selectVersion(root, data, async (_, __, version) => {
    attempts.push(version);
    const db = new DatabaseSync(path);
    try {
      if (version === '1.5.0') {
        db.exec("UPDATE example SET name='Migration interrompue'; PRAGMA user_version=3;");
        throw new Error('Démarrage simulé en échec');
      }
      assert.equal(db.prepare('PRAGMA user_version').get().user_version,2);
      assert.equal(db.prepare('SELECT name FROM example').get().name,'Donnée locale témoin');
    } finally { db.close(); }
    return {};
  });
  assert.deepEqual(attempts,['1.5.0','1.4.0']);
  assert.equal(result.version,'1.4.0');
  assert.equal(readJson(join(root,'version-en-echec.json')).current,'1.5.0');
  assert.equal(readJson(join(root,'version-active.json')).current,'1.4.0');
});

test('Hors ligne, la version locale reste active et la dernière tentative est affichée', async t => {
  const root = temporary(t);
  const directory = join(root,'Programmes','1.4.0');
  mkdirSync(join(directory, 'windows'), {recursive:true});
  writeFileSync(join(directory,'windows','CapFacture-Updates.exe'),'Faux exécutable de test');
  writeJson(join(root,'version-active.json'), { current:'1.4.0' });
  const updates = createUpdates({ root,directory },{ runCheck:async () => { throw new Error('Hors ligne'); } });
  await updates.check();
  const status = updates.status();
  assert.ok(status.lastChecked);
  assert.equal(status.checkStatus,'indisponible');
  assert.equal(status.available,null);
  assert.equal(status.version,require('../package.json').version);
  assert.equal(readJson(join(root,'version-active.json')).current,'1.4.0');
});
