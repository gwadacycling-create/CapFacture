'use strict';

const { addDays } = require('./domain');

function seed(ledger) {
  const store = ledger.store;
  if (store.record('settings', 'company')) return;
  const today = ledger.today();
  const clock = ledger.today;
  const day = offset => addDays(today, offset);
  const city = { zip: '97122', city: 'Baie-Mahault', country: 'France' };
  const make = (kind, data) => ledger.saveRecord(kind, null, data);
  store.transaction(() => {
    ledger.updateSettings({ ...ledger.settings(), ...city, name: 'Atelier Méridien Démo',
      street: '18 rue des Alizés', siren: '000000000', vatRegime: 'vat', form: 'ei',
      vatId: 'FR00000000000', email: 'atelier@example.test', phone: '0590 00 00 00'
    });
    const clients = [
      ['Résidence Les Alizés', 'Amélie Laurent', '12 rue des Amandiers'],
      ['Habitat Caraïbe', 'Marc Delcourt', '8 rue de la Savane'],
      ['Atelier Montbrun', 'Émilie Robert', '31 rue des Flamboyants'],
      ['Villa Horizon', 'Jules Rivière', '7 chemin des Pins'],
      ['Maison Belvédère', 'Lucie Pons', '4 allée des Tamarins']
    ].map(([name, contact, street], index) => make('clients', { ...city, name, contact, street,
      email: 'client' + (index + 1) + '@example.test', type: index < 3 ? 'business' : 'person' }));
    const projects = [
      ['Réaménagement des Alizés', 0, 'active', 65, 1500000],
      ['Rénovation du local commercial', 1, 'active', 42, 950000],
      ['Terrasse et clôture', 3, 'planned', 10, 620000]
    ].map(([name, index, state, progress, budget]) => make('projects', {
      name, clientId: clients[index].id, state, start: day(-35), end: day(25), progress, budget
    }));
    const catalog = [
      ['Main-d’œuvre qualifiée', 'MO-01', 'h', 'services', 6500, 3300],
      ['Fourniture et pose de carrelage', 'CAR-25', 'm²', 'services', 7800, 4500],
      ['Peinture intérieure finition mate', 'PEI-03', 'm²', 'services', 3400, 1700],
      ['Kit de fixation extérieur', 'FIX-02', 'u', 'goods', 2400, 1300],
      ['Déplacement et installation', 'DEP-01', 'forfait', 'services', 9500, 4000]
    ].map(([name, sku, unit, type, price, cost]) => make('catalog', { name, sku, unit, type, price, cost, rate: 850 }));
    const suppliers = [
      make('suppliers', { name: 'Fournisseur Asie Démo', country: 'CN', currency: 'USD' }),
      make('suppliers', { name: 'Négoce Antilles Démo', country: 'GP', currency: 'EUR' })
    ];
    make('purchaseRefs', {
      supplierId: suppliers[0].id, productId: catalog[3].id, reference: 'FIX-IMPORT-DÉMO', name: 'Kit de fixation extérieur',
      quantity: '100', quoteQuantity: '100', unitPrice: '2', currency: 'USD', exchangeRate: '0.90',
      shipping: '60', transport: 'express', delay: '12', priceDate: day(-5),
      taxes: { customs: { value: '10' }, octroi: { value: '15' } }, fees: { other: '5' }
    });
    const localOffer = make('purchaseRefs', {
      supplierId: suppliers[1].id, productId: catalog[3].id, reference: 'FIX-LOCAL-DÉMO', name: 'Kit de fixation extérieur',
      quantity: '100', unitPrice: '3.2', currency: 'EUR', shipping: '12', transport: 'local', delay: '2', priceDate: day(-4)
    });
    const product = ledger.saveRecord('catalog',catalog[3].id,{
      ...catalog[3],category:'Quincaillerie',origin:'GP',dispatch:'GP',defaultPurchaseId:localOffer.id
    });
    ledger.saveProductCalculation(product.id,{ day:today,regime:'recover',markets:{
      GP:{ departure:'GP',quantity:'100',unitPrice:'3.2',currency:'EUR',local:'12',
        sales:{b2c:{price:'11.9',packing:'0.3'},b2b:{price:'8.9',packing:'0.2'}} },
      FR:{ departure:'FR',quantity:'100',unitPrice:'3.5',currency:'EUR',local:'18',
        sales:{b2c:{price:'14.9',packing:'0.3'},b2b:{price:'9.9',packing:'0.2'}} }
    } });
    [
      ['Matériaux de finition', 'Négoce Démo', 'materials', 215000, 18275, 0],
      ['Location d’échafaudage', 'Location Démo', 'other', 55000, 4675, 1],
      ['Transport des menuiseries', 'Transport Démo', 'transport', 39000, 3315, 0]
    ].forEach(([name, vendor, category, ht, tax, project]) => make('expenses', {
      name, vendor, category, ht, tax, projectId: projects[project].id, date: day(-8), paid: project ? '' : day(-6)
    }));
    [
      ['Pose des finitions', 0, 2, '08:30', 'active'],
      ['Visite de réception', 1, 5, '09:00', 'planned'],
      ['Relevé de mesures', 2, 8, '14:00', 'planned']
    ].forEach(([name, project, offset, time, state]) => make('tasks', {
      name, projectId: projects[project].id, date: day(offset), time, state
    }));
    const doc = ({ kind, title, offset, client, amount, project = null, due = 30, sourceId = '', percentage = 10000, issue = true }) => {
      ledger.today = () => day(offset);
      const draft = ledger.draft(null, {
        kind, sourceId, title, percentage, clientId: clients[client].id, projectId: project === null ? '' : projects[project].id,
        regime: 'standard', operation: 'services', due: day(offset + due), serviceDate: day(offset),
        lines: [{ name: title, unit: 'forfait', qty: 1000, price: amount, discount: 0, cost: Math.round(amount * .52), rate: 850 }]
      });
      return issue ? ledger.issue(draft.id) : draft;
    };
    const receive = (invoice, offset, full = true) => {
      ledger.today = () => day(offset);
      ledger.payment(invoice.id, { date: day(offset), direction: 'receipt',
        amount: full ? invoice.totals.gross : Math.round(invoice.totals.gross / 3), method: 'Virement' });
    };
    try {
      const first = doc({ kind: 'invoice', title: 'Rénovation des parties communes', offset: -151, client: 0, amount: 390000, project: 0 });
      receive(first, -142);
      const second = doc({ kind: 'invoice', title: 'Aménagement du hall', offset: -125, client: 1, amount: 610000, project: 1 });
      receive(second, -118);
      const third = doc({ kind: 'invoice', title: 'Mise en peinture des bureaux', offset: -93, client: 2, amount: 470000 });
      receive(third, -87);
      const fourth = doc({ kind: 'invoice', title: 'Travaux de remise en état', offset: -63, client: 0, amount: 790000, project: 0 });
      receive(fourth, -58);
      doc({ kind: 'invoice', title: 'Réfection du portail', offset: -39, client: 3, amount: 182000, project: 2, due: 20 });
      const fifth = doc({ kind: 'invoice', title: 'Réfection des sols', offset: -32, client: 1, amount: 640000, project: 1 });
      receive(fifth, -29);
      const quote = doc({ kind: 'quote', title: 'Aménagement des espaces extérieurs', offset: -21, client: 0, amount: 1250000, project: 0, due: 45 });
      ledger.decide(quote.id, { state: 'accepted', date: day(-21), reference: 'Bon pour accord · démonstration' });
      const deposit = doc({ kind: 'deposit', title: 'Acompte sur aménagement extérieur', offset: -17, client: 0, sourceId: quote.id, percentage: 3000 });
      receive(deposit, -15);
      doc({ kind: 'invoice', title: 'Pose de menuiseries', offset: -11, client: 4, amount: 284000, due: 20 });
      const recent = doc({ kind: 'invoice', title: 'Installation des équipements', offset: -7, client: 2, amount: 220000 });
      receive(recent, -3, false);
      doc({ kind: 'quote', title: 'Terrasse et clôture', offset: -4, client: 3, amount: 620000, project: 2 });
      doc({ kind: 'quote', title: 'Réaménagement intérieur', offset: -2, client: 1, amount: 945000, project: 1, issue: false });
    } finally {
      ledger.today = clock;
    }
  });
}

module.exports = { seed };
