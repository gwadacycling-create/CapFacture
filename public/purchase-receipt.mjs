// Règles communes au serveur et à l'interface pour suivre une commande fournisseur : pièces reçues et dépense.
import { sumQty, variantKey } from './stock.mjs';

const key = value => String(value || '').trim().toLocaleLowerCase('fr');
const amount = value => Number(String(value || '0').replace(',','.')) || 0;

export const activeReceipts = order => (order.receipts || []).filter(receipt => !receipt.cancelled);

const offerOf = (line,order,refs) => refs.find(ref => ref.supplierId === order.supplierId && line.reference && key(ref.reference) === key(line.reference)) ||
  refs.find(ref => ref.supplierId === order.supplierId && line.productId && ref.productId === line.productId);

// La fiche liée à la ligne. Une ligne écrite à la main la retrouve par la référence du fournisseur ou la désignation exacte.
export function orderProduct(line,order,{ catalog,purchaseRefs }) {
  if (line.productId) return catalog.find(item => item.id === line.productId);
  const linked = offerOf(line,order,purchaseRefs)?.productId;
  return linked && catalog.find(item => item.id === linked) ||
    (key(line.name) ? catalog.find(item => item.type === 'goods' && !item.archived && key(item.name) === key(line.name)) : undefined);
}

const receivedItems = (order,line) => activeReceipts(order).flatMap(receipt => receipt.items.filter(item => item.key === line.key));
export const receivedQty = (order,line) => sumQty(receivedItems(order,line));

// Ce qui reste à recevoir sur une ligne, avec le détail des tailles quand il a été commandé.
export function remainingLine(order,line) {
  const received = receivedItems(order,line).flatMap(item => item.split || []);
  const split = (line.split || []).map(item => ({ ...item,qty:item.qty - sumQty(received.filter(entry => variantKey(entry) === variantKey(item))) }))
    .filter(item => item.qty > 0);
  return { qty:Math.max(0,line.qty - receivedQty(order,line)),split };
}

export function orderStatus(order) {
  if (!order.number) return { id:'draft',label:'Brouillon' };
  if (!activeReceipts(order).length) return { id:'planned',label:'En attente' };
  return order.lines.every(line => remainingLine(order,line).qty === 0) ? { id:'paid',label:'Reçue' } : { id:'partial',label:'Reçue en partie' };
}

export const orderExpense = (order,expenses) => expenses.find(expense => expense.orderId === order.id);

// Montant proposé pour la dépense, en centimes d'euro. Le taux et les frais de paiement viennent des offres du fournisseur.
export function suggestedExpense(order,refs) {
  const offers = [...new Set(order.lines.map(line => offerOf(line,order,refs)).filter(ref => ref?.currency === order.currency))];
  const rate = order.currency === 'EUR' ? 1 : amount(offers.find(ref => amount(ref.exchangeRate) > 0)?.exchangeRate);
  const percent = offers.find(ref => ref.orderFeeMode === 'percent' && amount(ref.orderFee) > 0);
  const fee = offers.filter(ref => ref.orderFeeMode !== 'percent').reduce((total,ref) => total + amount(ref.orderFee) * 100,0) +
    (percent ? order.totals.gross * amount(percent.orderFee) / 100 : 0);
  const { gross,tax } = order.totals;
  return { rate,fee:Math.round(fee * rate),ht:rate ? Math.round((gross - tax + fee) * rate) : null,tax:Math.round(tax * rate) };
}
