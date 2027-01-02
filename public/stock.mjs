// Règles communes au serveur et à l'interface pour les tailles, les couleurs et le stock.
// Les quantités sont en millièmes, comme dans les lignes des documents.
export const choiceLimits = { sizes:30, colors:20, length:25 };
export const tracksStock = product => product?.type === 'goods' && product.stockMode === 'stock';
export const sizesOf = product => product?.type === 'goods' ? product.sizes || [] : [];
export const colorsOf = product => product?.type === 'goods' ? product.colors || [] : [];
export const hasVariants = product => sizesOf(product).length + colorsOf(product).length > 0;
export const variantKey = ({ size, color }) => JSON.stringify([size || '',color || '']);
export const sumQty = items => items.reduce((total,item) => total + item.qty,0);
export const pieces = qty => String(qty / 1000).replace('.',',');

// « S, M, L » devient une liste sans doublon.
export function parseChoices(value) {
  const seen = new Set();
  return String(value || '').split(/[,;\n]/).map(item => item.trim().replace(/\s+/g,' ')).filter(item => {
    const key = item.toLocaleLowerCase('fr');
    if (!item || seen.has(key)) return false;
    return seen.add(key);
  });
}

export function variantsOf(product) {
  const sizes = sizesOf(product).length ? sizesOf(product) : [''];
  const colors = colorsOf(product).length ? colorsOf(product) : [''];
  return colors.flatMap(color => sizes.map(size => ({ size,color })));
}

export const variantLabel = (variant,product) => [variant.color,variant.size].filter(Boolean).join(' ') ||
  (hasVariants(product) ? 'Taille non précisée' : 'Quantité');

// Le stock d'un produit, avec les tailles retirées de la fiche s'il en reste.
export function stockRows(stock,product) {
  const own = (stock || []).filter(row => row.productId === product.id);
  const known = new Map(own.map(row => [variantKey(row),row.qty]));
  const rows = variantsOf(product).map(variant => ({ ...variant,qty:known.get(variantKey(variant)) || 0 }));
  const listed = new Set(rows.map(variantKey));
  return [...rows,...own.filter(row => row.qty && !listed.has(variantKey(row)))
    .map(({ size,color,qty }) => ({ size,color,qty,extra:true }))];
}

export const stockStarted = (stock,product) => (stock || []).some(row => row.productId === product.id);

export function lowVariants(stock,product) {
  if (!tracksStock(product) || product.archived || !stockStarted(stock,product)) return [];
  return stockRows(stock,product).filter(row => !row.extra && row.qty <= (product.lowStock ?? 2) * 1000);
}

// Texte imprimé sous la désignation : une ligne par couleur, ou une seule ligne de tailles.
export function splitLabels(split,[sizes,colors] = ['Tailles','Couleurs']) {
  if (!split?.length) return [];
  const sized = split.some(item => item.size);
  if (!sized) return [colors + ' : ' + split.map(item => item.color + ' × ' + pieces(item.qty)).join(', ')];
  return [...new Set(split.map(item => item.color || ''))].map(color => (color || sizes) + ' : ' +
    split.filter(item => (item.color || '') === color).map(item => (item.size || 'sans taille') + ' × ' + pieces(item.qty)).join(', '));
}

// Le stock sort quand la vente est facturée en entier : un acompte seul ne livre rien.
export const leavesStock = doc => doc.kind === 'invoice' ||
  (['deposit','progress','final'].includes(doc.kind) && doc.contractGross - doc.previousGross - doc.totals.gross <= 0);

// Quantités vendues par produit, taille et couleur. Une facture issue d'un devis reprend les quantités du devis.
export function soldQuantities(doc,source) {
  const lines = doc.kind === 'invoice' ? doc.lines :
    (source?.lines || []).map(line => ({ ...line,split:doc.splits?.[line.key] || line.split }));
  const sold = new Map();
  for (const line of lines) {
    if (!line.productId) continue;
    for (const item of line.split?.length ? line.split : [{ size:'',color:'',qty:line.qty }]) {
      const key = line.productId + variantKey(item);
      const entry = sold.get(key) || { productId:line.productId,size:item.size || '',color:item.color || '',qty:0 };
      entry.qty += item.qty;
      sold.set(key,entry);
    }
  }
  return [...sold.values()];
}

// Ce qui doit encore sortir, après les sorties et retours déjà enregistrés pour la même vente.
export function remainingQuantities(sold,moves) {
  return sold.map(item => ({ ...item,qty:item.qty + sumQty(moves.filter(move =>
    move.productId === item.productId && variantKey(move) === variantKey(item))) })).filter(item => item.qty > 0);
}
