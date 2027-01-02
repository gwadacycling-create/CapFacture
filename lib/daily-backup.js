'use strict';

const { mkdirSync, readdirSync, renameSync, rmSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const copyName = /^CapFacture-\d{4}-\d{2}-\d{2}\.sqlite$/;

// Une copie par jour d'utilisation, rafraîchie dans la journée si les données ont changé.
function createDailyBackup(directory, { keep = 30 } = {}) {
  let running;
  let failed = false;
  let saved = null;

  const copies = () => {
    try { return readdirSync(directory).filter(name => copyName.test(name)).sort(); }
    catch { return []; }
  };

  async function write(store, today) {
    const name = 'CapFacture-' + today + '.sqlite';
    const changes = store.db.prepare('SELECT total_changes() AS n').get().n;
    if (saved && saved.name === name && saved.changes === changes && copies().includes(name)) return false;
    mkdirSync(directory, { recursive:true, mode:0o700 });
    const temporary = join(directory, name + '.partiel');
    try {
      rmSync(temporary, { force:true });
      await store.backup(temporary);
      // La copie du jour n'est remplacée que par un fichier relu et valide.
      const copy = new DatabaseSync(temporary);
      try {
        copy.exec('PRAGMA journal_mode=DELETE');
        const result = copy.prepare('PRAGMA quick_check').get().quick_check;
        if (result !== 'ok') throw new Error('Copie illisible : ' + result);
      } finally { copy.close(); }
      renameSync(temporary, join(directory, name));
    } finally {
      for (const suffix of ['','-wal','-shm','-journal']) rmSync(temporary + suffix, { force:true });
    }
    saved = { name, changes };
    for (const old of copies().slice(0, -keep)) rmSync(join(directory, old), { force:true });
    return true;
  }

  function run(store, today) {
    if (!running) {
      running = write(store, today).then(done => { failed = false; return done; }, error => {
        failed = true;
        console.error('Sauvegarde automatique :', error.message);
        return false;
      }).finally(() => { running = null; });
    }
    return running;
  }

  function status() {
    const latest = copies().at(-1);
    let lastAt = null;
    if (latest) {
      try { lastAt = statSync(join(directory, latest)).mtime.toISOString(); } catch { /* copie déplacée entre-temps */ }
    }
    return { directory, keep, failed, lastAt };
  }

  return { run, status };
}

module.exports = { createDailyBackup };
