'use strict';

const http = require('node:http');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { Store } = require('./lib/store');
const { Ledger, InputError, ensure, documentName, invoiceKinds, branding } = require('./lib/domain');
const { seed } = require('./lib/demo');
const { readPreferences, savePreferences } = require('./lib/interface-preferences');
const { renderPdf } = require('./lib/document-pdf');
const { renderDocument, policy: documentPolicy } = require('./lib/document-template');
const { orderById, draftOrder, issueOrder, discardOrder, receiveOrder, cancelReceipt } = require('./lib/purchase-order');
const { createRegistry } = require('./lib/registry');
const { createDailyBackup } = require('./lib/daily-backup');
const { createMailer } = require('./lib/mailer');
const { createUpdates, prepareLegacy, windowsInstallation } = require('./lib/windows-updates');

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/forms.js', ['forms.js', 'text/javascript; charset=utf-8']],
  ['/ui.js', ['ui.js', 'text/javascript; charset=utf-8']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']]
]);
for (const name of ['mail-ui.js','contacts.js','supplier-ui.js','country.mjs','purchase-cost.mjs','removal.mjs','stock.mjs','stock-ui.js','product-ui.js','product-scenario.js','fiscal-ui.js','images.js','purchase-order-ui.js','purchase-receipt.mjs','appearance-ui.js','interface-theme.mjs']) {
  assets.set('/' + name, [name, 'text/javascript; charset=utf-8']);
}

function download(response, content, name, mime) {
  response.writeHead(200, {
    'Content-Type': mime, 'Content-Disposition': 'attachment; filename="' + name + '"',
    'Content-Length': content.length
  });
  response.end(content);
}

function json(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function body(request) {
  ensure(request.headers['content-type']?.split(';')[0] === 'application/json', 'Type de données invalide.', 415);
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    ensure(length <= 1100000, 'Le formulaire est trop volumineux.', 413);
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new InputError('Données JSON invalides.'); }
  ensure(data && typeof data === 'object' && !Array.isArray(data), 'Formulaire invalide.');
  return data;
}

function csvCell(value) {
  if (typeof value === 'number') return String(value).replace('.', ',');
  let cell = String(value ?? '');
  if (/^[\p{Z}\t\r\n]*[=+\-@]/u.test(cell) || /^[\t\r\n]/.test(cell)) cell = "'" + cell;
  return '"' + cell.replaceAll('"', '""') + '"';
}

function csv(ledger, kind, query) {
  const snapshot = ledger.snapshot();
  const after = query.get('from') || '';
  const before = query.get('to') || '9999-12-31';
  const dateAllowed = value => value >= after && value <= before;
  const docs = snapshot.docs.filter(doc => doc.number && doc.kind !== 'quote' && dateAllowed(doc.issued));
  const order = (field, secondary = field) => (a, b) => a[field].localeCompare(b[field]) || a[secondary].localeCompare(b[secondary]);
  let rows;
  if (kind === 'sales') {
    rows = [['Date', 'Numéro', 'Type', 'Client', 'HT EUR', 'TVA EUR', 'TTC EUR', 'Référence']];
    for (const doc of docs.sort(order('issued', 'number'))) {
      const sign = doc.kind === 'credit' ? -1 : 1;
      rows.push([doc.issued, doc.number, documentName(doc), doc.buyer.name,
        sign * doc.totals.ht / 100, sign * doc.totals.tax / 100, sign * doc.totals.gross / 100, doc.sourceNumber || '']);
    }
  } else if (kind === 'receipts') {
    rows = [['Date', 'Facture', 'Client', 'Nature', 'Montant EUR', 'Mode', 'Référence']];
    const byId = new Map(snapshot.docs.map(doc => [doc.id, doc]));
    for (const payment of snapshot.payments.filter(item => dateAllowed(item.date)).sort(order('date'))) {
      const doc = byId.get(payment.invoice);
      rows.push([payment.date, doc.number, doc.buyer.name, payment.amount < 0 ? 'Remboursement' : 'Encaissement',
        payment.amount / 100, payment.method, payment.reference]);
    }
  } else if (kind === 'expenses') {
    rows = [['Date', 'Objet', 'Fournisseur', 'Référence', 'HT EUR', 'TVA EUR', 'TTC EUR', 'Paiement']];
    for (const expense of snapshot.expenses.filter(item => !item.archived && dateAllowed(item.date)).sort(order('date'))) {
      rows.push([expense.date, expense.name, expense.vendor, expense.reference, expense.ht / 100,
        expense.tax / 100, (expense.ht + expense.tax) / 100, expense.paid]);
    }
  } else throw new InputError('Export introuvable.', 404);
  return Buffer.from('\ufeff' + rows.map(row => row.map(csvCell).join(';')).join('\r\n') + '\r\n');
}

function documentHtml(ledger, doc, mode) {
  const current = branding(ledger.settings());
  const appearance = { documentColor: current.documentColor, documentAccent: current.documentAccent,
    documentLogoSize: current.documentLogoSize, logo: current.logo };
  const settings = doc.number ? doc.seller : current;
  const seller = { ...doc.seller, ...appearance };
  const financials = doc.kind === 'purchase' ? {} : ledger.financials(doc);
  const receipts = financials.status === 'paid' ? ledger.store.payments()
    .filter(payment => payment.invoice === doc.id && payment.amount > 0)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.recorded || '').localeCompare(a.recorded || '')) : [];
  const payment = receipts[0];
  return renderDocument({ ...doc, seller, ...financials }, {
    mode, settings, today: ledger.today(), source: doc.sourceId ? ledger.document(doc.sourceId) : undefined,
    paid: payment ? { date: payment.date, method: payment.method } : undefined
  });
}

function documentResponse(response, ledger, doc, mode, action, query, pdfRenderer) {
  const name = doc.number || 'brouillon';
  if (action === 'original') {
    const original = doc.number && ledger.store.archivedPdf(doc.id);
    ensure(original, 'Le PDF original émis est indisponible.', 404);
    return download(response, original, name + '-original.pdf', 'application/pdf');
  }
  if (action === 'pdf') {
    const statusCopy = query.get('copie') === 'reglement';
    if (statusCopy) ensure(ledger.financials(doc).status === 'paid', 'Le document n’est pas payé.', 409);
    const pdf = pdfRenderer(documentHtml(ledger, doc, mode));
    return download(response, pdf, name + (statusCopy ? '-reglement' : '') + '.pdf', 'application/pdf');
  }
  const html = documentHtml(ledger, doc, mode);
  if (action === 'html') {
    ensure(doc.number, 'Émets le document avant de partager sa vue destinataire.', 409);
    return download(response, Buffer.from(html), name + '.html', 'text/html; charset=utf-8');
  }
  response.setHeader('X-Frame-Options', 'SAMEORIGIN');
  response.setHeader('Content-Security-Policy', documentPolicy + "; frame-ancestors 'self'");
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  return response.end(html);
}

function createServer(options = {}) {
  const base = resolve(options.directory || process.env.CAPFACTURE_DATA || join(__dirname, 'donnees'));
  const ledgers = new Map();
  const installation = windowsInstallation();
  const updates = options.updates || createUpdates(installation);
  const backupDirectory = options.backupDirectory || (installation && join(installation.root, 'Sauvegardes', 'Quotidiennes'));
  const backups = backupDirectory ? createDailyBackup(backupDirectory) : null;
  const mailer = options.mailer || createMailer(base);
  let restartPending = false;
  const prepareData = () => { getLedger('live'); getLedger('demo'); };
  const disconnectData = () => {
    for (const ledger of ledgers.values()) ledger.store.db.close();
    ledgers.clear();
  };
  if (installation && !options.managedBootstrap) {
    prepareLegacy(installation, base, prepareData, disconnectData);
  }
  const pdfRenderer = options.pdfRenderer || renderPdf;
  const searchCompanies = createRegistry({ fetcher: options.registryFetch });
  function getLedger(mode) {
    if (!ledgers.has(mode)) {
      const ledger = new Ledger(new Store(join(base, mode + '.sqlite'), mode));
      if (mode === 'demo') seed(ledger);
      ledgers.set(mode, ledger);
    }
    return ledgers.get(mode);
  }

  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const host = request.headers.host || '';
      ensure(/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host), 'Adresse locale requise.', 403);
      ensure((request.url || '').startsWith('/'), 'Adresse invalide.');
      const url = new URL(request.url, 'http://' + host);
      ensure(url.host.toLowerCase() === host.toLowerCase(), 'Adresse invalide.', 403);
      const method = request.method;
      if (method === 'GET' && assets.has(url.pathname)) {
        const [file, type] = assets.get(url.pathname);
        response.setHeader('Content-Type', type);
        response.end(await readFile(join(__dirname, 'public', file)));
        return;
      }
      const [, api, mode, resource, id, action, extra] = url.pathname.split('/');
      ensure(api === 'api' && ['demo','live'].includes(mode) && !extra, 'Page introuvable.', 404);
      if (method !== 'GET') {
        ensure(request.headers['x-capfacture'] === '1' &&
          (!request.headers.origin || request.headers.origin === 'http://' + host), 'Origine de la requête refusée.', 403);
      }
      if (method === 'GET' && resource === 'companies' && !id) {
        ensure(request.headers['x-capfacture'] === '1' &&
          (!request.headers.origin || request.headers.origin === 'http://' + host), 'Origine de la requête refusée.', 403);
        const abort = new AbortController();
        const disconnect = () => abort.abort();
        response.once('close', disconnect);
        try {
          const result = await searchCompanies(url.searchParams, abort.signal);
          if (!abort.signal.aborted) return json(response, result);
          return;
        } finally { response.off('close', disconnect); }
      }
      if (resource === 'updates' && !id && method === 'GET') return json(response, updates.status());
      if (resource === 'updates' && id === 'restart' && !action && method === 'POST') {
        ensure(!restartPending && updates.restart(), 'Aucune mise à jour prête à installer.', 409);
        restartPending = true;
        response.once('finish', () => server.close());
        return json(response, { restarting:true }, 202);
      }
      if (resource === 'appearance' && !id && method === 'PUT') {
        return json(response, savePreferences(base, await body(request)));
      }
      if (resource === 'mail' && !id && ['PUT','DELETE'].includes(method)) {
        ensure(mode === 'live', 'La démonstration n’envoie aucun e-mail.', 409);
        return json(response, method === 'PUT' ? await mailer.connect(await body(request)) : mailer.disconnect());
      }
      const ledger = getLedger(mode);
      if (resource === 'appearance' && id === 'documents' && !action && method === 'PUT') {
        const { documentColor, documentAccent } = await body(request);
        ensure(typeof documentColor === 'string' && typeof documentAccent === 'string', 'Indique les deux couleurs des documents.');
        return json(response, ledger.store.transaction(() => ledger.updateSettings({ ...ledger.settings(), documentColor, documentAccent })));
      }
      if (resource === 'catalog' && id && action === 'photo' && method === 'GET') {
        const { photo } = ledger.requiredRecord('catalog',id,'Produit');
        ensure(photo,'Photo indisponible.',404);
        const bytes = Buffer.from(photo.split(',')[1],'base64');
        response.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':bytes.length});
        return response.end(bytes);
      }
      if (resource === 'catalog' && id && action === 'calculations' && method === 'POST') {
        const values = await body(request);
        return json(response,ledger.store.transaction(() => ledger.saveProductCalculation(id,values)),201);
      }
      if (resource === 'catalog' && id && action === 'stock' && method === 'POST') {
        const values = await body(request);
        return json(response,ledger.store.transaction(() => ledger.saveStock(id,values)),201);
      }
      if (resource === 'calculations' && id && !action && method === 'GET') {
        const saved = ledger.store.calculation(id);
        ensure(saved,'Calcul introuvable.',404);
        return json(response,saved);
      }
      if (resource === 'fiscal' && !id && method === 'PUT') {
        const values = await body(request);
        return json(response,ledger.store.transaction(() => ledger.saveFiscalSettings(values)));
      }
      if (method === 'GET' && resource === 'state' && !id) return json(response, { ...ledger.snapshot(), appearance: readPreferences(base), backups: backups && backups.status(),
        mail: mode === 'live' ? mailer.status() : { available: false, email: '' } });
      if (method === 'GET' && ['documents','purchaseOrders'].includes(resource) && id && ['pdf','original','view','html'].includes(action)) {
        const doc = resource === 'documents' ? ledger.document(id) : orderById(ledger, id);
        return documentResponse(response, ledger, doc, mode, action, url.searchParams, pdfRenderer);
      }
      if (method === 'GET' && resource === 'exports' && id && !action) {
        return download(response, csv(ledger, id, url.searchParams), 'CapFacture-' + id + '-' + mode + '.csv', 'text/csv; charset=utf-8');
      }
      if (method === 'GET' && resource === 'backup' && !id) {
        const temp = await mkdtemp(join(tmpdir(), 'capfacture-'));
        const path = join(temp, 'backup.sqlite');
        try {
          await ledger.store.backup(path);
          return download(response, await readFile(path), 'CapFacture-' + mode + '-' + ledger.today() + '.sqlite', 'application/vnd.sqlite3');
        } finally { await rm(temp, { recursive: true, force: true }); }
      }
      const transact = fn => ledger.store.transaction(fn);
      if (resource === 'purchaseOrders') {
        if ((method === 'POST' && !id && !action) || (method === 'PUT' && id && !action)) {
          const values = await body(request);
          return json(response, transact(() => draftOrder(ledger, id, values)), id ? 200 : 201);
        }
        if (method === 'DELETE' && id && !action) {
          transact(() => discardOrder(ledger, id));
          return json(response, { ok: true });
        }
        if (method === 'POST' && id && ['receive','cancel-receipt'].includes(action)) {
          const values = await body(request);
          return json(response, transact(() => action === 'receive' ? receiveOrder(ledger, id, values) : cancelReceipt(ledger, id, values.receiptId)));
        }
        if (method === 'POST' && id && action === 'issue') {
          return json(response, transact(() => {
            const previous = orderById(ledger, id);
            if (previous.number) return previous;
            const doc = issueOrder(ledger, id);
            ledger.store.archivePdf(doc.id, pdfRenderer(documentHtml(ledger, doc, mode)));
            return doc;
          }));
        }
      }
      if (resource === 'documents') {
        if (method === 'POST' && !id) {
          const values = await body(request);
          return json(response, transact(() => ledger.draft(null, values)), 201);
        }
        if (method === 'PUT' && id && !action) {
          const values = await body(request);
          return json(response, transact(() => ledger.draft(id, values)));
        }
        if (method === 'DELETE' && id && !action) {
          transact(() => ledger.discard(id));
          return json(response, { ok: true });
        }
        if (method === 'POST' && id && action === 'issue') {
          return json(response, transact(() => {
            const previous = ledger.document(id);
            if (previous.number) return previous;
            const doc = ledger.issue(id, { freezeBranding: true });
            ledger.store.archivePdf(doc.id, pdfRenderer(documentHtml(ledger, doc, mode)));
            return doc;
          }));
        }
        if (method === 'POST' && id && action === 'email') {
          const { requestId, reminder, to, subject, text } = await body(request);
          ensure(mode === 'live', 'La démonstration n’envoie aucun e-mail.', 409);
          const doc = ledger.document(id);
          ensure(doc.number, 'Émets le document avant de l’envoyer.', 409);
          const content = ledger.store.archivedPdf(doc.id) || pdfRenderer(documentHtml(ledger, doc, mode));
          return json(response, await mailer.send({
            requestId, to, subject, text, name: doc.seller.tradeName || doc.seller.name, attachment: { name: doc.number + '.pdf', content },
            onSent: recipient => ledger.store.log(reminder === true ? 'Relance envoyée' : 'E-mail envoyé', doc.id, doc.number + ' · ' + recipient)
          }));
        }
        if (method === 'PUT' && id && action === 'archive') {
          const values = await body(request);
          return json(response, transact(() => ledger.archiveQuote(id, values.archived)));
        }
        if (method === 'POST' && id && action === 'decision') {
          const values = await body(request);
          return json(response, transact(() => ledger.decide(id, values)));
        }
        if (method === 'POST' && id && action === 'payment') {
          const values = await body(request);
          return json(response, transact(() => ledger.payment(id, values)));
        }
      }
      if (method === 'PUT' && resource === 'settings' && !id) {
        const values = await body(request);
        return json(response, transact(() => ledger.updateSettings(values)));
      }
      if (['clients','catalog','projects','expenses','tasks','suppliers','purchaseRefs','taxRates'].includes(resource)) {
        if ((method === 'PUT' && id && !action) || (method === 'POST' && !id)) {
          const values = await body(request);
          return json(response, transact(() => resource === 'catalog' ? ledger.saveProduct(id, values) :
            ledger.saveRecord(resource, id, values)), id ? 200 : 201);
        }
        if (method === 'PUT' && id && action === 'archive') {
          const values = await body(request);
          return json(response, transact(() => ledger.archiveRecord(resource, id, values.archived)));
        }
        if (method === 'DELETE' && id && !action) return json(response, transact(() => ledger.removeRecord(resource, id)));
      }
      throw new InputError('Action introuvable.', 404);
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      const userError = error instanceof InputError || error instanceof RangeError;
      if (!userError) console.error(error);
      json(response, { error: userError ? error.message : 'Une erreur locale est survenue.' }, error.status || (userError ? 400 : 500));
    }
  });
  let updateTimer;
  let backupTimer;
  const saveCopy = () => {
    try {
      const ledger = getLedger('live');
      backups.run(ledger.store, ledger.today());
    } catch (error) { console.error('Sauvegarde automatique :', error.message); }
  };
  const checkUpdates = () => updates.check().catch(error => console.error('Mise à jour :', error.message));
  server.prepareData = prepareData;
  server.on('listening', () => {
    if (backups) {
      saveCopy();
      backupTimer = setInterval(saveCopy, 60 * 60 * 1000);
      backupTimer.unref();
    }
    if (!updates.status().enabled) return;
    checkUpdates();
    updateTimer = setInterval(checkUpdates, 15 * 60 * 1000);
    updateTimer.unref();
  });
  server.on('close', () => {
    clearInterval(updateTimer);
    clearInterval(backupTimer);
    disconnectData();
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.CAPFACTURE_PORT || 4786);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port CapFacture invalide.');
  const server = createServer();
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? 'Le port est déjà utilisé. Ferme l’ancienne instance ou configure CAPFACTURE_PORT.' : error.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + port + '/';
    console.log('CapFacture - ' + url);
    if (process.argv.includes('--open') && process.platform === 'win32') {
      const { spawn } = require('node:child_process');
      const browser = spawn('explorer.exe', [url], { detached: true, windowsHide: true, stdio: 'ignore' });
      browser.on('error', () => console.log('Ouvre cette adresse dans ton navigateur - ' + url));
      browser.unref();
    }
  });
}

module.exports = { createServer, csv };
