import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import storeModule from '../lib/store.js';
import domain from '../lib/domain.js';
import orders from '../lib/purchase-order.js';
import template from '../lib/document-template.js';
import { createServer } from '../server.js';
import { stockRows } from '../public/stock.mjs';
import { orderExpense, orderStatus, remainingLine, suggestedExpense } from '../public/purchase-receipt.mjs';

const { Store } = storeModule;
const { Ledger } = domain;
const { draftOrder, issueOrder, receiveOrder, cancelReceipt } = orders;

function space(run) {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-reception-'));
  const store = new Store(join(directory, 'live.sqlite'), 'live');
  const ledger = new Ledger(store);
  const today = ledger.today();
  ledger.updateSettings({ ...ledger.settings(), name:'EI MARTIN CAMILLE', street:'12 chemin des Alizés', zip:'97129', city:'LAMENTIN',
    country:'Guadeloupe', siret:'12345678900011', vatRegime:'franchise', paymentTerms:'Virement' });
  const supplier = ledger.saveRecord('suppliers', null, { name:'Atelier Exemple', country:'CN', currency:'USD' });
  const product = (data = {}) => ledger.saveProduct(null, { name:'Maillot', type:'goods', unit:'u', price:3990, cost:1650, rate:850,
    sizes:['S','M','L'], stockMode:'stock', ...data });
  const split = items => items.map(([size, qty, color = '']) => ({ size, color, qty:qty * 1000 }));
  const order = (lines, extra = {}) => { const draft = draftOrder(ledger, null, { supplierId:supplier.id, title:'Tenues 2027', currency:'EUR', lines, ...extra });
    return issueOrder(ledger, draft.id); };
  const receive = (id, items, extra = {}) => store.transaction(() => receiveOrder(ledger, id, { requestId:randomUUID(), day:today, items, ...extra }));
  const level = item => Object.fromEntries(stockRows(store.stock(), item).map(row => [[row.color, row.size].filter(Boolean).join(' ') || '?', row.qty / 1000]));
  const expenses = () => store.records('expenses');
  try { return run({ store, ledger, today, supplier, product, split, order, receive, level, expenses }); }
  finally { store.db.close(); rmSync(directory, { recursive:true, force:true }); }
}

test('Une commande reçue augmente le stock des bonnes tailles et crée une seule dépense', () => {
  space(({ store, ledger, today, product, split, order, receive, level, expenses }) => {
    const item = product();
    const made = product({ name:'Tenue sur commande', stockMode:'order' });
    const placed = order([{ productId:item.id, name:'Jersey', qty:1000, price:800, split:split([['S',3],['M',8]]) },
      { productId:made.id, name:'Kit', qty:1000, price:2000, split:split([['L',4]]) }, { name:'Emballage', qty:2000, price:100 }], { freight:3000 });
    assert.equal(placed.lines[0].qty, 11000, 'la quantité commandée est le total des tailles');
    assert.equal(placed.totals.gross, 11 * 800 + 4 * 2000 + 200 + 3000);
    assert.match(template.renderDocument(placed), /Tailles \/ Sizes : S × 3, M × 8/);
    assert.equal(orderStatus(placed).label, 'En attente');
    assert.deepEqual(level(item), { S:0, M:0, L:0 }, 'commander ne change pas le stock');
    const first = receive(placed.id, [{ key:'1', split:split([['S',3],['M',5]]) }], { expense:{ ht:20000, tax:0, paid:today } });
    assert.deepEqual(level(item), { S:3, M:5, L:0 });
    assert.equal(orderStatus(first).label, 'Reçue en partie');
    assert.deepEqual(remainingLine(first, first.lines[0]), { qty:3000, split:split([['M',3]]) });
    assert.deepEqual([expenses().length, expenses()[0].ht, expenses()[0].reference, expenses()[0].vendor, expenses()[0].paid],
      [1, 20000, placed.number, 'Atelier Exemple', today]);
    assert.equal(orderExpense(first, expenses()).id, expenses()[0].id);
    assert.throws(() => receive(placed.id, [{ key:'1', split:split([['M',3]]) }], { expense:{ ht:100, tax:0 } }), /déjà enregistrée/);
    assert.deepEqual(level(item), { S:3, M:5, L:0 }, 'un refus ne change pas le stock');
    const last = receive(placed.id, [{ key:'1', split:split([['L',3]]) }, { key:'2', split:split([['L',4]]) }, { key:'3', qty:2000 }]);
    assert.equal(orderStatus(last).label, 'Reçue');
    assert.deepEqual(level(item), { S:3, M:5, L:3 }, 'une taille reçue à la place d’une autre est acceptée');
    assert.deepEqual(level(made), { S:0, M:0, L:0 });
    assert.equal(last.number, placed.number);
    assert.deepEqual(last.lines, placed.lines, 'le bon émis ne change pas');
    const edited = ledger.saveRecord('expenses', expenses()[0].id, { ...expenses()[0], ht:21000, orderId:'' });
    assert.equal(edited.orderId, placed.id, 'la dépense modifiée reste liée à la commande');
    assert.equal(store.stockMoves().filter(move => move.originId === placed.id).length, 3);
  });
});

test('Une réception annulée retire ses pièces et un double envoi ne compte qu’une fois', () => {
  space(({ store, ledger, today, product, split, order, receive, level, expenses }) => {
    const item = product({ sizes:[] });
    const placed = order([{ name:' maillot ', qty:5000, price:800 }]);
    const request = { requestId:randomUUID(), day:today, items:[{ key:'1', qty:5000 }], expense:{ ht:4000, tax:0 } };
    receiveOrder(ledger, placed.id, request);
    receiveOrder(ledger, placed.id, request);
    assert.deepEqual(level(item), { '?':5 }, 'une ligne écrite à la main retrouve sa fiche par le nom');
    assert.deepEqual([expenses().length, expenses()[0].paid, expenses()[0].date], [1, '', today]);
    const cancelled = cancelReceipt(ledger, placed.id, request.requestId);
    cancelReceipt(ledger, placed.id, request.requestId);
    assert.deepEqual(level(item), { '?':0 });
    assert.equal(orderStatus(cancelled).label, 'En attente');
    assert.equal(expenses().length, 1);
    receive(placed.id, [{ key:'1', qty:7000 }]);
    assert.deepEqual(level(item), { '?':7 }, 'le fournisseur peut envoyer plus');
    assert.equal(store.stockMoves().length, 3);
  });
});

test('La dépense peut être notée avant l’arrivée et les saisies impossibles sont refusées', () => {
  space(({ ledger, today, supplier, product, split, order, receive, level, expenses }) => {
    const item = product();
    const draft = draftOrder(ledger, null, { supplierId:supplier.id, title:'Brouillon', currency:'EUR', lines:[{ productId:item.id, name:'Maillot', qty:1000, price:800 }] });
    assert.throws(() => receive(draft.id, [{ key:'1', qty:1000 }]), /Émets d’abord/);
    const placed = order([{ productId:item.id, name:'Maillot', qty:10000, price:800 }]);
    const paid = receive(placed.id, [], { expense:{ ht:8000, tax:0, paid:today } });
    assert.equal(orderStatus(paid).label, 'En attente');
    assert.equal(expenses().length, 1);
    assert.throws(() => receive(placed.id, []), /au moins une quantité/);
    assert.throws(() => receive(placed.id, [{ key:'1', qty:10000 }]), /Répartis les tailles/);
    assert.throws(() => receive(placed.id, [{ key:'1', split:split([['XXL',1]]) }]), /n’existe ni dans la fiche/);
    assert.throws(() => receive(placed.id, [{ key:'9', qty:1000 }]), /introuvable/);
    assert.throws(() => receive(placed.id, [{ key:'1', split:split([['S',1]]) }], { day:domain.addDays(today, 1) }), /futur/);
    assert.deepEqual(level(item), { S:0, M:0, L:0 });
    receive(placed.id, [{ key:'1', split:split([['S',4],['M',6]]) }]);
    assert.deepEqual(level(item), { S:4, M:6, L:0 });
    ledger.removeRecord('catalog', item.id);
    receive(placed.id, [{ key:'1', qty:1000 }]);
  });
});

test('Le montant proposé suit le taux et les frais de paiement de l’offre', () => {
  const order = { supplierId:'f', currency:'USD', lines:[{ reference:'JER-1' }], totals:{ gross:100000, tax:0 } };
  const offer = { supplierId:'f', reference:'jer-1', currency:'USD', exchangeRate:'0.92', orderFee:'3', orderFeeMode:'percent' };
  assert.deepEqual(suggestedExpense(order, [offer]), { rate:.92, fee:2760, ht:94760, tax:0 });
  assert.deepEqual(suggestedExpense(order, [{ ...offer, orderFee:'20', orderFeeMode:'amount' }]), { rate:.92, fee:1840, ht:93840, tax:0 });
  assert.equal(suggestedExpense(order, []).ht, null, 'sans taux connu, aucun montant n’est inventé');
  assert.deepEqual(suggestedExpense({ ...order, currency:'EUR', totals:{ gross:12000, tax:2000 } }, []), { rate:1, fee:0, ht:10000, tax:2000 });
});

test('Le serveur enregistre la réception, la dépense et l’annulation', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-reception-serveur-'));
  const server = createServer({ directory, pdfRenderer:() => Buffer.from('PDF prêt') });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port;
    const call = async (path, method = 'GET', data) => {
      const response = await fetch(url + '/api/live/' + path, { method, headers:{ 'X-CapFacture':'1', 'Content-Type':'application/json' }, body:data && JSON.stringify(data) });
      return { status:response.status, data:await response.json() };
    };
    assert.equal((await fetch(url + '/purchase-receipt.mjs')).status, 200);
    const { settings, today } = (await call('state')).data;
    await call('settings', 'PUT', { ...settings, name:'EI MARTIN CAMILLE', street:'1 rue Exemple', zip:'97129', city:'LAMENTIN', siret:'12345678900011', vatRegime:'franchise' });
    const supplier = (await call('suppliers', 'POST', { name:'Atelier Exemple', country:'FR', currency:'EUR' })).data;
    const product = (await call('catalog', 'POST', { name:'Maillot', type:'goods', unit:'u', price:3990, cost:0, rate:0, sizes:['S'], stockMode:'stock' })).data;
    const draft = (await call('purchaseOrders', 'POST', { supplierId:supplier.id, title:'Essai', currency:'EUR', lines:[{ productId:product.id, name:'Maillot', qty:2000, price:800 }] })).data;
    await call('purchaseOrders/' + draft.id + '/issue', 'POST');
    const requestId = randomUUID();
    const received = await call('purchaseOrders/' + draft.id + '/receive', 'POST', { requestId, day:today, items:[{ key:'1', split:[{ size:'S', color:'', qty:2000 }] }], expense:{ ht:1600, tax:0 } });
    assert.equal(received.status, 200);
    let state = (await call('state')).data;
    assert.deepEqual([state.stock[0].qty, state.expenses[0].orderId, state.purchaseOrders[0].receipts.length], [2000, draft.id, 1]);
    assert.equal((await call('purchaseOrders/' + draft.id + '/cancel-receipt', 'POST', { receiptId:requestId })).status, 200);
    state = (await call('state')).data;
    assert.equal(state.stock[0].qty, 0);
    assert.equal((await call('purchaseOrders/' + draft.id + '/cancel-receipt', 'POST', { receiptId:'inconnu' })).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive:true, force:true });
  }
});
