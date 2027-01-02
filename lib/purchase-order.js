'use strict';

const { randomUUID } = require('./store');
const { ensure, text, integer, date, choice, lineSplit } = require('./domain');
const { countryName } = require('../public/country.mjs');
const { currencies, deliveryModes, incoterms } = require('../public/purchase-cost.mjs');
const { hasVariants, sumQty, tracksStock, variantKey, variantsOf } = require('../public/stock.mjs');
const { orderExpense, orderProduct } = require('../public/purchase-receipt.mjs');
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
    const productId = text(line.productId, 'Produit', 50);
    const split = lineSplit(line.split);
    return lineTotals({
      ...(productId && ledger.store.record('catalog', productId) ? { productId } : {}), ...(split.length ? { split } : {}),
      key: String(index + 1), name: text(line.name, 'Désignation', 180, true),
      description: text(line.description, 'Détail', 900), reference: text(line.reference, 'Référence fournisseur', 100),
      qty: integer(split.length ? sumQty(split) : line.qty, 'Quantité', 1, 99999999), price: integer(line.price, 'Prix unitaire', 0, 999999999),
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

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Ce qui est vraiment dans le colis. Le fournisseur peut envoyer plus, moins, ou en plusieurs fois.
function receivedItem(line, product, item) {
  const split = lineSplit(item.split);
  if (!split.length) {
    ensure(!hasVariants(product), 'Répartis les tailles reçues pour « ' + line.name + ' ».');
    return { key: line.key, qty: integer(item.qty, 'Quantité reçue', 1, 99999999) };
  }
  const known = new Set([...(product ? variantsOf(product) : []), ...(line.split || [])].map(variantKey));
  ensure(split.every(entry => known.has(variantKey(entry))), 'Une taille reçue n’existe ni dans la fiche ni dans la commande. Recharge la page.');
  return { key: line.key, qty: sumQty(split), split };
}

// Le stock, la commande et la dépense changent dans la même transaction.
function receiveOrder(ledger, id, input) {
  const order = orderById(ledger, id);
  ensure(order.number, 'Émets d’abord le bon de commande.');
  ensure(uuid.test(input.requestId || ''), 'Identifiant de réception invalide.');
  const receipts = order.receipts || [];
  if (receipts.some(receipt => receipt.id === input.requestId)) return order;
  const day = date(input.day, 'Date de réception');
  ensure(day <= ledger.today(), 'La réception ne peut pas être datée dans le futur.');
  const note = text(input.note, 'Note', 200);
  ensure(Array.isArray(input.items) && input.items.length <= order.lines.length, 'Réception invalide.');
  ensure(input.items.length || input.expense, 'Renseigne au moins une quantité reçue.');
  const data = { catalog: ledger.store.records('catalog'), purchaseRefs: ledger.store.records('purchaseRefs') };
  const lines = new Map(order.lines.map(line => [line.key, line]));
  const moves = [];
  const items = input.items.map(item => {
    const line = lines.get(item?.key);
    ensure(line, 'Ligne de commande introuvable.');
    lines.delete(item.key);
    const product = orderProduct(line, order, data);
    const received = receivedItem(line, product, item);
    if (tracksStock(product)) for (const entry of received.split || [{ size: '', color: '', qty: received.qty }])
      moves.push({ id: randomUUID(), productId: product.id, size: entry.size, color: entry.color, qty: entry.qty,
        reason: 'receipt', day, documentId: input.requestId, originId: order.id, note });
    return received;
  });
  for (const move of moves) ledger.store.appendStockMove(move);
  const saved = !items.length ? order : ledger.store.save('purchaseOrders', { ...order, receipts: [...receipts, { id: input.requestId, day, note, items }] });
  if (items.length) ledger.store.log('Réception · bon de commande', id, order.number + ' · ' + sumQty(items) / 1000);
  if (input.expense) {
    ensure(!orderExpense(order, ledger.store.records('expenses')), 'La dépense de cette commande est déjà enregistrée.', 409);
    const paid = date(input.expense.paid, 'Date de paiement', true);
    ledger.saveRecord('expenses', null, { name: (order.number + ' · ' + order.title).slice(0, 150), vendor: order.buyer.name, reference: order.number,
      category: 'materials', date: paid || day, paid, ht: input.expense.ht, tax: input.expense.tax ?? 0, notes: '', orderId: order.id });
  }
  return saved;
}

// Une erreur de réception s'annule par des mouvements inverses. L'historique garde les deux.
function cancelReceipt(ledger, id, receiptId) {
  const order = orderById(ledger, id);
  const receipt = (order.receipts || []).find(item => item.id === receiptId);
  ensure(receipt, 'Réception introuvable.', 404);
  if (receipt.cancelled) return order;
  const today = ledger.today();
  for (const move of ledger.store.stockMovesFor('document_id', receiptId))
    ledger.store.appendStockMove({ ...move, id: randomUUID(), qty: -move.qty, day: today, documentId: receiptId + ':annulation', note: '' });
  ledger.store.log('Réception annulée', id, order.number + ' · ' + sumQty(receipt.items) / 1000);
  return ledger.store.save('purchaseOrders', { ...order, receipts: order.receipts.map(item => item === receipt ? { ...item, cancelled: today } : item) });
}

module.exports = { orderById, draftOrder, issueOrder, discardOrder, receiveOrder, cancelReceipt };
