import { $, $$, esc, field, selectField, link, icon, tagged, date } from './ui.js';
import { countryChoices, countryName } from './country.mjs';
import { currencies, taxFields, feeFields, markets, channels, regimes, estimationNotice,
  simulateProduct, readCalculation, routeTaxes, fromUnion } from './purchase-cost.mjs';
import { orderFields, refreshOrder, orderInputs, orderEstimate, offerText } from './supplier-ui.js';

const labels = Object.fromEntries(markets);
const channelNames = Object.fromEntries(channels);
export const euros = amount => amount?.formatEuro() ?? '—';
export const pct = amount => amount?.formatPercent() ?? '—';
const raw = number => String(number ?? '').replace('.',',');
const priceText = number => raw(number).replace(/,\d$/,end => end + '0');
const numeric = 'inputmode="decimal" autocomplete="off"';
const importTaxes = taxFields.filter(([key]) => key !== 'vat');
const missingNames = { customs:'le taux des droits de douane', octroi:'le taux d’octroi de mer',
  regional:'le taux d’octroi de mer régional', vat:'la TVA à l’import' };
const orderKeys = ['currency','quantity','unitPrice','exchangeRate','orderShipping','orderFee','orderFeeMode'];
const purchaseKeys = ['departure',...orderKeys,'transport','insurance','local','extraTax'];
const saleKeys = ['price','commission','packing','offeredShipping','fixed','arrivalFees','targetType','target','ending'];
const inputName = (market, key) => market + '-' + key;
const marketInput = (market,key,label,val,attrs = numeric) => field(label,inputName(market,key),raw(val),'text',attrs);
const marketSelect = (market,key,label,options,selected,attrs = '',blank) =>
  selectField(label,inputName(market,key),options,selected,attrs,blank);
// Le marché affiché et les volets ouverts restent en place après un enregistrement.
const view = { product:'', market:'GP', open:new Set() };

function purchasePrefill(ref,product,market) {
  const data = { departure:product.dispatch || ref?.supplier.country || '', unionCleared:false, currency:'EUR' };
  if (!ref) return data;
  return { ...data, quantity:ref.quantity, unitPrice:ref.unitPrice, currency:ref.currency, exchangeRate:ref.exchangeRate,
    orderShipping:ref.orderShipping, ...(ref.orderFee ? { orderFee:ref.orderFee, orderFeeMode:ref.orderFeeMode } : {}),
    [ref.transport === 'local' || data.departure === market ? 'local' : 'transport']:ref.shipping,
    fees:ref.fees };
}

const step = (title,body,attrs = '') => `<section class="card price-step" ${attrs}>
  <h2><span class="step-number" aria-hidden="true"></span> ${title}</h2>${body}</section>`;
const more = (market,name,title,body) => {
  const id = market + '-' + name;
  return `<details class="more-options" data-more="${id}" ${view.open.has(id) ? 'open' : ''}><summary>${title}</summary>${body}</details>`;
};
const chip = (type,name,label,checked,value = 'on') =>
  `<label class="chip"><input type="${type}" name="${name}" value="${value}" ${checked ? 'checked' : ''}><span>${label}</span></label>`;

function taxRow(market,key,label,tax) {
  const off = tax?.mode === 'off';
  return `<div class="tax-entry" data-tax-row="${key}">${marketInput(market,key + '-value',label,off ? '0' : tax?.value)}
    <select name="${inputName(market,key + '-mode')}" aria-label="Unité pour ${esc(label)}">
      <option value="rate">%</option><option value="real" ${tax?.mode === 'real' ? 'selected' : ''}>€</option></select></div>`;
}

function buyStep(market,model,product,refs,offer,chosen) {
  const options = refs.map(ref => [ref.id,ref.supplier.name + ' · ' + ref.reference]);
  const source = options.length ? marketSelect(market,'offer','Offre du fournisseur',options,offer?.id,'data-offer="' + market + '"','Choisir, ou remplir à la main') :
    `<p class="muted form-note">Aucun fournisseur choisi. Tu peux remplir ces cases à la main ou en choisir un plus haut.</p>`;
  const notice = chosen && offer !== chosen ? `<p class="result-warning sheet-price">Ce calcul n’utilise pas le prix de ta fiche :
      ${esc(offerText(chosen))}.
      <button class="btn" type="button" data-take-offer="${market}" value="${esc(chosen.id)}">Reprendre ce prix</button></p>` : '';
  const stock = market === 'FR' ? `<div class="chips">
      ${chip('radio','FR-stock','Acheté pour la France',model.stock !== 'gp','local')}
      ${chip('radio','FR-stock','Envoyé depuis mon stock de Guadeloupe',model.stock === 'gp','gp')}</div>
      <p data-export-note class="muted form-note" hidden>Le coût vient de ton calcul pour la Guadeloupe. La TVA de départ est à 0 %.</p>` : '';
  return step('Combien tu l’achètes ?',stock + `<div data-own-purchase>${source}${notice}<div class="form-grid">
    ${marketInput(market,'unitPrice','Prix d’achat d’une pièce',model.unitPrice)}
    ${marketSelect(market,'currency','Devise',currencies,model.currency || 'EUR')}
    ${marketInput(market,'quantity','Quantité achetée',model.quantity,'inputmode="numeric" autocomplete="off"')}
    ${marketInput(market,'exchangeRate','Taux de change',model.exchangeRate)}
    ${orderFields(market + '-',model)}</div><p class="muted form-note" data-order-total></p></div>`);
}

function deliveryStep(market,model,product) {
  const place = market === 'GP' ? 'jusqu’en Guadeloupe' : 'jusqu’en France';
  const total = model.taxMode === 'total';
  return step('Que paies-tu en plus ' + place + ' ?',`<div class="form-grid">
      ${marketSelect(market,'departure','Départ de la marchandise',countryChoices,model.departure || product.dispatch,'','Choisir le pays')}
      ${marketInput(market,'transport','Transport payé à part (€)',model.transport)}
      ${marketInput(market,'local','Livraison locale (€)',model.local)}
      ${marketInput(market,'fee-forwarder','Frais du transitaire (€)',model.fees?.forwarder)}
      ${market === 'GP' ? `<label class="inline-check wide" data-union><input type="checkbox" name="GP-unionCleared"
        ${model.unionCleared ? 'checked' : ''}> Marchandise déjà dédouanée dans l’UE</label>` : ''}</div>
    <p class="muted form-note" data-shipping-note hidden>La livraison de la commande est déjà comptée à la question 1. Ne la remets pas ici.</p>
    <div class="import-taxes" data-import-taxes><h3>${market === 'GP' ? 'Douane et octroi de mer' : 'Douane'}</h3>
      <div class="chips">${chip('radio',market + '-taxMode','Je connais les taux',!total,'rates')}
        ${chip('radio',market + '-taxMode','J’ai le total payé',total,'total')}</div>
      <div class="tax-entries" data-tax-rates>${importTaxes.map(([key,label]) => taxRow(market,key,label,model.taxes?.[key])).join('')}
        <p class="muted form-note">Ces taux dépendent du produit. Ton transitaire peut te les donner. Mets 0 si la taxe ne s’applique pas.</p></div>
      <div class="form-grid" data-tax-total>${marketInput(market,'taxTotal',(market === 'GP' ? 'Douane et octroi de mer payés' : 'Droits de douane payés') + ' (€)',model.taxTotal)}
        ${marketInput(market,'importVat','TVA payée à l’import (€)',model.importVat)}
        <p class="muted form-note wide">Le total figure sur la facture du transitaire. Saisis les taxes hors TVA.</p></div></div>
    <p class="muted form-note" data-no-import>Pas de douane${market === 'GP' ? ' ni d’octroi de mer' : ''} sur ce trajet.</p>`,'data-delivery');
}

function saleStep(market,model) {
  return step('Combien tu le vends ?',channels.map(([channel,label]) => {
    const basis = channel === 'b2c' ? 'TTC' : 'HT';
    const sale = model.sales?.[channel] || {};
    return `<fieldset class="identity-fields sale-channel" data-channel-block="${channel}"><h3>${label}</h3><div class="form-grid">
      ${marketInput(market,channel + '-price','Ton prix ' + basis + ' (€)',priceText(sale.price))}
      ${marketInput(market,channel + '-target','Ou la marge que tu veux (%)',sale.target)}</div>
      ${more(market,channel + '-fees','Frais de vente : commission, emballage…',`<div class="form-grid">
        ${marketInput(market,channel + '-commission','Commission du site (% du prix TTC)',sale.commission)}
        ${marketInput(market,channel + '-packing','Emballage par pièce (€)',sale.packing)}
        ${marketInput(market,channel + '-offeredShipping','Livraison offerte par pièce (€)',sale.offeredShipping)}
        ${marketInput(market,channel + '-fixed','Autres frais par pièce (€)',sale.fixed)}
        ${market === 'FR' ? marketInput(market,channel + '-arrivalFees','Taxes d’arrivée que tu paies, par pièce (€)',sale.arrivalFees) : ''}
        ${marketSelect(market,channel + '-targetType','La marge voulue se calcule sur',[['margin','Le coût (taux de marge)'],['brand','Le prix HT (taux de marque)']],sale.targetType || 'margin')}
        ${marketSelect(market,channel + '-ending','Prix conseillé qui finit par',[['90',',90 €'],['99',',99 €']],sale.ending || '90')}</div>`)}
    </fieldset>`;
  }).join(''));
}

function detailsStep(market,model,fiscal,refs) {
  // L'ancienne commission en euros reste modifiable là où elle a déjà servi.
  const legacyFee = model.fees?.paymentFee || refs.some(ref => ref.fees?.paymentFee);
  return more(market,'details','Plus de détails, pour ton comptable ou ton transitaire',`<div class="form-grid">
      ${marketInput(market,'insurance','Assurance (€)',model.insurance)}
      ${feeFields.filter(([key]) => key !== 'forwarder' && (key !== 'paymentFee' || legacyFee)).map(([key,label]) => marketInput(market,'fee-' + key,label + ' (€)',model.fees?.[key])).join('')}
      ${marketInput(market,'extraTax','Autres taxes (€)',model.extraTax)}
      ${marketInput(market,'actualCustomsValue','Valeur en douane réelle (€)',model.actualCustomsValue)}
      ${marketInput(market,'actualVatBase','Base de TVA réelle (€)',model.actualVatBase)}
      ${taxRow(market,'vat','TVA à l’achat',model.taxes?.vat)}
      ${field('TVA de vente (%)',market + '-saleVat',raw(model.saleVat),'text',numeric + ' list="sale-vat-' + market + '" placeholder="' + raw(fiscal.vats[market][0]) + '"')}
      <datalist id="sale-vat-${market}">${fiscal.vats[market].map(rate => '<option value="' + esc(raw(rate)) + '">').join('')}</datalist></div>
    <div data-cost-preview="${market}" class="purchase-preview"></div>`);
}

const nothing = readCalculation({decimal:['0','1']});
const dl = rows => '<dl class="small-totals">' + rows.map(([title,text]) => `<div><dt>${esc(title)}</dt><dd>${esc(text)}</dd></div>`).join('') + '</dl>';

function costDetail(costs,recover) {
  const taxRows = taxFields.map(([key,label]) => {
    const row = costs.taxes[key];
    const rate = row.mode === 'rate' ? raw(row.value) + ' %' : row.nominalRate ? raw(row.nominalRate) + ' % indicatif' : '—';
    const note = row.mode === 'off' ? row.source : row.mode === 'real' ? 'Montant réel' :
      row.mode === 'missing' ? row.requestedMode === 'total' ? 'Total à renseigner' : row.requestedMode === 'real' ? 'Montant réel à renseigner' : 'Taux à renseigner' :
      row.amount === null ? 'Base à compléter' :
      [row.source,row.rateFrom && 'depuis le ' + date(row.rateFrom)].filter(Boolean).join(' · ');
    return `<tr><td><strong>${label}</strong><small>${esc(note)}${key === 'vat' && recover ? ' · Récupérable' : ''}</small></td>
      <td class="amount">${row.mode === 'off' ? '—' : euros(row.base)}</td><td class="amount">${rate}</td>
      <td class="amount">${euros(row.amount)}</td></tr>`;
  }).join('');
  return dl([['Achat converti',euros(costs.purchase)],['Transport et assurance',euros(costs.shipping)],
      ['Valeur en douane' + (costs.realCustomsValue ? ' · Montant réel' : ''),euros(costs.defaultBase)],
      ['Livraison locale',euros(costs.local)],['Base de TVA' + (costs.realVatBase ? ' · Montant réel' : ''),euros(costs.vatBase)],
      ...(costs.orderFee?.compare(nothing) > 0 ? [['Frais de paiement',euros(costs.orderFee)]] : []),
      ['Autres frais',euros(costs.orderFee ? costs.fees.minus(costs.orderFee) : costs.fees)],['Autres taxes',euros(costs.extra)],
      ...(costs.importTotal?.compare(nothing) > 0 ? [['Total des taxes payé au transitaire',euros(costs.importTotal)]] : [])]) +
    `<div class="table-wrap product-tax-table"><table><thead><tr><th>Taxe</th><th class="amount">Base</th>
      <th class="amount">Taux</th><th class="amount">Montant</th></tr></thead><tbody>${taxRows}</tbody></table></div>` +
    (costs.regionalWarning ? '<p class="form-error">Octroi de mer régional au-dessus de 2,5 %. Vérifie le supplément applicable.</p>' : '') +
    (costs.complete ? dl([['Coût total',euros(costs.total)],['Coût unitaire',euros(costs.unit)]]) :
      tagged('partial','Calcul incomplet') + '<p class="muted">Sous-total des montants connus · ' + euros(costs.knownTotal) + '</p>');
}

function saleDetail(sale) {
  if (!sale?.available) return '<p class="muted form-note">' + esc(sale?.reason || 'Coût à calculer.') + '</p>';
  const spot = sale.atPrice;
  const proposal = sale.proposal;
  const basis = sale.basis.toUpperCase();
  const minimum = sale.minimum ? sale.minimum[sale.basis].formatEuro(2,true) + ' ' + basis :
    'Objectif impossible avec ces frais';
  return `<div class="sale-output">${tagged(sale.tone,sale.badge)}
    ${dl([['TVA de vente',raw(sale.vatRate) + ' %'],['Coût de revient unitaire',euros(sale.cost)],['Frais fixes par unité',euros(sale.fees)],['Prix minimum',minimum]])}
    ${spot ? dl([['Prix HT',euros(spot.ht)],['Prix TTC',euros(spot.ttc)],['Commission par unité',euros(spot.variable)],
      ['Marge nette par unité',euros(spot.margin)],['Taux de marge',pct(spot.marginRate)],['Taux de marque',pct(spot.brandRate)],
      ['Marge sur tout le lot',euros(spot.quantityMargin)]]) : ''}
    ${proposal?.impossible ? '<p class="form-error">Objectif impossible avec ces frais</p>' : ''}
    ${proposal?.rounded ? `<div class="proposal"><strong>Prix suggéré · ${euros(proposal.rounded[sale.basis])} ${basis}</strong>
      ${dl([['Objectif avant arrondi HT',euros(proposal.ht)],['Objectif avant arrondi TTC',euros(proposal.ttc)],
        ['Marge après arrondi',euros(proposal.rounded.margin)],['Taux de marge réel',pct(proposal.rounded.marginRate)],
        ['Taux de marque réel',pct(proposal.rounded.brandRate)]])}
      </div>` : ''}</div>`;
}

export function comparison(saved) {
  const results = readCalculation(saved.results);
  return `<div class="market-grid">${markets.map(([key,label]) => {
    const calc = results[key];
    if (!calc) return `<div class="cost-market"><h3>${label}</h3><p class="muted">Marché sans simulation enregistrée.</p></div>`;
    const costs = calc.exportFromGP ? results.GP?.costs : calc.costs;
    return `<div class="cost-market"><h3>${label}</h3>${dl([
      ['Coût de revient',costs?.complete ? euros(costs.unit) + ' / pièce' : 'Calcul incomplet'],
      ...channels.flatMap(([channel,name]) => { const sale = calc.sales[channel]; return [
        [name + ' · prix',sale.atPrice ? euros(sale.atPrice[sale.basis]) + ' ' + sale.basis.toUpperCase() : '—'],
        [name + ' · marge nette',euros(sale.atPrice?.margin)]
      ]; })
    ])}</div>`;
  }).join('')}</div>`;
}

export function scenarioForm(state,product,refs,saved) {
  if (view.product !== product.id) Object.assign(view,{ product:product.id, market:'GP', open:new Set() });
  const chosen = refs.find(ref => ref.id === product.defaultPurchaseId);
  const models = saved?.inputs.markets || {};
  const model = Object.fromEntries(markets.map(([key]) => [key,models[key] || purchasePrefill(chosen,product,key)]));
  const enabled = key => saved ? !!models[key] : key === 'GP';
  const uses = channel => Object.values(models).some(data => data.sales?.[channel]?.price || data.sales?.[channel]?.target);
  const pro = uses('b2b');
  const profile = state.settings?.vatRegime;
  const regime = state.fiscal.regime || saved?.inputs.regime || (profile === 'vat' ? 'recover' : profile === 'franchise' ? 'franchise' : '');
  // Le calcul enregistré peut dater d'avant un changement d'offre. Il est alors signalé comme saisi à la main.
  const offerFor = key => !models[key] ? chosen : [chosen,...refs].find(ref =>
    ref && ['quantity','unitPrice','currency'].every(name => ref[name] === models[key][name]) &&
    ['orderShipping','orderFee'].every(name => !ref[name] || ref[name] === models[key][name]) &&
    (!ref.orderFee || ref.orderFeeMode === models[key].orderFeeMode));
  const settings = `<div class="form-grid">${selectField('TVA sur tes achats','regime',regimes,regime,'','Choisir')}
    ${field('Date des taux utilisés','day',state.today,'date','required')}
    <p class="muted form-note wide">${link('Taux de TVA, barèmes et seuil de marge','settings/taxes')}</p></div>`;
  return `<form class="product-scenario price-page" id="product-scenario">
    <div class="price-steps">
      <section class="card price-scope"><div><h2>Prix et marge</h2><p class="muted">Réponds aux 3 questions. Le résultat se met à jour tout seul.</p></div>
        <div class="scope-choices"><div><span>Où tu vends</span><div class="chips">${markets.map(([key,label]) =>
          chip('checkbox',key + '-enabled',label,enabled(key))).join('')}</div></div>
        <div><span>À qui</span><div class="chips">${channels.map(([key,label]) =>
          chip('checkbox','channel-' + key,label,key === 'b2c' ? !pro || uses('b2c') : pro)).join('')}</div></div></div>
        ${regime ? '' : settings}</section>
      <div class="market-tabs" data-market-tabs>${markets.map(([key,label]) =>
        `<button type="button" class="market-tab" data-show-market="${key}">${label}</button>`).join('')}</div>
      ${markets.map(([key]) => `<fieldset class="market-steps" data-market-block="${key}" aria-label="${labels[key]}">
        ${buyStep(key,model[key],product,refs,offerFor(key),chosen)}${deliveryStep(key,model[key],product)}${saleStep(key,model[key])}
        <section class="card price-step price-details">${detailsStep(key,model[key],state.fiscal,refs)}</section></fieldset>`).join('')}
      ${regime ? `<section class="card price-step price-details">${more('all','tax','TVA et date des taux',settings)}</section>` : ''}
    </div>
    <aside class="card price-result"><div data-price-result aria-live="polite"></div>
      <p class="form-error" data-product-error role="alert"></p>
      <button class="btn" type="submit">${icon('check',17)} Enregistrer le calcul</button>
      <p class="muted form-note">${estimationNotice}.</p></aside>
  </form>`;
}

function readScenario(form) {
  const fields = Object.fromEntries(new FormData(form));
  const inputs = {day:fields.day,regime:fields.regime,markets:{}};
  for (const [market] of markets) {
    if (!fields[market + '-enabled']) continue;
    const get = key => fields[market + '-' + key];
    const fromStock = market === 'FR' && get('stock') === 'gp';
    const source = fromStock ? key => key === 'departure' ? 'FR' : fields['GP-' + key] : get;
    inputs.markets[market] = {
      ...Object.fromEntries((fromStock ? ['departure',...orderKeys] : purchaseKeys).map(key => [key,source(key)])),
      fees:fromStock ? {} : Object.fromEntries(feeFields.map(([key]) => [key,get('fee-' + key)])),
      unionCleared:get('unionCleared') === 'on', stock:get('stock'), saleVat:get('saleVat'),
      actualCustomsValue:get('actualCustomsValue'), actualVatBase:get('actualVatBase'),
      taxMode:get('taxMode'), taxTotal:get('taxTotal'), importVat:get('importVat'),
      // Une case vide reprend le barème enregistré. Sans barème, la taxe reste signalée comme manquante.
      taxes:Object.fromEntries(taxFields.map(([key]) => {
        const value = (get(key + '-value') || '').trim();
        return [key,value ? {mode:get(key + '-mode'),value} : {mode:'auto',value:''}];
      })),
      sales:Object.fromEntries(channels.map(([channel]) => [channel,Object.fromEntries(saleKeys.map(key => [key,get(channel + '-' + key)]))]))
    };
  }
  return inputs;
}

function missingList(costs) {
  // Une TVA dont seul le taux de douane manque se calculera toute seule.
  const names = costs.missing.filter(key => costs.taxes[key].mode === 'missing').map(key => costs.taxes[key].requestedMode === 'total' ? 'le total des taxes payées' : missingNames[key]);
  return `<div class="result-missing"><strong>Il manque :</strong><ul>${names.map(name => '<li>' + name + '</li>').join('')}</ul></div>`;
}

function costSummary(costs,warnings) {
  const each = amount => amount.dividedBy(costs.quantity);
  const known = amounts => amounts.filter(Boolean).reduce((sum,amount) => sum.plus(amount),nothing);
  const taxes = known([...importTaxes.map(([key]) => costs.taxes[key].amount),costs.importTotal,costs.extra,costs.includedVat]);
  const rows = [
    ...(costs.realCustomsValue ? [['Achat et transport, valeur réelle',costs.defaultBase.plus(costs.local)]] :
      [['Achat',costs.purchase],['Livraison',costs.shipping.plus(costs.local)]]),
    ['Frais de paiement',costs.orderFee],['Douane et taxes',taxes],['Transitaire et autres frais',costs.fees.minus(costs.orderFee)]
  ].filter(([,amount],index) => !index || amount.compare(nothing) > 0);
  return `<div class="result-cost"><span>${costs.complete ? 'Une pièce te coûte' : 'Coût provisoire d’une pièce'}</span>
    <strong>${euros(costs.complete ? costs.unit : costs.knownUnit)}</strong></div>
    ${dl(rows.map(([label,amount]) => [label,euros(each(amount))]))}
    ${costs.complete ? '' : missingList(costs)}
    ${warnings.map(text => '<p class="result-warning">' + text + '</p>').join('')}`;
}

function saleSummary(sale,market,channel,several) {
  const basis = sale.basis.toUpperCase();
  const spot = sale.atPrice;
  const rounded = sale.proposal?.rounded;
  const suggested = spot && rounded?.[sale.basis].compare(spot[sale.basis]) === 0 ? null : rounded;
  const use = (label,price,variant) => `<button class="btn ${variant}" type="button" data-use-price="${market}-${channel}" value="${esc(price)}">${label}</button>`;
  const gain = at => `<div class="result-gain ${at.margin.compare(nothing) < 0 ? 'loss' : ''}"><span>${at.margin.compare(nothing) < 0 ? 'Tu perds par pièce' : 'Ton bénéfice par pièce'}</span>
    <strong>${euros(at.margin)}</strong></div>${dl([['Marge sur le coût',pct(at.marginRate)],['Bénéfice si tu vends tout',euros(at.quantityMargin)]])}`;
  return `<section class="result-sale">${several ? '<h3>' + channelNames[channel] + '</h3>' : ''}
    ${spot ? `<div class="result-price"><span>Ton prix</span><strong>${euros(spot[sale.basis])} ${basis}</strong>${tagged(sale.tone,sale.badge)}</div>
      ${gain(spot)}${use('Utiliser ce prix','','primary')}` : ''}
    ${suggested ? `<div class="result-price"><span>Prix conseillé</span><strong>${euros(suggested[sale.basis])} ${basis}</strong></div>
      ${spot ? dl([['Bénéfice par pièce',euros(suggested.margin)]]) : gain(suggested)}${use('Utiliser le prix conseillé',sale.proposal.suggested,spot ? '' : 'primary')}` : ''}
    ${sale.proposal?.impossible ? '<p class="result-warning">Cette marge est impossible avec ces frais de vente.</p>' : ''}
    ${!spot && !sale.proposal ? '<p class="muted">Écris ton prix ou la marge que tu veux pour voir ton bénéfice.</p>' : ''}
    ${sale.minimum && !several ? '<p class="muted">En dessous de ' + sale.minimum[sale.basis].formatEuro(2,true) + ' ' + basis + ', tu perds de l’argent.</p>' : ''}</section>`;
}

export function bindProductPage(ctx,product,refs) {
  const form = $('#product-scenario');
  if (!form) return;
  const fieldFor = (market,key) => form.elements[inputName(market,key)];
  const set = (market,key,current) => {
    const element = fieldFor(market,key);
    if (element) element.value = raw(current);
  };
  const isOn = name => form.elements[name].checked;
  const show = (element,visible,keepData = false) => {
    if (!element) return;
    element.hidden = !visible;
    if (!keepData) $$('input,select',element).forEach(input => { input.disabled = !visible; });
  };
  const label = element => element.closest('label');

  function refreshFields() {
    const regime = form.elements.regime.value;
    const active = markets.map(([key]) => key).filter(key => isOn(key + '-enabled'));
    if (!active.includes(view.market)) view.market = active[0];
    $('[data-market-tabs]',form).hidden = active.length < 2;
    $$('[data-show-market]',form).forEach(tab => {
      tab.hidden = !active.includes(tab.dataset.showMarket);
      tab.setAttribute('aria-pressed',String(tab.dataset.showMarket === view.market));
    });
    for (const [market] of markets) {
      const block = $('[data-market-block="' + market + '"]',form);
      block.disabled = !active.includes(market);
      block.hidden = market !== view.market;
      const currency = fieldFor(market,'currency').value;
      const exchange = fieldFor(market,'exchangeRate');
      label(exchange).hidden = currency === 'EUR';
      $('span',label(exchange)).textContent = '1 ' + currency + ' = combien d’euros ?';
      if (currency === 'EUR') exchange.value = '1';
      refreshOrder(form,market + '-');
      const totalLine = $('[data-order-total]',block);
      let order = null;
      try { order = orderEstimate(orderInputs(form,market + '-')); } catch { /* Le résultat explique déjà la saisie à corriger. */ }
      totalLine.hidden = !order;
      if (order) totalLine.textContent = 'Total de la commande : ' + order.total + '.';
      $('[data-shipping-note]',block).hidden = !fieldFor(market,'orderShipping').value;
      const fromStock = market === 'FR' && fieldFor('FR','stock').value === 'gp';
      if (market === 'FR') {
        $('[data-export-note]',block).hidden = !fromStock;
        $('[data-own-purchase]',block).hidden = fromStock;
      }
      $('[data-delivery]',block).hidden = fromStock;
      const departure = fieldFor(market,'departure').value;
      const rules = departure ? routeTaxes(departure,market,!!fieldFor(market,'unionCleared')?.checked) : null;
      const abroad = departure !== market;
      const importing = !rules || rules.customs || rules.octroi || rules.regional;
      // Un transport déjà saisi reste visible, pour ne jamais cacher un montant compté.
      show(label(fieldFor(market,'transport')),abroad || !!fieldFor(market,'transport').value);
      show(label(fieldFor(market,'fee-forwarder')),abroad || !!fieldFor(market,'fee-forwarder').value);
      show($('[data-union]',block),abroad && fromUnion(departure));
      $('[data-import-taxes]',block).hidden = !importing;
      $('[data-no-import]',block).hidden = importing || !departure;
      const total = fieldFor(market,'taxMode').value === 'total';
      show($('[data-tax-rates]',block),importing && !total);
      show($('[data-tax-total]',block),importing && total);
      if (importing && !total && rules) for (const [key] of importTaxes) show($('[data-tax-row="' + key + '"]',block),rules[key]);
      if (importing && total) show(label(fieldFor(market,'importVat')),regime !== 'recover');
      show($('[data-tax-row="vat"]',block),!(importing && total));
      fieldFor(market,'saleVat').disabled = fromStock || regime === 'franchise';
      for (const [channel] of channels) {
        const sales = $('[data-channel-block="' + channel + '"]',block);
        sales.hidden = !isOn('channel-' + channel);
        sales.disabled = sales.hidden;
        show(label(fieldFor(market,channel + '-arrivalFees') || sales),!fieldFor(market,channel + '-arrivalFees') || fromStock);
      }
    }
  }

  function renderEstimate() {
    refreshFields();
    const market = view.market;
    const output = $('[data-price-result]',form);
    const regime = form.elements.regime.value;
    let models = {};
    let issue = '';
    try { models = simulateProduct(product,readScenario(form),ctx.state.fiscal,ctx.state.taxRates,{tolerant:true}).results; }
    catch (failure) { issue = regime ? failure.message : 'Indique si tu récupères la TVA sur tes achats.'; }
    for (const [key] of markets) {
      const costs = models[key]?.costs;
      $('[data-cost-preview="' + key + '"]',form).innerHTML = costs && !models[key].exportFromGP ? costDetail(costs,regime === 'recover') : '';
      for (const [tax] of taxFields) {
        const spec = costs?.taxes[tax];
        fieldFor(key,tax + '-value').placeholder = spec?.mode === 'rate' ? raw(spec.value) + ' (enregistré)' : '';
      }
    }
    const result = models[market];
    const costs = result?.exportFromGP ? models.GP?.costs : result?.costs;
    const title = '<h2>Résultat · ' + labels[market] + '</h2>';
    if (!costs) {
      const first = !fieldFor(result?.exportFromGP ? 'GP' : market,'unitPrice').value;
      output.innerHTML = title + '<p class="muted">' + esc(issue || (first ? 'Commence par le prix d’achat et la quantité.' :
        models[result?.exportFromGP ? 'GP' : market]?.error || 'Complète le calcul pour la Guadeloupe.')) + '</p>';
      return;
    }
    const place = result.exportFromGP ? 'GP' : market;
    const warnings = [];
    if (fieldFor(place,'departure').value !== place && costs.shipping.compare(nothing) === 0)
      warnings.push('La livraison n’est pas remplie. Elle est comptée à 0 €.');
    if (costs.regionalWarning) warnings.push('Octroi de mer régional au-dessus de 2,5 %. Vérifie le supplément applicable.');
    const shown = channels.filter(([channel]) => isOn('channel-' + channel));
    output.innerHTML = title + costSummary(costs,warnings) + (costs.complete ?
      shown.map(([channel]) => saleSummary(result.sales[channel],market,channel,shown.length > 1)).join('') +
        (market === 'FR' ? '<p class="muted">Ta fiche garde un seul prix. « Utiliser ce prix » y mettra celui-ci, avec ' +
          esc(raw(result.sales.b2c.vatRate)) + ' % de TVA.</p>' : '') :
      '<p class="muted">Le prix conseillé et ton bénéfice s’afficheront dès que le coût sera complet.</p>');
  }

  // Une offre sans frais ne doit pas effacer le transport ou les frais déjà saisis.
  function applyPurchase(market,model) {
    for (const key of purchaseKeys) if (model[key]) set(market,key,model[key]);
    const union = fieldFor(market,'unionCleared');
    if (union) union.checked = model.unionCleared === true;
    for (const [key] of feeFields) if (model.fees?.[key]) set(market,'fee-' + key,model.fees[key]);
  }

  form.addEventListener('input',renderEstimate);
  form.addEventListener('change',event => {
    const { name = '', value } = event.target;
    const currency = /^([A-Z]{2})-currency$/.exec(name);
    if (currency && value !== 'EUR') set(currency[1],'exchangeRate','');
    if (/-enabled$/.test(name)) {
      if (!markets.some(([key]) => isOn(key + '-enabled'))) event.target.checked = true;
      else if (event.target.checked) view.market = name.slice(0,2);
      const other = name === 'FR-enabled' ? 'GP' : 'FR';
      if (event.target.checked && !fieldFor(name.slice(0,2),'unitPrice').value) {
        // La livraison change selon la destination. Seuls les frais en pourcentage restent valables.
        const percent = fieldFor(other,'orderFeeMode').value === 'percent' ? ['orderFee','orderFeeMode'] : [];
        for (const key of ['currency','quantity','unitPrice','exchangeRate','departure',...percent]) set(name.slice(0,2),key,fieldFor(other,key).value);
      }
    }
    if (/^channel-/.test(name) && !channels.some(([key]) => isOn('channel-' + key))) event.target.checked = true;
    if (name === 'FR-stock' && value === 'gp') form.elements['GP-enabled'].checked = true;
    const offer = event.target.dataset.offer;
    const ref = offer && refs.find(item => item.id === value && !item.archived && !item.supplier.archived);
    if (ref) applyPurchase(offer,purchasePrefill(ref,product,offer));
    renderEstimate();
  });
  form.addEventListener('toggle',event => {
    const name = event.target.dataset.more;
    if (name) view.open[event.target.open ? 'add' : 'delete'](name);
  },true);

  let requestId;
  let sent;
  async function save(controls,apply) {
    const error = $('[data-product-error]',form);
    error.textContent = '';
    controls.disabled = true;
    try {
      const data = readScenario(form);
      if (!data.regime) throw new Error('Indique si tu récupères la TVA sur tes achats.');
      simulateProduct(product,data,ctx.state.fiscal,ctx.state.taxRates);
      const signature = JSON.stringify(data);
      if (sent !== signature) requestId = crypto.randomUUID();
      sent = signature;
      await ctx.mutate('catalog/' + product.id + '/calculations','POST',{ ...data,requestId,apply },apply ?
        'Prix enregistré. Tes prochains devis et factures l’utiliseront.' : 'Calcul enregistré.');
    } catch (issue) { error.textContent = issue.message; }
    finally { controls.disabled = false; }
  }
  form.addEventListener('click',event => {
    const tab = event.target.closest('[data-show-market]');
    if (tab) { view.market = tab.dataset.showMarket; renderEstimate(); }
    const take = event.target.closest('[data-take-offer]');
    if (take) {
      const select = fieldFor(take.dataset.takeOffer,'offer');
      select.value = take.value;
      take.closest('.sheet-price').remove();
      select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    const use = event.target.closest('[data-use-price]');
    if (!use) return;
    const [market,channel] = use.dataset.usePrice.split('-');
    if (use.value) set(market,channel + '-price',use.value);
    return save(use,{ market,channel });
  });
  form.addEventListener('submit',event => {
    event.preventDefault();
    const submit = $('button[type="submit"]',form);
    if (!submit.disabled) return save(submit);
  });
  renderEstimate();
}

export function historyDetail(ctx,saved) {
  const results = readCalculation(saved.results);
  ctx.formDialog('Calcul enregistré',`<p>${estimationNotice}.</p>
    <p>${esc(saved.profile.name)} · ${date(saved.day)} · ${esc(Object.fromEntries(regimes)[saved.inputs.regime])}</p>
    <div class="market-grid">${markets.filter(([key]) => results[key]).map(([key,label]) => {
      const calc = results[key];
      const data = saved.inputs.markets[key];
      return `<div class="cost-market"><h3>${label}</h3>${dl([['Devise',data.currency],['Euros pour une unité',raw(data.exchangeRate)],
        ['Expédition',countryName(data.departure)],['Quantité',data.quantity]])}${calc.exportFromGP ?
          '<p class="muted">Coût repris du stock de Guadeloupe.</p>' : costDetail(calc.costs,saved.inputs.regime === 'recover')}
        ${channels.map(([channel,name]) => '<h4>' + name + '</h4>' + saleDetail(calc.sales[channel])).join('')}</div>`;
    }).join('')}</div>`,'',null,true);
}
