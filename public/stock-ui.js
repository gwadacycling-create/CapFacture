import { $, $$, esc, field, selectField, button, icon, date, link } from './ui.js';
import { colorsOf, hasVariants, leavesStock, lowVariants, parseChoices, pieces, remainingQuantities, sizesOf, soldQuantities,
  stockRows, stockStarted, sumQty, tracksStock, variantKey, variantLabel, variantsOf } from './stock.mjs';

const presets = [['Adulte','XS, S, M, L, XL, XXL'],['Enfant','4 ans, 6 ans, 8 ans, 10 ans, 12 ans, 14 ans'],['Taille unique','']];
const reasons = { receipt:'Pièces reçues', count:'Comptage', sale:'Vente', return:'Retour en stock' };
export const piecesLabel = qty => pieces(qty) + (Math.abs(qty) > 1000 ? ' pièces' : ' pièce');
const signed = qty => (qty > 0 ? '+' : qty < 0 ? '−' : '') + pieces(Math.abs(qty));
const productOf = (state,id) => state.catalog.find(item => item.id === id);

// --- Fiche produit
export function stockFields(data) {
  return `<section class="form-section" data-stock-section><h3>Tailles, couleurs et stock</h3><div class="form-grid">
    <div class="wide">${field('Tailles, séparées par une virgule','sizes',(data.sizes || []).join(', '),'text','placeholder="Ex. S, M, L, XL" autocomplete="off"')}
      <div class="preset-row">${presets.map(([label,value]) =>
        `<button type="button" class="btn btn-small" data-size-preset="${esc(value)}">${label}</button>`).join('')}</div></div>
    ${field('Couleurs, séparées par une virgule','colors',(data.colors || []).join(', '),'text','placeholder="Ex. Noir, Rose" autocomplete="off"',true)}
    ${selectField('Comment tu le vends','stockMode',[['order','Sur commande, sans stock'],['stock','J’ai des pièces en stock']],data.stockMode || 'order')}
    <div data-low-stock>${field('M’alerter quand il en reste','lowStock',data.lowStock ?? 2,'number','min="0" max="99999" step="1" required')}</div>
    <p class="muted form-note wide" data-stock-help></p></div></section>`;
}

export function bindStockFields(form,started) {
  const refresh = () => {
    const goods = form.elements.type.value === 'goods';
    const tracked = form.elements.stockMode.value === 'stock';
    $('[data-stock-section]',form).hidden = !goods;
    $('[data-low-stock]',form).hidden = !tracked;
    form.elements.lowStock.disabled = !tracked || !goods;
    $('[data-stock-help]',form).textContent = !tracked ? 'Pour une tenue fabriquée après l’accord du client. Les tailles servent à répartir la commande.' :
      started ? 'Les quantités se règlent dans la fiche, avec « Ajouter des pièces » ou « Corriger le stock ».' :
        'Après l’enregistrement, compte tes pièces dans la fiche du produit.';
  };
  form.elements.type.addEventListener('change',refresh);
  form.elements.stockMode.addEventListener('change',refresh);
  form.addEventListener('click',event => {
    const preset = event.target.closest('[data-size-preset]');
    if (!preset) return;
    form.elements.sizes.value = preset.dataset.sizePreset;
    form.elements.sizes.dispatchEvent(new Event('input',{ bubbles:true }));
  });
  refresh();
}

export const stockValues = ({ sizes, colors, stockMode, lowStock }) => ({ sizes:parseChoices(sizes), colors:parseChoices(colors), stockMode,
  ...(lowStock === undefined ? {} : { lowStock:Number(lowStock) }) });

// --- Carte de stock du produit
const level = (row,product) => row.extra ? '' : row.qty <= 0 ? 'none' : row.qty <= (product.lowStock ?? 2) * 1000 ? 'low' : 'good';

function stockGrid(rows,product) {
  const main = rows.filter(row => !row.extra);
  const extra = rows.filter(row => row.extra);
  const cell = row => `<span class="stock-cell ${level(row,product)}"><small>${esc(row.size || (row.color ? 'Pièces' : 'En stock'))}</small><strong>${esc(pieces(row.qty))}</strong></span>`;
  const colors = colorsOf(product).length ? colorsOf(product) : [''];
  return `<div class="stock-grid">${colors.map(color => `<div class="stock-row">${color ? `<b>${esc(color)}</b>` : ''}
      <div class="stock-cells">${main.filter(row => row.color === color).map(cell).join('')}</div></div>`).join('')}</div>` +
    (extra.length ? `<p class="info-box warning"><span>À remettre en ordre : ${extra.map(row => '<b>' + esc(variantLabel(row,product)) + '</b> ' + esc(pieces(row.qty))).join(', ')}.
      Utilise « Corriger le stock » pour mettre ces lignes à zéro et recompter les bonnes tailles.</span></p>` : '');
}

export function stockCard(state,product) {
  if (product.type !== 'goods' || product.archived) return '';
  const attrs = 'data-id="' + esc(product.id) + '"';
  if (!tracksStock(product)) {
    if (!hasVariants(product)) return '';
    return `<section class="card product-section stock-card"><div class="card-head"><div><h2>Tailles et couleurs</h2>
      <p>Vendu sur commande, sans stock.</p></div></div><div class="stock-body">
      ${sizesOf(product).length ? '<p>Tailles : <b>' + esc(sizesOf(product).join(', ')) + '</b></p>' : ''}
      ${colorsOf(product).length ? '<p>Couleurs : <b>' + esc(colorsOf(product).join(', ')) + '</b></p>' : ''}</div></section>`;
  }
  const rows = stockRows(state.stock,product);
  const started = stockStarted(state.stock,product);
  const low = lowVariants(state.stock,product);
  const history = stockHistory(state.stockMoves.filter(move => move.productId === product.id && move.qty));
  return `<section class="card product-section stock-card"><div class="card-head"><div><h2>Stock</h2>
      <p>${started ? '<strong>' + esc(piecesLabel(sumQty(rows))) + '</strong> au total' + (low.length ? ' · ' + esc(lowText(low,product)) : '') :
        'Compte tes pièces une première fois. Ensuite, le stock baisse à chaque facture.'}</p></div>
      <div class="stock-actions">${started ? button('Ajouter des pièces','stock-receipt','plus','primary',attrs) + button('Corriger le stock','stock-count','edit','',attrs) :
        button('Compter mon stock','stock-count','plus','primary',attrs)}</div></div>
    <div class="stock-body">${started ? stockGrid(rows,product) : ''}
      ${history.length ? `<details class="more-options"><summary>Historique du stock</summary><ul class="stock-history">${history.slice(0,60).map(({ move,items }) => {
        const doc = state.docs.find(item => item.id === move.documentId);
        const order = !doc && move.originId && state.purchaseOrders.find(item => item.id === move.originId);
        const detail = hasVariants(product) || items.length > 1 ? items.map(item => variantLabel(item,product) + ' ' + signed(item.qty)).join(', ') : '';
        return `<li><span>${date(move.day)} · ${esc(move.reason === 'receipt' && move.qty < 0 ? 'Réception annulée' : reasons[move.reason])}${doc ? ' · ' + link(doc.number,'invoices/' + doc.id) :
          order ? ' · ' + link(order.number,'suppliers/' + order.supplierId + '/' + order.id) : ''}
          <small>${esc([detail,move.note].filter(Boolean).join(' · '))}</small></span>
          <strong>${esc(signed(sumQty(items)))}</strong></li>`;
      }).join('')}</ul></details>` : ''}</div></section>`;
}

// Une facture, une réception ou un comptage fait une seule ligne, avec le détail des tailles.
function stockHistory(moves) {
  const groups = new Map();
  for (const move of moves) {
    const key = move.documentId || move.id.split(':')[0];
    if (!groups.has(key)) groups.set(key,{ move,items:[] });
    groups.get(key).items.unshift(move);
  }
  return [...groups.values()];
}

function lowText(low,product) {
  if (!hasVariants(product)) return low[0].qty <= 0 ? 'épuisé' : 'presque épuisé';
  const names = low.slice(0,4).map(row => variantLabel(row,product)).join(', ') + (low.length > 4 ? '…' : '');
  return 'à réassortir : ' + names;
}

export function stockLine(state,product) {
  if (!tracksStock(product) || product.archived) return '';
  if (!stockStarted(state.stock,product)) return 'Stock à compter';
  const low = lowVariants(state.stock,product);
  return 'Stock : ' + pieces(sumQty(stockRows(state.stock,product))) + (low.length ? ' · ' + lowText(low,product) : '');
}

export const lowProducts = state => state.catalog.filter(product => lowVariants(state.stock,product).length);

export function stockForm(ctx,id,mode) {
  const product = productOf(ctx.state,id);
  const count = mode === 'count';
  const rows = stockRows(ctx.state.stock,product);
  const first = !stockStarted(ctx.state.stock,product);
  const requestId = crypto.randomUUID();
  const colors = [...new Set(rows.map(row => row.color))];
  const form = ctx.formDialog(count ? first ? 'Compter mon stock' : 'Corriger le stock' : 'Ajouter des pièces',
    `<p>${count ? 'Écris le nombre de pièces que tu as vraiment, pour chaque case.' : 'Écris seulement ce que tu viens de recevoir. Les pièces s’ajoutent au stock actuel.'}</p>
    ${colors.map(color => `<div class="size-split">${color ? `<strong>${esc(color)}</strong>` : ''}<div class="size-cells">
      ${rows.filter(row => row.color === color).map(row => `<label class="size-cell"><span>${esc(row.size || (color ? 'Pièces' : hasVariants(product) ? 'Taille non précisée' : 'Quantité'))}</span>
        <input type="number" inputmode="numeric" step="1" min="0" max="99999" ${count ? 'required' : ''} data-stock-input
          data-size="${esc(row.size)}" data-color="${esc(row.color)}" value="${count ? esc(Math.max(0,row.qty / 1000)) : ''}">
        <small>${first ? '' : 'actuel : ' + esc(pieces(row.qty))}</small></label>`).join('')}</div></div>`).join('')}
    <p class="stock-total" data-stock-total aria-live="polite"></p>
    <div class="form-grid">${field('Date','day',ctx.state.today,'date','required max="' + ctx.state.today + '"')}
    ${field('Note (facultatif)','note','','text','maxlength="200" placeholder="' + (count ? 'Ex. inventaire' : 'Ex. commande Alibaba de décembre') + '"')}</div>`,
    'Enregistrer',form => ctx.mutate('catalog/' + id + '/stock','POST',{ mode,requestId,day:form.elements.day.value,note:form.elements.note.value,
      items:$$('[data-stock-input]',form).filter(input => count || Number(input.value) > 0).map(input =>
        ({ size:input.dataset.size,color:input.dataset.color,qty:Math.round(Number(input.value) * 1000) })) },
    count ? 'Stock enregistré.' : 'Pièces ajoutées au stock.'));
  const refresh = () => {
    const entered = $$('[data-stock-input]',form).reduce((total,input) => total + Number(input.value || 0) * 1000,0);
    $('[data-stock-total]',form).textContent = count ? 'Total : ' + piecesLabel(entered) :
      'Reçu : ' + piecesLabel(entered) + ' · nouveau total : ' + piecesLabel(sumQty(rows) + entered);
  };
  form.addEventListener('input',refresh);
  refresh();
}

// --- Répartition d'une ligne de devis ou de facture
export function splitEditor(state,product,split = [],label = 'Tailles') {
  if (!product || !(hasVariants(product) || split.length)) return '';
  const entered = new Map(split.map(item => [variantKey(item),item.qty]));
  const variants = hasVariants(product) ? variantsOf(product) : [];
  const listed = new Set(variants.map(variantKey));
  const all = [...variants,...split.filter(item => !listed.has(variantKey(item)))];
  const stock = new Map(stockRows(state.stock,product).map(row => [variantKey(row),row.qty]));
  const shown = tracksStock(product) && stockStarted(state.stock,product);
  const colors = [...new Set(all.map(item => item.color))];
  return `<div class="size-split" data-split><div class="size-split-head"><strong>${esc(label)}</strong><span class="muted" data-split-total></span></div>
    ${colors.map(color => `<div class="size-line">${color && sizesOf(product).length ? `<b>${esc(color)}</b>` : ''}<div class="size-cells">
      ${all.filter(item => item.color === color).map(item => `<label class="size-cell"><span>${esc(item.size || item.color)}</span>
        <input type="number" inputmode="numeric" step="1" min="0" max="99999" data-split-input data-size="${esc(item.size)}" data-color="${esc(item.color)}"
          value="${entered.has(variantKey(item)) ? esc(entered.get(variantKey(item)) / 1000) : ''}" aria-label="${esc(variantLabel(item,product))}">
        ${shown ? `<small>${esc(pieces(stock.get(variantKey(item)) || 0))} en stock</small>` : ''}</label>`).join('')}</div></div>`).join('')}</div>`;
}

// Un produit sans taille dans sa fiche : on les ajoute sans quitter le devis ou la commande.
export function sizeSetup(product) {
  if (product?.type !== 'goods' || hasVariants(product)) return '';
  return `<div class="size-split" data-size-setup><button type="button" class="btn btn-small" data-size-open>${icon('plus',15)} Ajouter les tailles</button>
    <div data-size-panel hidden><div class="form-grid">
      <label class="field"><span>Tailles, séparées par une virgule</span><input type="text" data-new-sizes placeholder="Ex. S, M, L, XL" autocomplete="off"></label>
      <label class="field"><span>Couleurs (facultatif)</span><input type="text" data-new-colors placeholder="Ex. Noir, Rose" autocomplete="off"></label></div>
      <div class="preset-row">${presets.filter(([,value]) => value).map(([label,value]) =>
        `<button type="button" class="btn btn-small" data-new-preset="${esc(value)}">${label}</button>`).join('')}
        <button type="button" class="btn btn-small primary" data-size-apply>Afficher les cases</button></div>
      <p class="muted form-note">Ces tailles seront gardées dans la fiche du produit.</p></div></div>`;
}

export function bindSizeSetup(form,ctx,refresh) {
  const tell = text => { $('[data-error]',form).textContent = text; };
  const apply = async box => {
    const id = box.closest('[data-product]').dataset.product;
    const product = productOf(ctx.state,id);
    const sizes = parseChoices($('[data-new-sizes]',box).value);
    const colors = parseChoices($('[data-new-colors]',box).value);
    if (!sizes.length && !colors.length) return tell('Écris au moins une taille, par exemple S, M, L.');
    const submit = $('[data-size-apply]',box);
    submit.disabled = true;
    tell('');
    try { await ctx.mutate('catalog/' + id,'PUT',{ ...product,sizes,colors },'Tailles ajoutées à la fiche du produit.'); }
    catch (error) { submit.disabled = false; return tell(error.message); }
    Object.assign(product,{ sizes,colors });
    for (const row of $$('[data-product]',form).filter(item => item.dataset.product === id)) {
      const setup = $('[data-size-setup]',row);
      if (setup) setup.outerHTML = splitEditor(ctx.state,product);
    }
    refresh();
  };
  form.addEventListener('click',event => {
    const box = event.target.closest('[data-size-setup]');
    if (!box) return;
    const preset = event.target.closest('[data-new-preset]');
    if (event.target.closest('[data-size-open]')) {
      event.target.closest('[data-size-open]').hidden = true;
      $('[data-size-panel]',box).hidden = false;
      $('[data-new-sizes]',box).focus();
    } else if (preset) $('[data-new-sizes]',box).value = preset.dataset.newPreset;
    else if (event.target.closest('[data-size-apply]')) apply(box);
  });
  // « Entrée » affiche les cases au lieu d'enregistrer tout le document.
  form.addEventListener('keydown',event => {
    if (event.key !== 'Enter' || !event.target.matches('[data-new-sizes],[data-new-colors]')) return;
    event.preventDefault();
    apply(event.target.closest('[data-size-setup]'));
  });
}

export const readSplit = container => $$('[data-split-input]',container).map(input => ({ size:input.dataset.size,color:input.dataset.color,
  qty:Math.round(Number(input.value || 0) * 1000) })).filter(item => item.qty > 0);

export const stockHint = (state,product) => product && tracksStock(product) && !hasVariants(product) && stockStarted(state.stock,product) ?
  pieces(sumQty(stockRows(state.stock,product))) + ' en stock' : '';

// Produits à tailles dont la ligne n'a pas encore de répartition.
export const linesWithoutSizes = (state,doc) => doc.lines.filter(line => line.productId && !line.split?.length && !doc.splits?.[line.key] &&
  hasVariants(productOf(state,line.productId)));

// Effet de l'émission d'une facture sur le stock, montré avant de confirmer.
export function stockImpact(state,doc) {
  if (!leavesStock(doc)) return [];
  const source = doc.sourceId && state.docs.find(item => item.id === doc.sourceId);
  const moves = state.stockMoves.filter(move => move.originId === (source?.id || doc.id));
  return remainingQuantities(soldQuantities(doc,source).filter(item => tracksStock(productOf(state,item.productId))),moves).map(item => {
    const product = productOf(state,item.productId);
    const current = state.stock.find(row => row.productId === item.productId && variantKey(row) === variantKey(item))?.qty || 0;
    return { ...item,product,after:current - item.qty };
  });
}

export function impactNotice(impact) {
  if (!impact.length) return '';
  const name = item => '<b>' + esc(item.product.name + (hasVariants(item.product) ? ' · ' + variantLabel(item,item.product) : '')) + '</b>';
  const short = impact.filter(item => item.after < 0);
  return `<div class="stock-impact"><p><strong>Sortie de stock</strong></p><ul>${impact.map(item => `<li><span>${name(item)}</span>
      <span>${esc(signed(-item.qty))} · reste ${esc(pieces(item.after))}</span></li>`).join('')}</ul></div>` +
    (short.length ? `<div class="info-box warning" role="alert"><span>Il manque des pièces pour ${short.map(name).join(', ')}. Tu peux émettre la facture, le stock passera sous zéro.</span></div>` : '');
}
