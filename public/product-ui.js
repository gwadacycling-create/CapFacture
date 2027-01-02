import { $, esc, field, selectField, area, button, iconButton, link, icon, money, tagged, empty, date, cents } from './ui.js';
import { countryChoices, countryName } from './country.mjs';
import { jpegImage } from './images.js';
import { currencies, readCalculation } from './purchase-cost.mjs';
import { scenarioForm, comparison, euros, pct } from './product-scenario.js';
import { stockFields, bindStockFields, stockValues, stockCard, stockLine } from './stock-ui.js';
import { stockStarted } from './stock.mjs';
import { orderFields, refreshOrder, orderInputs, orderEstimate, offerText } from './supplier-ui.js';

const section = (title,controls,attrs = '') => `<section class="form-section" ${attrs}><h3>${title}</h3><div class="form-grid">${controls}</div></section>`;
const jpegUrl = (state,id) => '/api/' + state.mode + '/catalog/' + encodeURIComponent(id) + '/photo';
export const refsFor = (state, product) => state.purchaseRefs.filter(ref => ref.productId === product.id)
  .map(ref => ({ ...ref, supplier:state.suppliers.find(supplier => supplier.id === ref.supplierId) }))
  .filter(ref => !!ref.supplier);

const referenceLabel = ref => ref.supplier.name + ' · ' + ref.reference;
const activeRef = ref => !ref.archived && !ref.supplier.archived;
const decimals = 'inputmode="decimal" autocomplete="off"';
const comma = value => String(value ?? '').replace('.',',');
const centsText = value => value ? comma((value / 100).toFixed(2)) : '';
const withTax = product => Math.round(product.price * (10000 + product.rate) / 10000);

// Une valeur « ref: » reprend une offre déjà liée, « sup: » crée l'offre d'un fournisseur existant.
function supplierChoices(state,refs) {
  const linked = new Set(refs.map(ref => ref.supplierId));
  return [
    ...refs.map(ref => ['ref:' + ref.id,referenceLabel(ref) + (activeRef(ref) ? '' : ' · Archivée')]),
    ...state.suppliers.filter(supplier => !supplier.archived && !linked.has(supplier.id))
      .sort((a,b) => a.name.localeCompare(b.name,'fr')).map(supplier => ['sup:' + supplier.id,supplier.name]),
    ['new','+ Nouveau fournisseur']
  ];
}

function purchaseFrom(form,product) {
  const get = name => form.elements['buy-' + name].value;
  const choice = get('choice');
  if (form.elements.type.value !== 'goods') return undefined;
  if (!choice) return product.defaultPurchaseId ? null : undefined;
  const [kind,key] = choice.split(':');
  return {
    ...(kind === 'ref' ? { id:key } : kind === 'sup' ? { supplierId:key } : { supplier:{ name:get('name'),country:get('country') } }),
    reference:get('reference'), listing:get('listing'), unitPrice:get('unitPrice'), currency:get('currency'),
    exchangeRate:get('exchangeRate'), quantity:get('quantity'),
    orderShipping:get('orderShipping'), orderFee:get('orderFee'), orderFeeMode:get('orderFeeMode')
  };
}

export function productForm(ctx,id) {
  const {state} = ctx;
  const data = state.catalog.find(item => item.id === id) || {};
  const refs = refsFor(state,data).filter(ref => activeRef(ref) || ref.id === data.defaultPurchaseId);
  const initial = refs.find(ref => ref.id === data.defaultPurchaseId);
  const identity = section('1. Le produit',field('Nom','name',data.name,'text','required',true) +
    field('Ta référence','internalRef',data.internalRef,'text','maxlength="75" placeholder="Créée automatiquement si vide"') +
    field('Catégorie','category',data.category) +
    selectField('Type','type',[['goods','Marchandise'],['services','Prestation']],data.type || 'goods') +
    `<div class="field"><span>Photo</span><div class="logo-input">
    ${data.hasPhoto ? `<img src="${jpegUrl(state,id)}" alt="Photo actuelle">` : ''}
    <input type="file" name="photoFile" accept="image/png,image/jpeg,image/webp" aria-label="Importer une photo">
    ${data.hasPhoto ? '<label class="inline-check"><input type="checkbox" name="removePhoto"> Retirer la photo</label>' : ''}
    </div></div>`);
  const trade = section('2. Le fournisseur',
    selectField('Fournisseur','buy-choice',supplierChoices(state,refs),initial ? 'ref:' + initial.id : '','','Aucun pour l’instant',true) +
    `<fieldset class="identity-fields form-grid wide" data-new-supplier hidden disabled>
      ${field('Nom du nouveau fournisseur','buy-name','','text','required')}
      ${selectField('Son pays','buy-country',countryChoices,'','required','Choisir le pays')}</fieldset>
    <fieldset class="identity-fields form-grid wide" data-purchase hidden disabled>
      ${field('Référence chez le fournisseur','buy-reference','','text','required maxlength="100"')}
      ${field('Lien de l’annonce (Alibaba…)','buy-listing','','url','placeholder="https://"')}
      ${field('Prix d’achat d’une pièce','buy-unitPrice','','text',decimals + ' required')}
      ${selectField('Devise','buy-currency',currencies,'EUR')}
      ${field('Quantité achetée','buy-quantity','','text','inputmode="numeric" autocomplete="off" required')}
      ${field('Taux de change','buy-exchangeRate','1','text',decimals + ' required')}
      ${orderFields('buy-')}
      <div class="order-summary wide" data-order-summary aria-live="polite"></div>
    </fieldset>
    <p class="muted form-note wide" data-purchase-hint>Choisis un fournisseur pour remplir le prix d’achat, la livraison et les frais de paiement.</p>`,'data-supplier-section');
  const billing = section('<span data-price-title>3. Le prix de vente</span>',
    field('Prix de vente HT (€)','price',centsText(data.price),'text',decimals) +
    field('TVA (%)','rate',comma((data.rate ?? state.settings.rate) / 100),'text',decimals + ' required') +
    '<p class="muted form-note wide" data-price-help>Tu ne connais pas encore ton prix ? Laisse vide, il se calcule à l’étape suivante.</p>');
  const more = `<details class="more-options"><summary>Plus d’options</summary><div class="form-grid">
    ${area('Description','description',data.description)}
    ${field('Code-barres','barcode',data.barcode)}
    ${field('Code douanier SH / NC','customsCode',data.customsCode,'text','inputmode="numeric"')}
    ${selectField('Pays d’origine','origin',countryChoices,data.origin,'','Non renseigné')}
    ${selectField('Pays d’expédition','dispatch',countryChoices,data.dispatch,'','Celui du fournisseur')}
    ${field('Unité','unit',data.unit || 'u')}
    ${field('Coût HT (€)','cost',centsText(data.cost),'text',decimals)}</div></details>`;
  const form = ctx.formDialog(id ? 'Modifier la fiche produit' : 'Nouveau produit',identity + trade + billing + stockFields(data) + more,
    'Enregistrer',async form => {
      const values = Object.fromEntries([...new FormData(form)].filter(([name]) => !name.startsWith('buy-')));
      const file = form.elements.photoFile.files[0];
      const photo = file ? await jpegImage(file,'une photo',580) : values.removePhoto ? '' : undefined;
      const { photoFile, removePhoto, price, cost, rate, internalRef, sizes, colors, stockMode, lowStock, ...other } = values;
      const result = await ctx.mutate('catalog' + (id ? '/' + id : ''),id ? 'PUT' : 'POST',{
        ...other, ...stockValues({ sizes,colors,stockMode,lowStock }), unit:other.unit.trim() || 'u', internalRef:internalRef.trim() || undefined, photo, price:cents(price,'Prix de vente'),
        cost:cents(cost,'Coût'), rate:cents(rate,'TVA'), purchase:purchaseFrom(form,data)
      },'Fiche produit enregistrée.');
      if (!id) ctx.go('catalog/' + result.id);
    },true);
  const input = name => form.elements['buy-' + name];
  const block = (selector,visible) => {
    const element = $(selector,form);
    element.hidden = !visible;
    element.disabled = !visible;
  };
  function refreshCurrency() {
    const currency = input('currency').value;
    const rate = input('exchangeRate');
    const label = rate.closest('label');
    label.hidden = currency === 'EUR';
    $('span',label).textContent = '1 ' + currency + ' = combien d’euros ?';
    if (currency === 'EUR') rate.value = '1';
    refreshSummary();
  }
  function refreshSummary() {
    refreshOrder(form,'buy-');
    const output = $('[data-order-summary]',form);
    try {
      const order = orderEstimate(orderInputs(form,'buy-'));
      output.innerHTML = order ? `<span>Une pièce te revient à</span><strong>${order.unit}</strong>
        <small>Total de la commande : ${esc(order.total)}. Sans la douane, les taxes et le transport payé à part.</small>` :
        '<small>Le coût à l’unité s’affiche dès que le prix et la quantité sont remplis.</small>';
    } catch (issue) { output.innerHTML = '<small>' + esc(issue.message) + '</small>'; }
  }
  function refreshSupplier(fill) {
    const goods = form.elements.type.value === 'goods';
    const [kind,key] = input('choice').value.split(':');
    $('[data-supplier-section]',form).hidden = !goods;
    block('[data-new-supplier]',goods && kind === 'new');
    block('[data-purchase]',goods && !!kind);
    $('[data-purchase-hint]',form).hidden = !!kind;
    $('[data-price-title]',form).textContent = (goods ? '3' : '2') + '. Le prix de vente';
    $('[data-price-help]',form).hidden = !goods || !!data.price;
    $('button[type="submit"]',form).textContent = goods && !id ? 'Enregistrer et calculer le prix' : 'Enregistrer';
    if (fill) {
      const ref = kind === 'ref' && refs.find(item => item.id === key);
      const supplier = kind === 'sup' && state.suppliers.find(item => item.id === key);
      input('reference').value = ref?.reference || '';
      input('listing').value = ref?.listing || '';
      if (ref) for (const name of ['unitPrice','quantity']) input(name).value = comma(ref[name]);
      for (const name of ['orderShipping','orderFee']) input(name).value = comma(ref?.[name]);
      input('orderFeeMode').value = ref?.orderFeeMode || 'amount';
      input('exchangeRate').value = comma(ref?.exchangeRate);
      input('currency').value = ref?.currency || supplier?.currency || 'EUR';
    }
    refreshCurrency();
  }
  form.elements.type.addEventListener('change',() => refreshSupplier(false));
  input('choice').addEventListener('change',() => refreshSupplier(true));
  input('currency').addEventListener('change',() => { input('exchangeRate').value = ''; refreshCurrency(); });
  form.addEventListener('input',refreshSummary);
  input('orderFeeMode').addEventListener('change',refreshSummary);
  refreshSupplier(true);
  bindStockFields(form,!!id && stockStarted(state.stock,data));
  return form;
}

export function productRows(state,items,{ market,channel,sort }) {
  if (!items.length) return empty('Aucun produit à afficher','Crée une fiche ou ajuste les filtres.');
  const saved = new Map(state.calculations.map(item => [item.productId,item]));
  const rows = items.map(product => ({ product, estimate:readCalculation(saved.get(product.id)?.results[market]) }));
  if (sort === 'margin' || sort === 'rate') {
    const field = sort === 'margin' ? 'margin' : 'marginRate';
    rows.sort((a,b) => {
      const left = a.estimate?.sales?.[channel]?.atPrice?.[field];
      const right = b.estimate?.sales?.[channel]?.atPrice?.[field];
      return left && right ? right.compare(left) : Number(!!right) - Number(!!left);
    });
  }
  return `<div class="table-wrap"><table><thead><tr><th>Produit</th><th>Coût unitaire</th><th>Prix de vente</th>
    <th>Marge unitaire</th><th>Taux de marge</th><th>État</th><th class="actions-cell"><span class="sr-only">Actions</span></th></tr></thead><tbody>
    ${rows.map(({product,estimate}) => {
      const sale = estimate?.sales?.[channel];
      const price = sale?.atPrice?.[sale.basis];
      const stockCost = sale?.cost ?? estimate?.costs?.unit;
      const offer = state.purchaseRefs.find(ref => ref.id === product.defaultPurchaseId);
      const supplier = offer && state.suppliers.find(item => item.id === offer.supplierId);
      const details = [product.internalRef || product.sku,product.category,supplier?.name].filter(Boolean).join(' · ');
      const stock = stockLine(state,product);
      const cost = stockCost ? euros(stockCost) : estimate ? 'Incomplet' : product.cost ? money(product.cost) + ' · fiche' : '—';
      return `<tr><td><a href="#catalog/${esc(product.id)}" class="cell-title row-title">
        ${product.hasPhoto ? `<img class="product-thumb" src="${jpegUrl(state,product.id)}" alt="">` : ''}
        <span><strong>${esc(product.name)}</strong>${details ? '<small>' + esc(details) + '</small>' : ''}${stock ? '<small class="stock-line">' + esc(stock) + '</small>' : ''}</span></a></td>
        <td>${cost}</td><td>${price ? euros(price) + ' ' + sale.basis.toUpperCase() : product.price ? money(product.price) + ' HT · fiche' : '—'}</td>
        <td>${euros(sale?.atPrice?.margin)}</td><td>${pct(sale?.atPrice?.marginRate)}</td>
        <td>${product.archived ? tagged('draft','Archivé') : sale?.available ? tagged(sale.tone,sale.badge) :
          product.type === 'services' ? tagged('draft','Prestation') : tagged(estimate ? 'partial' : 'draft',estimate ? 'Calcul incomplet' : 'Prix à calculer')}</td>
        <td class="actions-cell"><div class="row-actions">${iconButton('Supprimer ' + product.name,'delete-record','trash','data-kind="catalog" data-id="' + esc(product.id) + '"')}</div></td></tr>`;
    }).join('')}</tbody></table></div>`;
}

function supplierCard(product,refs,opts) {
  const main = refs.find(ref => ref.id === product.defaultPurchaseId);
  const others = refs.filter(ref => ref !== main);
  if (product.type !== 'goods' && !refs.length) return '';
  const change = product.archived ? '' : button(main ? 'Modifier' : 'Choisir un fournisseur','choose-supplier',main ? 'edit' : 'suppliers',main ? '' : 'primary',opts);
  return `<div><h2>Fournisseur</h2>${main ? `<p class="profile-main">${link(main.supplier.name,'suppliers/' + main.supplierId)}</p>
      <p>Référence · <strong>${esc(main.reference)}</strong>${activeRef(main) ? '' : ' · Archivée'}</p>
      <p>${esc(offerText(main))}</p>
      ${/^https?:/i.test(main.listing || '') ? `<p><a class="text-link" href="${esc(main.listing)}" target="_blank" rel="noopener noreferrer">Voir l’annonce ${icon('external',15)}</a></p>` : ''}` :
      '<p>Aucun fournisseur choisi pour ce produit.</p>'}
    ${others.length ? `<p>${main ? 'Autres offres' : 'Offres déjà enregistrées'}</p><div class="product-buttons">${others.map(ref =>
      link(referenceLabel(ref) + (activeRef(ref) ? '' : ' · Archivée'),'suppliers/' + ref.supplierId)).join('')}</div>` : ''}
    <div class="product-buttons">${change}${main && !product.archived ? button('Ajouter une autre offre','link-product-offer','plus','',opts) : ''}</div></div>`;
}

export function productPage(state,product,heading) {
  const refs = refsFor(state,product);
  const saved = state.calculations.find(item => item.productId === product.id);
  const history = state.calculationHistory.filter(item => item.productId === product.id);
  const opts = 'data-kind="catalog" data-id="' + esc(product.id) + '"';
  const controls = button('Modifier la fiche','edit-record','edit','',opts) +
    button(product.archived ? 'Réactiver' : 'Archiver','archive','archive','',opts) +
    button('Supprimer','delete-record','trash','danger',opts);
  const identification = [product.internalRef,product.category,product.customsCode && 'SH / NC ' + product.customsCode,
    product.origin && 'Origine ' + countryName(product.origin),product.barcode && 'Code-barres ' + product.barcode].filter(Boolean).join(' · ');
  return `<a class="text-link back-link" href="#catalog">${icon('back',17)} Catalogue</a>` +
    heading(product.name,identification,controls) +
    `<div class="product-profile card">
      ${product.hasPhoto ? `<img class="product-image" src="${jpegUrl(state,product.id)}" alt="Photo de ${esc(product.name)}">` : ''}
      ${supplierCard(product,refs,opts)}
      <div><h2>Prix dans tes devis et factures</h2>${product.price ? `<p class="profile-main">${money(product.price)} HT</p>
        <p>${money(withTax(product))} TTC avec ${esc(comma(product.rate / 100))} % de TVA</p>` : '<p>Pas encore de prix. Calcule-le ci-dessous.</p>'}
        ${product.description ? '<p>' + esc(product.description) + '</p>' : ''}</div>
    </div>` + stockCard(state,product) +
    (product.type === 'goods' && !product.archived ? scenarioForm(state,product,refs.filter(activeRef),saved) : '') +
    (saved ? `<details class="card product-section more-options saved-calculations"><summary>Calculs enregistrés</summary>
      <div class="card-head"><div><h2>Dernier calcul enregistré</h2>
      <p>${date(saved.day)} · taux et montants conservés à cette date</p></div>
      ${button('Voir le détail','view-calc','reports','','data-id="' + esc(saved.id) + '"')}</div>${comparison(saved)}
      <div class="calculation-history">${history.map(item => button(date(item.day) + ' · ' +
        new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Guadeloupe'}).format(new Date(item.created)),
        'view-calc','time','','data-id="' + esc(item.id) + '"')).join('')}</div></details>` : '');
}
