import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.js';
import { Store } from '../lib/store.js';
import { simulateProduct, defaultFiscal, readCalculation, routeTaxes, calculatePurchase, orderTotal } from '../public/purchase-cost.mjs';

const day = '2027-01-01';
const profile = { customsCode:'611030', origin:'CN', dispatch:'CN' };
const normal = {
  quantity:'100', unitPrice:'10', currency:'USD', exchangeRate:'0.90',
  transport:'280', insurance:'20', local:'50', fees:{other:'50'}
};
const rule = (market,rates,more = {}) => ({ code:profile.customsCode, market, rates, from:'2026-01-01',
  source:'Exemple fictif, test uniquement', ...more });
const rules = [rule('GP',{customs:'4',octroi:'7',regional:'2.5'}),rule('FR',{customs:'4'})];
const fiscal = { ...defaultFiscal, regime:'recover' };
const calc = (markets,regime = 'recover',tariffs = rules) =>
  simulateProduct(profile,{ day,regime,markets },fiscal,tariffs).results;

function check(actual,expected,places = 2) { assert.equal(actual.fixed(places),expected); }

test('1. Chine → Guadeloupe : coûts, assiettes et TVA récupérable', () => {
  const {costs} = calc({GP:normal}).GP;
  check(costs.defaultBase,'1200.00');
  check(costs.taxes.customs.amount,'48.00');
  check(costs.taxes.octroi.amount,'84.00');
  check(costs.taxes.regional.amount,'30.00');
  check(costs.vatBase,'1298.00');
  check(costs.taxes.vat.amount,'110.33');
  check(costs.total,'1462.00');
  check(costs.unit,'14.62');
  assert.equal(costs.regionalWarning,false);
});

test('2. Chine → Guadeloupe en franchise : TVA d’achat incluse dans le coût', () => {
  const {costs,sales} = calc({GP:{ ...normal,sales:{b2c:{price:'32.55'}} }},'franchise').GP;
  check(costs.total,'1572.33');
  check(costs.unit,'15.72');
  check(costs.taxes.vat.amount,'110.33');
  assert.equal(sales.b2c.vatRate,'0');
  check(sales.b2c.atPrice.ht,'32.55');
});

test('3. Chine → France : TVA 20 %, octrois hors trajet', () => {
  const {costs} = calc({FR:normal}).FR;
  check(costs.taxes.octroi.amount,'0.00');
  check(costs.taxes.regional.amount,'0.00');
  check(costs.taxes.vat.amount,'259.60');
  check(costs.total,'1348.00');
  check(costs.unit,'13.48');
});

test('4. France → Guadeloupe : droits déjà acquittés dans l’UE', () => {
  const {costs} = calc({GP:{ ...normal,departure:'FR',unionCleared:true,currency:'EUR',unitPrice:'9' }}).GP;
  check(costs.taxes.customs.amount,'0.00');
  check(costs.taxes.vat.amount,'106.25');
  check(costs.total,'1414.00');
  check(costs.unit,'14.14');
});

test('5. Vente TTC 32,55 € : marge 14,38 €, taux de marge et de marque', () => {
  const {sales} = calc({GP:{ ...normal,sales:{b2c:{price:'32.55',fixed:'1'}} }}).GP;
  check(sales.b2c.atPrice.ht,'30.00');
  check(sales.b2c.atPrice.margin,'14.38');
  check(sales.b2c.atPrice.marginRate,'98.36');
  check(sales.b2c.atPrice.brandRate,'47.93');
  check(sales.b2c.atPrice.quantityMargin,'1438.00');
  check(sales.b2c.minimum.ht,'15.62');
});

test('6. Objectif de marque 40 % : prix exact puis proposition au ,90', () => {
  const {sales} = calc({GP:{ ...normal,sales:{b2c:{fixed:'1',commission:'10',target:'40',targetType:'brand'}} }}).GP;
  const {proposal} = sales.b2c;
  check(proposal.ht,'31.78');
  check(proposal.ttc,'34.48');
  check(proposal.rounded.ttc,'34.90');
  assert.ok(proposal.rounded.brandRate.numerator > 40n * proposal.rounded.brandRate.denominator);
  const impossible = calc({GP:{ ...normal,sales:{b2b:{commission:'10',target:'95',targetType:'brand'}} }}).GP;
  assert.equal(impossible.sales.b2b.proposal.impossible,true);
});

test('7. Un octroi manquant reste inconnu, y compris si la TVA est récupérable', () => {
  const {costs,sales} = calc({GP:normal},'recover',[rule('GP',{customs:'4',regional:'2.5'})]).GP;
  assert.equal(costs.complete,false);
  assert.equal(costs.total,null);
  assert.equal(costs.taxes.octroi.mode,'missing');
  assert.equal(costs.taxes.octroi.amount,null);
  check(costs.taxes.vat.amount,'110.33');
  assert.equal(sales.b2c.available,false);
});

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(),'capfacture-product-'));
  const server = createServer({directory});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(directory,{recursive:true,force:true});
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/live/';
  return (path,method = 'GET',data) => fetch(base + path,{
    method, headers:{'X-CapFacture':'1',...(data ? {'Content-Type':'application/json'} : {})},
    body:data ? JSON.stringify(data) : undefined
  });
}

const productFields = {
  name:'Maillot de test', internalRef:'MAILLOT-1', unit:'u', type:'goods', price:3000, cost:1, rate:850,
  customsCode:'6110.30', origin:'CN', dispatch:'CN', category:'Vêtements', barcode:'0001122'
};

test('8. Une modification du barème et de la TVA conserve le calcul enregistré', async t => {
  const request = await fixture(t);
  const post = async (path,data) => {
    const response = await request(path,'POST',data);
    assert.equal(response.status,201);
    return response.json();
  };
  const initial = await (await request('state')).json();
  assert.deepEqual(initial.taxRates,[]);
  assert.deepEqual(initial.fiscal.vats,defaultFiscal.vats);
  const product = await post('catalog',productFields);
  const tax = await post('taxRates',rules[0]);
  const input = {day,regime:'recover',markets:{GP:normal}};
  const first = await post('catalog/' + product.id + '/calculations',input);
  assert.equal(first.inputs.markets.GP.exchangeRate,'0.9');
  assert.equal(first.results.GP.costs.taxes.octroi.value,'7');
  assert.equal(first.results.GP.costs.taxes.vat.value,'8.5');
  check(readCalculation(first.results).GP.costs.unit,'14.62');
  assert.equal((await request('taxRates/' + tax.id,'PUT',{...tax,rates:{...tax.rates,octroi:'10'}})).status,200);
  assert.equal((await request('fiscal','PUT',{regime:'recover',threshold:'30',vats:{GP:['9','2.1'],FR:['20']}})).status,200);
  const second = await post('catalog/' + product.id + '/calculations',input);
  check(readCalculation(second.results).GP.costs.unit,'14.98');
  assert.equal(second.results.GP.costs.taxes.vat.value,'9');
  assert.deepEqual(await (await request('calculations/' + first.id)).json(),first);
  const state = await (await request('state')).json();
  assert.equal(state.calculations[0].id,second.id);
  assert.equal(state.calculationHistory.length,2);
  assert.equal(state.catalog[0].price,3000);
  assert.equal(state.catalog[0].cost,1);
});

test('Les trajets, les montants réels et l’avertissement régional passent par le calcul partagé', () => {
  assert.deepEqual(routeTaxes('FR','GP',false),{customs:true,octroi:true,regional:true,vat:true});
  for (const [from,to] of [['GP','GP'],['FR','FR'],['DE','FR'],['GP','FR']]) {
    assert.deepEqual(routeTaxes(from,to,true),{customs:false,octroi:false,regional:false,vat:true});
  }
  const {costs} = calc({GP:{...normal,actualCustomsValue:'1250',actualVatBase:'1400',
    taxes:{customs:{mode:'real',value:'60'},octroi:{mode:'off'},regional:{mode:'rate',value:'3'},vat:{mode:'real',value:'119'}} }}).GP;
  assert.equal(costs.complete,true);
  check(costs.defaultBase,'1250.00');
  check(costs.vatBase,'1400.00');
  check(costs.taxes.customs.amount,'60.00');
  check(costs.taxes.regional.amount,'37.50');
  check(costs.taxes.vat.amount,'119.00');
  assert.equal(costs.taxes.customs.mode,'real');
  assert.equal(costs.regionalWarning,true);
  const quote = {...normal,shipping:'300',taxes:{customs:{mode:'amount',value:'48'},vat:{mode:'percent',value:'8.5'}}};
  check(calculatePurchase({...quote,legacyVatBase:true}).taxes.vat.amount,'102.00');
  check(calculatePurchase(quote).taxes.vat.amount,'106.08'); // 1 248 € × 8,5 %, sans livraison locale dans l’offre.
});

test('Vente depuis Guadeloupe vers France : TVA à zéro, coût GP et frais d’arrivée', () => {
  const result = calc({GP:normal,FR:{ ...normal,stock:'gp',sales:{b2b:{price:'30',arrivalFees:'2',fixed:'1'}} }});
  const sale = result.FR.sales.b2b;
  assert.equal(sale.vatRate,'0');
  check(result.FR.costs.unit,'13.48');
  check(sale.cost,'14.62');
  check(sale.atPrice.ttc,'30.00');
  check(sale.atPrice.margin,'12.38');
});

test('Le code, l’origine, le territoire et la date sélectionnent les taux disponibles', () => {
  const rules = [
    rule('GP',{customs:'4',octroi:'7',regional:'2.5'}),
    rule('GP',{customs:'9'},{origin:'CN',from:'2026-07-01'}),
    rule('GP',{customs:'20'},{origin:'CN',from:'2027-02-01'}),
    rule('GP',{octroi:'5'},{origin:'FR'}),
    rule('FR',{octroi:'99'})
  ];
  const {costs} = calc({GP:normal},'recover',rules).GP;
  assert.equal(costs.taxes.customs.value,'9');
  assert.equal(costs.taxes.octroi.value,'7');
  assert.equal(costs.taxes.customs.rateFrom,'2026-07-01');
});

test('Le serveur refuse les références internes en double, quantités nulles et frais négatifs', async t => {
  const request = await fixture(t);
  const created = await request('catalog','POST',productFields);
  assert.equal(created.status,201);
  const product = await created.json();
  assert.equal(product.customsCode,'611030');
  const same = await request('catalog','POST',{ ...productFields,internalRef:'maillot-1' });
  assert.equal(same.status,409);
  for (const invalid of [{quantity:'0'},{transport:'-1'},{unitPrice:10}]) {
    const failed = await request('catalog/' + product.id + '/calculations','POST',
      {day,regime:'recover',markets:{GP:{...normal,...invalid}}});
    assert.equal(failed.status,400);
  }
  assert.equal((await (await request('state')).json()).calculationHistory.length,0);
});

test('La migration v2 rend les références internes uniques et conserve les montants fournisseurs existants', t => {
  const directory = mkdtempSync(join(tmpdir(),'capfacture-legacy-product-'));
  t.after(() => rmSync(directory,{recursive:true,force:true}));
  const filename = join(directory,'live.sqlite');
  const legacy = new Store(filename,'live');
  const first = {id:'one',sku:'PAREIL',name:'Premier',price:1200,cost:300,rate:850,archived:false};
  const second = {id:'two',sku:'pareil',name:'Second',price:1300,cost:390,rate:850,archived:true};
  const supplierQuote = { ...normal, id:'tmp', supplierId:'supplier',productId:'two',shipping:'300',
    taxes:{customs:{mode:'amount',value:'48'},vat:{mode:'percent',value:'8.5'}} };
  legacy.transaction(() => {
    legacy.save('catalog',first);
    legacy.save('catalog',second);
    legacy.save('purchaseRefs',supplierQuote);
    legacy.db.exec('PRAGMA user_version=1');
  });
  legacy.db.close();
  const next = new Store(filename,'live');
  try {
    const a = next.record('catalog','one');
    const b = next.record('catalog','two');
    for (const key of Object.keys(first)) assert.equal(a[key],first[key]);
    for (const key of Object.keys(second)) assert.equal(b[key],second[key]);
    assert.notEqual(a.internalRefKey,b.internalRefKey);
    const ref = next.record('purchaseRefs','tmp');
    assert.equal(ref.productId,'two');
    check(calculatePurchase(ref).taxes.vat.amount,'102.00');
    assert.equal(next.db.prepare('PRAGMA user_version').get().user_version,3);
  } finally { next.db.close(); }
});

test('Le total payé au transitaire remplace les taux, sans deviner la TVA en franchise', () => {
  const totals = { ...normal,taxMode:'total',taxTotal:'162' };
  const recovered = calc({GP:totals},'recover',[]).GP.costs;
  assert.equal(recovered.complete,true);
  check(recovered.total,'1462.00'); // Même coût qu’au test 1, où les taxes valent 48 + 84 + 30 €.
  check(recovered.unit,'14.62');
  const unknown = calc({GP:{ ...totals,taxTotal:'' }},'recover',[]).GP.costs;
  assert.equal(unknown.complete,false);
  check(unknown.knownUnit,'13.00');
  const exempt = calc({GP:totals},'franchise',[]).GP.costs;
  assert.equal(exempt.complete,false);
  assert.deepEqual(exempt.missing,['vat']);
  check(calc({GP:{ ...totals,importVat:'110.33' }},'franchise',[]).GP.costs.total,'1572.33');
  const local = calc({GP:{ ...totals,departure:'GP' }},'recover',[]).GP.costs;
  check(local.total,'1300.00'); // Sans importation, le total du transitaire ne s’applique pas.
});

test('Livraison et frais de paiement Alibaba entrent dans le coût à l’unité, dans la devise de la commande', () => {
  // 100 pièces à 10 USD, 200 USD de livraison et 36 USD de frais, à 0,90 € : 1 236 USD, soit 1 112,40 €.
  const order = { quantity:'100', unitPrice:'10', currency:'USD', exchangeRate:'0,90', orderShipping:'200', orderFee:'36' };
  const estimate = orderTotal(order);
  check(estimate.total,'1236.00');
  check(estimate.euros,'1112.40');
  check(estimate.unit,'11.12');
  check(orderTotal({ ...order,orderFee:'3',orderFeeMode:'percent' }).total,'1236.00'); // 3 % de 1 200 USD.
  check(orderTotal({ ...order,orderShipping:'',orderFee:'' }).unit,'9.00');
  assert.throws(() => orderTotal({ ...order,orderFee:'-1' }),/frais de paiement/);

  // La livraison entre dans la valeur en douane. Les frais de paiement s’ajoutent au coût, hors base des taxes.
  const {costs} = calc({GP:{ ...order,fees:{other:'50'} }}).GP;
  check(costs.defaultBase,'1080.00');
  check(costs.orderFee,'32.40');
  check(costs.fees,'82.40');
  check(costs.taxes.customs.amount,'43.20');
  check(costs.taxes.octroi.amount,'75.60');
  check(costs.total,'1308.20'); // 1 080 + 43,20 + 75,60 + 27 + 82,40.
  const offer = calculatePurchase({ ...order,shipping:'10' });
  check(offer.total,'1122.40');
  // Un calcul d’avant la version 1.6 n’a pas ces cases et garde son résultat.
  check(calc({GP:normal}).GP.costs.total,'1462.00');
});

const sheet = { name:'Lampe de test', type:'goods', unit:'u', price:0, cost:0, rate:850 };
const offer = { reference:'SL-1', listing:'https://example.com/sl-1', unitPrice:'10', currency:'USD', exchangeRate:'0,90', quantity:'100' };
const readState = async request => (await request('state')).json();

test('La fiche produit crée le fournisseur et son offre en une seule fois', async t => {
  const request = await fixture(t);
  const created = await request('catalog','POST',{ ...sheet,purchase:{ ...offer,supplier:{name:'Fournisseur test',country:'CN'} } });
  assert.equal(created.status,201);
  const product = await created.json();
  let state = await readState(request);
  assert.equal(product.internalRef,'ART-0001');
  assert.equal(state.suppliers.length,1);
  assert.equal(state.suppliers[0].currency,'USD');
  const [ref] = state.purchaseRefs;
  assert.equal(product.defaultPurchaseId,ref.id);
  assert.deepEqual([ref.reference,ref.listing,ref.unitPrice,ref.exchangeRate,ref.productId,ref.supplierId],
    ['SL-1','https://example.com/sl-1','10','0.9',product.id,state.suppliers[0].id]);

  // Modifier le prix d’achat garde les autres informations de l’offre.
  assert.equal((await request('purchaseRefs/' + ref.id,'PUT',{ ...ref,delay:'12',shipping:'35',fees:{other:'5'} })).status,200);
  const changed = await request('catalog/' + product.id,'PUT',{ ...product,purchase:{ ...offer,id:ref.id,unitPrice:'11,5' } });
  assert.equal(changed.status,200);
  state = await readState(request);
  assert.equal(state.purchaseRefs.length,1);
  assert.equal(state.purchaseRefs[0].unitPrice,'11.5');
  assert.equal(state.purchaseRefs[0].shipping,'35');
  assert.equal(String(state.purchaseRefs[0].delay),'12');

  // La livraison et les frais Alibaba s’enregistrent avec l’offre et restent si la demande ne les contient pas.
  const fees = {orderShipping:'200',orderFee:'2,9',orderFeeMode:'percent'};
  const save = async purchase => assert.equal((await request('catalog/' + product.id,'PUT',{ ...product,purchase:{ ...offer,id:ref.id,...purchase } })).status,200);
  const savedFees = async () => { const [item] = (await readState(request)).purchaseRefs; return [item.orderShipping,item.orderFee,item.orderFeeMode]; };
  await save(fees);
  assert.deepEqual(await savedFees(),['200','2.9','percent']);
  await save({ unitPrice:'12' });
  assert.deepEqual(await savedFees(),['200','2.9','percent']);
  await save({ orderShipping:'',orderFee:'',orderFeeMode:'amount' });
  assert.deepEqual(await savedFees(),['','','amount']);

  // Un fournisseur existant se choisit dans la liste, et « aucun » retire le lien sans effacer l’offre.
  const second = await (await request('catalog','POST',{ ...sheet,purchase:{ ...offer,supplierId:state.suppliers[0].id } })).json();
  assert.equal(second.internalRef,'ART-0002');
  const cleared = await (await request('catalog/' + second.id,'PUT',{ ...second,purchase:null })).json();
  assert.equal(cleared.defaultPurchaseId,'');
  state = await readState(request);
  assert.equal(state.suppliers.length,1);
  assert.equal(state.purchaseRefs.length,2);
});

test('Une offre refusée n’enregistre ni le produit ni le fournisseur', async t => {
  const request = await fixture(t);
  const supplier = {name:'Fournisseur test',country:'CN'};
  for (const invalid of [{unitPrice:''},{quantity:'0'},{reference:''},{supplier:{name:'',country:'CN'}}]) {
    const refused = await request('catalog','POST',{ ...sheet,purchase:{ ...offer,supplier,...invalid } });
    assert.equal(refused.status,400);
  }
  let state = await readState(request);
  assert.deepEqual([state.catalog.length,state.suppliers.length,state.purchaseRefs.length],[0,0,0]);
  assert.equal((await request('catalog','POST',{ ...sheet,purchase:{ ...offer,supplier } })).status,201);
  const twin = await request('catalog','POST',{ ...sheet,purchase:{ ...offer,supplier:{ ...supplier,name:'fournisseur TEST' } } });
  assert.equal(twin.status,409);
  assert.match((await twin.json()).error,/existe déjà/);
  state = await readState(request);
  assert.deepEqual([state.catalog.length,state.suppliers.length],[1,1]);
  const other = await (await request('catalog','POST',sheet)).json();
  const stolen = await request('catalog/' + other.id,'PUT',{ ...other,purchase:{ ...offer,id:state.purchaseRefs[0].id } });
  assert.equal(stolen.status,400);
});

test('« Utiliser ce prix » met à jour la fiche, seulement avec un coût complet', async t => {
  const request = await fixture(t);
  const product = await (await request('catalog','POST',productFields)).json();
  const path = 'catalog/' + product.id + '/calculations';
  const apply = {market:'GP',channel:'b2c'};
  const input = {day,regime:'recover',markets:{GP:{ ...normal,sales:{b2c:{price:'32.55'}} }}};
  const incomplete = await request(path,'POST',{ ...input,apply });
  assert.equal(incomplete.status,400);
  let state = await readState(request);
  assert.equal(state.calculationHistory.length,0);
  assert.equal(state.catalog[0].price,3000);
  await request('taxRates','POST',rules[0]);
  const noPrice = await request(path,'POST',{ ...input,apply:{market:'GP',channel:'b2b'} });
  assert.equal(noPrice.status,400);
  const requestId = 'f0a5a1f2-3d8b-4f7e-9a51-0c9d0a6f1b11';
  await request('catalog/' + product.id,'PUT',{ ...product,price:100,cost:1 });
  assert.equal((await request(path,'POST',{ ...input,requestId })).status,201);
  assert.equal((await readState(request)).catalog[0].price,100);
  // Même demande, puis même calcul : le prix est repris sans doublon dans l’historique.
  for (const id of [requestId,undefined]) {
    assert.equal((await request(path,'POST',{ ...input,requestId:id,apply })).status,201);
    state = await readState(request);
    assert.deepEqual([state.catalog[0].price,state.catalog[0].cost,state.catalog[0].rate],[3000,1462,850]);
    assert.equal(state.calculationHistory.length,1);
  }
});
