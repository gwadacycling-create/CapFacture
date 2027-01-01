'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Store } = require('../lib/store');
const { Ledger } = require('../lib/domain');
const { createPdf } = require('../lib/pdf');
const { createServer } = require('../server');

const day = '2026-12-31';
const due = '2027-01-30';
const address = { street: '1 rue du Port', zip: '97110', city: 'Pointe-à-Pitre', country: 'France' };

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-ledger-'));
  const store = new Store(join(directory, 'live.sqlite'), 'live');
  t.after(() => { store.db.close(); rmSync(directory, { recursive: true, force: true }); });
  const ledger = new Ledger(store, () => day);
  const run = fn => store.transaction(fn);
  run(() => ledger.updateSettings({ ...ledger.settings(), ...address, name: 'Électricité Méridienne',
    siren: '123456789', vatRegime: 'vat', vatId: 'FR00123456789' }));
  const buyer = run(() => ledger.saveRecord('clients', null, { ...address, name: 'Le Client', type: 'business' }));
  const lines = [
    { name: 'Matériel', qty: 1000, unit: 'u', price: 11235, rate: 850, discount: 0, cost: 8000 },
    { name: 'Pose', qty: 1750, unit: 'h', price: 23137, rate: 210, discount: 125, cost: 14000 }
  ];
  const payload = (kind, overrides = {}) => ({ kind, title: 'Installation', clientId: buyer.id, due, serviceDate: day,
    lines, regime: 'standard', operation: 'mixed', ...overrides });
  const draft = (kind, overrides) => run(() => ledger.draft(null, payload(kind, overrides)));
  const issue = id => run(() => ledger.issue(id));
  const emit = (kind, overrides) => issue(draft(kind, overrides).id);
  return { ledger, store, run, buyer, lines, payload, draft, issue, emit };
}

test('Acompte, avancement par ligne puis solde réconcilient chaque taux de TVA', t => {
  const { ledger, run, emit, draft } = fixture(t);
  const quote = emit('quote');
  assert.match(quote.number, /^DEV-2026-00001$/);
  assert.throws(() => draft('deposit', { sourceId: quote.id, percentage: 3000 }), /accepté/);
  run(() => ledger.decide(quote.id, { state: 'accepted', date: day, reference: 'Courriel reçu' }));
  const deposit = emit('deposit', { sourceId: quote.id, percentage: 3000 });
  assert.throws(() => draft('progress', { sourceId: quote.id, percentage: 2000 }), /déjà facturé/);
  const progress = emit('progress', { sourceId: quote.id, percentage: 6300, progress: { '2': 4700 } });
  assert.throws(() => draft('deposit', { sourceId: quote.id, percentage: 1000 }), /avant la première situation/);
  const final = emit('final', { sourceId: quote.id, percentage: 10000 });
  assert.match(final.number, /^FAC-2026-00003$/);
  assert.equal(final.previousGross, deposit.totals.gross + progress.totals.gross);
  for (const rate of quote.totals.rates) {
    for (const key of ['ht','tax','gross']) {
      assert.equal([deposit,progress,final].reduce((sum,doc) => sum + doc.totals.rates.find(item => item.rate === rate.rate)[key],0), rate[key]);
    }
  }
  assert.throws(() => draft('final', { sourceId: quote.id }), /montant à facturer est nul/);
  assert.equal(ledger.snapshot().docs.find(doc => doc.id === final.id).due, due);
});

test('Les avoirs plafonnent les remboursements et ne modifient pas les factures émises', t => {
  const { ledger, store, run, emit, draft, issue, payload, buyer } = fixture(t);
  const invoice = emit('invoice');
  const former = invoice.buyer.name;
  run(() => ledger.saveRecord('clients', buyer.id, { ...buyer, name: 'Identité modifiée' }));
  assert.equal(ledger.document(invoice.id).buyer.name, former);
  assert.equal(issue(invoice.id).number, invoice.number);
  assert.throws(() => run(() => ledger.draft(invoice.id, payload('invoice'))), /verrouillé/);
  assert.throws(() => store.db.prepare("UPDATE documents SET data='{}' WHERE id=?").run(invoice.id), /verrouillé/);
  assert.throws(() => run(() => ledger.discard(invoice.id)), /verrouillé/);
  const receipt = { amount: invoice.totals.gross, date: day, direction: 'receipt', method: 'Carte', paymentId: 'test-once' };
  const payment = run(() => ledger.payment(invoice.id, receipt));
  assert.deepEqual(run(() => ledger.payment(invoice.id, receipt)), payment);
  const credit = emit('credit', { sourceId: invoice.id, percentage: 4400 });
  assert.equal(ledger.financials(invoice).status, 'refundDue');
  assert.equal(ledger.financials(invoice).refund, credit.totals.gross);
  const refund = { date: day, direction: 'refund', method: 'Carte', amount: credit.totals.gross + 1 };
  assert.throws(() => run(() => ledger.payment(invoice.id, refund)), /supérieur/);
  run(() => ledger.payment(invoice.id, { ...refund, amount: credit.totals.gross }));
  assert.equal(ledger.financials(invoice).status, 'paid');
  const remaining = emit('credit', { sourceId: invoice.id, percentage: 10000 });
  assert.equal(remaining.totals.gross + credit.totals.gross, invoice.totals.gross);
  assert.throws(() => draft('credit', { sourceId: invoice.id, percentage: 10000 }), /déjà été créditée/);
});

test('Une émission rejetée conserve le brouillon et ne consomme aucun numéro', t => {
  const { ledger, store, run, draft, issue, emit } = fixture(t);
  const noDeadline = draft('invoice', { due: '2026-12-29' });
  assert.throws(() => issue(noDeadline.id), /antérieure/);
  assert.equal(ledger.document(noDeadline.id).state, 'draft');
  assert.equal(emit('invoice').number, 'FAC-2026-00001');
  assert.throws(() => store.db.prepare('DELETE FROM audit').run(), /verrouillé/);
});

test('Émission franchisée et PDF textuel multi-page', t => {
  const { ledger, run, emit, lines } = fixture(t);
  run(() => ledger.updateSettings({ ...ledger.settings(), vatRegime: 'franchise', vatId: '' }));
  const items = Array.from({ length: 92 }, (_, i) => ({ ...lines[0], name: 'Câbles et boîtiers – section ' + (i + 1),
    description: 'Remplacement des équipements du client à Pointe-à-Pitre. Pose et vérification.' }));
  const invoice = emit('invoice',{ regime:'franchise', lines:items });
  assert.equal(invoice.totals.tax, 0);
  const pdf = createPdf(invoice,'live').toString('latin1');
  assert.match(pdf,/^%PDF-1\.4/);
  assert.ok((pdf.match(/\/Type \/Page\b/g) || []).length > 1);
  assert.match(pdf,/article 293 B du CGI/);
  assert.match(pdf,/section 92/);
});

test('API locale, isolation démo/réel, exports et sauvegarde SQLite restaurable', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-server-'));
  const server = createServer({directory});
  server.listen(0,'127.0.0.1');
  await new Promise(resolve => server.once('listening',resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  const demo = await (await fetch(url + '/api/demo/state')).json();
  const live = await (await fetch(url + '/api/live/state')).json();
  assert.ok(demo.clients.length >= 5);
  assert.equal(live.clients.length,0);
  assert.equal(live.docs.length,0);
  assert.equal((await fetch(url + '/api/live/clients', { method:'POST' })).status,403);
  const doc = demo.docs.find(item => item.number);
  const pdf = await fetch(url + '/api/demo/documents/' + doc.id + '/pdf');
  assert.equal(pdf.status,200);
  assert.match(Buffer.from(await pdf.arrayBuffer()).toString('latin1'),/D\\311MONSTRATION/);
  const sales = await fetch(url + '/api/demo/exports/sales');
  assert.match(await sales.text(),/FAC-/);
  const backup = await fetch(url + '/api/demo/backup');
  assert.equal(backup.status,200);
  const filename = join(directory,'restored.sqlite');
  writeFileSync(filename, Buffer.from(await backup.arrayBuffer()));
  const restored = new Store(filename,'demo');
  try { assert.equal(restored.documents().length,demo.docs.length); }
  finally { restored.db.close(); }
  assert.throws(() => new Store(filename,'live'),/ne correspond pas/);
});