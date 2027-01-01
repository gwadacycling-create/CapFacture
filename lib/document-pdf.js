'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { tmpdir } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { InputError } = require('./domain');

function browsers() {
  if (process.env.CAPFACTURE_BROWSER) return [process.env.CAPFACTURE_BROWSER];
  if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
    return roots.flatMap(root => [
      join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    ]).filter(existsSync);
  }
  if (process.platform === 'darwin') return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ].filter(existsSync);
  return ['chromium', 'chromium-browser', 'google-chrome', 'microsoft-edge'];
}

function connect(browser) {
  const waiting = new Map();
  let sequence = 0;
  let received = '';

  function fail(error) {
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  }

  browser.on('error', fail);
  browser.on('exit', () => fail(new Error('Le navigateur de rendu s’est arrêté.')));
  browser.stdio[3].on('error', fail);
  browser.stdio[4].setEncoding('utf8');
  browser.stdio[4].on('data', chunk => {
    received += chunk;
    let end;
    while ((end = received.indexOf('\0')) !== -1) {
      const message = JSON.parse(received.slice(0, end));
      received = received.slice(end + 1);
      const pending = waiting.get(message.id);
      if (!pending) continue;
      waiting.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    }
  });

  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => {
      waiting.delete(id);
      reject(new Error('Délai de rendu dépassé.'));
    }, 5000);
    waiting.set(id, {
      resolve: value => { clearTimeout(timeout); resolve(value); },
      reject: error => { clearTimeout(timeout); reject(error); }
    });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

async function print(browserPath, folder) {
  const args = [
    '--headless', '--disable-gpu', '--disable-software-rasterizer', '--disable-dev-shm-usage',
    '--disable-background-networking', '--no-first-run', '--remote-debugging-pipe',
    '--user-data-dir=' + join(folder, 'profil'), 'about:blank'
  ];
  if (process.platform === 'linux' && process.env.CAPFACTURE_BROWSER_NO_SANDBOX === '1')
    args.unshift('--no-sandbox');
  const browser = spawn(browserPath, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
  const call = connect(browser);
  try {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const navigation = await call('Page.navigate', { url: pathToFileURL(join(folder, 'document.html')).href }, sessionId);
    if (navigation.errorText) throw new Error(navigation.errorText);
    let status;
    for (let attempt = 0; attempt < 50 && !status; attempt++) {
      const ready = await call('Runtime.evaluate', {
        expression: `document.documentElement?.dataset.ready === 'true'`, returnByValue: true
      }, sessionId).catch(() => null);
      status = ready?.result.value;
      if (!status) await delay(80);
    }
    if (!status) throw new Error('La mise en page ne s’est pas terminée.');
    const { data } = await call('Page.printToPDF', {
      preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false,
      marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0
    }, sessionId);
    writeFileSync(join(folder, 'document.pdf'), Buffer.from(data, 'base64'));
  } finally {
    if (browser.pid && browser.exitCode === null) browser.kill();
  }
}

function renderPdf(html) {
  const temp = mkdtempSync(join(tmpdir(), 'capfacture-document-'));
  const output = join(temp, 'document.pdf');
  try {
    writeFileSync(join(temp, 'document.html'), html, 'utf8');
    for (const browser of browsers()) {
      // The application commits the number and the PDF in one SQLite transaction.
      const result = spawnSync(process.execPath, [__filename, browser, temp], {
        windowsHide: true, timeout: 25000, encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe']
      });
      if (result.status === 0 && existsSync(output)) {
        const pdf = readFileSync(output);
        if (pdf.length > 500 && pdf.subarray(0, 5).toString('ascii') === '%PDF-') return pdf;
      }
      if (process.env.CI === 'true')
        console.error('Rendu PDF :', result.error?.code || result.stderr?.trim() || result.signal || result.status);
    }
    throw new InputError('Le PDF n’a pas pu être créé. Vérifie que Chrome ou Edge est installé sur ce poste.', 503);
  } finally {
    try { rmSync(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); }
    catch (error) { console.error('Fichiers temporaires du PDF :', error.code); }
  }
}

if (require.main === module) {
  print(process.argv[2], process.argv[3]).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { renderPdf };
