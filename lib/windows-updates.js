'use strict';

const { execFile, execFileSync, spawn } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { basename, dirname, join } = require('node:path');
const { promisify } = require('node:util');
const { readJson, restoreDatabases, validVersion, writeAtomic, writeJson } = require('../windows/bootstrap');

const run = promisify(execFile);
const application = dirname(__dirname);
const version = require('../package.json').version;
const bootstrap = join(application, 'windows', 'bootstrap.js');

function windowsInstallation(directory = application, platform = process.platform) {
  const programmes = dirname(directory);
  const root = dirname(programmes);
  if (platform !== 'win32' || basename(programmes).toLowerCase() !== 'programmes' ||
      !validVersion(basename(directory))) return null;
  const stable = join(programmes, '1.2.0');
  const launcher = join(stable, 'CapFacture.exe');
  if (!existsSync(launcher) || !existsSync(join(root, 'version-active.json'))) return null;
  return { root, launcher, startup:join(stable,'windows-server.js'), directory };
}

function prepareLegacy(installation, directory, prepareData, disconnectData) {
  // The 1.3 bootstrap imported createServer synchronously. Finish preparation
  // before returning to it so it can still fall back to the previous version.
  const verified = join(installation.root, 'version-verifiee.json');
  const needBackup = readJson(verified).current !== version;
  let snapshot;
  if (needBackup) {
    snapshot = execFileSync(process.execPath, [bootstrap,'--backup',installation.root,directory,version], {
      encoding:'utf8', windowsHide:true, timeout:11000
    }).trim();
  }
  try {
    prepareData();
    const source = readFileSync(bootstrap);
    if (!existsSync(installation.startup) || !readFileSync(installation.startup).equals(source))
      writeAtomic(installation.startup, source);
    if (needBackup) writeJson(verified, { current:version });
  } catch (error) {
    disconnectData();
    if (snapshot) restoreDatabases(snapshot, directory);
    throw error;
  }
}

function createUpdates(installation, { runCheck = run, installedVersion = version } = {}) {
  const ready = installation && join(installation.root, 'version-prete.json');
  const statusFile = installation && join(installation.root, 'verification-mise-a-jour.json');
  const helper = installation && join(installation.directory, 'windows','CapFacture-Updates.exe');
  let checking;
  function status() {
    const candidate = ready ? readJson(ready) : {};
    const verification = statusFile ? readJson(statusFile) : {};
    return {
      version:installedVersion,
      lastChecked:verification.checkedAt || null,
      available:validVersion(candidate.current) && candidate.previous === installedVersion ? candidate.current : null,
      enabled:Boolean(helper && existsSync(helper)),
      checkStatus:verification.status || null
    };
  }
  function check() {
    if (!helper || !existsSync(helper)) return Promise.resolve();
    if (!checking) {
      checking = runCheck(helper, ['--prepare'], { windowsHide:true, timeout:12000 })
        .catch(() => {
          writeJson(statusFile, { checkedAt:new Date().toISOString(), status:'indisponible' });
        }).finally(() => { checking = null; });
    }
    return checking;
  }
  function restart() {
    if (!installation || !status().available) return false;
    const worker = spawn(process.execPath, [
      join(application,'windows','restart-worker.js'), installation.launcher,
      join(installation.root,'adresse.txt'), String(process.pid)
    ], { detached:true, stdio:'ignore', windowsHide:true });
    worker.on('error', error => console.error('Redémarrage :', error.message));
    if (!worker.pid) return false;
    worker.unref();
    return true;
  }
  return { check, status, restart };
}

module.exports = { createUpdates, prepareLegacy, windowsInstallation };
