'use strict';

const { DatabaseSync, backup } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync, copyFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { once } = require('node:events');

const databases = ['demo.sqlite', 'live.sqlite'];
const versionPattern = /^(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})$/;
const validVersion = value => typeof value === 'string' && versionPattern.test(value);
const versionDirectory = (root, version) => join(root, 'Programmes', version);

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}

function writeAtomic(path, content) {
  const temp = path + '.' + randomUUID();
  try {
    writeFileSync(temp, content, { mode: 0o600, flag:'wx' });
    renameSync(temp, path);
  } finally { rmSync(temp, { force:true }); }
}
const writeJson = (path, data) => writeAtomic(path, JSON.stringify(data));

async function backupDatabases(root, data, version) {
  const directory = join(root, 'Sauvegardes', version + '-' + randomUUID());
  mkdirSync(directory, { recursive:true, mode:0o700 });
  try {
    for (const name of databases) {
      const file = join(data, name);
      if (!existsSync(file)) continue;
      const database = new DatabaseSync(file, { readOnly:true });
      try { await backup(database, join(directory, name)); }
      finally { database.close(); }
    }
    return directory;
  } catch (error) {
    rmSync(directory, { recursive:true, force:true });
    throw error;
  }
}

function restoreDatabases(directory, data) {
  // The candidate server has stopped. Keep all of its files for diagnosis.
  const failed = join(directory, 'demarrage-en-echec');
  mkdirSync(failed, { mode:0o700 });
  mkdirSync(data, { recursive:true, mode:0o700 });
  for (const name of databases) {
    for (const suffix of ['', '-wal', '-shm']) {
      const original = join(data, name + suffix);
      if (existsSync(original)) renameSync(original, join(failed, name + suffix));
    }
    const saved = join(directory, name);
    if (existsSync(saved)) copyFileSync(saved, join(data, name));
  }
}

async function startVersion(root, data, version) {
  const module = require(join(versionDirectory(root, version), 'server.js'));
  const server = module.createServer({ directory:data, managedBootstrap:true });
  try {
    // All SQLite migrations have to finish before the browser can connect.
    if (server.prepareData) server.prepareData();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server;
  } catch (error) {
    await new Promise(resolve => server.close(resolve));
    throw error;
  }
}

async function selectVersion(root, data, start = startVersion) {
  const activeFile = join(root, 'version-active.json');
  const readyFile = join(root, 'version-prete.json');
  const failedFile = join(root, 'version-en-echec.json');
  const active = readJson(activeFile);
  const ready = readJson(readyFile);
  const failed = readJson(failedFile);
  const good = readJson(join(root, 'version-verifiee.json'));
  let current = validVersion(active.current) ? active.current : '1.2.0';
  if (validVersion(ready.current) && ready.previous === current && ready.current !== failed.current) current = ready.current;
  const previous = current === active.current ? active.previous : active.current;
  let snapshot;
  let server;
  const candidate = current !== good.current && validVersion(previous) && current !== previous;

  try {
    if (candidate) snapshot = await backupDatabases(root, data, current);
    server = await start(root, data, current);
    writeJson(activeFile, { current, previous });
    writeJson(join(root, 'version-verifiee.json'), { current });
    if (ready.current === current) rmSync(readyFile, { force:true });
    return { server, version:current };
  } catch (error) {
    if (server) await new Promise(resolve => server.close(resolve));
    if (!candidate) throw error;
    if (snapshot) restoreDatabases(snapshot, data);
    writeJson(failedFile, { current });
    if (ready.current === current) rmSync(readyFile, { force:true });
    writeJson(activeFile, { current:previous });
    server = await start(root, data, previous);
    writeJson(join(root, 'version-verifiee.json'), { current:previous });
    return { server, version:previous };
  }
}

async function main() {
  if (process.argv[2] === '--backup') {
    process.stdout.write(await backupDatabases(process.argv[3], process.argv[4], process.argv[5]));
    return;
  }
  // The stable launcher lives in Programmes/1.2.0 and keeps the original shortcut.
  const root = resolve(__dirname, '..', '..');
  const data = process.env.CAPFACTURE_DATA || join(root, 'Donnees');
  const { server } = await selectVersion(root, data);
  console.log(`http://127.0.0.1:${server.address().port}/`);
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = { backupDatabases, readJson, restoreDatabases, selectVersion, validVersion, writeAtomic, writeJson };
