'use strict';

const { randomUUID } = require('node:crypto');
const { leavesStock, remainingQuantities, soldQuantities, tracksStock } = require('../public/stock.mjs');

// Appelé dans la même transaction que l'émission : la facture et le stock changent ensemble, ou pas du tout.
function moveDocumentStock(store, doc, source, credited) {
  const add = (item, reason, qty, originId) => store.appendStockMove({ id: randomUUID(), productId: item.productId,
    size: item.size, color: item.color, qty, reason, day: doc.issued, documentId: doc.id, originId, note: '' });
  if (doc.kind === 'credit') {
    // Un avoir partiel peut être une simple remise. Seule l'annulation complète remet les articles en stock.
    if (credited < source.totals.gross) return;
    for (const move of store.stockMovesFor('document_id', source.id))
      if (move.reason === 'sale') add(move, 'return', -move.qty, move.originId);
    return;
  }
  if (!leavesStock(doc)) return;
  const origin = source?.id || doc.id;
  const sold = soldQuantities(doc, source).filter(item => tracksStock(store.record('catalog', item.productId)));
  for (const item of remainingQuantities(sold, store.stockMovesFor('origin_id', origin))) add(item, 'sale', -item.qty, origin);
}

module.exports = { moveDocumentStock };
