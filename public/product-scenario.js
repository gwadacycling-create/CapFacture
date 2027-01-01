import { $, $$, esc, field, selectField, link, icon, tagged, date } from './ui.js';
import { countryChoices, countryName } from './country.mjs';
import { currencies, taxFields, feeFields, markets, channels, regimes, estimationNotice,
  simulateProduct, readCalculation } from './purchase-cost.mjs';

const labels = Object.fromEntries(markets);
const marketCode = code => code === 'FR' ? 'France' : 'Guadeloupe';
export const euros = amount => amount?.formatEuro() ?? '—';
export const pct = amount => amount?.formatPercent() ?? '—';
const raw = number => String(number ?? '').replace('.',',');
const numeric = 'inputmode="decimal" autocomplete="off"';
const taxModes = [['auto','Selon trajet et barème'],['off','Désactivée'],['rate','Taux manuel (%)'],['real','Montant réel (€)']];
const purchaseKeys = ['departure','currency','quantity','unitPrice','exchangeRate','transport','insurance','local','extraTax'];
const saleKeys = ['price','commission','packing','offeredShipping','fixed','arrivalFees','targetType','target','ending'];
const inputName = (market, key) => market + '-' + key;
const marketInput = (market,key,label,val) => field(label,inputName(market,key),val,'text',key === 'quantity' ? 'inputmode="numeric"' : numeric);
const marketSelect = (market,key,label,options,selected,attrs = '',blank) =>
  selectField(label,inputName(market,key),options,selected,attrs,blank);

function purchasePrefill(ref,product,market) {
  const data = { departure:product.dispatch || ref?.supplier.country || '', unionCleared:false, currency:'EUR' };
  if (!ref) return data;
  return { ...data, quantity:ref.quantity, unitPrice:ref.unitPrice, currency:ref.currency, exchangeRate:ref.exchangeRate,
    [ref.transport === 'local' && data.departure === market ? 'local' : 'transport']:ref.shipping,
    fees:ref.fees };
}

const startPanel = (market,active) => `<div class="cost-market"><h3>${labels[market]}</h3>
  <fieldset class="identity-fields" data-market-block="${market}" ${active ? '' : 'disabled hidden'}>`;
const endPanel = '</fieldset></div>';

function buyPanel(market,model,active,product) {
  const controls = marketSelect(market,'departure','Pays d’expédition',countryChoices,model.departure || product.dispatch,'','Choisir le départ') +
    marketSelect(market,'currency','Devise',currencies,model.currency || 'EUR') +
    marketInput(market,'quantity','Quantité',model.quantity) +
    marketInput(market,'unitPrice','Prix d’achat unitaire',model.unitPrice) +
    marketInput(market,'exchangeRate','Euros pour 1 unité de devise',model.exchangeRate) +
    marketInput(market,'transport','Transport international (€)',model.transport) +
    marketInput(market,'insurance','Assurance (€)',model.insurance) +
    marketInput(market,'local','Livraison locale (€)',model.local) +
    feeFields.map(([key,label]) => marketInput(market,'fee-' + key,label + ' (€)',model.fees?.[key])).join('') +
    marketInput(market,'extraTax','Autres taxes (€)',model.extraTax);
  return `<div class="cost-market"><h3>${labels[market]}</h3>
    <label class="inline-check"><input type="checkbox" name="${market}-enabled" ${active ? 'checked' : ''}> Simuler ce marché</label>
    <fieldset class="identity-fields" data-market-block="${market}" ${active ? '' : 'disabled hidden'}>
      <div class="form-grid">${controls}
      ${market === 'GP' ? `<label class="inline-check wide"><input type="checkbox" name="GP-unionCleared"
        ${model.unionCleared ? 'checked' : ''}> Marchandise déjà dédouanée dans l’UE</label>` : ''}</div>
      <div class="product-buttons"><button type="button" class="btn" data-copy-market="${market}">Recopier vers ${marketCode(market === 'GP' ? 'FR' : 'GP')}</button>
      <button type="button" class="btn" data-use-ref="${market}" hidden>Reprendre l’offre fournisseur</button></div>
    </fieldset></div>`;
}

function taxPanel(market,model,active) {
  return startPanel(market,active) + '<div class="form-grid actual-bases">' +
    marketInput(market,'actualCustomsValue','Valeur en douane réelle (€)',model.actualCustomsValue) +
    marketInput(market,'actualVatBase','Base TVA réelle (€)',model.actualVatBase) + '</div>' +
    taxFields.map(([key,label]) => {
      const tax = model.taxes?.[key];
      const input = key === 'vat'
        ? field('Valeur',market + '-vat-value',tax?.value,'text',numeric + ' list="sale-vat-' + market + '"')
        : marketInput(market,key + '-value','Valeur',tax?.value);
      return `<div class="form-grid tax-product-row">${marketSelect(market,key + '-mode',label,taxModes,tax?.mode || 'auto')}${input}</div>`;
    }).join('') +
    `<div data-cost-preview="${market}" class="purchase-preview"></div>` + endPanel;
}

function saleCard(market,channel,label,model) {
  const p = channel === 'b2c' ? 'TTC' : 'HT';
  const sale = model.sales?.[channel] || {};
  return `<section class="cost-channel"><h4>${label} · prix ${p}</h4><div class="form-grid">
    ${marketInput(market,channel + '-price','Prix ' + p + ' (€)',sale.price)}
    ${marketInput(market,channel + '-commission','Commission (% du TTC)',sale.commission)}
    ${marketInput(market,channel + '-packing','Emballage par unité (€)',sale.packing)}
    ${marketInput(market,channel + '-offeredShipping','Livraison offerte par unité (€)',sale.offeredShipping)}
    ${marketInput(market,channel + '-fixed','Autres frais par unité (€)',sale.fixed)}
    ${market === 'FR' ? marketInput(market,channel + '-arrivalFees','Taxes d’arrivée payées par unité (€)',sale.arrivalFees) : ''}
    ${marketSelect(market,channel + '-targetType','Objectif',[['margin','Taux de marge'],['brand','Taux de marque']],sale.targetType || 'margin')}
    ${marketInput(market,channel + '-target','Objectif (%)',sale.target)}
    ${marketSelect(market,channel + '-ending','Arrondi du prix ' + p,[['90',',90 €'],['99',',99 €']],sale.ending || '90')}
    </div><div data-sale-preview="${market}-${channel}"></div></section>`;
}

function salePanel(market,model,active,fiscal) {
  return startPanel(market,active) + `<div class="form-grid">
      ${market === 'FR' ? marketSelect(market,'stock','Stock de départ',[['local','Stock en France'],['gp','Stock de Guadeloupe vers la France']],model.stock || 'local') : ''}
      ${field('TVA de vente (%)',market + '-saleVat',model.saleVat,'text',numeric + ' list="sale-vat-' + market + '" placeholder="' + fiscal.vats[market][0] + '"')}
      <datalist id="sale-vat-${market}">${fiscal.vats[market].map(rate => '<option value="' + esc(rate) + '">').join('')}</datalist>
    </div>
    <p data-export-note="${market}" class="muted form-note" hidden>TVA de départ à 0 %. Le coût de revient et la quantité proviennent du stock simulé en Guadeloupe.</p>
    ${channels.map(([channel,label]) => saleCard(market,channel,label,model)).join('')}` + endPanel;
}

const dl = rows => '<dl class="small-totals">' + rows.map(([title,text]) => `<div><dt>${esc(title)}</dt><dd>${esc(text)}</dd></div>`).join('') + '</dl>';

function costDetail(costs,recover) {
  const taxRows = taxFields.map(([key,label]) => {
    const row = costs.taxes[key];
    const rate = row.mode === 'rate' ? raw(row.value) + ' %' : row.nominalRate ? raw(row.nominalRate) + ' % indicatif' : '—';
    const note = row.mode === 'off' ? row.source : row.mode === 'real' ? 'Montant réel' :
      row.mode === 'missing' ? row.requestedMode === 'real' ? 'Montant réel à renseigner' : 'Taux à renseigner' :
      row.amount === null ? 'Base à compléter' :
      [row.source,row.rateFrom && 'depuis le ' + date(row.rateFrom)].filter(Boolean).join(' · ');
    return `<tr><td><strong>${label}</strong><small>${esc(note)}${key === 'vat' && recover ? ' · Récupérable' : ''}</small></td>
      <td class="amount">${row.mode === 'off' ? '—' : euros(row.base)}</td><td class="amount">${rate}</td>
      <td class="amount">${euros(row.amount)}</td></tr>`;
  }).join('');
  return dl([['Achat converti',euros(costs.purchase)],['Transport et assurance',euros(costs.shipping)],
      ['Valeur en douane' + (costs.realCustomsValue ? ' · Montant réel' : ''),euros(costs.defaultBase)],
      ['Livraison locale',euros(costs.local)],['Base de TVA' + (costs.realVatBase ? ' · Montant réel' : ''),euros(costs.vatBase)],
      ['Autres frais',euros(costs.fees)],['Autres taxes',euros(costs.extra)]]) +
    `<div class="table-wrap product-tax-table"><table><thead><tr><th>Taxe</th><th class="amount">Base</th>
      <th class="amount">Taux</th><th class="amount">Montant</th></tr></thead><tbody>${taxRows}</tbody></table></div>` +
    (costs.regionalWarning ? '<p class="form-error">Octroi de mer régional au-dessus de 2,5 %. Vérifie le supplément applicable.</p>' : '') +
    (costs.complete ? dl([['Coût total',euros(costs.total)],['Coût unitaire',euros(costs.unit)]]) :
      tagged('partial','Calcul incomplet') + '<p class="muted">Sous-total des montants connus · ' + euros(costs.knownTotal) + '</p>');
}

function saleDetail(sale, market, channel, interactive) {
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
        ${interactive ? `<button class="btn" type="button" data-apply-price="${market}-${channel}" value="${esc(proposal.suggested)}">Appliquer ce prix</button>` : ''}
      </div>` : ''}</div>`;
}

export function comparison(saved) {
  const results = readCalculation(saved.results);
  return `<div class="market-grid">${markets.map(([key,label]) => {
    const calc = results[key];
    if (!calc) return `<div class="cost-market"><h3>${label}</h3><p class="muted">Marché sans simulation enregistrée.</p></div>`;
    return `<div class="cost-market"><h3>${label}</h3>${dl([
      ['Coût de revient à l’arrivée',calc.costs.complete ? euros(calc.costs.unit) + ' / unité' : 'Calcul incomplet'],
      ...channels.flatMap(([channel,name]) => { const sale = calc.sales[channel]; return [
        [name + ' · prix',sale.atPrice ? euros(sale.atPrice[sale.basis]) + ' ' + sale.basis.toUpperCase() : '—'],
        [name + ' · marge nette',euros(sale.atPrice?.margin)]
      ]; })
    ])}</div>`;
  }).join('')}</div>`;
}

export function scenarioForm(state,product,refs,saved) {
  const chosen = refs.find(ref => ref.id === product.defaultPurchaseId);
  const models = saved?.inputs.markets || {};
  const model = Object.fromEntries(markets.map(([key]) => [key,models[key] || purchasePrefill(chosen,product,key)]));
  const enabled = key => saved ? !!models[key] : true;
  const options = refs.map(ref => [ref.id,ref.supplier.name + ' · ' + ref.reference]);
  return `<form class="product-scenario" id="product-scenario">
    <section class="card product-section"><div class="card-head"><div><h2>Achat et transport</h2><p>${estimationNotice}</p></div>
    ${link('Paramètres fiscaux','settings/taxes')}</div>
    <div class="product-top-fields">
      ${field('Date des taux utilisés','day',state.today,'date','required')}
      ${selectField('Régime de TVA','regime',regimes,state.fiscal.regime || saved?.inputs.regime,'required','Choisir le régime')}
      ${selectField('Référence à reprendre','offer',options,chosen?.id,'','Saisie manuelle')}
    </div>
    <p class="muted product-rule" data-local-vat>Frais locaux à saisir HT si la TVA est récupérable, TTC en franchise.</p>
    <div class="market-grid">${markets.map(([key]) => buyPanel(key,model[key],enabled(key),product)).join('')}</div></section>
    <section class="card product-section"><div class="card-head"><div><h2>Taxes</h2>
      <p>Les montants réels du transitaire peuvent remplacer chaque montant de taxe.</p></div></div>
      <div class="market-grid">${markets.map(([key]) => taxPanel(key,model[key],enabled(key))).join('')}</div></section>
    <section class="card product-section"><div class="card-head"><div><h2>Vente et marge</h2>
      <p>Taux de marge = marge ÷ coût de revient. Taux de marque = marge ÷ prix HT.</p></div></div>
      <div class="market-grid">${markets.map(([key]) => salePanel(key,model[key],enabled(key),state.fiscal)).join('')}</div>
      <div class="product-save"><p class="form-error" data-product-error role="alert"></p><button class="btn primary" type="submit">${icon('check',17)} Enregistrer le calcul</button></div></section>
  </form>`;
}

function readScenario(form) {
  const fields = Object.fromEntries(new FormData(form));
  const inputs = {day:fields.day,regime:fields.regime,markets:{}};
  for (const [market] of markets) {
    if (!fields[market + '-enabled']) continue;
    const get = key => fields[market + '-' + key];
    inputs.markets[market] = {
      ...Object.fromEntries(purchaseKeys.map(key => [key,get(key)])),
      fees:Object.fromEntries(feeFields.map(([key]) => [key,get('fee-' + key)])),
      unionCleared:get('unionCleared') === 'on', stock:get('stock'), saleVat:get('saleVat'),
      actualCustomsValue:get('actualCustomsValue'), actualVatBase:get('actualVatBase'),
      taxes:Object.fromEntries(taxFields.map(([key]) => [key,{mode:get(key + '-mode'),value:get(key + '-value')}])),
      sales:Object.fromEntries(channels.map(([channel]) => [channel,Object.fromEntries(saleKeys.map(key => [key,get(channel + '-' + key)]))]))
    };
  }
  return inputs;
}

export function bindProductPage(ctx,product,refs) {
  const form = $('#product-scenario');
  if (!form) return;
  const fieldFor = (market,key) => form.elements[inputName(market,key)];
  const set = (market,key,current) => {
    const element = fieldFor(market,key);
    if (element) element.value = current ?? '';
  };
  function renderEstimate() {
    const regime = form.elements.regime.value;
    const recover = regime === 'recover';
    const noSaleVat = regime === 'franchise';
    for (const [market] of markets) {
      const enabled = fieldFor(market,'enabled').checked;
      $$('[data-market-block="' + market + '"]',form).forEach(block => { block.hidden = !enabled; block.disabled = !enabled; });
      const exchange = fieldFor(market,'exchangeRate');
      exchange.readOnly = fieldFor(market,'currency').value === 'EUR';
      if (exchange.readOnly) exchange.value = '1';
      for (const [key] of taxFields) {
        const input = fieldFor(market,key + '-value');
        const mode = fieldFor(market,key + '-mode').value;
        input.disabled = !['rate','real'].includes(mode);
        input.closest('label').hidden = input.disabled;
        if (key === 'vat') {
          if (mode === 'rate') input.setAttribute('list','sale-vat-' + market);
          else input.removeAttribute('list');
        }
      }
      const stockGp = fieldFor(market,'stock')?.value === 'gp';
      $('[data-export-note="' + market + '"]',form).hidden = !stockGp;
      const saleVat = fieldFor(market,'saleVat');
      saleVat.disabled = stockGp || noSaleVat;
      for (const [channel] of channels) {
        const arrival = fieldFor(market,channel + '-arrivalFees');
        if (arrival) { arrival.disabled = !stockGp; arrival.closest('label').hidden = !stockGp; }
      }
    }
    const selected = form.elements.offer.value;
    $$('[data-use-ref]',form).forEach(control => { control.hidden = !selected; });
    $('[data-local-vat]',form).textContent = recover ? 'Frais locaux à saisir HT. La TVA récupérable reste affichée.' : noSaleVat ?
      'Frais locaux à saisir TTC. La TVA non récupérable entre dans le coût de revient.' : 'Choisis le régime de TVA pour préciser la saisie des frais locaux.';
    let models = {};
    let issue = '';
    try { models = simulateProduct(product,readScenario(form),ctx.state.fiscal,ctx.state.taxRates,{tolerant:true}).results; }
    catch (failure) { issue = failure.message; }
    for (const [market] of markets) {
      const output = $('[data-cost-preview="' + market + '"]',form);
      const result = models[market];
      output.innerHTML = result?.costs ? costDetail(result.costs,recover) :
        '<p class="muted">' + esc(result?.error || issue || 'Saisis les données d’achat.') + '</p>';
      for (const [channel] of channels) {
        $('[data-sale-preview="' + market + '-' + channel + '"]',form).innerHTML = saleDetail(result?.sales?.[channel],market,channel,true);
      }
    }
  }
  function applyPurchase(market,model) {
    for (const key of purchaseKeys) if (Object.hasOwn(model,key)) set(market,key,model[key]);
    const union = fieldFor(market,'unionCleared');
    if (union) union.checked = model.unionCleared === true;
    for (const [key] of feeFields) if (model.fees) set(market,'fee-' + key,model.fees[key]);
  }
  form.addEventListener('input',renderEstimate);
  form.addEventListener('change',event => {
    const currency = /^([A-Z]{2})-currency$/.exec(event.target.name || '');
    if (currency && event.target.value !== 'EUR') set(currency[1],'exchangeRate','');
    renderEstimate();
  });
  form.addEventListener('click',event => {
    const copy = event.target.closest('[data-copy-market]');
    if (copy) {
      const source = copy.dataset.copyMarket;
      const target = source === 'GP' ? 'FR' : 'GP';
      fieldFor(target,'enabled').checked = true;
      applyPurchase(target,readScenario(form).markets[source]);
    }
    const useRef = event.target.closest('[data-use-ref]');
    if (useRef) {
      const market = useRef.dataset.useRef;
      const ref = refs.find(item => item.id === form.elements.offer.value && !item.archived && !item.supplier.archived);
      if (ref) applyPurchase(market,{transport:'',local:'',...purchasePrefill(ref,product,market)});
    }
    const usePrice = event.target.closest('[data-apply-price]');
    if (usePrice) form.elements[usePrice.dataset.applyPrice + '-price'].value = usePrice.value;
    if (copy || useRef || usePrice) renderEstimate();
  });
  let requestId;
  let sent;
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const submit = $('button[type="submit"]',form);
    const error = $('[data-product-error]',form);
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      const data = readScenario(form);
      if (!Object.keys(data.markets).length) throw new Error('Active au moins un marché.');
      simulateProduct(product,data,ctx.state.fiscal,ctx.state.taxRates);
      const signature = JSON.stringify(data);
      if (sent !== signature) requestId = crypto.randomUUID();
      sent = signature;
      await ctx.mutate('catalog/' + product.id + '/calculations','POST',{ ...data,requestId },'Calcul et taux enregistrés dans l’historique.');
    } catch (issue) { error.textContent = issue.message; }
    finally { submit.disabled = false; }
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
        ['Expédition',countryName(data.departure)],['Quantité',data.quantity]])}${costDetail(calc.costs,saved.inputs.regime === 'recover')}
        ${channels.map(([channel,name]) => '<h4>' + name + '</h4>' + saleDetail(calc.sales[channel],key,channel,false)).join('')}</div>`;
    }).join('')}</div>`,'',null,true);
}
