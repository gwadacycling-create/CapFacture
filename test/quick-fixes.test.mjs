import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createServer, csv } from '../server.js';
import dailyBackup from '../lib/daily-backup.js';
import storeModule from '../lib/store.js';
import domain from '../lib/domain.js';
import template from '../lib/document-template.js';

const { Store } = storeModule;
const { Ledger } = domain;

function temporary(name) { return mkdtempSync(join(tmpdir(), 'capfacture-' + name + '-')); }

test('La copie automatique se fait une fois par jour, suit les changements et garde les derniers jours', async () => {
  const directory = temporary('copies');
  const copies = join(directory, 'Quotidiennes');
  const store = new Store(join(directory, 'live.sqlite'), 'live');
  const list = () => readdirSync(copies).sort();
  const actions = name => {
    const copy = new DatabaseSync(join(copies, name), { readOnly:true });
    try { return copy.prepare('SELECT action FROM audit ORDER BY id').all().map(row => row.action); }
    finally { copy.close(); }
  };
  try {
    const daily = dailyBackup.createDailyBackup(copies, { keep:3 });
    assert.equal(daily.status().lastAt, null);
    store.log('Premier','essai','');
    assert.equal(await daily.run(store, '2027-01-01'), true);
    assert.equal(await daily.run(store, '2027-01-01'), false, 'rien n’a changé');
    store.log('Deuxième','essai','');
    assert.equal(await daily.run(store, '2027-01-01'), true);
    assert.deepEqual(list(), ['CapFacture-2027-01-01.sqlite']);
    assert.ok(actions('CapFacture-2027-01-01.sqlite').includes('Deuxième'));
    writeFileSync(join(copies, 'a-garder.sqlite'), 'fichier de la personne');
    for (const day of ['02','03','04']) await daily.run(store, '2027-01-' + day);
    assert.deepEqual(list(), ['CapFacture-2027-01-02.sqlite','CapFacture-2027-01-03.sqlite','CapFacture-2027-01-04.sqlite','a-garder.sqlite']);
    assert.equal(daily.status().failed, false);
    assert.ok(Date.parse(daily.status().lastAt));
  } finally {
    store.db.close();
    rmSync(directory, { recursive:true, force:true });
  }
});

test('Une copie impossible est signalée sans bloquer le logiciel', async () => {
  const directory = temporary('copie-impossible');
  const store = new Store(join(directory, 'live.sqlite'), 'live');
  const blocked = join(directory, 'bloque');
  writeFileSync(blocked, '');
  const original = console.error;
  console.error = () => {};
  try {
    const daily = dailyBackup.createDailyBackup(blocked);
    assert.equal(await daily.run(store, '2027-01-01'), false);
    assert.equal(daily.status().failed, true);
  } finally {
    console.error = original;
    store.db.close();
    rmSync(directory, { recursive:true, force:true });
  }
});

test('Le serveur fait la copie de l’espace réel au démarrage et l’indique à l’écran', async () => {
  const directory = temporary('copie-serveur');
  const backupDirectory = join(directory, 'copies');
  mkdirSync(join(directory, 'donnees'));
  const server = createServer({ directory:join(directory, 'donnees'), backupDirectory });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/api/live/state';
    let state;
    for (let attempt = 0; attempt < 50; attempt++) {
      state = await (await fetch(url)).json();
      if (state.backups.lastAt) break;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.ok(state.backups.lastAt);
    assert.equal(state.backups.failed, false);
    assert.deepEqual(readdirSync(backupDirectory), ['CapFacture-' + state.today + '.sqlite']);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive:true, force:true });
  }
});

test('Un devis accepté donne une facture simple, puis un solde seulement après un acompte', () => {
  const directory = temporary('facture-simple');
  const store = new Store(join(directory, 'live.sqlite'), 'live');
  const ledger = new Ledger(store);
  try {
    const today = ledger.today();
    ledger.updateSettings({ ...ledger.settings(), name:'EI MARTIN CAMILLE', street:'12 chemin des Alizés', zip:'97129', city:'LAMENTIN',
      country:'Guadeloupe', siret:'12345678900011', vatRegime:'franchise', paymentTerms:'Virement' });
    const client = ledger.saveRecord('clients', null, { type:'person', name:'Alex Exemple', street:'4 rue du Stade', zip:'97110', city:'POINTE-À-PITRE', country:'Guadeloupe' });
    const accepted = title => {
      const quote = ledger.draft(null, { kind:'quote', clientId:client.id, title, due:domain.addDays(today, 30), regime:'franchise', operation:'goods',
        lines:[{ name:'Maillot', unit:'u', qty:2000, price:5000, discount:0, rate:0, cost:2000 }] });
      ledger.issue(quote.id);
      ledger.decide(quote.id, { state:'accepted', date:today, reference:'Accord' });
      return quote.id;
    };
    const invoice = (sourceId, kind, percentage = 10000) => ledger.issue(ledger.draft(null,
      { kind, sourceId, title:'Maillots', due:today, serviceDate:today, percentage }).id);
    const whole = invoice(accepted('Maillots'), 'final');
    const source = accepted('Autres maillots');
    invoice(source, 'deposit', 3000);
    const rest = invoice(source, 'final');
    assert.equal(domain.documentName(whole), 'Facture');
    assert.equal(domain.documentName(rest), 'Facture de solde');
    const text = doc => template.renderDocument(ledger.document(doc.id));
    assert.doesNotMatch(text(whole), /Déjà facturé/);
    assert.match(text(rest), /Déjà facturé/);
    const sales = csv(ledger, 'sales', new URLSearchParams()).toString();
    assert.match(sales, /"Facture";/);
    assert.match(sales, /"Facture de solde";/);
  } finally {
    store.db.close();
    rmSync(directory, { recursive:true, force:true });
  }
});
