'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createServer } = require('../server');
const { renderPdf } = require('../lib/document-pdf');
const { InputError, localDate, addDays } = require('../lib/domain');

async function app(t, pdfRenderer) {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-documents-'));
  const server = createServer({ directory, pdfRenderer });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const get = path => fetch(base + path);
  const bytes = async path => Buffer.from(await (await get(path)).arrayBuffer());
  const html = async path => (await get(path)).text();
  const raw = (path, method, data) => fetch(base + 'live/' + path, {
    method, headers: { 'X-CapFacture': '1', 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  const send = async (...args) => {
    const response = await raw(...args);
    const result = await response.json();
    assert.ok(response.ok, result.error);
    return result;
  };
  const initial = await (await get('live/state')).json();
  const settings = await send('settings', 'PUT', {
    ...initial.settings, name: 'Atelier Test', street: '1 rue du test', zip: '97122', city: 'Baie-Mahault',
    siren: '123456789', siret: '12345678900011', vatRegime: 'vat', vatId: 'FR00123456789',
    documentColor: '#fafafa', documentAccent: '#171717', documentSignature: true, documentPayment: true
  });
  const client = await send('clients', 'POST', {
    type: 'person', firstName: 'Camille', lastName: 'Long'.repeat(30),
    street: 'Adresse-'.repeat(24), zip: '97139', city: 'Les Abymes'
  });
  const today = localDate();
  const payload = {
    clientId: client.id, title: 'Tenues personnalisées', regime: 'standard', operation: 'goods',
    due: addDays(today, 30), serviceDate: today,
    lines: [{ name: 'Jersey-'.repeat(20), description: 'Matière respirante', qty: 1000, unit: 'u',
      price: 25000, cost: 17000, discount: 0, rate: 850 }]
  };
  return { get, bytes, html, raw, send, today, settings, payload };
}

test('Cartes partage le gabarit et conserve les PDF d’origine après réglage et paiement', async t => {
  const captured = [];
  const fixture = await app(t, html => {
    captured.push(html);
    return Buffer.from('PDF de vérification ' + captured.length);
  });
  const { get, html, bytes, send, today, settings, payload } = fixture;

  const demo = await (await get('demo/state')).json();
  const legacy = demo.docs.find(doc => doc.number);
  const before = await bytes('demo/documents/' + legacy.id + '/pdf');
  assert.match(before.toString('latin1'), /^%PDF-1\.4/);

  const quote = await send('documents', 'POST', {
    ...payload, kind: 'quote', actionUrl: 'https://signature.example.test/quote-2027-01'
  });
  const quotePath = 'documents/' + quote.id;
  const quotePreview = await html('live/' + quotePath + '/view');
  assert.match(quotePreview, /signature\.example\.test\/quote-2027-01/);
  assert.match(quotePreview, /data:image\/svg\+xml;base64/);
  assert.match(quotePreview, /--on-primary:#000000;--on-accent:#ffffff/);
  assert.doesNotMatch(quotePreview, /Exemple, données fictives/);
  await send(quotePath + '/issue', 'POST');
  assert.match(captured[0], /DEV-\d{4}-00001/);
  assert.deepEqual(await bytes('live/' + quotePath + '/html'), Buffer.from(captured[0]));

  await send(quotePath + '/decision', 'POST', { state: 'accepted', date: today, reference: 'Accord test' });
  assert.doesNotMatch(await html('live/' + quotePath + '/view'), /data:image\/svg\+xml;base64/);

  const invoice = await send('documents', 'POST', {
    ...payload, kind: 'final', sourceId: quote.id, actionUrl: 'https://paiement.example.test/facture-2027-01'
  });
  const invoicePath = 'documents/' + invoice.id;
  const issued = await send(invoicePath + '/issue', 'POST');
  const original = await bytes('live/' + invoicePath + '/pdf');
  assert.match(captured[1], /paiement\.example\.test\/facture-2027-01/);
  assert.match(captured[1], /8,5 %/);
  assert.match(captured[1], /Total TTC/);

  await send('settings', 'PUT', { ...settings, documentColor: '#332211', documentPayment: false });
  assert.doesNotMatch(await html('live/' + invoicePath + '/view'), /paiement\.example\.test/);
  await send('settings', 'PUT', { ...settings, documentColor: '#332211' });
  await send(invoicePath + '/payment', 'POST', {
    date: today, direction: 'receipt', amount: issued.totals.gross, method: 'Carte', reference: 'Règlement test'
  });
  const paid = await html('live/' + invoicePath + '/view');
  assert.match(paid, /Payée/);
  assert.match(paid, /Réglée le \d\d\/\d\d\/\d{4}/);
  assert.doesNotMatch(paid, /paiement\.example\.test|data:image\/svg\+xml;base64|--primary:#332211/);
  assert.deepEqual(await bytes('live/' + invoicePath + '/pdf'), original);
  await bytes('live/' + invoicePath + '/pdf?copie=reglement');
  assert.match(captured.at(-1), /Réglée le/);
  assert.deepEqual(await bytes('demo/documents/' + legacy.id + '/pdf'), before);
});

test('Le compteur survit à un échec PDF et la série des bons de commande est distincte', async t => {
  let failing = true;
  const { send, raw, html, bytes, payload } = await app(t, () => {
    if (failing) throw new InputError('Navigateur absent', 503);
    return Buffer.from('PDF prêt');
  });
  const quote = await send('documents', 'POST', { ...payload, kind: 'quote' });
  const issue = 'documents/' + quote.id + '/issue';
  assert.equal((await raw(issue, 'POST')).status, 503);
  failing = false;
  assert.match((await send(issue, 'POST')).number, /-00001$/);
  const supplier = await send('suppliers', 'POST', { name: 'Atelier du fournisseur', country: 'GP', currency: 'EUR' });
  const draft = await send('purchaseOrders', 'POST', {
    supplierId: supplier.id, title: 'Commande d’essai', currency: 'EUR', freight: 500, vat: true,
    lines: [{ name: 'Bidons', reference: 'BID-01', qty: 2000, price: 1000, rate: 850 }]
  });
  const orderPath = 'purchaseOrders/' + draft.id;
  const order = await send(orderPath + '/issue', 'POST');
  assert.match(order.number, /^BC-\d{4}-0001$/);
  assert.deepEqual([order.totals.ht, order.totals.tax, order.totals.gross], [2000, 170, 2670]);
  assert.match(await html('live/' + orderPath + '/view'), /BID-01/);
  assert.deepEqual(await bytes('live/' + orderPath + '/pdf'), Buffer.from('PDF prêt'));
  assert.equal((await raw(orderPath, 'PUT', {})).status, 409);
  assert.deepEqual(await send('suppliers/' + supplier.id, 'DELETE'), { archived: true });
});

test('Chromium imprime le gabarit Cartes et les polices embarquées', {
  skip: !process.env.CAPFACTURE_BROWSER
}, async t => {
  const { send, bytes, payload } = await app(t, renderPdf);
  const draft = await send('documents', 'POST', { ...payload, kind: 'quote' });
  const resource = 'documents/' + draft.id;
  await send(resource + '/issue', 'POST');
  const pdf = await bytes('live/' + resource + '/pdf');
  assert.match(pdf.subarray(0, 8).toString('ascii'), /^%PDF-/);
  assert.match(pdf.toString('latin1'), /Figtree/);
});
