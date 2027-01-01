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

test('Cartes recolore tous les documents tout en conservant les données émises et le PDF original', async t => {
  const { get, html, bytes, send, today, settings, payload } = await app(t, markup => Buffer.from(markup));
  const signature = 'https://signature.example.test/devis';
  const payment = 'https://paiement.example.test/facture';
  const documents = [];
  const issue = async (data, resource = 'documents') => {
    const draft = await send(resource, 'POST', data);
    const path = resource + '/' + draft.id;
    const doc = await send(path + '/issue', 'POST');
    const original = await bytes('live/' + path + '/original');
    documents.push({ path, doc, original });
    assert.match(original.toString(), /--primary:#fafafa/);
    return doc;
  };
  const draft = await send('documents', 'POST', { ...payload, kind:'quote' });
  assert.match(await html('live/documents/' + draft.id + '/view'), /--primary:#fafafa/);
  const quote = await issue({ ...payload, kind:'quote', actionUrl:signature });
  const contract = await issue({ ...payload, kind:'quote' });
  await send('documents/' + contract.id + '/decision','POST',{ state:'accepted', date:today, reference:'Accord test' });
  await issue({ ...payload, kind:'deposit', sourceId:contract.id, percentage:3000 });
  await issue({ ...payload, kind:'progress', sourceId:contract.id, percentage:6000 });
  const final = await issue({ ...payload, kind:'final', sourceId:contract.id });
  await issue({ ...payload, kind:'credit', sourceId:final.id, percentage:1000 });
  const invoice = await issue({ ...payload, kind:'invoice', actionUrl:payment });
  const supplier = await send('suppliers','POST',{ name:'Atelier du fournisseur', country:'GP', currency:'EUR' });
  await issue({ supplierId:supplier.id, title:'Commande test', currency:'EUR', vat:true,
    lines:[{ name:'Bidons', qty:2000, price:1000, rate:850 }] }, 'purchaseOrders');
  const before = await (await get('live/state')).json();
  for (const entry of documents) entry.baseline = await html('live/' + entry.path + '/view');
  const testLogo = 'data:image/jpeg;base64,/9j/2Q==';
  await send('settings','PUT',{ ...settings, name:'Nom changé après émission', documentColor:'#332211',
    documentAccent:'#fffbf6', documentLogoSize:'large', logo:testLogo, documentPayment:false, documentSignature:false });
  assert.match(await html('live/documents/' + draft.id + '/view'), /--primary:#332211;--accent:#fffbf6/);

  const after = await (await get('live/state')).json();
  assert.deepEqual(after.docs,before.docs);
  assert.deepEqual(after.purchaseOrders,before.purchaseOrders);
  assert.equal(documents.length,8);
  const presentation = markup => markup.toString()
    .replace(/<body[^>]*>/,'<body>')
    .replace(/<(?:img|span) class="(?:logo|initials)"[^>]*>(?:[^<]*<\/span>)?/g,'');
  for (const { path, doc, original, baseline } of documents) {
    const url = 'live/' + path;
    for (const view of ['view','html','pdf']) {
      const current = await bytes(url + '/' + view);
      const markup = current.toString();
      assert.match(markup,/--primary:#332211;--accent:#fffbf6/);
      assert.match(markup,/--logo-width:29mm/);
      assert.ok(markup.includes(testLogo));
      assert.ok(markup.includes(doc.number));
      const beforeStyle = presentation(baseline);
      assert.ok(presentation(current) === beforeStyle, 'Le contenu a changé pour ' + doc.kind + ' (' + view + ')');
      assert.doesNotMatch(markup,/Nom changé après émission/);
    }
    assert.deepEqual(await bytes(url + '/original'),original);
  }
  assert.ok((await html('live/documents/' + quote.id + '/view')).includes(signature));
  const invoicePath = 'documents/' + invoice.id;
  assert.ok((await html('live/' + invoicePath + '/view')).includes(payment));
  const original = await bytes('live/' + invoicePath + '/original');
  await send(invoicePath + '/payment','POST',{
    date:today, direction:'receipt', amount:invoice.totals.gross, method:'Carte'
  });
  const paid = await html('live/' + invoicePath + '/pdf?copie=reglement');
  assert.match(paid,/--primary:#332211/);
  assert.match(paid,/Réglée le/);
  assert.ok(!paid.includes(payment));
  assert.deepEqual(await bytes('live/' + invoicePath + '/original'),original);

  const historic = (await (await get('demo/state')).json()).docs.find(doc => doc.number && !doc.hasOriginal);
  const demo = 'demo/documents/' + historic.id;
  assert.match(await html(demo + '/pdf'), /Démonstration/);
  assert.equal((await get(demo + '/original')).status,404);
});

test('Chaque information apparaît une fois et l’entreprise ne peut pas être son propre client', async t => {
  const { html, send, raw, get, settings, payload } = await app(t, () => Buffer.from('%PDF-essai'));
  await send('settings', 'PUT', { ...settings, name:'EI Atelier Test', siren:'', registry:'Micro-entreprise' });
  assert.equal((await (await get('live/state')).json()).settings.siren, '123456789');
  const address = { type:'business', street:'2 rue du test', zip:'97110', city:'Pointe-à-Pitre', country:'France' };
  const buyer = await send('clients', 'POST', { ...address, name:'Club Exemple', siren:'987654321', siret:'98765432100015' });
  const view = async doc => (await html('live/documents/' + doc.id + '/view')).replace(/<style>.*?<\/style>/s, '');
  const count = (markup, text) => markup.split(text).length - 1;
  const draft = await send('documents', 'POST', { ...payload, kind:'quote', clientId:buyer.id });
  const quote = await view(draft);
  assert.equal(count(quote, 'SIRET'), 1);
  assert.match(quote, /<footer.*SIRET 12345678900011 · Micro-entreprise.*<\/footer>/s);
  assert.doesNotMatch(quote, /987654321|Adresse du client|EI Atelier Test, EI/);
  assert.equal(count(quote, 'Valable jusqu’au'), 1);
  assert.equal(count(quote, 'Bon pour accord'), 1);
  const invoice = await view(await send('documents', 'POST', { ...payload, kind:'invoice', clientId:buyer.id }));
  assert.equal(count(invoice, 'SIREN 987654321'), 1);
  assert.match(invoice, /Livraison de biens/);
  assert.match(await view(await send('documents', 'POST', { ...payload, kind:'quote', clientId:buyer.id, delivery:'Entrepôt Nord' })), /<h2>Livraison<\/h2><p>Entrepôt Nord/);

  const own = await send('clients', 'POST', { ...address, name:'Mon entreprise', siret:'12345678900011' });
  const mistake = await send('documents', 'POST', { ...payload, kind:'quote', clientId:own.id });
  const docs = (await (await get('live/state')).json()).docs;
  assert.deepEqual(docs.filter(doc => doc.ownClient).map(doc => doc.id), [mistake.id]);
  const refusal = await raw('documents/' + mistake.id + '/issue', 'POST');
  assert.ok(!refusal.ok);
  assert.match((await refusal.json()).error, /ta propre entreprise/);
  assert.match((await send('documents/' + draft.id + '/issue', 'POST')).number, /-00001$/);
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
  const { send, bytes, settings, payload } = await app(t, renderPdf);
  const draft = await send('documents', 'POST', { ...payload, kind: 'quote' });
  const resource = 'documents/' + draft.id;
  await send(resource + '/issue', 'POST');
  const original = await bytes('live/' + resource + '/original');
  await send('settings','PUT',{...settings, documentColor:'#110d22', documentAccent:'#fff4da'});
  const pdf = await bytes('live/' + resource + '/pdf');
  assert.deepEqual(await bytes('live/' + resource + '/original'), original);
  assert.notDeepEqual(pdf, original);
  assert.match(pdf.subarray(0, 8).toString('ascii'), /^%PDF-/);
  assert.match(pdf.toString('latin1'), /Figtree/);
});

test('Un devis de quatorze lignes tient sur une page, avec ses conditions et ses mentions', {
  skip: !process.env.CAPFACTURE_BROWSER
}, async t => {
  const { send, bytes, settings, payload } = await app(t, renderPdf);
  await send('settings', 'PUT', { ...settings, iban:'FR76 0000 0000 0000 0000 0000 000', bic:'EXEMPLEXXX', legal:'Mention complémentaire.' });
  const buyer = await send('clients', 'POST', { type:'business', name:'Club Exemple', contact:'Alex Exemple', street:'2 rue du test',
    zip:'97110', city:'Pointe-à-Pitre', country:'France', siret:'98765432100015', email:'club@exemple.test', phone:'0590000000' });
  const pages = async count => {
    const lines = Array.from({ length:count }, () => ({ ...payload.lines[0], name:'Maillot personnalisé', description:'' }));
    const draft = await send('documents', 'POST', { ...payload, kind:'quote', clientId:buyer.id, lines });
    return (await bytes('live/documents/' + draft.id + '/pdf')).toString('latin1').match(/\/Type\s*\/Page[^s]/g).length;
  };
  assert.deepEqual([await pages(2), await pages(14), await pages(40)], [1, 1, 2]);
});
