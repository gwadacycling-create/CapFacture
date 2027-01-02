import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.js';

test('Les écrans principaux affichent des données cohérentes avec le serveur', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-views-'));
  const server = createServer({ directory });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const actualFetch = globalThis.fetch;
  const requests = new Map();
  for (const route of ['demo','live']) {
    requests.set(route, await (await actualFetch(url + '/api/' + route + '/state')).json());
  }
  const main = { innerHTML: '', focus() {} };
  const nodes = {
    '#main': main, '#dialog': {}, '#sidebar': {}, '#top': {},
    '#shell': { classList: { toggle() {} } },
    '#settings-form': { addEventListener() {} }
  };
  const events = {};
  globalThis.document = { querySelector: id => nodes[id], addEventListener() {} };
  globalThis.window = { addEventListener: (name, fn) => { events[name] = fn; }, scrollTo() {} };
  globalThis.location = new URL(url + '/');
  globalThis.fetch = (path, options) => actualFetch(url + path, options);
  try {
    await import('../public/app.js?demo');
    assert.match(main.innerHTML, /Meilleurs clients/);
    assert.match(main.innerHTML, /Résidence Les Alizés/);
    assert.match(main.innerHTML, /Évolution de l’activité/);
    const visit = hash => {
      globalThis.location.hash = hash;
      events.hashchange();
      return main.innerHTML;
    };
    for (const route of ['quotes','invoices','clients','suppliers','catalog','projects','expenses','tasks','reports','settings']) {
      assert.match(visit(route), /<h1>[^<]+<\/h1>/);
      assert.doesNotMatch(main.innerHTML, /\bNaN\b|\bundefined\b/);
    }
    const demo = requests.get('demo');
    const invoice = demo.docs.find(doc => doc.balance > 0);
    const quote = demo.docs.find(doc => doc.kind === 'quote' && doc.state === 'accepted');
    assert.match(visit('invoices/' + invoice.id), /Enregistrer un règlement/);
    assert.match(visit('quotes/' + quote.id), /Facturer le solde|Transformer en facture/);
    assert.match(visit('clients/' + invoice.clientId), /Coordonnées/);
    const ref = demo.purchaseRefs[0];
    assert.match(visit('quotes'), /data-action="discard"/);
    assert.match(main.innerHTML, /data-action="archive-quote"/);
    assert.match(visit('catalog'), /data-action="delete-record" data-kind="catalog"/);
    assert.match(visit('clients'), /Particulier/);
    assert.match(main.innerHTML, /Professionnel/);
    assert.match(visit('suppliers'), /Rechercher un nom ou une référence/);
    assert.match(visit('suppliers/' + ref.supplierId), /Nouvelle référence/);
    assert.match(visit('suppliers/compare/' + ref.productId), /FIX-IMPORT-DÉMO.*?FIX-LOCAL-DÉMO/s);
    assert.match(main.innerHTML, /2,70/);
    assert.match(visit('catalog/' + ref.productId), /Combien tu l’achètes \?/);
    assert.match(main.innerHTML, /Que paies-tu en plus jusqu’en Guadeloupe \?/);
    assert.match(main.innerHTML, /GP-orderShipping.*GP-orderFee.*GP-orderFeeMode/s);
    assert.match(main.innerHTML, /Combien tu le vends \?/);
    assert.match(main.innerHTML, /Prix dans tes devis et factures/);
    assert.match(main.innerHTML, /Dernier calcul enregistré/);
    assert.match(main.innerHTML, /France hexagonale/);
    assert.match(visit('settings/taxes'), /Barèmes par code douanier/);
    visit('settings');
    for (const label of ['Barre de gauche','Barre du haut','Fond de la page','Bandeau de l’accueil','Boutons et menu actif']) {
      assert.ok(main.innerHTML.includes('<strong>' + label + '</strong>'), label);
    }
    assert.match(nodes['#top'].innerHTML, /data-action="colors"/);
    globalThis.location = new URL(url + '/?mode=live');
    await import('../public/app.js?live');
    assert.match(main.innerHTML, /Complète le profil/);
    assert.match(main.innerHTML, /Aucun client facturé/);
    assert.equal(requests.get('live').docs.length, 0);
  } finally {
    globalThis.fetch = actualFetch;
    delete globalThis.location;
    delete globalThis.document;
    delete globalThis.window;
    await new Promise(resolve => server.close(resolve));
    rmSync(directory, { recursive:true, force:true });
  }
});
