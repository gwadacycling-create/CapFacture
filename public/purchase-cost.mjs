import { countries } from './country.mjs';

// Les saisies décimales sont conservées en texte. Les montants calculés sont des fractions d’entiers BigInt.
const power = places => 10n ** BigInt(places);
const abs = value => value < 0n ? -value : value;
function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a || 1n;
}

class Decimal {
  constructor(numerator, denominator = 1n) {
    if (denominator === 0n) throw new RangeError('Division par zéro.');
    const divisor = gcd(abs(numerator), abs(denominator));
    this.numerator = (denominator < 0n ? -numerator : numerator) / divisor;
    this.denominator = abs(denominator) / divisor;
  }
  plus(other) {
    return new Decimal(this.numerator * other.denominator + other.numerator * this.denominator,
      this.denominator * other.denominator);
  }
  minus(other) { return this.plus(new Decimal(-other.numerator, other.denominator)); }
  times(other) { return new Decimal(this.numerator * other.numerator, this.denominator * other.denominator); }
  dividedBy(other) { return new Decimal(this.numerator * other.denominator, this.denominator * other.numerator); }
  compare(other) {
    const delta = this.numerator * other.denominator - other.numerator * this.denominator;
    return delta < 0n ? -1 : delta > 0n ? 1 : 0;
  }
  rounded(places) {
    const unit = power(places);
    const value = (2n * abs(this.numerator) * unit + this.denominator) / (2n * this.denominator);
    return this.numerator < 0n ? -value : value;
  }
  ceil(places) {
    const unit = power(places);
    const value = this.numerator * unit;
    return value / this.denominator + (value % this.denominator > 0n ? 1n : 0n);
  }
  fixed(places = 2, ceiling = false) {
    const value = ceiling ? this.ceil(places) : this.rounded(places);
    return fixedDigits(value, places, false);
  }
  format(places = 2) { return fixedDigits(this.rounded(places), places, true); }
  formatEuro(places = 2, ceiling = false) {
    return fixedDigits(ceiling ? this.ceil(places) : this.rounded(places), places, true) + ' €';
  }
  formatPercent(places = 2) {
    return fixedDigits(this.rounded(places), places, true) + ' %';
  }
}

function fixedDigits(value, places, localized) {
  const unit = power(places);
  const fraction = String(abs(value) % unit).padStart(places, '0');
  const whole = abs(value) / unit;
  return (value < 0n ? '−' : '') + (localized ? whole.toLocaleString('fr-FR') : String(whole)) +
    (places ? (localized ? ',' : '.') + fraction : '');
}

const zero = new Decimal(0n);
const one = new Decimal(1n);
const hundred = new Decimal(100n);
const currencyNames = new Intl.DisplayNames(['fr'],{type:'currency'});
const preferredCurrencies = ['EUR','USD','CNY'];
export const currencies = [...preferredCurrencies, ...Intl.supportedValuesOf('currency').filter(code => !preferredCurrencies.includes(code))]
  .map(code => [code,code + ' · ' + currencyNames.of(code)]);
export const deliveryModes = [['air', 'Avion'], ['sea', 'Bateau'], ['express', 'Express'], ['local', 'Local']];
export const incoterms = ['EXW','FCA','FAS','FOB','CFR','CIF','CPT','CIP','DAP','DPU','DDP'];
export const taxFields = [['customs', 'Droits de douane'], ['octroi', 'Octroi de mer'],
  ['regional', 'Octroi de mer régional'], ['vat', 'TVA']];
export const feeFields = [['forwarder','Transitaire'], ['handling','Frais de dossier'],
  ['paymentFee','Commission de paiement'], ['other','Autres frais']];
export const markets = [['GP','Guadeloupe'],['FR','France hexagonale']];
export const channels = [['b2c','Particuliers'],['b2b','Professionnels']];
export const regimes = [['recover','Je récupère la TVA'],['franchise','Franchise en base de TVA']];
export const estimationNotice = 'Estimation, à confirmer avec le transitaire ou le comptable';
export const defaultFiscal = {
  regime:'', threshold:'20', vats:{ GP:['8.5','2.1'], FR:['20','10','5.5'] }
};

export function decimalInput(value, label, { required = false, positive = false, integer = false } = {}) {
  const clean = typeof value === 'string' ? value.trim().replace(',', '.') : value == null ? '' : null;
  if (clean === '' && !required && !positive) return '';
  if (clean === '') throw new Error(label + ' est obligatoire.');
  const pattern = integer ? /^\d{1,15}$/ : /^\d{1,15}(?:\.\d{1,12})?$/;
  if (clean === null || !pattern.test(clean)) {
    throw new Error(label + (integer ? ' doit être un nombre entier positif ou nul.' :
      ' doit être un décimal positif ou nul, avec au plus 12 décimales.'));
  }
  const [whole, fraction = ''] = clean.split('.');
  const head = whole.replace(/^0+(?=\d)/, '');
  const tail = fraction.replace(/0+$/, '');
  if (positive && head === '0' && !tail) throw new Error(label + ' doit dépasser zéro.');
  return head + (tail ? '.' + tail : '');
}

function exact(value) {
  if (!value) return zero;
  const [whole, fraction = ''] = value.split('.');
  return new Decimal(BigInt(whole + fraction), power(fraction.length));
}
export const regionalAboveThreshold = rate => exact(rate).compare(exact('2.5')) > 0;

function choice(value, options, label) {
  if (!options.includes(value)) throw new Error(label + ' invalide.');
  return value;
}

function purchaseInputs(input) {
  const currency = choice(input.currency, currencies.map(([code]) => code), 'Devise');
  return {
    currency,
    quantity: decimalInput(input.quantity, 'La quantité commandée', { integer:true, positive:true }),
    unitPrice: decimalInput(input.unitPrice, 'Le prix d’achat unitaire', { required:true }),
    exchangeRate: currency === 'EUR' ? '1' : decimalInput(input.exchangeRate, 'Le taux de change', { positive:true }),
    // Livraison et frais de paiement réglés avec la commande, donc dans sa devise (sur Alibaba, par exemple).
    orderShipping: decimalInput(input.orderShipping, 'La livraison de la commande'),
    orderFee: decimalInput(input.orderFee, 'Les frais de paiement'),
    orderFeeMode: choice(input.orderFeeMode || 'amount', ['amount','percent'], 'Mode des frais de paiement'),
    fees: Object.fromEntries(feeFields.map(([key,label]) => [key, decimalInput(input.fees?.[key],label)]))
  };
}

// Un pourcentage s’applique au montant payé, articles et livraison de la commande.
function orderCosts(costs) {
  const rate = exact(costs.exchangeRate);
  const goods = exact(costs.unitPrice).times(exact(costs.quantity));
  const shipping = exact(costs.orderShipping);
  const fee = costs.orderFeeMode === 'percent' ?
    goods.plus(shipping).times(exact(costs.orderFee)).dividedBy(hundred) : exact(costs.orderFee);
  return { total:goods.plus(shipping).plus(fee),
    purchase:goods.times(rate), shipping:shipping.times(rate), fee:fee.times(rate) };
}

export function orderTotal(input) {
  const costs = purchaseInputs(input);
  const order = orderCosts(costs);
  const euros = order.purchase.plus(order.shipping).plus(order.fee);
  return { currency:costs.currency, total:order.total, euros, unit:euros.dividedBy(exact(costs.quantity)) };
}

export function normalizeCosts(input) {
  return {
    ...purchaseInputs(input),
    quoteQuantity: decimalInput(input.quoteQuantity, 'Le minimum de commande', { integer:true, positive: !!input.quoteQuantity }),
    shipping: decimalInput(input.shipping, 'La livraison'),
    taxes: Object.fromEntries(taxFields.map(([key, label]) => {
      const entry = input.taxes?.[key];
      const mode = choice(entry?.mode ?? 'amount', ['amount','percent'], 'Mode de saisie de la taxe « ' + label + ' »');
      return [key, { mode, value:decimalInput(entry?.value,label),
        base:mode === 'percent' ? decimalInput(entry?.base,'Base de calcul ' + label) : '' }];
    })),
    legacyVatBase: input.legacyVatBase === true,
    vatRecoverable: input.vatRecoverable === true
  };
}

function taxLine(spec, base) {
  const appliedBase = spec.baseOverride ?? base;
  const amount = spec.mode === 'off' ? zero : spec.mode === 'real' ? exact(spec.value) :
    spec.mode === 'rate' && appliedBase !== null ? appliedBase.times(exact(spec.value)).dividedBy(hundred) : null;
  return { ...spec, base:appliedBase, amount };
}

function landed(costs, specs) {
  const quantity = exact(costs.quantity);
  const order = orderCosts(costs);
  const purchase = order.purchase;
  const shipping = exact(costs.transport).plus(exact(costs.insurance)).plus(order.shipping);
  const local = exact(costs.local);
  const extra = exact(costs.extraTax);
  const importTotal = exact(costs.importTotal);
  const defaultBase = costs.actualCustomsValue ? exact(costs.actualCustomsValue) : purchase.plus(shipping);
  const customs = taxLine(specs.customs,defaultBase);
  const octroi = taxLine(specs.octroi,defaultBase);
  const regional = taxLine(specs.regional,defaultBase);
  const vatBase = costs.actualVatBase ? exact(costs.actualVatBase) :
    customs.amount === null ? null : defaultBase.plus(customs.amount).plus(local);
  const vat = taxLine(specs.vat,specs.vat.legacyBase ? defaultBase : vatBase);
  const taxes = { customs, octroi, regional, vat };
  const missing = taxFields.filter(([key]) => taxes[key].amount === null).map(([key]) => key);
  const fees = Object.values(costs.fees).reduce((sum,fee) => sum.plus(exact(fee)),order.fee);
  const includedVat = costs.vatRecoverable ? zero : vat.amount;
  const parts = [defaultBase,local,fees,extra,importTotal,customs.amount,octroi.amount,regional.amount,includedVat];
  const knownTotal = parts.filter(amount => amount !== null).reduce((sum,amount) => sum.plus(amount),zero);
  const complete = missing.length === 0;
  const regionalAmount = regional.mode === 'real' && defaultBase.compare(zero) > 0
    ? regional.amount.dividedBy(defaultBase).times(hundred) : null;
  const regionalWarning = regional.mode === 'rate' ? regionalAboveThreshold(regional.value) :
    regionalAmount?.compare(exact('2.5')) > 0;
  return {
    quantity, purchase, shipping, orderFee:order.fee, local, extra, importTotal, defaultBase, vatBase:vat.base, taxes, fees, includedVat, knownTotal, complete, missing,
    realCustomsValue:!!costs.actualCustomsValue, realVatBase:!!costs.actualVatBase,
    regionalWarning, knownUnit:knownTotal.dividedBy(quantity), total:complete ? knownTotal : null, unit:complete ? knownTotal.dividedBy(quantity) : null
  };
}

export function calculatePurchase(input) {
  const costs = normalizeCosts(input);
  const specs = Object.fromEntries(taxFields.map(([key]) => {
    const item = costs.taxes[key];
    return [key, { mode:item.value === '' ? 'off' : item.mode === 'percent' ? 'rate' : 'real',
      value:item.value, baseOverride:item.base === '' ? undefined : exact(item.base) }];
  }));
  if (costs.legacyVatBase && specs.vat.mode === 'rate' && costs.taxes.vat.base === '') {
    specs.vat.legacyBase = true;
  }
  return landed({ ...costs, transport:costs.shipping }, specs);
}

const eu = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '));
const unionOverseas = new Set(['GP','MQ','GF','RE','YT','MF']);
export const fromUnion = code => eu.has(code) || unionOverseas.has(code);

export function routeTaxes(departure, arrival, unionCleared) {
  const domestic = departure === arrival;
  const customs = !domestic && (arrival === 'GP' ? !fromUnion(departure) || !unionCleared :
    departure !== 'GP' && !fromUnion(departure));
  return { customs, octroi:arrival === 'GP' && !domestic, regional:arrival === 'GP' && !domestic, vat:true };
}

export function customsCode(value) {
  const clean = typeof value === 'string' ? value.trim().replace(/[\s.]/g,'') : '';
  if (clean && !/^(?:\d{6}|\d{8}|\d{10})$/.test(clean)) throw new Error('Le code douanier doit contenir 6, 8 ou 10 chiffres.');
  return clean;
}

function findRate(tariffs, tax, market, profile, day) {
  if (!profile.customsCode) return null;
  return tariffs.filter(row => !row.archived && row.market === market && day >= row.from &&
    profile.customsCode.startsWith(row.code) && (!row.origin || row.origin === profile.origin) && row.rates?.[tax] !== '')
    .filter(row => typeof row.rates?.[tax] === 'string')
    .sort((a,b) => b.code.length - a.code.length || Number(!!b.origin) - Number(!!a.origin) || b.from.localeCompare(a.from))[0] || null;
}

function normalSale(input = {}, label, crossBorder) {
  const percent = (value, label) => decimalInput(value,label);
  return {
    price:decimalInput(input.price,'Prix ' + label),
    packing:decimalInput(input.packing,'Emballage'),
    offeredShipping:decimalInput(input.offeredShipping,'Livraison offerte'),
    fixed:decimalInput(input.fixed,'Autres frais fixes'),
    arrivalFees:crossBorder ? decimalInput(input.arrivalFees,'Taxes d’arrivée prises en charge') : '',
    commission:percent(input.commission,'Commission'),
    targetType:choice(input.targetType || 'margin',['margin','brand'],'Type d’objectif'),
    target:percent(input.target,'Objectif de marge'),
    ending:choice(input.ending || '90',['90','99'],'Arrondi commercial')
  };
}

export function normalizeMarket(input, market, profile) {
  const departure = input.departure || profile.dispatch || '';
  if (!countries.some(([code]) => code === departure)) throw new Error('Choisis le pays d’expédition.');
  const stock = market === 'FR' ? choice(input.stock || 'local',['local','gp'],'Stock de départ') : 'local';
  const taxMode = choice(input.taxMode || 'rates',['rates','total'],'Saisie des taxes');
  return {
    ...purchaseInputs(input), departure, unionCleared:input.unionCleared === true,
    transport:decimalInput(input.transport,'Transport international'),
    insurance:decimalInput(input.insurance,'Assurance'),
    local:decimalInput(input.local,'Livraison locale'),
    extraTax:decimalInput(input.extraTax,'Autres taxes'),
    taxMode, taxTotal:taxMode === 'total' ? decimalInput(input.taxTotal,'Le total des taxes') : '',
    importVat:taxMode === 'total' ? decimalInput(input.importVat,'La TVA payée à l’import') : '',
    actualCustomsValue:decimalInput(input.actualCustomsValue,'Valeur en douane réelle'),
    actualVatBase:decimalInput(input.actualVatBase,'Base TVA réelle'),
    taxes:Object.fromEntries(taxFields.map(([key,label]) => {
      const tax = input.taxes?.[key];
      const mode = choice(tax?.mode || 'auto',['auto','off','rate','real'],'Mode pour « ' + label + ' »');
      return [key,{ mode, value:mode === 'rate' || mode === 'real' ? decimalInput(tax?.value,label) : '' }];
    })),
    stock, saleVat:stock === 'gp' ? '' : decimalInput(input.saleVat,'TVA de vente'),
    sales:Object.fromEntries(channels.map(([key,label]) => [key,normalSale(input.sales?.[key],label,stock === 'gp')]))
  };
}

function tariffSpec(tax, data, profile, market, day, fiscal, tariffs, rules) {
  const requested = data.taxes[tax];
  if (requested.mode === 'off') return {mode:'off',value:'',source:'Désactivée manuellement'};
  const row = tax === 'vat' ? null : findRate(tariffs,tax,market,profile,day);
  const nominal = tax === 'vat' ? fiscal.vats[market][0] : row?.rates[tax];
  if (requested.mode === 'real' || requested.mode === 'rate') {
    return { mode:requested.value === '' ? 'missing' : requested.mode, value:requested.value,
      nominalRate:requested.mode === 'real' && rules[tax] ? nominal || '' : '',
      requestedMode:requested.mode,
      source:requested.mode === 'real' ? 'Montant réel' : 'Taux saisi' };
  }
  if (!rules[tax]) return {mode:'off',value:'',source:'Hors trajet'};
  if (nominal === undefined || nominal === '') return {mode:'missing',value:'',source:''};
  return {mode:'rate',value:nominal,source:row ? row.source : 'Paramètres TVA', rateFrom:row?.from || ''};
}

// Le transitaire facture parfois un seul total. Les taxes ne sont alors plus calculées une par une.
function totalSpecs(data, regime) {
  const included = { mode:'off', value:'', source:'Comprise dans le total du transitaire' };
  const missing = requestedMode => ({ mode:'missing', value:'', source:'', requestedMode });
  return {
    customs:data.taxTotal === '' ? missing('total') : included, octroi:included, regional:included,
    vat:regime === 'recover' ? { mode:'off', value:'', source:'Récupérable, non comptée dans le coût' } :
      data.importVat === '' ? missing('real') : { mode:'real', value:data.importVat, source:'Montant réel' }
  };
}

function salesAt(ht, cost, fees, commission, t, quantity) {
  const ttc = ht.times(one.plus(t));
  const variable = ttc.times(commission);
  const margin = ht.minus(cost).minus(fees).minus(variable);
  return { ht, ttc, variable, margin, quantityMargin:margin.times(quantity),
    marginRate:cost.compare(zero) > 0 ? margin.dividedBy(cost).times(hundred) : null,
    brandRate:ht.compare(zero) > 0 ? margin.dividedBy(ht).times(hundred) : null };
}

function commercialPrice(minimum, ending) {
  const cents = BigInt(ending);
  const whole = minimum.ceil(0) - 1n;
  const candidate = new Decimal(whole * 100n + cents,100n);
  return candidate.compare(minimum) >= 0 ? candidate : candidate.plus(one);
}

function evaluateSale(input, channel, landedCost, vatRate, threshold) {
  if (!landedCost?.complete) return {available:false,reason:'Coût de revient incomplet'};
  const { unit:cost, quantity } = landedCost;
  const t = exact(vatRate).dividedBy(hundred);
  const commission = exact(input.commission).dividedBy(hundred);
  const fees = [input.packing,input.offeredShipping,input.fixed,input.arrivalFees].map(exact).reduce((sum,item) => sum.plus(item),zero);
  const basis = channel === 'b2c' ? 'ttc' : 'ht';
  const fromPrice = amount => basis === 'ttc' ? amount.dividedBy(one.plus(t)) : amount;
  const denominator = one.minus(commission.times(one.plus(t)));
  const atPrice = input.price !== '' ? salesAt(fromPrice(exact(input.price)),cost,fees,commission,t,quantity) : null;
  let tone = 'draft';
  let badge = 'Prix à renseigner';
  if (atPrice) {
    if (atPrice.margin.compare(zero) < 0) { tone = 'late'; badge = 'À perte'; }
    else if (!atPrice.marginRate) { badge = 'Coût nul · taux indisponible'; }
    else if (atPrice.marginRate.compare(exact(threshold)) < 0) { tone = 'partial'; badge = 'Sous le seuil'; }
    else { tone = 'accepted'; badge = 'Seuil atteint'; }
  }
  let minimum = null;
  if (denominator.compare(zero) > 0) {
    const ht = cost.plus(fees).dividedBy(denominator);
    minimum = {ht,ttc:ht.times(one.plus(t))};
  }
  let proposal = null;
  if (input.target !== '') {
    const target = exact(input.target).dividedBy(hundred);
    const divider = input.targetType === 'brand' ? denominator.minus(target) : denominator;
    if (divider.compare(zero) <= 0) proposal = {impossible:true};
    else {
      const ht = (input.targetType === 'brand' ? cost : cost.times(one.plus(target))).plus(fees).dividedBy(divider);
      const ttc = ht.times(one.plus(t));
      const rounded = commercialPrice(basis === 'ttc' ? ttc : ht,input.ending);
      proposal = {ht,ttc,rounded:salesAt(fromPrice(rounded),cost,fees,commission,t,quantity),
        suggested:rounded.fixed(), basis};
    }
  }
  return {available:true, vatRate, cost, fees, atPrice, minimum, proposal, tone, badge, basis};
}

export function simulateProduct(profile, input, fiscal, tariffs, { tolerant = false } = {}) {
  const regime = input.regime || fiscal.regime;
  choice(regime,regimes.map(([key]) => key),'Régime de TVA');
  const day = input.day;
  const calendar = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(day) : null;
  if (!calendar || !Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0,10) !== day) {
    throw new Error('La date du calcul est invalide.');
  }
  const models = {};
  const results = {};
  for (const [market] of markets) {
    if (!input.markets?.[market]) continue;
    try {
      const data = normalizeMarket(input.markets[market],market,profile);
      const rules = routeTaxes(data.departure,market,data.unionCleared);
      const useTotal = data.taxMode === 'total' && (rules.customs || rules.octroi || rules.regional);
      const specs = useTotal ? totalSpecs(data,regime) :
        Object.fromEntries(taxFields.map(([key]) => [key,tariffSpec(key,data,profile,market,day,fiscal,tariffs,rules)]));
      models[market] = data;
      results[market] = { costs:landed({ ...data, importTotal:useTotal ? data.taxTotal : '',
        vatRecoverable:regime === 'recover' },specs), sales:{} };
    } catch (error) {
      if (!tolerant) throw error;
      results[market] = {error:error.message};
    }
  }
  for (const [market,data] of Object.entries(models)) {
    const exportFromGP = data.stock === 'gp';
    const calc = results[market];
    const saleCost = results[exportFromGP ? 'GP' : market]?.costs;
    const rate = exportFromGP || regime === 'franchise' ? '0' : data.saleVat || fiscal.vats[market][0];
    calc.sales = Object.fromEntries(channels.map(([key]) => [key,evaluateSale(data.sales[key],key,saleCost,rate,fiscal.threshold)]));
    calc.exportFromGP = exportFromGP;
  }
  return { inputs:{ regime,day,markets:models }, results };
}

export function freezeCalculation(value) {
  if (value instanceof Decimal) return {decimal:[String(value.numerator),String(value.denominator)]};
  if (Array.isArray(value)) return value.map(freezeCalculation);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,freezeCalculation(item)]));
  return value;
}

export function readCalculation(value) {
  if (value && Array.isArray(value.decimal)) return new Decimal(...value.decimal.map(BigInt));
  if (Array.isArray(value)) return value.map(readCalculation);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,readCalculation(item)]));
  return value;
}
