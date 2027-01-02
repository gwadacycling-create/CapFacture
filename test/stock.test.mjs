import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import storeModule from '../lib/store.js';
import domain from '../lib/domain.js';
import template from '../lib/document-template.js';
import { createServer } from '../server.js';
import { lowVariants, parseChoices, splitLabels, stockRows, sumQty } from '../public/stock.mjs';

const { Store } = storeModule;
const { Ledger } = domain;

function space(run) {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-stock-'));
  const store = new Store(join(directory, 'live.sqlite'), 'live');
  const ledger = new Ledger(store);
  const today = ledger.today();
  ledger.updateSettings({ ...ledger.settings(), name:'EI MARTIN CAMILLE', street:'12 chemin des Alizés', zip:'97129', city:'LAMENTIN',
    country:'Guadeloupe', siret:'12345678900011', vatRegime:'franchise', paymentTerms:'Virement' });
  const client = ledger.saveRecord('clients', null, { type:'person', name:'Alex Exemple', street:'4 rue du Stade', zip:'97110', city:'POINTE-À-PITRE', country:'Guadeloupe' });
  const product = (data = {}) => ledger.saveProduct(null, { name:'Maillot', type:'goods', unit:'u', price:3990, cost:1650, rate:850,
    sizes:['S','M','L'], stockMode:'stock', ...data });
  const count = (item, mode, items) => ledger.saveStock(item.id, { mode, day:today, requestId:randomUUID(),
    items:items.map(([size, qty, color = '']) => ({ size, color, qty:qty * 1000 })) });
  const level = item => Object.fromEntries(stockRows(store.stock(), item).map(row => [[row.color, row.size].filter(Boolean).join(' ') || '?', row.qty / 1000]));
  const line = (item, qty, split) => ({ productId:item.id, name:item.name, unit:'u', qty:qty * 1000, price:3990, discount:0, rate:0, cost:1650,
    split:split?.map(([size, n, color = '']) => ({ size, color, qty:n * 1000 })) });
  const draft = (kind, lines, extra = {}) => ledger.draft(null, { kind, clientId:client.id, title:'Vente', due:domain.addDays(today, 30),
    serviceDate:today, regime:'franchise', operation:'goods', lines, ...extra });
  const issue = doc => store.transaction(() => ledger.issue(doc.id));
  const quote = lines => { const doc = issue(draft('quote', lines)); ledger.decide(doc.id, { state:'accepted', date:today, reference:'Accord' }); return doc; };
  const derive = (sourceId, kind, extra = {}) => ledger.draft(null, { kind, sourceId, title:'Vente', due:today, serviceDate:today, percentage:10000, ...extra });
  try { return run({ store, ledger, today, product, count, level, line, draft, issue, quote, derive }); }
  finally { store.db.close(); rmSync(directory, { recursive:true, force:true }); }
}

test('Les tailles et couleurs sont lues, imprimées et contrôlées', () => {
  assert.deepEqual(parseChoices(' S, M ,m;;L\n XL '), ['S','M','L','XL']);
  assert.deepEqual(splitLabels([{ size:'S', color:'', qty:3000 },{ size:'M', color:'', qty:8000 }]), ['Tailles : S × 3, M × 8']);
  assert.deepEqual(splitLabels([{ size:'S', color:'Noir', qty:1000 },{ size:'M', color:'Rose', qty:2000 }]), ['Noir : S × 1','Rose : M × 2']);
  assert.deepEqual(splitLabels([{ size:'', color:'Noir', qty:1000 }]), ['Couleurs : Noir × 1']);
  space(({ product, draft, line }) => {
    assert.throws(() => product({ sizes:['S','s'] }), /double/);
    assert.throws(() => product({ sizes:['S, M'] }), /virgule/);
    const item = product();
    const doc = draft('quote', [line(item, 1, [['S',3],['M',8]])]);
    assert.equal(doc.lines[0].qty, 11000, 'la quantité est le total des tailles');
    assert.equal(doc.totals.ht, 11 * 3990);
    assert.match(template.renderDocument(doc), /Tailles : S × 3, M × 8/);
    assert.throws(() => draft('quote', [line(item, 1, [['S',3],['S',1]])]), /deux fois/);
  });
});

test('Comptage, réception et alerte suivent les vraies quantités', () => {
  space(({ store, ledger, today, product, count, level }) => {
    const item = product({ colors:['Noir','Rose'] });
    assert.equal(lowVariants(store.stock(), item).length, 0, 'pas d’alerte avant le premier comptage');
    count(item, 'count', [['S',5,'Noir'],['M',0,'Noir'],['L',9,'Noir'],['S',1,'Rose'],['M',4,'Rose'],['L',4,'Rose']]);
    assert.deepEqual(lowVariants(store.stock(), item).map(row => row.color + row.size), ['NoirM','RoseS']);
    count(item, 'receipt', [['M',10,'Noir']]);
    assert.equal(level(item)['Noir M'], 10);
    const request = { mode:'receipt', day:today, requestId:randomUUID(), items:[{ size:'S', color:'Rose', qty:2000 }] };
    ledger.saveStock(item.id, request);
    ledger.saveStock(item.id, request);
    assert.equal(level(item)['Rose S'], 3, 'un double envoi ne compte qu’une fois');
    count(item, 'count', [['S',2,'Rose']]);
    assert.equal(level(item)['Rose S'], 2);
    assert.throws(() => count(item, 'receipt', [['XXL',1,'Noir']]), /n’existe plus/);
    assert.throws(() => count(item, 'receipt', [['S',0,'Noir']]), /quantité reçue/);
    assert.throws(() => store.db.exec('UPDATE stock_moves SET qty=1'), /verrouillé/);
    assert.throws(() => store.db.exec('DELETE FROM stock_moves'), /verrouillé/);
    const order = product({ name:'Tenue sur commande', stockMode:'order' });
    assert.throws(() => count(order, 'receipt', [['S',1]]), /Active d’abord le stock/);
  });
});

test('Une facture sort les tailles vendues et son annulation totale les remet', () => {
  space(({ product, count, level, line, draft, issue, derive }) => {
    const item = product();
    const order = product({ name:'Tenue sur commande', stockMode:'order' });
    count(item, 'count', [['S',5],['M',10],['L',2]]);
    const doc = draft('invoice', [line(item, 1, [['S',3],['M',8]]), line(order, 1, [['S',4]])]);
    assert.deepEqual(level(item), { S:5, M:10, L:2 }, 'un brouillon ne change rien');
    const invoice = issue(doc);
    assert.deepEqual(level(item), { S:2, M:2, L:2 });
    assert.deepEqual(level(order), { S:0, M:0, L:0 });
    const partial = issue(derive(invoice.id, 'credit', { percentage:2000 }));
    assert.equal(partial.lines[0].split, undefined);
    assert.deepEqual(level(item), { S:2, M:2, L:2 }, 'un avoir partiel ne change pas le stock');
    issue(derive(invoice.id, 'credit'));
    assert.deepEqual(level(item), { S:5, M:10, L:2 });
    issue(draft('invoice', [line(item, 4)]));
    assert.equal(level(item)['?'], -4, 'une vente sans taille reste visible, à répartir');
  });
});

test('Le stock d’un devis sort une seule fois, quand tout est facturé', () => {
  space(({ product, count, level, line, issue, quote, derive, ledger }) => {
    const item = product();
    count(item, 'count', [['S',20],['M',20],['L',20]]);
    const source = quote([line(item, 10)]);
    assert.deepEqual(level(item), { S:20, M:20, L:20 });
    const deposit = issue(derive(source.id, 'deposit', { percentage:3000 }));
    assert.deepEqual(level(item), { S:20, M:20, L:20 }, 'un acompte ne livre rien');
    const split = (...items) => ({ splits:{ 1:items.map(([size, qty]) => ({ size, color:'', qty:qty * 1000 })) } });
    assert.throws(() => derive(source.id, 'final', split(['S',4],['M',5])), /doivent faire 10 au total/);
    const draft = derive(source.id, 'final', split(['S',4],['M',6]));
    const final = issue(draft);
    assert.equal(final.totals.gross, source.totals.gross - deposit.totals.gross, 'les tailles ne changent aucun montant');
    assert.match(template.renderDocument(ledger.document(final.id)), /Tailles : S × 4, M × 6/);
    assert.deepEqual(level(item), { S:16, M:14, L:20 });
    issue(derive(final.id, 'credit'));
    assert.deepEqual(level(item), { S:20, M:20, L:20 });
    issue(derive(source.id, 'final', split(['L',10])));
    assert.deepEqual(level(item), { S:20, M:20, L:10 });
    const other = quote([line(item, 1, [['S',5]])]);
    issue(derive(other.id, 'progress', { percentage:6000 }));
    assert.equal(level(item).S, 20);
    issue(derive(other.id, 'progress', { percentage:10000 }));
    assert.equal(level(item).S, 15, 'une situation à 100 % livre aussi');
  });
});

test('Une émission refusée laisse le stock intact et un produit supprimé emporte son stock', () => {
  space(({ store, ledger, product, count, level, line, draft, issue }) => {
    const item = product();
    count(item, 'count', [['S',5],['M',5],['L',5]]);
    const doc = draft('invoice', [line(item, 1, [['S',2]])]);
    assert.throws(() => store.transaction(() => { ledger.issue(doc.id); throw new Error('PDF impossible'); }), /PDF impossible/);
    assert.deepEqual(level(item), { S:5, M:5, L:5 });
    assert.equal(ledger.document(doc.id).number, null);
    const unused = product({ name:'Jamais vendu' });
    count(unused, 'count', [['S',1],['M',1],['L',1]]);
    assert.deepEqual(ledger.removeRecord('catalog', unused.id), { archived:false });
    assert.equal(store.stock().some(row => row.productId === unused.id), false);
    issue(doc);
    ledger.saveProduct(item.id, { ...item, name:'Maillot 2027' });
    assert.deepEqual(ledger.removeRecord('catalog', item.id), { archived:true }, 'vendu puis renommé : gardé');
    assert.equal(sumQty(stockRows(store.stock(), item)), 13000);
  });
});

test('Une base 1.10 reçoit le stock sans changer ses données, et le serveur expose les mouvements', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-stock-serveur-'));
  const file = join(directory, 'live.sqlite');
  const rows = store => JSON.stringify(['records','documents','payments','counters'].map(name => store.db.prepare('SELECT * FROM ' + name).all()));
  const old = new Store(file, 'live');
  new Ledger(old).saveProduct(null, { name:'Ancien produit', type:'goods', unit:'u', price:1000, cost:0, rate:0 });
  const legacy = old.records('catalog')[0];
  for (const key of ['sizes','colors','stockMode','lowStock']) delete legacy[key];
  old.save('catalog', legacy);
  old.db.exec('DROP TABLE stock_moves; PRAGMA user_version=3;');
  const before = rows(old);
  old.db.close();
  const next = new Store(file, 'live');
  assert.equal(next.db.prepare('PRAGMA user_version').get().user_version, 4);
  assert.equal(rows(next), before);
  next.db.close();
  const server = createServer({ directory });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/api/live/';
    const call = async (path, method = 'GET', data) => {
      const response = await fetch(url + path, { method, headers:{ 'X-CapFacture':'1', 'Content-Type':'application/json' }, body:data && JSON.stringify(data) });
      return { status:response.status, data:await response.json() };
    };
    let state = (await call('state')).data;
    assert.deepEqual([state.stock, state.stockMoves], [[], []]);
    const kept = await call('catalog/' + legacy.id, 'PUT', { ...legacy, stockMode:'stock' });
    assert.equal(kept.status, 200);
    const saved = await call('catalog/' + legacy.id + '/stock', 'POST', { mode:'count', day:state.today, requestId:randomUUID(), items:[{ size:'', color:'', qty:7000 }] });
    assert.equal(saved.status, 201);
    state = (await call('state')).data;
    assert.deepEqual(state.stock, [{ productId:legacy.id, size:'', color:'', qty:7000 }]);
    assert.equal(state.stockMoves[0].reason, 'count');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive:true, force:true });
  }
});
