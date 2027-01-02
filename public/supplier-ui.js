import { $, $$, esc, field, selectField, button, iconButton, icon, link, empty, avatar, date, tagged } from './ui.js';
import { countryName } from './country.mjs';
import { orderStatus } from './purchase-receipt.mjs';
import { currencies, deliveryModes, incoterms, taxFields, feeFields, calculatePurchase, normalizeCosts, orderTotal } from './purchase-cost.mjs';

const routes = Object.fromEntries(deliveryModes);
const infoRows = rows => rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('');
const details = rows => `<dl class="small-totals">${infoRows(rows)}</dl>`;
const inputAttrs = 'inputmode="decimal" autocomplete="off"';
const integerAttrs = 'inputmode="numeric" pattern="[0-9]+" autocomplete="off"';
const metricField = (label, name, value, attrs = '') => field(label, name, value, 'text', inputAttrs + ' ' + attrs);
const attr = (key, value) => key + '="' + esc(value) + '"';
const comma = value => String(value ?? '').replace('.',',');

// Livraison et frais payés avec la commande : mêmes cases dans la fiche produit, le calcul du prix et l’offre.
export const orderFields = (prefix, data = {}) =>
  metricField('Livraison Alibaba ou fournisseur',prefix + 'orderShipping',comma(data.orderShipping)) +
  `<div class="tax-entry order-fee">${metricField('Frais de paiement Alibaba ou banque',prefix + 'orderFee',comma(data.orderFee))}
    <select name="${prefix}orderFeeMode" aria-label="Unité des frais de paiement">
      <option value="amount">€</option><option value="percent" ${data.orderFeeMode === 'percent' ? 'selected' : ''}>%</option></select></div>`;

export function refreshOrder(form, prefix) {
  const input = key => form.elements[prefix + key];
  const currency = input('currency').value;
  $('span',input('orderShipping').closest('label')).textContent = 'Livraison Alibaba ou fournisseur (' + (currency === 'EUR' ? '€' : currency) + ')';
  input('orderFeeMode').options[0].textContent = currency === 'EUR' ? '€' : currency;
}

export const orderInputs = (form, prefix) => Object.fromEntries(['currency','quantity','unitPrice','exchangeRate','orderShipping','orderFee','orderFeeMode']
  .map(key => [key,form.elements[prefix + key].value]));

// Renvoie null tant que le prix ou la quantité manque.
export function orderEstimate(input) {
  if (!input.unitPrice.trim() || !input.quantity.trim()) return null;
  const order = orderTotal(input);
  return { unit:order.unit.formatEuro(), total:order.currency === 'EUR' ? order.euros.formatEuro() :
    order.total.format() + ' ' + order.currency + ', soit ' + order.euros.formatEuro() };
}

export const offerText = ref => [comma(ref.unitPrice) + ' ' + ref.currency + ' la pièce, par ' + ref.quantity,
  ref.orderShipping && 'livraison ' + comma(ref.orderShipping) + ' ' + ref.currency,
  ref.orderFee && 'frais de paiement ' + comma(ref.orderFee) + ' ' + (ref.orderFeeMode === 'percent' ? '%' : ref.currency)].filter(Boolean).join(' · ');

const renderCost = (data, calculation) => {
  const format = value => value.formatEuro();
  const lines = [
    ['Achat converti en euros', format(calculation.purchase)],
    ['Livraison', format(calculation.shipping)],
    ['Base par défaut · achat + livraison', format(calculation.defaultBase)],
    ['Base de TVA', calculation.vatBase ? format(calculation.vatBase) : '—'],
    ...taxFields.map(([key,label]) => {
      const row = calculation.taxes[key];
      const input = data.taxes?.[key];
      const detail = input?.value && row.base ? ' · ' + input.value.replace('.', ',') + ' % de ' + format(row.base) : '';
      return [label + detail, (input?.value ? format(row.amount) : 'Non renseigné') +
        (key === 'vat' && data.vatRecoverable ? ' · exclue' : '')];
    }),
    ...(data.orderFee ? [['Frais de paiement', format(calculation.orderFee)]] : []),
    ...feeFields.filter(([key]) => data.fees?.[key]).map(([key,label]) => [label, String(data.fees[key]).replace('.', ',') + ' €']),
    ['Total des autres frais', format(calculation.fees)]
  ];
  return `<dl class="cost-breakdown">${infoRows(lines)}
    <div class="sum-line"><dt>Prix de revient total</dt><dd>${format(calculation.total)}</dd></div>
    <div class="sum-line"><dt>Prix de revient unitaire</dt><dd>${format(calculation.unit)}</dd></div></dl>`;
};

export function supplierRows(state, suppliers) {
  if (!suppliers.length) return empty('Aucun fournisseur à afficher', 'Crée une fiche ou ajuste la recherche.');
  return `<div class="table-wrap"><table><thead><tr><th>Fournisseur</th><th>Pays</th><th>Contact</th><th>Références</th>
    <th class="actions-cell"><span class="sr-only">Ouvrir</span></th></tr></thead><tbody>
    ${suppliers.map((item, index) => {
      const href = '#suppliers/' + esc(item.id);
      const count = state.purchaseRefs.filter(ref => ref.supplierId === item.id && !ref.archived).length;
      return `<tr><td><a class="cell-title row-title" href="${href}">${avatar(item.name,index)}
        <span><strong>${esc(item.name)}</strong><small>${esc(item.currency)}</small></span></a></td>
        <td>${esc(countryName(item.country))}</td><td>${esc(item.contact || '—')}
        ${item.email || item.phone ? '<small>' + esc(item.email || item.phone) + '</small>' : ''}</td>
        <td>${count}</td><td class="actions-cell"><div class="row-actions">${iconButton('Supprimer ' + item.name,'delete-record','trash','data-kind="suppliers" ' + attr('data-id',item.id))}
        <a class="icon-link" href="${href}" aria-label="Ouvrir ${esc(item.name)}">${icon('right',17)}</a></div></td></tr>`;
    }).join('')}</tbody></table></div>`;
}

function safeLink(url, label) {
  if (!/^https?:\/\//i.test(url || '')) return '';
  return `<a class="text-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label} ${icon('external',15)}</a>`;
}

export function supplierPage(state, supplier, heading) {
  const refs = state.purchaseRefs.filter(ref => ref.supplierId === supplier.id);
  const supplierAttrs = attr('data-kind','suppliers') + ' ' + attr('data-id',supplier.id);
  const actions = [
    button('Modifier','edit-record','edit','',supplierAttrs),
    button(supplier.archived ? 'Réactiver' : 'Archiver','archive','archive','',supplierAttrs),
    button('Supprimer','delete-record','trash','danger',supplierAttrs)
  ];
  if (!supplier.archived) actions.push(button('Nouveau bon de commande','new-purchase-order','plus','',attr('data-supplier',supplier.id)));
  const orders = (state.purchaseOrders || []).filter(order => order.supplierId === supplier.id);
  if (!supplier.archived) actions.push(button('Nouvelle référence','new-purchase','plus','primary',attr('data-supplier',supplier.id)));
  const contacts = [
    ['Contact',supplier.contact],['Téléphone',supplier.phone],['E-mail',supplier.email],
    ['WhatsApp',supplier.whatsapp],['WeChat',supplier.wechat],['SIRET',supplier.siret]
  ].filter(([,value]) => !!value);
  return `<a class="text-link back-link" href="#suppliers">${icon('back',17)} Fournisseurs</a>` +
    heading(supplier.name, countryName(supplier.country) + ' · ' + supplier.currency, actions.join('')) +
    `<div class="detail-grid supplier-grid"><section class="card recent"><div class="card-head"><div><h2>Références d’achat</h2>
      <p>Coût unitaire et conditions pour chaque quantité enregistrée</p></div>${link('Comparer','suppliers/compare')}</div>
      ${refs.length ? `<div class="table-wrap"><table><thead><tr><th>Référence</th><th>Quantité</th>
      <th>Délai</th><th class="amount">Prix de revient unitaire</th><th class="actions-cell"><span class="sr-only">Actions</span></th></tr></thead><tbody>
      ${refs.map(ref => {
        const product = state.catalog.find(item => item.id === ref.productId);
        const opts = attr('data-id',ref.id) + ' ' + attr('data-supplier',supplier.id);
        return `<tr><td><button class="cell-title naked-btn" type="button" data-action="view-purchase" ${opts}>${esc(ref.reference)}</button>
          <small>${esc(ref.name)}${product ? ' · ' + esc(product.name) : ''}</small>
          ${ref.archived ? '<small>Archivée</small>' : ''}</td>
          <td>${esc(ref.quantity)}</td><td>${ref.delay == null ? '—' : ref.delay + ' j'}</td>
          <td class="amount strong">${calculatePurchase(ref).unit.formatEuro()}</td>
          <td class="actions-cell"><div class="row-actions">${iconButton('Modifier la référence ' + ref.reference,'edit-purchase','edit',opts)}
          ${iconButton((ref.archived ? 'Réactiver' : 'Archiver') + ' la référence ' + ref.reference,'archive','archive',attr('data-id',ref.id) + ' data-kind="purchaseRefs"')}
          ${iconButton('Supprimer la référence ' + ref.reference,'delete-record','trash',attr('data-id',ref.id) + ' data-kind="purchaseRefs"')}</div></td></tr>`;
      }).join('')}</tbody></table></div>` : empty('Aucune référence', 'Ajoute une référence pour calculer son coût réel.')}
    </section><div class="detail-aside"><section class="card side-card"><h2>Coordonnées</h2>
    ${contacts.map(([label,value]) => `<p><strong>${label}</strong> · ${esc(value)}</p>`).join('')}
    ${supplier.address ? '<p class="note-text">' + esc(supplier.address) + '</p>' : ''}
    ${safeLink(supplier.website,'Site web')}${safeLink(supplier.alibaba,'Boutique Alibaba')}
    ${supplier.notes ? '<p class="note-text">' + esc(supplier.notes) + '</p>' : ''}
    ${supplier.archived ? tagged('draft','Fournisseur archivé') : ''}</section>
    ${orders.length ? `<section class="card side-card"><h2>Bons de commande</h2>
      ${orders.map(order => '<div class="linked-order">' + link((order.number || 'Brouillon') + ' · ' + order.title, 'suppliers/' + supplier.id + '/' + order.id) +
        (order.number ? tagged(orderStatus(order).id,orderStatus(order).label) : iconButton('Supprimer le brouillon ' + order.title,'discard-order','trash',attr('data-id',order.id))) + '</div>').join('')}</section>` : ''}
    </div></div>`;
}

export function comparisonPage(state, productId, heading) {
  const active = state.purchaseRefs.filter(ref => !ref.archived && ref.productId &&
    state.suppliers.some(supplier => supplier.id === ref.supplierId && !supplier.archived));
  const options = state.catalog.filter(item => (!item.archived || item.id === productId) && active.some(ref => ref.productId === item.id))
    .sort((a,b) => a.name.localeCompare(b.name, 'fr')).map(item => [item.id, item.name]);
  const rows = active.filter(ref => ref.productId === productId).map(ref => ({
    ref, cost: calculatePurchase(ref).unit, supplier: state.suppliers.find(item => item.id === ref.supplierId)
  })).sort((a,b) => a.cost.compare(b.cost) || (a.ref.delay ?? Infinity) - (b.ref.delay ?? Infinity));
  return `<a class="text-link back-link" href="#suppliers">${icon('back',17)} Fournisseurs</a>` +
    heading('Comparer les fournisseurs','Compare le prix de revient en euros et les délais pour un même produit.') +
    `<section class="card"><div class="list-filters">${selectField('Produit', 'product', options, productId,
      'data-compare-product','Choisir un produit')}</div>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Fournisseur</th><th>Référence</th>
      <th>Quantité / date du prix</th><th>Livraison</th><th class="amount">Coût unitaire</th></tr></thead><tbody>
      ${rows.map(({ref,cost,supplier}) => `<tr><td><a class="cell-title" href="#suppliers/${esc(supplier.id)}">${esc(supplier.name)}</a>
      <small>${esc(countryName(supplier.country))}</small></td><td><button type="button" class="cell-title naked-btn" data-action="view-purchase"
      ${attr('data-id',ref.id)} ${attr('data-supplier',supplier.id)}>${esc(ref.reference)}</button></td>
      <td>${esc(ref.quantity)} unités<small>${date(ref.priceDate)}</small></td>
      <td>${ref.delay == null ? 'Délai non renseigné' : ref.delay + ' j'}<small>${esc(routes[ref.transport] || '')}</small></td>
      <td class="amount strong">${cost.formatEuro()}</td></tr>`).join('')}</tbody></table></div>` :
      empty(productId ? 'Aucune référence active' : 'Sélectionne un produit', 'Lie des références d’achat à un article du catalogue pour les comparer.')}
    </section>`;
}

const section = (title, body) => `<section class="form-section"><h3>${title}</h3><div class="form-grid">${body}</div></section>`;

function parseReference(form) {
  const data = Object.fromEntries(new FormData(form));
  return { ...data, vatRecoverable:data.vatRecoverable === 'on',
    fees:Object.fromEntries(feeFields.map(([key]) => [key, data['fee-' + key]])),
    taxes:Object.fromEntries(taxFields.map(([key]) => [key, {
      mode:data[key + '-mode'], value:data[key + '-value'], base:data[key + '-base']
    }]))
  };
}

export function referenceForm(ctx, supplierId, id, presetProduct = '') {
  const supplier = ctx.state.suppliers.find(item => item.id === supplierId);
  const ref = ctx.state.purchaseRefs.find(item => item.id === id && item.supplierId === supplierId) || {};
  if (!supplier) throw new Error('Fournisseur introuvable.');
  const products = ctx.state.catalog.filter(item => !item.archived || item.id === ref.productId)
    .map(item => [item.id, item.name + (item.internalRef || item.sku ? ' · ' + (item.internalRef || item.sku) : '')]);
  const taxRows = taxFields.map(([key,label]) => {
    const tax = ref.taxes?.[key];
    return `<div class="tax-line" data-tax="${key}">
      ${selectField(label, key + '-mode', [['amount','Montant (€)'],['percent','Pourcentage (%)']],tax?.mode || 'amount')}
      ${metricField('Valeur',key + '-value',tax?.value)}
      ${metricField('Base personnalisée (€)', key + '-base',tax?.base, 'placeholder="Achat + livraison"')}
    </div>`;
  }).join('');
  const body = section('Référence fournisseur', field('Référence fournisseur','reference',ref.reference,'text','required') +
    field('Désignation','name',ref.name,'text','required') + field('Lien de l’annonce','listing',ref.listing,'url','',true) +
    selectField('Produit du catalogue','productId',products,presetProduct || ref.productId,'','Aucun produit') +
    field('Quantité minimum de commande','quoteQuantity',ref.quoteQuantity,'text',integerAttrs)) +
    section('Achat', metricField('Prix d’achat unitaire','unitPrice',ref.unitPrice,'required') +
      selectField('Devise','currency',currencies,ref.currency || supplier.currency) +
      metricField('Taux de change · euros pour 1 unité','exchangeRate',ref.exchangeRate) +
      field('Quantité commandée','quantity',ref.quantity,'text',integerAttrs + ' required') +
      field('Date du prix','priceDate',ref.priceDate || ctx.state.today,'date','required') + orderFields('',ref)) +
    section('Livraison', metricField('Transport payé à part (€)','shipping',ref.shipping) +
      selectField('Mode de livraison','transport',deliveryModes,ref.transport,'','Sélectionner un mode') +
      field('Délai de livraison (jours)','delay',ref.delay,'number','min="0" max="3650" step="1"') +
      selectField('Incoterm','incoterm',incoterms.map(item => [item,item]),ref.incoterm,'','Non renseigné')) +
    `<section class="form-section"><h3>Frais d’importation</h3>
      <p class="muted form-note">${ref.legacyVatBase ? 'Cette offre conserve sa base de TVA d’origine, achat plus livraison.' :
        'La base de TVA comprend l’achat, la livraison et les droits de douane.'} Tu peux ajuster la base de chaque taxe.</p>
      ${taxRows}<label class="inline-check"><input type="checkbox" name="vatRecoverable" ${ref.vatRecoverable ? 'checked' : ''}>
      TVA récupérable</label></section>` +
    section('Autres frais en euros', feeFields.filter(([key]) => key !== 'paymentFee' || ref.fees?.paymentFee)
      .map(([key,label]) => metricField(label,'fee-' + key,ref.fees?.[key])).join('')) +
    `<section class="form-section purchase-preview"><h3>Détail du prix de revient</h3><div data-purchase-preview aria-live="polite"></div></section>`;
  const form = ctx.formDialog(ref.id ? 'Modifier la référence d’achat' : 'Nouvelle référence d’achat', body,
    'Enregistrer la référence', form => {
      const data = parseReference(form);
      return ctx.mutate('purchaseRefs' + (ref.id ? '/' + ref.id : ''), ref.id ? 'PUT' : 'POST',
        { ...data, ...normalizeCosts(data), supplierId }, 'Référence enregistrée.');
    }, true, supplier.name);
  const rate = form.elements.exchangeRate;
  let previousCurrency = form.elements.currency.value;
  let foreignRate = previousCurrency === 'EUR' ? '' : rate.value;
  function refresh() {
    const currency = form.elements.currency.value;
    if (previousCurrency !== currency) {
      if (previousCurrency !== 'EUR') foreignRate = rate.value;
      rate.value = currency === 'EUR' ? '1' : previousCurrency === 'EUR' ? foreignRate : '';
      previousCurrency = currency;
    }
    rate.readOnly = currency === 'EUR';
    rate.required = !rate.readOnly;
    if (rate.readOnly) rate.value = '1';
    refreshOrder(form,'');
    for (const row of $$('[data-tax]', form)) {
      const key = row.dataset.tax;
      const base = form.elements[key + '-base'];
      base.disabled = form.elements[key + '-mode'].value !== 'percent';
      base.closest('label').hidden = base.disabled;
    }
    const target = $('[data-purchase-preview]', form);
    const data = parseReference(form);
    try {
      const normalized = normalizeCosts({ ...data, legacyVatBase:ref.legacyVatBase });
      target.innerHTML = renderCost(normalized, calculatePurchase(normalized));
    } catch (error) {
      target.textContent = !data.quantity || !data.unitPrice ? 'Renseigne le prix d’achat et la quantité pour calculer le coût.' : error.message;
    }
  }
  form.addEventListener('input',refresh);
  form.addEventListener('change',refresh);
  refresh();
  return form;
}

export function referenceDetail(ctx, id) {
  const ref = ctx.state.purchaseRefs.find(item => item.id === id);
  if (!ref) throw new Error('Référence introuvable.');
  const supplier = ctx.state.suppliers.find(item => item.id === ref.supplierId);
  const product = ctx.state.catalog.find(item => item.id === ref.productId);
  const rows = [
    ['Référence',ref.reference], ['Fournisseur',supplier?.name], ['Produit',product?.name],
    ['Quantité minimum',ref.quoteQuantity], ['Quantité commandée',ref.quantity],
    ['Prix unitaire saisi',ref.unitPrice.replace('.', ',') + ' ' + ref.currency],
    ['Euros pour 1 ' + ref.currency,ref.exchangeRate.replace('.', ',')], ['Date du prix',date(ref.priceDate)],
    ['Livraison',routes[ref.transport]], ['Délai',ref.delay == null ? '' : ref.delay + ' j'], ['Incoterm',ref.incoterm]
  ].filter(([,value]) => value);
  ctx.formDialog(ref.name, `${details(rows)}${safeLink(ref.listing,'Voir l’annonce')}
    <section class="form-section purchase-preview"><h3>Détail du prix de revient</h3>${renderCost(ref,calculatePurchase(ref))}</section>`,
  '', null, false, ref.reference);
}
