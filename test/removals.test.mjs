import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.js';
import { Store } from '../lib/store.js';
import { Ledger } from '../lib/domain.js';

const day = '2027-01-01';
const address = { street:'1 rue du Port', zip:'97110', city:'Pointe-à-Pitre', country:'France' };
const sheet = { name:'Lampe', type:'goods', unit:'u', price:3000, cost:0, rate:850 };
const offer = { reference:'SL-1', listing:'', unitPrice:'10', currency:'EUR', exchangeRate:'1', quantity:'10' };
const markets = { GP:{ departure:'GP', currency:'EUR', unitPrice:'10', quantity:'10', exchangeRate:'1', sales:{b2c:{price:'30'}} } };

function folder(t) {
  const directory = mkdtempSync(join(tmpdir(),'capfacture-removal-'));
  t.after(() => rmSync(directory,{recursive:true,force:true}));
  return directory;
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(),'capfacture-removal-'));
  const store = new Store(join(directory,'live.sqlite'),'live');
  t.after(() => { store.db.close(); rmSync(directory,{recursive:true,force:true}); });
  const ledger = new Ledger(store,() => day);
  const run = fn => store.transaction(fn);
  run(() => ledger.updateSettings({ ...ledger.settings(),...address,name:'Commerce Test',siren:'123456789',vatRegime:'vat',vatId:'FR00123456789' }));
  const client = run(() => ledger.saveRecord('clients',null,{ ...address,name:'Client Test',type:'business' }));
  const draft = (kind,name) => run(() => ledger.draft(null,{ kind,title:'Vente ' + name,clientId:client.id,due:'2027-01-30',serviceDate:day,
    regime:'standard',operation:'goods',lines:[{name,qty:1000,unit:'u',price:3000,rate:850,discount:0,cost:1000}] }));
  const issue = id => run(() => ledger.issue(id));
  const product = (name,purchase) => run(() => ledger.saveProduct(null,{ ...sheet,name,purchase }));
  return { ledger,store,run,client,draft,issue,product,remove:(kind,id) => run(() => ledger.removeRecord(kind,id)) };
}

test('Un produit sans vente est supprimé avec ses offres et ses calculs, sans toucher au reste', t => {
  const { ledger,store,run,draft,issue,product,remove } = fixture(t);
  const lamp = product('Lampe',{ ...offer,supplier:{name:'Fournisseur test',country:'CN'} });
  const [supplier] = store.records('suppliers');
  const other = product('Casque',{ ...offer,supplierId:supplier.id });
  for (const item of [lamp,other]) run(() => ledger.saveProductCalculation(item.id,{day,regime:'recover',markets}));
  assert.throws(() => store.db.prepare('DELETE FROM product_calculations WHERE product_id=?').run(lamp.id),/verrouillé/);
  // Un devis sans accord et un brouillon ne sont pas des ventes.
  const quote = issue(draft('quote','Lampe').id);
  const pending = draft('invoice','Lampe');
  assert.deepEqual(remove('catalog',lamp.id),{archived:false});
  assert.deepEqual(store.records('catalog').map(item => item.id),[other.id]);
  assert.deepEqual(store.records('purchaseRefs').map(item => item.productId),[other.id]);
  assert.deepEqual(store.calculationHistory().map(item => item.productId),[other.id]);
  assert.equal(store.records('suppliers').length,1);
  assert.deepEqual(ledger.document(quote.id),quote);
  assert.equal(ledger.document(pending.id).lines[0].name,'Lampe');
  assert.match(store.audit()[0].description,/Lampe/);
  assert.throws(() => store.db.prepare('DELETE FROM product_calculations').run(),/verrouillé/);
});

test('Un produit vendu est archivé et la facture émise reste intacte', t => {
  const { ledger,store,draft,issue,product,remove } = fixture(t);
  const lamp = product('Lampe');
  const invoice = issue(draft('invoice',' lampe ').id);
  assert.deepEqual(remove('catalog',lamp.id),{archived:true});
  assert.equal(store.record('catalog',lamp.id).archived,true);
  assert.deepEqual(ledger.document(invoice.id),invoice);
  assert.throws(() => ledger.discard(invoice.id),/verrouillé/);
});

test('Une offre supprimée se détache de son produit, puis le fournisseur libre se supprime', t => {
  const { store,product,remove } = fixture(t);
  const lamp = product('Lampe',{ ...offer,supplier:{name:'Fournisseur test',country:'CN'} });
  const [supplier] = store.records('suppliers');
  assert.deepEqual(remove('purchaseRefs',lamp.defaultPurchaseId),{archived:false});
  assert.equal(store.record('catalog',lamp.id).defaultPurchaseId,'');
  assert.deepEqual(remove('suppliers',supplier.id),{archived:false});
  assert.equal(store.records('suppliers').length,0);
});

test('Projets, dépenses et interventions : suppression si rien n’y est lié, archivage sinon', t => {
  const { ledger,store,run,remove,client } = fixture(t);
  const save = (kind,data) => run(() => ledger.saveRecord(kind,null,data));
  const project = save('projects',{name:'Chantier',clientId:client.id,state:'planned',progress:0,budget:0});
  const expense = { name:'Achat',category:'materials',date:day,ht:1000,tax:0 };
  const unpaid = save('expenses',{ ...expense,projectId:project.id });
  const paid = save('expenses',{ ...expense,paid:day });
  const task = save('tasks',{name:'Visite',date:day,state:'planned'});
  assert.deepEqual(remove('clients',client.id),{archived:true});
  assert.deepEqual(remove('projects',project.id),{archived:true});
  assert.deepEqual(remove('expenses',unpaid.id),{archived:false});
  assert.deepEqual(remove('projects',project.id),{archived:false});
  assert.deepEqual(remove('expenses',paid.id),{archived:true});
  assert.deepEqual(remove('tasks',task.id),{archived:false});
  assert.deepEqual(remove('clients',client.id),{archived:false});
  assert.deepEqual([store.records('projects').length,store.records('tasks').length,store.records('clients').length],[0,0,0]);
  assert.throws(() => remove('settings','productTax'),/ne peut pas être supprimée/);
});

test('Un devis sans accord s’archive, un devis accepté reste dans la liste', t => {
  const { ledger,run,draft,issue } = fixture(t);
  const quote = issue(draft('quote','Lampe').id);
  const archive = (id,value) => run(() => ledger.archiveQuote(id,value));
  const listed = id => ledger.snapshot().docs.find(doc => doc.id === id).archived;
  archive(quote.id,true);
  assert.equal(listed(quote.id),true);
  assert.deepEqual(ledger.document(quote.id),quote);
  archive(quote.id,false);
  assert.equal(listed(quote.id),false);
  archive(quote.id,true);
  run(() => ledger.decide(quote.id,{state:'accepted',date:day,reference:'Courriel'}));
  assert.equal(listed(quote.id),false);
  assert.throws(() => archive(quote.id,true),/non accepté/);
  assert.throws(() => archive(draft('quote','Lampe').id,true),/non accepté/);
  assert.throws(() => archive(issue(draft('invoice','Lampe').id).id,true),/non accepté/);
});

test('Les brouillons de factures et de bons de commande se suppriment, les pièces émises jamais', async t => {
  const directory = mkdtempSync(join(tmpdir(),'capfacture-removal-'));
  const server = createServer({directory,pdfRenderer:() => Buffer.from('%PDF-essai')});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    rmSync(directory,{recursive:true,force:true});
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/demo/';
  const call = (path,method = 'GET',data) => fetch(base + path,{ method,
    headers:{'X-CapFacture':'1',...(data ? {'Content-Type':'application/json'} : {})},body:data ? JSON.stringify(data) : undefined });
  const state = async () => (await call('state')).json();
  const before = await state();
  const source = before.docs.find(doc => doc.kind === 'invoice' && doc.number);
  const draft = await (await call('documents','POST',{ kind:'invoice',title:'À jeter',clientId:source.clientId,lines:source.lines,
    regime:source.regime,operation:source.operation,due:before.today,taxNote:source.taxNote })).json();
  assert.equal((await call('documents/' + draft.id,'DELETE')).status,200);
  assert.equal((await call('documents/' + source.id,'DELETE')).status,409);
  const order = { supplierId:before.suppliers[0].id,title:'Commande',currency:'EUR',lines:[{name:'Lampe',qty:1000,price:500}] };
  const created = async () => (await call('purchaseOrders','POST',order)).json();
  const [first,second] = [await created(),await created()];
  assert.equal((await call('purchaseOrders/' + second.id + '/issue','POST')).status,200);
  assert.equal((await call('purchaseOrders/' + first.id,'DELETE')).status,200);
  assert.equal((await call('purchaseOrders/' + second.id,'DELETE')).status,409);
  const after = await state();
  assert.deepEqual(after.docs,before.docs);
  assert.deepEqual(after.purchaseOrders.map(item => item.id),[second.id]);
  const quote = before.docs.find(doc => doc.kind === 'quote' && doc.number && doc.state !== 'accepted');
  if (quote) {
    assert.equal((await call('documents/' + quote.id + '/archive','PUT',{archived:true})).status,200);
    assert.equal((await state()).docs.find(doc => doc.id === quote.id).archived,true);
  }
});

test('La migration v3 garde tous les calculs et ne déverrouille que ceux d’un produit supprimé', t => {
  const filename = join(folder(t),'live.sqlite');
  const old = new Store(filename,'live');
  old.transaction(() => {
    old.save('catalog',{id:'one',name:'Produit',internalRef:'P1',internalRefKey:'P1'});
    for (const id of ['a','b']) old.appendCalculation({id,productId:'one',created:day,day});
    old.db.exec(`DROP TRIGGER keep_product_calculation_delete;
      CREATE TRIGGER keep_product_calculation_delete BEFORE DELETE ON product_calculations
        BEGIN SELECT RAISE(ABORT,'Calcul enregistré verrouillé'); END;
      PRAGMA user_version=2;`);
  });
  old.db.close();
  const next = new Store(filename,'live');
  try {
    assert.equal(next.db.prepare('PRAGMA user_version').get().user_version,4);
    assert.deepEqual(next.calculationHistory().map(item => item.id).sort(),['a','b']);
    assert.throws(() => next.removeCalculations('one'),/verrouillé/);
    next.transaction(() => { next.remove('catalog','one'); next.removeCalculations('one'); });
    assert.equal(next.calculationHistory().length,0);
  } finally { next.db.close(); }
});
