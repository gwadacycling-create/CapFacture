// Règle commune au serveur et à l'interface. Une fiche liée à une vente ou à d'autres fiches est archivée,
// les autres sont supprimées définitivement.
const counted = (count, one, many) => count ? count + ' ' + (count > 1 ? many : one) : '';
const listed = parts => parts.filter(Boolean).join(', ').replace(/, ([^,]*)$/,' et $1');
const key = value => String(value || '').trim().toLocaleLowerCase('fr');
const sale = doc => !!doc.number && (doc.kind === 'quote' ? doc.state === 'accepted' : doc.kind !== 'credit');

export const removableKinds = ['clients','suppliers','catalog','purchaseRefs','projects','expenses','tasks'];

// Les lignes d'un document gardent une copie du produit. La vente se retrouve donc par la désignation.
export const saleOf = (product, docs) =>
  docs.find(doc => sale(doc) && doc.lines.some(line => line.productId === product.id || key(line.name) === key(product.name)));

export const quoteCanBeArchived = doc => doc.kind === 'quote' && !!doc.number && doc.state !== 'accepted';

const linkedTo = (subject, parts, docs) => {
  const list = listed(parts);
  return !list ? { archive:false, reason:'' } : { archive:true, reason:subject + ' est lié à ' + list + '.' +
    (docs.some(doc => doc.number) ? '' : ' Pour le supprimer vraiment, supprime d’abord ce qui lui est lié.') };
};

export function removalPlan(kind, item, data) {
  if (kind === 'clients') {
    const docs = data.docs.filter(doc => doc.clientId === item.id);
    return linkedTo('Ce client',[counted(docs.length,'document','documents'),
      counted(data.projects.filter(project => project.clientId === item.id).length,'projet','projets')],docs);
  }
  if (kind === 'suppliers') {
    const orders = data.purchaseOrders.filter(order => order.supplierId === item.id);
    return linkedTo('Ce fournisseur',[counted(data.purchaseRefs.filter(ref => ref.supplierId === item.id).length,
      'référence d’achat','références d’achat'),counted(orders.length,'bon de commande','bons de commande')],orders);
  }
  if (kind === 'projects') {
    const docs = data.docs.filter(doc => doc.projectId === item.id);
    const own = list => list.filter(entry => entry.projectId === item.id).length;
    return linkedTo('Ce projet',[counted(docs.length,'document','documents'),
      counted(own(data.expenses),'dépense','dépenses'),counted(own(data.tasks),'intervention','interventions')],docs);
  }
  if (kind === 'expenses' && item.paid) return { archive:true, reason:'Cette dépense est payée. Elle reste dans ton historique.' };
  if (kind === 'catalog') {
    const sold = saleOf(item,data.docs);
    if (sold) return { archive:true, reason:'Ce produit est déjà vendu, dans le document ' + sold.number + '.' };
    const extra = listed([counted(data.purchaseRefs.filter(ref => ref.productId === item.id).length,'offre fournisseur','offres fournisseur'),
      counted(data.calculationHistory.filter(entry => entry.productId === item.id).length,'calcul de prix','calculs de prix'),
      (data.stock || []).some(row => row.productId === item.id) ? 'son stock' : '']);
    return { archive:false, reason:(extra ? 'Seront aussi supprimés : ' + extra + '. ' : '') + 'Tes devis et factures ne changent pas.' };
  }
  return { archive:false, reason:'' };
}
