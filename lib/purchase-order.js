'use strict';

const { randomUUID } = require('./store');
const { ensure, text, integer, date, choice } = require('./domain');
const { countryName } = require('../public/country.mjs');
const { currencies, deliveryModes, incoterms } = require('../public/purchase-cost.mjs');
const { lineTotals, totals } = require('./money');

function orderById(ledger, id) {
  return ledger.requiredRecord('purchaseOrders', id, 'Bon de commande');
}

function draftOrder(ledger, id, input) {
  const previous = id ? orderById(ledger, id) : null;
  ensure(!previous?.number, 'Ce bon de commande est émis et verrouillé.', 409);
  const supplier = ledger.requiredRecord('suppliers', previous?.supplierId || input.supplierId, 'Fournisseur');
  ensure(!supplier.archived || previous, 'Le fournisseur est archivé.');
  ensure(Array.isArray(input.lines) && input.lines.length > 0 && input.lines.length <= 100, 'Ajoute entre 1 et 100 lignes.');
  const currency = choice(input.currency, currencies.map(([code]) => code), 'Devise');
  const freight = integer(input.freight ?? 0, 'Transport', 0, 999999999);
  const vat = input.vat === true;
  const lines = input.lines.map((line, index) => {
    ensure(line && typeof line === 'object', 'Ligne invalide.');
    return lineTotals({
      key: String(index + 1), name: text(line.name, 'Désignation', 180, true),
      description: text(line.description, 'Détail', 900), reference: text(line.reference, 'Référence fournisseur', 100),
      qty: integer(line.qty, 'Quantité', 1, 99999999), price: integer(line.price, 'Prix unitaire', 0, 999999999),
      unit: '', rate: vat ? integer(line.rate ?? 0, 'Taux de TVA', 0, 10000) : 0, cost: 0, discount: 0
    });
  });
  const result = totals(lines);
  result.gross += freight;
  ensure(result.gross <= 99999999999, 'Le montant total dépasse la limite de cette version.');
  return ledger.store.save('purchaseOrders', {
    id: previous?.id || randomUUID(), kind: 'purchase', state: 'draft', supplierId: supplier.id,
    buyer: {
      name: supplier.name, attention: supplier.contact, street: supplier.address,
      country: countryName(supplier.country), siret: supplier.siret, email: supplier.email, phone: supplier.phone
    },
    seller: ledger.settings(), title: text(input.title, 'Objet', 180, true),
    due: date(input.due, 'Date de livraison', true), delivery: text(input.delivery, 'Adresse de livraison', 350),
    notes: text(input.notes, 'Notes', 1500), paymentTerms: text(input.paymentTerms, 'Conditions de paiement', 300),
    requiredDocuments: text(input.requiredDocuments, 'Documents demandés', 450),
    incoterm: choice(input.incoterm || '', ['', ...incoterms], 'Incoterm'),
    shippingMode: Object.fromEntries(deliveryModes)[choice(input.shippingMode || '', ['', ...deliveryModes.map(([code]) => code)], 'Transport')] || '',
    transport: input.shippingMode || '', currency, freight, vat, regime: vat ? 'standard' : '', lines, totals: result,
    created: previous?.created || ledger.today()
  });
}

function issueOrder(ledger, id) {
  const draft = orderById(ledger, id);
  if (draft.number) return draft;
  const seller = ledger.settings();
  ensure(seller.name && seller.street && seller.zip && seller.city, 'Complète l’identité et l’adresse de l’entreprise dans Paramètres.');
  const issued = ledger.today();
  ensure(!draft.due || draft.due >= issued, 'La livraison est antérieure à la date du bon de commande.');
  const year = issued.slice(0, 4);
  const number = 'BC-' + year + '-' + String(ledger.store.nextCounter('BC-' + year)).padStart(4, '0');
  const order = ledger.store.save('purchaseOrders', { ...draft, state: 'issued', number, issued, seller });
  ledger.store.log('Émission · bon de commande', id, number);
  return order;
}

function discardOrder(ledger, id) {
  const draft = orderById(ledger, id);
  ensure(!draft.number, 'Ce bon de commande est émis et verrouillé.', 409);
  ledger.store.remove('purchaseOrders', id);
  ledger.store.log('Brouillon supprimé', id, 'Bon de commande · ' + draft.title);
}

module.exports = { orderById, draftOrder, issueOrder, discardOrder };
