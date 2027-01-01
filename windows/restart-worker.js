'use strict';

const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { dirname } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function relaunch(launcher, addressFile, oldPid) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    let running = true;
    try { process.kill(oldPid, 0); }
    catch (error) { if (error.code === 'ESRCH') running = false; }
    if (!running && !existsSync(addressFile)) {
      const child = spawn(launcher, [], { cwd:dirname(launcher), detached:true, stdio:'ignore', windowsHide:true });
      child.on('error', () => { process.exitCode = 1; });
      child.unref();
      return;
    }
    await delay(200);
  }
  process.exitCode = 1;
}

relaunch(process.argv[2], process.argv[3], Number(process.argv[4]));
