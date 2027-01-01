import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';
import { createServer } from '../server.js';
import { calculatePurchase, normalizeCosts } from '../public/purchase-cost.mjs';
import { companyAutofill } from '../public/contacts.js';

const example = {
  quantity:'100', unitPrice:'2', currency:'USD', exchangeRate:'0,90', shipping:'60',
  taxes:{ customs:{ value:'10' }, octroi:{ value:'15' }, vat:{ value:'20' } },
  fees:{ other:'5' }, vatRecoverable:true
};
const value = amount => amount.formatEuro().replace(/\s|€/g, '');

test('100 unités : TVA récupérable, 270 € au total et 2,70 € par unité', () => {
  const cost = calculatePurchase(example);
  assert.equal(value(cost.purchase),'180,00');
  assert.equal(value(cost.total),'270,00');
  assert.equal(value(cost.unit),'2,70');
  assert.equal(value(cost.includedVat),'0,00');
});
test('Le même achat inclut 20 € de TVA non récupérable', () => {
  const cost = calculatePurchase({ ...example, vatRecoverable:false });
  assert.equal(value(cost.total),'290,00');
  assert.equal(value(cost.unit),'2,90');
});
test('Les bases par défaut et personnalisées sont calculées sans arrondi intermédiaire', () => {
  const input = {
    quantity:'3', unitPrice:'0.005', currency:'EUR', exchangeRate:'99', shipping:'0.002',
    taxes:{ customs:{ mode:'percent',value:'10' }, octroi:{ mode:'percent',value:'20',base:'0.030' } }
  };
  const cost = calculatePurchase(input);
  assert.equal(normalizeCosts(input).exchangeRate,'1');
  assert.equal(cost.defaultBase.formatEuro(4),'0,0170 €');
  assert.equal(cost.taxes.customs.amount.formatEuro(4),'0,0017 €');
  assert.equal(cost.taxes.octroi.amount.formatEuro(4),'0,0060 €');
  assert.equal(cost.total.formatEuro(4),'0,0247 €');
  assert.equal(cost.unit.formatEuro(6),'0,008233 €');
  assert.equal(cost.unit.compare(calculatePurchase({ ...input, unitPrice:'0.00501' }).unit),-1);
  assert.throws(() => calculatePurchase({ ...example, unitPrice:2.1 }),/décimal/);
});
test('Une quantité nulle est refusée avec un message clair', () => {
  assert.throws(() => calculatePurchase({ ...example, quantity:'0' }),/quantité commandée doit dépasser zéro/);
});

const hq = {
  siret:'12345678900011', adresse:'4 RUE DU NORD 75002 PARIS', code_postal:'75002',
  commune:'75102', libelle_commune:'PARIS', etat_administratif:'A'
};
const local = {
  siret:'12345678900029', adresse:'6 RUE DES ALIZÉS 97122 BAIE-MAHAULT',
  code_postal:'97122', commune:'97103', libelle_commune:'BAIE-MAHAULT',
  nom_commercial:'Comptoir Caraïbe', etat_administratif:'F'
};
const company = {
  siren:'123456789', nom_complet:'CARAÏBES DÉMO', nom_raison_sociale:'CARAÏBES DÉMO SAS',
  activite_principale:'46.49Z', etat_administratif:'A', nombre_etablissements:2, siege:hq,
  matching_etablissements:[local]
};
const reply = results => new Response(JSON.stringify({ results }), { headers: { 'Content-Type':'application/json' } });

async function serverFixture(t, registryFetch) {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-contacts-'));
  const server = createServer({ directory, registryFetch });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(directory,{ recursive:true, force:true });
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/live/';
  return (path, method = 'GET', body) => fetch(base + path, {
    method, headers: { 'X-CapFacture':'1', ...(body ? { 'Content-Type':'application/json' } : {}) },
    body:body ? JSON.stringify(body) : undefined
  });
}

function lookup(q, extra = {}) {
  return 'companies?' + new URLSearchParams({ q, context:'client', type:'business', ...extra });
}

test('Le SIRET avec espaces remplit le bon établissement, même si ce n’est pas le siège', async t => {
  const calls = [];
  const request = await serverFixture(t, async (url, options) => {
    calls.push([new URL(url), options]);
    return reply([company]);
  });
  const result = await request(lookup('123 456 789 00029',{ guadeloupe:'1' }));
  assert.equal(result.status,200);
  const { results } = await result.json();
  assert.equal(results.length,1);
  assert.equal(results[0].headquarters,false);
  assert.equal(results[0].establishmentStatus,'F');
  const filled = companyAutofill(results[0],'client');
  assert.deepEqual(filled, {
    legalName:'CARAÏBES DÉMO SAS', tradeName:'Comptoir Caraïbe', siren:'123456789', siret:local.siret,
    ape:'46.49Z', street:'6 RUE DES ALIZÉS', zip:'97122', city:'BAIE-MAHAULT', country:'Guadeloupe'
  });
  const supplier = companyAutofill(results[0],'supplier');
  assert.equal(supplier.country,'GP');
  assert.match(supplier.address,/97122 BAIE-MAHAULT/);
  const [url, options] = calls[0];
  assert.equal(url.origin,'https://recherche-entreprises.api.gouv.fr');
  assert.deepEqual(Object.fromEntries(url.searchParams),{ q:local.siret, page:'1', per_page:'10', departement:'971' });
  assert.ok(options.signal instanceof AbortSignal);
  const create = await request('clients','POST',{ ...filled, type:'business', phone:'0590000000', email:'client@example.test' });
  assert.equal(create.status,201);
  assert.equal((await create.json()).siret,local.siret);
});

test('Recherche par nom et par SIREN, établissements distincts et filtre local appliqué', async t => {
  const queries = [];
  const request = await serverFixture(t, async endpoint => {
    const term = new URL(endpoint).searchParams.get('q');
    queries.push(term);
    return reply([term === company.siren ? { ...company, matching_etablissements:[] } : company]);
  });
  const named = await (await request(lookup('Caraïbes'))).json();
  assert.deepEqual(named.results.map(item => item.siret),[hq.siret,local.siret]);
  const fromSiren = await (await request(lookup(company.siren,{ guadeloupe:'1' }))).json();
  assert.deepEqual(fromSiren.results.map(item => item.siret),[local.siret]);
  const wrongTerritory = await (await request(lookup(hq.siret,{ guadeloupe:'1' }))).json();
  assert.deepEqual(wrongTerritory.results,[]);
  assert.deepEqual(queries,['Caraïbes',company.siren,company.nom_raison_sociale,hq.siret]);
});

test('API en panne : création manuelle possible et aucune recherche pour les particuliers', async t => {
  let calls = 0;
  const request = await serverFixture(t, async () => { calls++; throw new Error('panne simulée'); });
  const privateQuery = await request(lookup('Test privé',{ type:'person' }));
  assert.equal(privateQuery.status,400);
  const abroad = await request(lookup('Test fournisseur',{ context:'supplier',country:'CN' }));
  assert.equal(abroad.status,400);
  assert.equal(calls,0);
  const error = await request(lookup('Entreprise de test'));
  assert.equal(error.status,503);
  assert.match((await error.json()).error,/manuellement/);
  const saved = await request('clients','POST',{
    type:'business', legalName:'Atelier Manuel', siret:'555 555 555 00025', street:'Rue Centrale',
    zip:'97110', city:'Pointe-à-Pitre', email:'manuel@example.test'
  });
  assert.equal(saved.status,201);
  assert.equal((await saved.json()).siren,'555555555');
  assert.equal(calls,1);
});

test('Le délai de reprise HTTP 429 est respecté et les champs masqués restent modifiables', async t => {
  let calls = 0;
  const request = await serverFixture(t, async () => {
    calls++;
    return calls === 1 ? reply([{
      ...company, siege:null, matching_etablissements:[{
        siret:local.siret, adresse:'[PROTÉGÉ] 97122 BAIE-MAHAULT', code_postal:'97122', libelle_commune:'BAIE-MAHAULT'
      }]
    }]) : new Response('', { status:429, headers:{ 'Retry-After':'60' } });
  });
  const { results } = await (await request(lookup(local.siret))).json();
  assert.equal(results[0].masked,true);
  assert.equal(companyAutofill(results[0],'client').street,'');
  for (let n = 0; n < 2; n++) assert.equal((await request(lookup('Réessai'))).status,429);
  assert.equal(calls,2);
});

test('Création et modification des références, avertissement doublon et archivage des contacts liés', async t => {
  const request = await serverFixture(t, async () => { throw new Error('Aucun appel attendu.'); });
  const post = async (path, data) => {
    const response = await request(path, 'POST', data);
    assert.equal(response.status,201);
    return response.json();
  };
  const supplier = await post('suppliers',{ name:'Alibaba démo', country:'CN', currency:'USD' });
  assert.equal((await request('suppliers','POST',{ name:'Autre', country:'CN', currency:'USD', siret:local.siret })).status,400);
  const product = await post('catalog',{ name:'Maillot', unit:'u', type:'goods', price:3000, cost:0, rate:0 });
  const ref = await post('purchaseRefs',{
    ...example, supplierId:supplier.id, productId:product.id, name:'Maillot test', reference:'MAIL-10',
    delay:'18', priceDate:'2027-01-01', transport:'express', incoterm:'DAP'
  });
  assert.equal(ref.delay,18);
  const update = await request('purchaseRefs/' + ref.id,'PUT',{ ...ref, quantity:'200', delay:'20' });
  assert.equal(update.status,200);
  assert.equal((await update.json()).quantity,'200');
  const activeRefs = await (await request('state')).json();
  assert.equal(activeRefs.catalog[0].cost,0);
  assert.equal(activeRefs.purchaseRefs[0].productId,product.id);
  const archived = await request('suppliers/' + supplier.id,'DELETE');
  assert.deepEqual(await archived.json(),{ archived:true });
  assert.equal((await (await request('state')).json()).suppliers[0].archived,true);
  const client = await post('clients',{ type:'person', firstName:'Anne', lastName:'Robert', email:'anne@example.test' });
  const duplicate = await request('clients','POST',{ type:'business', legalName:'Doublon', email:'ANNE@example.test' });
  assert.equal(duplicate.status,409);
  await post('clients',{ type:'business', legalName:'Doublon autorisé', email:'ANNE@example.test', allowDuplicate:true });
  await post('projects',{ name:'Projet associé', clientId:client.id, state:'planned', progress:0, budget:0 });
  assert.deepEqual(await (await request('clients/' + client.id,'DELETE')).json(),{ archived:true });
  const unused = await post('clients',{ type:'business', legalName:'Sans liaison' });
  assert.deepEqual(await (await request('clients/' + unused.id,'DELETE')).json(),{ archived:false });
  const after = await (await request('state')).json();
  assert.ok(after.clients.find(item => item.id === client.id).archived);
  assert.ok(!after.clients.find(item => item.id === unused.id));
});

test('Les migrations conservent les clients historiques, le catalogue, les pièces et leurs liens', t => {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-migration-'));
  t.after(() => rmSync(directory,{ recursive:true, force:true }));
  const filename = join(directory,'live.sqlite');
  const legacy = new Store(filename,'live');
  const historical = {
    id:'legacy-client', name:'Marie Vieux Nom', archived:true, type:'person', email:'marie@example.test', contact:'Personne historique',
    phone:'0590000000', street:'Rue', zip:'97122', city:'Baie-Mahault', country:'France', notes:'Historique'
  };
  const corporate = { id:'legacy-admin', type:'public', name:'Client historique public', archived:false };
  const catalog = { id:'legacy-product', name:'Article existant', cost:27312, price:50000, archived:false };
  const document = { clientId:historical.id, buyer:historical, lines:[{ catalogId:catalog.id }] };
  legacy.transaction(() => {
    legacy.save('clients', historical);
    legacy.save('clients', corporate);
    legacy.save('catalog', catalog);
    legacy.draft('legacy-invoice','invoice',document);
    legacy.issue('legacy-invoice','invoice','2026-12-31',document);
    legacy.db.exec('PRAGMA user_version=0');
  });
  const before = legacy.db.prepare('SELECT * FROM documents').all();
  legacy.db.close();
  const upgraded = new Store(filename,'live');
  try {
    assert.equal(upgraded.db.prepare('PRAGMA user_version').get().user_version,2);
    const migrated = upgraded.record('clients',historical.id);
    for (const key of Object.keys(historical)) assert.equal(migrated[key],historical[key]);
    assert.equal(migrated.lastName,historical.name);
    assert.equal(upgraded.record('clients',corporate.id).legalName,corporate.name);
    const migratedProduct = upgraded.record('catalog',catalog.id);
    for (const key of Object.keys(catalog)) assert.equal(migratedProduct[key],catalog[key]);
    assert.ok(migratedProduct.internalRef);
    assert.deepEqual(upgraded.db.prepare('SELECT * FROM documents').all(),before);
  } finally { upgraded.db.close(); }
  const reopened = new Store(filename,'live');
  try { assert.equal(reopened.record('clients',historical.id).lastName,historical.name); }
  finally { reopened.db.close(); }
});
