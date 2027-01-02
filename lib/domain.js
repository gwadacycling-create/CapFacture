'use strict';

const { isDeepStrictEqual } = require('node:util');
const { randomUUID } = require('./store');
const { lineTotals, totals, scaled, sum } = require('./money');
const { currencies, normalizeCosts, deliveryModes, incoterms, taxFields, markets, channels, regimes, defaultFiscal,
  decimalInput, customsCode, simulateProduct, freezeCalculation, readCalculation } = require('../public/purchase-cost.mjs');
const { countries, hasRegistry } = require('../public/country.mjs');
const { removableKinds, removalPlan, quoteCanBeArchived } = require('../public/removal.mjs');
const { choiceLimits, sizesOf, colorsOf, stockRows, stockStarted, sumQty, tracksStock, variantKey } = require('../public/stock.mjs');
const { moveDocumentStock } = require('./stock');
const { keyForReference, generatedReference } = require('./product-reference');

class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function ensure(condition, message, status) {
  if (!condition) throw new InputError(message, status);
}

function text(value, label, max = 180, required = false) {
  const clean = typeof value === 'string' ? value.trim() : '';
  ensure(clean.length <= max, label + ' est trop long.');
  ensure(!required || clean.length, label + ' est obligatoire.');
  return clean;
}

function integer(value, label, minimum, maximum) {
  ensure(Number.isSafeInteger(value) && value >= minimum && value <= maximum,
    label + ' est hors de la plage autorisée.');
  return value;
}

function choice(value, options, label) {
  ensure(options.includes(value), label + ' invalide.');
  return value;
}

function date(value, label, optional = false) {
  if (!value && optional) return '';
  const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value) : null;
  ensure(parsed && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value &&
    value >= '2000-01-01' && value <= '2099-12-31', label + ' invalide.');
  return value;
}

function localDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat('fr-CA', { timeZone: 'America/Guadeloupe',
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}

// Tailles ou couleurs d'un produit, sans doublon.
function variantChoices(values, label, maximum) {
  ensure(Array.isArray(values) && values.length <= maximum, label + ' : ' + maximum + ' choix maximum.');
  const clean = values.map(value => text(value, label, choiceLimits.length, true));
  ensure(!clean.some(value => /[,;\n]/.test(value)), label + ' : sépare chaque choix par une virgule.');
  ensure(new Set(clean.map(value => value.toLocaleLowerCase('fr'))).size === clean.length, label + ' : un choix est en double.');
  return clean;
}

// Répartition d'une ligne par taille et couleur. Une case vide ou à zéro n'est pas envoyée.
function lineSplit(input) {
  if (input == null) return [];
  ensure(Array.isArray(input) && input.length <= choiceLimits.sizes * choiceLimits.colors, 'Répartition des tailles invalide.');
  const split = input.map(item => ({ size: text(item?.size, 'Taille', choiceLimits.length), color: text(item?.color, 'Couleur', choiceLimits.length),
    qty: integer(item?.qty, 'Quantité par taille', 1, 99999999) }));
  ensure(split.every(item => item.size || item.color), 'Indique la taille ou la couleur de chaque quantité.');
  ensure(new Set(split.map(variantKey)).size === split.length, 'Une taille est présente deux fois sur la même ligne.');
  return split;
}
const withSplit = ({ split: ignored, ...line }, split) => split?.length ? { ...line, split } : line;

function addDays(day, offset) {
  const value = new Date(day);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

function address(data) {
  return {
    street: text(data.street, 'Adresse', 220), zip: text(data.zip, 'Code postal', 20),
    city: text(data.city, 'Ville', 100), country: text(data.country, 'Pays', 70) || 'France'
  };
}

function registration(value, label, length) {
  const digits = text(value, label, 30).replace(/\s/g, '');
  ensure(!digits || (digits.length === length && /^\d+$/.test(digits)), label + ' doit contenir ' + length + ' chiffres.');
  return digits;
}

function email(value) {
  const result = text(value, 'Adresse e-mail', 180);
  ensure(!result || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result), 'Adresse e-mail invalide.');
  return result;
}

function validateCountry(value, label) {
  const code = text(value, label, 2);
  ensure(!code || countries.some(([country]) => country === code), label + ' est invalide.');
  return code;
}

function validateDecimal(value, label, flags) {
  try { return decimalInput(value,label,flags); }
  catch (error) { throw new InputError(error.message); }
}

function validateCustomsCode(value) {
  try { return customsCode(value); }
  catch (error) { throw new InputError(error.message); }
}

function webLink(value, label) {
  const clean = text(value, label, 900);
  if (!clean) return '';
  let url;
  try { url = new URL(clean); } catch { throw new InputError(label + ' doit être une adresse web complète.'); }
  ensure(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password,
    label + ' doit utiliser HTTP ou HTTPS.');
  return clean;
}

function customerIdentity(data, previous, type) {
  const legacyName = Object.hasOwn(data, 'name') ? data.name : previous.name;
  if (type === 'person') {
    const firstName = text(data.firstName ?? previous.firstName, 'Prénom', 75);
    const lastName = text(data.lastName ?? (data.name !== undefined ? legacyName : previous.lastName ?? legacyName),
      'Nom', 150, true);
    const legacy = previous.type === 'person' ? previous : {};
    return { firstName, lastName, name: text([firstName, lastName].filter(Boolean).join(' '), 'Nom du client', 150, true),
      legalName: '', tradeName: '', siren: legacy.siren || '', siret: legacy.siret || '', ape: '', vatId: legacy.vatId || '' };
  }
  const legalName = text(data.legalName ?? legacyName, 'Raison sociale', 150, true);
  const siret = registration(data.siret ?? previous.siret, 'SIRET', 14);
  const siren = registration(data.siren ?? previous.siren, 'SIREN', 9) || siret.slice(0, 9);
  ensure(!siret || siret.startsWith(siren), 'Le SIRET doit correspondre au SIREN.');
  const ape = text(data.ape ?? previous.ape, 'Code APE', 12).toUpperCase();
  ensure(!ape || /^\d{2}\.?\d{2}[A-Z]$/.test(ape), 'Le code APE doit suivre le format 12.34A ou 1234A.');
  return { name: legalName, legalName, firstName: '', lastName: '', siret, siren, ape,
    tradeName: text(data.tradeName ?? previous.tradeName, 'Nom commercial', 150),
    vatId: text(data.vatId, 'Numéro de TVA', 30) };
}

const documentDefaults = {
  documentColor: '#3b1145', documentAccent: '#ff6a4a', documentLogoSize: 'medium',
  documentSignature: false, documentPayment: false
};

function branding(settings) {
  return Object.fromEntries([...Object.keys(documentDefaults), 'logo'].map(key =>
    [key, settings[key] ?? documentDefaults[key] ?? '']));
}

function documentUrl(value, kind) {
  if (!value) return '';
  ensure(kind === 'quote' || invoiceKinds.includes(kind), 'Ce document ne prend pas de lien de signature ou de paiement.');
  const link = webLink(value, 'Lien destiné au client');
  if (!link) return '';
  const url = new URL(link);
  ensure(url.protocol === 'https:' && url.href.length <= 900, 'Utilise un lien HTTPS de 900 caractères maximum.');
  return url.href;
}

function documentColor(value, label) {
  ensure(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), label + ' doit être une couleur au format #RRGGBB.');
  return value.toLowerCase();
}

const defaults = {
  id: 'company', name: '', tradeName: '', form: 'ei', street: '', zip: '', city: '', country: 'France',
  siren: '', siret: '', registry: '', capital: '', vatId: '', email: '', phone: '',
  vatRegime: '', rate: 850, paymentDays: 30, quoteDays: 30, paymentTerms: 'Virement bancaire',
  penalty: 'Trois fois le taux d’intérêt légal', discountTerms: 'Aucun escompte pour paiement anticipé.',
  iban: '', bic: '', legal: '', insurance: '', logo: '', vatDebits: false, ...documentDefaults
};
// Une facture qui reprend tout le devis est une simple facture, sans acompte ni situation avant elle.
const documentName = doc => doc.kind === 'final' && !doc.earlierReferences?.length ? 'Facture' : documentNames[doc.kind];
const kinds = ['quote', 'invoice', 'deposit', 'progress', 'final', 'credit'];
const invoiceKinds = ['invoice', 'deposit', 'progress', 'final'];
const documentNames = {
  quote: 'Devis', invoice: 'Facture', deposit: 'Facture d’acompte',
  progress: 'Facture de situation', final: 'Facture de solde', credit: 'Avoir'
};
const operations = { goods: 'Livraison de biens', services: 'Prestations de services', mixed: 'Biens et services' };
const logNames = { clients: 'Client', catalog: 'Article', projects: 'Projet', expenses: 'Dépense', tasks: 'Intervention',
  suppliers: 'Fournisseur', purchaseRefs: 'Référence d’achat', taxRates: 'Barème douanier' };

// Les neuf premiers chiffres d’un SIRET sont le SIREN.
const sirenOf = party => party?.siren || (party?.siret || '').slice(0, 9);
const isOwnCompany = (seller, buyer) => !!sirenOf(seller) && sirenOf(seller) === sirenOf(buyer);

class Ledger {
  constructor(store, today = localDate) {
    this.store = store;
    this.today = today;
  }

  settings() {
    const saved = { ...defaults, ...this.store.record('settings', 'company') };
    return { ...saved, siren: sirenOf(saved) };
  }

  updateSettings(data) {
    const logo = text(data.logo, 'Logo', 250000);
    ensure(!logo || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(logo), 'Le logo doit être une image JPEG.');
    const previous = this.settings();
    const saved = {
      id: 'company', name: text(data.name, 'Nom légal', 150), tradeName: text(data.tradeName, 'Nom commercial', 120),
      form: choice(data.form, ['ei', 'company'], 'Forme juridique'), ...address(data),
      siren: registration(data.siren, 'SIREN', 9), siret: registration(data.siret, 'SIRET', 14),
      registry: text(data.registry, 'Immatriculation', 130), capital: text(data.capital, 'Capital social', 40),
      vatId: text(data.vatId, 'Numéro de TVA', 30), email: email(data.email), phone: text(data.phone, 'Téléphone', 40),
      vatRegime: choice(data.vatRegime, ['', 'franchise', 'vat'], 'Régime de TVA'),
      rate: integer(data.rate, 'Taux de TVA', 0, 10000),
      paymentDays: integer(data.paymentDays, 'Délai de paiement', 0, 60),
      quoteDays: integer(data.quoteDays, 'Validité du devis', 1, 365),
      paymentTerms: text(data.paymentTerms, 'Conditions de paiement', 300),
      penalty: text(data.penalty, 'Pénalités', 220), discountTerms: text(data.discountTerms, 'Escompte', 220),
      iban: text(data.iban, 'IBAN', 42), bic: text(data.bic, 'BIC', 20),
      legal: text(data.legal, 'Mentions complémentaires', 1500),
      insurance: text(data.insurance, 'Assurance professionnelle', 500), logo,
      vatDebits: data.vatRegime === 'vat' && data.vatDebits === true,
      documentColor: documentColor(data.documentColor ?? previous.documentColor, 'Couleur principale'),
      documentAccent: documentColor(data.documentAccent ?? previous.documentAccent, 'Couleur d’accent'),
      documentLogoSize: choice(data.documentLogoSize ?? previous.documentLogoSize, ['small','medium','large','hidden'], 'Format du logo'),
      documentSignature: data.documentSignature === undefined ? previous.documentSignature : data.documentSignature === true,
      documentPayment: data.documentPayment === undefined ? previous.documentPayment : data.documentPayment === true
    };
    ensure(!saved.siren || !saved.siret || saved.siret.startsWith(saved.siren), 'Le SIRET doit correspondre au SIREN.');
    this.store.save('settings', saved);
    this.store.log('Paramètres', 'company', 'Informations de l’entreprise mises à jour');
    return saved;
  }

  requiredRecord(kind, id, label) {
    const result = typeof id === 'string' ? this.store.record(kind, id) : null;
    ensure(result, label + ' introuvable.', 404);
    return result;
  }

  saveRecord(kind, id, data) {
    ensure(logNames[kind], 'Type de fiche inconnu.', 404);
    const previous = id ? this.requiredRecord(kind, id, logNames[kind]) : {};
    const common = { id: id || randomUUID(), archived: !!previous.archived };
    let saved;
    if (kind === 'clients') {
      const type = choice(data.type, ['business', 'person', 'public'], 'Type de client');
      const identity = customerIdentity(data, previous, type);
      const clientEmail = email(data.email);
      const duplicates = this.store.records('clients').filter(client => client.id !== id && (
        (identity.siret && client.siret === identity.siret) ||
        (clientEmail && client.email?.toLowerCase() === clientEmail.toLowerCase())
      ));
      ensure(!duplicates.length || data.allowDuplicate === true,
        'Ce SIRET ou cet e-mail existe déjà sur une autre fiche client. Vérifie le doublon avant d’enregistrer.', 409);
      saved = {
        ...previous, ...common, ...identity, type,
        contact: text(data.contact ?? previous.contact, 'Contact', 130), email: clientEmail, phone: text(data.phone, 'Téléphone', 40),
        ...address(data), delivery: text(data.delivery, 'Adresse de livraison', 260),
        notes: text(data.notes, 'Notes', 1500)
      };
    }
    if (kind === 'suppliers') {
      const country = text(data.country, 'Pays ou territoire', 2, true);
      ensure(countries.some(([code]) => code === country), 'Sélectionne un pays ou territoire valide.');
      const siret = registration(data.siret, 'SIRET', 14);
      ensure(!siret || hasRegistry(country), 'Le SIRET est réservé aux fournisseurs de France hexagonale et de Guadeloupe.');
      saved = {
        ...common, name: text(data.name, 'Nom du fournisseur', 150, true), country, siret,
        contact: text(data.contact, 'Nom du contact', 130), phone: text(data.phone, 'Téléphone', 40),
        email: email(data.email), whatsapp: text(data.whatsapp, 'WhatsApp', 70), wechat: text(data.wechat, 'WeChat', 100),
        address: text(data.address, 'Adresse du fournisseur', 350), website: webLink(data.website, 'Site web'),
        alibaba: webLink(data.alibaba, 'Boutique Alibaba'), currency: choice(data.currency, currencies.map(([code]) => code), 'Devise'),
        notes: text(data.notes, 'Notes', 1500)
      };
    }
    if (kind === 'purchaseRefs') {
      const supplier = this.requiredRecord('suppliers', data.supplierId, 'Fournisseur');
      ensure(!previous.supplierId || previous.supplierId === supplier.id, 'La référence appartient à un autre fournisseur.');
      ensure(!supplier.archived || !!id, 'Le fournisseur est archivé.');
      const productId = text(data.productId, 'Produit', 50);
      const product = productId ? this.requiredRecord('catalog',productId,'Produit') : null;
      ensure(!product?.archived || previous.productId === product.id,'Ce produit est archivé.');
      let costs;
      try { costs = normalizeCosts({ ...data, legacyVatBase:previous.legacyVatBase === true }); }
      catch (error) { throw new InputError(error.message); }
      const delayInput = data.delay == null ? '' : data.delay;
      ensure(typeof delayInput === 'string' && /^\d{0,4}$/.test(delayInput), 'Le délai doit être un nombre entier de jours.');
      const delay = delayInput === '' ? null : integer(Number(delayInput), 'Délai', 0, 3650);
      saved = {
        ...common, ...costs, supplierId: supplier.id, productId,
        reference: text(data.reference, 'Référence fournisseur', 100, true),
        name: text(data.name, 'Désignation', 180, true), listing: webLink(data.listing, 'Annonce'),
        priceDate: date(data.priceDate, 'Date du prix'),
        transport: choice(data.transport || '', ['', ...deliveryModes.map(([code]) => code)], 'Mode de livraison'),
        delay, incoterm: choice(data.incoterm || '', ['', ...incoterms], 'Incoterm')
      };
      if (previous.productId && previous.productId !== saved.productId) {
        const oldProduct = this.store.record('catalog',previous.productId);
        if (oldProduct?.defaultPurchaseId === saved.id) {
          this.store.save('catalog',{ ...oldProduct,defaultPurchaseId:'' });
        }
      }
      if (product && !product.defaultPurchaseId && !product.archived && !supplier.archived && !saved.archived &&
        previous.productId !== saved.productId) {
        this.store.save('catalog',{ ...product,defaultPurchaseId:saved.id });
      }
    }
    if (kind === 'catalog') {
      const sku = text(data.sku ?? previous.sku, 'Référence catalogue', 50);
      const internalRef = text(data.internalRef ?? previous.internalRef ?? (sku || generatedReference(common.id)),
        'Référence interne', 75, true);
      const internalRefKey = keyForReference(internalRef);
      ensure(!this.store.records('catalog').some(item => item.id !== id && item.internalRefKey === internalRefKey),
        'Cette référence interne est déjà utilisée par un produit.', 409);
      const defaultPurchaseId = text(data.defaultPurchaseId ?? previous.defaultPurchaseId, 'Référence d’achat par défaut', 50);
      if (defaultPurchaseId) {
        const reference = this.requiredRecord('purchaseRefs',defaultPurchaseId,'Référence d’achat');
        const supplier = this.requiredRecord('suppliers',reference.supplierId,'Fournisseur');
        ensure(reference.productId === common.id, 'La référence d’achat doit être liée à ce produit.');
        ensure((!reference.archived && !supplier.archived) || defaultPurchaseId === previous.defaultPurchaseId,
          'Cette référence ou ce fournisseur est archivé.');
      }
      const photo = text(data.photo ?? previous.photo, 'Photo', 360000);
      ensure(!photo || /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo), 'La photo doit être une image JPEG.');
      saved = {
        ...previous, ...common, name: text(data.name, 'Désignation', 180, true), sku, internalRef, internalRefKey,
        unit: text(data.unit, 'Unité', 20, true), type: choice(data.type, ['goods', 'services'], 'Type d’article'),
        sizes: variantChoices(data.sizes ?? previous.sizes ?? [], 'Tailles', choiceLimits.sizes),
        colors: variantChoices(data.colors ?? previous.colors ?? [], 'Couleurs', choiceLimits.colors),
        stockMode: choice(data.stockMode ?? previous.stockMode ?? 'order', ['order', 'stock'], 'Suivi du stock'),
        lowStock: integer(data.lowStock ?? previous.lowStock ?? 2, 'Alerte de stock', 0, 99999),
        price: integer(data.price, 'Prix HT', 0, 999999999),
        cost: integer(data.cost, 'Coût HT', 0, 999999999), rate: integer(data.rate, 'TVA', 0, 10000),
        description: text(data.description, 'Description', 1200), photo, defaultPurchaseId,
        category: text(data.category ?? previous.category,'Catégorie',90),
        barcode: text(data.barcode ?? previous.barcode,'Code-barres',75),
        customsCode: validateCustomsCode(data.customsCode ?? previous.customsCode),
        origin: validateCountry(data.origin ?? previous.origin,'Pays d’origine'),
        dispatch: validateCountry(data.dispatch ?? previous.dispatch,'Pays d’expédition')
      };
    }
    if (kind === 'taxRates') {
      const code = validateCustomsCode(data.code);
      ensure(code, 'Le code douanier est obligatoire.');
      const market = choice(data.market,markets.map(([key]) => key),'Territoire');
      const origin = validateCountry(data.origin,'Pays d’origine');
      const from = date(data.from,'Date de début');
      const rates = Object.fromEntries(taxFields.filter(([key]) => key !== 'vat')
        .map(([key,label]) => [key,validateDecimal(data.rates?.[key],label)]));
      ensure(Object.values(rates).some(value => value !== ''), 'Renseigne au moins un taux.');
      ensure(!this.store.records('taxRates').some(row => row.id !== id && !row.archived &&
        row.code === code && row.market === market && row.origin === origin && row.from === from),
        'Ce code, ce territoire, cette origine et cette date ont déjà un barème actif.',409);
      saved = { ...common, code, name:code + ' · ' + market, market, origin, from, rates,
        source:text(data.source,'Source du barème',400,true) };
    }
    if (kind === 'projects') {
      if (data.clientId) this.requiredRecord('clients', data.clientId, 'Client');
      saved = {
        ...common, name: text(data.name, 'Nom du projet', 150, true), clientId: data.clientId || '',
        state: choice(data.state, ['planned', 'active', 'finished'], 'État du projet'),
        start: date(data.start, 'Début', true), end: date(data.end, 'Fin', true),
        progress: integer(data.progress, 'Avancement', 0, 100),
        budget: integer(data.budget, 'Budget', 0, 999999999),
        notes: text(data.notes, 'Notes', 1500)
      };
      ensure(!saved.start || !saved.end || saved.end >= saved.start, 'La fin doit suivre le début.');
      ensure(!previous.clientId || previous.clientId === saved.clientId ||
        !this.store.documents().some(doc => doc.projectId === id), 'Le projet est lié à des documents.');
    }
    if (kind === 'expenses') {
      if (data.projectId) this.requiredRecord('projects', data.projectId, 'Projet');
      saved = {
        ...common, name: text(data.name, 'Objet de la dépense', 150, true),
        vendor: text(data.vendor, 'Fournisseur', 150), reference: text(data.reference, 'Référence', 100),
        category: choice(data.category, ['materials', 'subcontract', 'transport', 'other'], 'Catégorie de dépense'),
        projectId: data.projectId || '', date: date(data.date, 'Date de la dépense'),
        paid: date(data.paid, 'Date de paiement', true),
        ht: integer(data.ht, 'Montant HT', 1, 999999999),
        tax: integer(data.tax, 'TVA', 0, 999999999), notes: text(data.notes, 'Notes', 1500),
        orderId: previous.orderId || (data.orderId ? this.requiredRecord('purchaseOrders', data.orderId, 'Bon de commande').id : '')
      };
      ensure(!saved.paid || saved.paid >= saved.date, 'Le paiement doit suivre la date de la dépense.');
      ensure(!saved.paid || saved.paid <= this.today(), 'Le paiement ne peut pas être daté dans le futur.');
    }
    if (kind === 'tasks') {
      if (data.projectId) this.requiredRecord('projects', data.projectId, 'Projet');
      const time = text(data.time, 'Heure', 5);
      ensure(!time || /^([01]\d|2[0-3]):[0-5]\d$/.test(time), 'Heure d’intervention invalide.');
      saved = {
        ...common, name: text(data.name, 'Objet de l’intervention', 150, true),
        projectId: data.projectId || '', assignee: text(data.assignee, 'Personne assignée', 100),
        date: date(data.date, 'Date de l’intervention'), time,
        state: choice(data.state, ['planned', 'active', 'finished'], 'État de l’intervention'),
        notes: text(data.notes, 'Notes', 1500)
      };
    }
    this.store.save(kind, saved);
    this.store.log(id ? 'Modification' : 'Création', saved.id, logNames[kind] + ' · ' + saved.name);
    return saved;
  }

  archiveRecord(kind, id, archived) {
    ensure(logNames[kind], 'Type de fiche inconnu.', 404);
    const record = this.requiredRecord(kind, id, logNames[kind]);
    ensure(typeof archived === 'boolean', 'État d’archivage invalide.');
    if (record.archived === archived) return record;
    if (kind === 'taxRates' && !archived) {
      ensure(!this.store.records('taxRates').some(row => row.id !== id && !row.archived &&
        row.code === record.code && row.market === record.market && row.origin === record.origin && row.from === record.from),
        'Un barème actif existe déjà pour ce code, cette origine, ce territoire et cette date.',409);
    }
    const saved = this.store.save(kind, { ...record, archived });
    this.store.log(saved.archived ? 'Archivage' : 'Réactivation', id, logNames[kind] + ' · ' + saved.name);
    return saved;
  }

  // Une fiche sans vente ni lien est supprimée. Les autres sont archivées pour garder l’historique.
  removeRecord(kind, id) {
    ensure(removableKinds.includes(kind), 'Cette fiche ne peut pas être supprimée.', 404);
    const item = this.requiredRecord(kind, id, logNames[kind]);
    const plan = removalPlan(kind, item, {
      docs: this.store.documents(), stock: this.store.stock(), calculationHistory: this.store.calculationHistory(),
      ...Object.fromEntries(['projects','purchaseRefs','purchaseOrders','expenses','tasks'].map(name => [name, this.store.records(name)]))
    });
    if (plan.archive) {
      this.archiveRecord(kind, id, true);
      return { archived: true };
    }
    this.store.remove(kind, id);
    if (kind === 'catalog') {
      for (const offer of this.store.records('purchaseRefs')) if (offer.productId === id) this.store.remove('purchaseRefs', offer.id);
      this.store.removeCalculations(id);
      this.store.removeStock(id);
    }
    if (kind === 'purchaseRefs') {
      const product = item.productId && this.store.record('catalog', item.productId);
      if (product?.defaultPurchaseId === id) this.store.save('catalog', { ...product, defaultPurchaseId: '' });
    }
    this.store.log('Suppression', id, logNames[kind] + ' · ' + item.name);
    return { archived: false };
  }

  // Un devis émis garde son numéro et son PDF. Sans accord du client, il peut quitter la liste.
  archivedQuotes() { return this.store.record('settings', 'archivedQuotes')?.ids || []; }

  archiveQuote(id, archived) {
    const doc = this.document(id);
    ensure(typeof archived === 'boolean', 'État d’archivage invalide.');
    ensure(quoteCanBeArchived(doc), 'Seul un devis émis et non accepté peut être archivé.', 409);
    const others = this.archivedQuotes().filter(item => item !== id);
    this.store.save('settings', { id: 'archivedQuotes', ids: archived ? [...others, id] : others });
    this.store.log(archived ? 'Archivage' : 'Réactivation', id, 'Devis · ' + doc.number);
    return { archived };
  }

  fiscalSettings() {
    const company = this.settings();
    const regime = company.vatRegime === 'vat' ? 'recover' : company.vatRegime === 'franchise' ? 'franchise' : '';
    return { ...defaultFiscal, regime, ...this.store.record('settings','productTax') };
  }

  saveFiscalSettings(data) {
    const regime = choice(data.regime,regimes.map(([key]) => key),'Régime de TVA');
    const threshold = validateDecimal(data.threshold,'Seuil de marge',{required:true});
    const vats = Object.fromEntries(markets.map(([market,label]) => {
      const values = data.vats?.[market];
      ensure(Array.isArray(values) && values.length > 0 && values.length <= 12, 'Renseigne les taux de TVA pour ' + label + '.');
      const rates = [...new Set(values.map(value => validateDecimal(value,'Taux de TVA ' + label,{required:true})))];
      return [market,rates];
    }));
    const saving = this.store.save('settings',{id:'productTax',regime,threshold,vats});
    this.store.log('Paramètres fiscaux','productTax','TVA des estimations et seuil de marge mis à jour');
    return saving;
  }

  nextReference() {
    const used = new Set(this.store.records('catalog').map(item => item.internalRefKey));
    let number = 1;
    const label = () => 'ART-' + String(number).padStart(4,'0');
    while (used.has(keyForReference(label()))) number++;
    return label();
  }

  // La fiche produit et son offre d'achat sont enregistrées ensemble, ou pas du tout.
  saveProduct(id, data) {
    const { purchase, ...sheet } = data;
    if (!id && !sheet.internalRef && !sheet.sku) sheet.internalRef = this.nextReference();
    if (purchase === undefined) return this.saveRecord('catalog',id,sheet);
    if (purchase === null) return this.saveRecord('catalog',id,{ ...sheet,defaultPurchaseId:'' });
    const product = this.saveRecord('catalog',id,sheet);
    const current = purchase.id ? this.requiredRecord('purchaseRefs',purchase.id,'Référence d’achat') : null;
    ensure(!current || current.productId === product.id,'La référence d’achat doit être liée à ce produit.');
    let supplierId = current?.supplierId || purchase.supplierId;
    if (!supplierId) {
      const name = text(purchase.supplier?.name,'Nom du fournisseur',150,true);
      ensure(!this.store.records('suppliers').some(item => !item.archived && item.name.toLowerCase() === name.toLowerCase()),
        'Ce fournisseur existe déjà. Choisis-le dans la liste.',409);
      supplierId = this.saveRecord('suppliers',undefined,{ name,country:purchase.supplier.country,currency:purchase.currency }).id;
    }
    // Livraison et frais absents de la demande : ceux de l’offre sont gardés.
    const order = Object.fromEntries(Object.entries({ orderShipping:'', orderFee:'', orderFeeMode:'amount' })
      .map(([key,empty]) => [key,purchase[key] ?? current?.[key] ?? empty]));
    const wanted = { ...purchase,...order };
    const known = { orderFeeMode:'amount',...current };
    const differs = keys => !current || keys.some(key =>
      String(wanted[key] ?? '').trim().replace(',','.') !== String(known[key] ?? '').replace(',','.'));
    const changed = differs(['unitPrice','currency','exchangeRate','quantity',...Object.keys(order)]);
    const offer = !changed && !differs(['reference','listing']) ? current : this.saveRecord('purchaseRefs',current?.id,{
      ...(current || { name:product.name }), delay:current?.delay == null ? '' : String(current.delay),
      reference:purchase.reference, listing:purchase.listing, unitPrice:purchase.unitPrice, currency:purchase.currency,
      exchangeRate:purchase.exchangeRate, quantity:purchase.quantity, ...order,
      priceDate:changed ? this.today() : current.priceDate, supplierId, productId:product.id
    });
    const updated = this.requiredRecord('catalog',product.id,'Produit');
    return updated.defaultPurchaseId === offer.id ? updated :
      this.saveRecord('catalog',product.id,{ ...updated,defaultPurchaseId:offer.id });
  }

  // Pièces reçues, ou comptage de ce qui est réellement sur l'étagère.
  saveStock(id, data) {
    const product = this.requiredRecord('catalog', id, 'Produit');
    ensure(tracksStock(product) && !product.archived, 'Active d’abord le stock dans la fiche du produit.');
    const mode = choice(data.mode, ['receipt', 'count'], 'Mouvement de stock');
    const day = date(data.day, 'Date du mouvement');
    ensure(day <= this.today(), 'Le mouvement ne peut pas être daté dans le futur.');
    const note = text(data.note, 'Note', 200);
    ensure(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.requestId || ''), 'Identifiant du mouvement invalide.');
    if (this.store.hasStockMove(data.requestId + ':0')) return { ok: true };
    const stock = this.store.stock();
    const first = !stockStarted(stock, product);
    const rows = new Map(stockRows(stock, product).map(row => [variantKey(row), row]));
    ensure(Array.isArray(data.items) && data.items.length && data.items.length <= rows.size, 'Renseigne au moins une quantité.');
    const moves = data.items.map(item => {
      const row = rows.get(variantKey(item));
      ensure(row, 'Cette taille n’existe plus dans la fiche. Recharge la page.');
      rows.delete(variantKey(item));
      const qty = integer(item.qty, 'Quantité', 0, 99999999);
      return { size: row.size, color: row.color, qty: mode === 'count' ? qty - row.qty : qty };
    }).filter(move => move.qty || (mode === 'count' && first));
    ensure(moves.length || mode === 'count', 'Renseigne au moins une quantité reçue.');
    moves.forEach((move, index) => this.store.appendStockMove({ ...move, id: data.requestId + ':' + index, productId: id,
      reason: mode, day, documentId: '', originId: '', note }));
    if (moves.length) this.store.log(mode === 'count' ? 'Stock compté' : 'Stock reçu', id, product.name + ' · ' +
      (mode === 'count' ? 'total ' + (sumQty(stockRows(this.store.stock(), product)) / 1000) : '+' + sumQty(moves) / 1000));
    return { ok: true };
  }

  // Reporte dans la fiche le prix choisi, pour les prochains devis et factures.
  applyCalculation(product, results, choiceMade) {
    const market = choice(choiceMade?.market,markets.map(([key]) => key),'Marché');
    const channel = choice(choiceMade?.channel,channels.map(([key]) => key),'Type de client');
    const sale = readCalculation(results)[market]?.sales[channel];
    ensure(sale?.available,'Complète le coût du produit avant d’utiliser ce prix.');
    ensure(sale.atPrice,'Renseigne le prix de vente à utiliser.');
    const rate = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(sale.vatRate);
    ensure(rate,'La TVA de vente doit avoir au plus deux décimales.');
    return this.saveRecord('catalog',product.id,{ ...product,
      price:Number(sale.atPrice.ht.rounded(2)), cost:Number(sale.cost.rounded(2)),
      rate:Number(rate[1]) * 100 + Number((rate[2] || '').padEnd(2,'0')) });
  }

  saveProductCalculation(id,data) {
    const product = this.requiredRecord('catalog',id,'Produit');
    ensure(product.type === 'goods' && !product.archived, 'Choisis une marchandise active.');
    const requestId = text(data.requestId,'Identifiant du calcul',50);
    ensure(!requestId || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId),'Identifiant du calcul invalide.');
    const previous = requestId && this.store.calculation(requestId);
    if (previous) {
      ensure(previous.productId === id,'Cet identifiant est déjà utilisé.',409);
      if (data.apply) this.applyCalculation(product,previous.results,data.apply);
      return previous;
    }
    const day = date(data.day,'Date du calcul');
    const fiscal = this.fiscalSettings();
    const profile = { name:product.name, internalRef:product.internalRef, customsCode:product.customsCode,
      origin:product.origin, dispatch:product.dispatch };
    let scenario;
    try { scenario = simulateProduct(profile,{ ...data,day },fiscal,this.store.records('taxRates')); }
    catch (error) { throw new InputError(error.message); }
    ensure(Object.keys(scenario.results).length, 'Active au moins un marché.');
    const results = freezeCalculation(scenario.results);
    if (data.apply) this.applyCalculation(product,results,data.apply);
    const latest = data.apply && this.store.latestCalculations().find(item => item.productId === id);
    if (latest && latest.threshold === fiscal.threshold && isDeepStrictEqual(
      [latest.profile,latest.inputs,latest.results],JSON.parse(JSON.stringify([profile,scenario.inputs,results])))) return latest;
    const saved = this.store.appendCalculation({
      id:requestId || randomUUID(), productId:id, day, created:new Date().toISOString(), profile, threshold:fiscal.threshold,
      inputs:scenario.inputs, results
    });
    this.store.log('Calcul produit',id,product.name + ' · ' + day);
    return saved;
  }

  document(id) {
    const doc = this.store.document(id);
    ensure(doc, 'Document introuvable.', 404);
    return doc;
  }

  normalizeLines(input, regime) {
    ensure(Array.isArray(input) && input.length >= 1 && input.length <= 100, 'Ajoute entre 1 et 100 lignes.');
    return input.map((item, index) => {
      ensure(item && typeof item === 'object', 'Ligne invalide.');
      const productId = text(item.productId, 'Produit', 50);
      const split = lineSplit(item.split);
      return lineTotals({
        ...(productId && this.store.record('catalog', productId) ? { productId } : {}), ...(split.length ? { split } : {}),
        key: String(index + 1), name: text(item.name, 'Désignation', 180, true),
        description: text(item.description, 'Détail', 900), unit: text(item.unit, 'Unité', 20, true),
        qty: integer(split.length ? sumQty(split) : item.qty, 'Quantité', 1, 99999999), price: integer(item.price, 'Prix HT', 0, 999999999),
        discount: integer(item.discount, 'Remise', 0, 10000), cost: integer(item.cost, 'Coût HT', 0, 999999999),
        rate: regime === 'standard' ? integer(item.rate, 'Taux de TVA', 0, 10000) : 0
      });
    });
  }

  financials(doc, docs = this.store.documents(), payments = this.store.payments()) {
    const credits = docs.filter(item => item.number && item.kind === 'credit' && item.sourceId === doc.id);
    const credited = credits.reduce((total, item) => total + item.totals.gross, 0);
    const ledger = payments.filter(payment => payment.invoice === doc.id);
    const received = sum(ledger, 'amount');
    const net = doc.totals.gross - credited;
    const due = doc.number && invoiceKinds.includes(doc.kind) ? net - received : 0;
    let status = doc.state;
    if (doc.number && invoiceKinds.includes(doc.kind)) {
      if (due < 0) status = 'refundDue';
      else if (net === 0) status = 'credited';
      else if (due === 0) status = 'paid';
      else if (doc.due < this.today()) status = 'late';
      else if (received > 0) status = 'partial';
    }
    return { credited, received, balance: Math.max(0, due), refund: Math.max(0, -due), status };
  }

  linked(quoteId) {
    const docs = this.store.documents();
    const invoices = docs.filter(doc => doc.number && invoiceKinds.includes(doc.kind) && doc.sourceId === quoteId);
    const ids = new Set(invoices.map(doc => doc.id));
    const credits = docs.filter(doc => doc.number && doc.kind === 'credit' && ids.has(doc.sourceId));
    return { invoices, credits };
  }

  sumLine(lines, key) {
    const matching = lines.filter(line => line.key === key);
    return {
      ht: sum(matching, 'ht'), tax: sum(matching, 'tax'), costTotal: sum(matching, 'costTotal')
    };
  }

  generated(draft) {
    const source = this.document(draft.sourceId);
    ensure(source.number, 'Le document d’origine doit être émis.');
    if (draft.kind === 'credit') {
      ensure(invoiceKinds.includes(source.kind), 'Seule une facture peut recevoir un avoir.');
      const previous = this.store.documents().filter(item => item.number && item.kind === 'credit' && item.sourceId === source.id);
      const before = previous.flatMap(item => item.lines);
      const lines = source.lines.map(line => {
        const used = this.sumLine(before, line.key);
        const ht = scaled(line.ht - used.ht, draft.percentage);
        const tax = scaled(line.tax - used.tax, draft.percentage);
        return { ...withSplit(line), qty: 1000, unit: 'forfait', discount: 0, price: ht, ht, tax, gross: ht + tax, costTotal: 0 };
      }).filter(line => line.gross > 0);
      ensure(lines.length, 'La facture a déjà été créditée en totalité ou le montant est trop faible.');
      return { lines, totals: totals(lines), seller: source.seller, buyer: source.buyer,
        sourceNumber: source.number, orderNo: source.orderNo, delivery: source.delivery };
    }
    ensure(source.kind === 'quote' && source.state === 'accepted', 'Le devis doit être accepté.');
    const { invoices, credits } = this.linked(source.id);
    const billed = invoices.flatMap(item => item.lines);
    const reversed = credits.flatMap(item => item.lines);
    const active = invoice => invoice.totals.gross >
      sum(credits.filter(credit => credit.sourceId === invoice.id).map(credit => credit.totals), 'gross');
    if (draft.kind === 'deposit') ensure(!invoices.some(invoice => ['progress','final'].includes(invoice.kind) && active(invoice)),
      'Un acompte se facture avant la première situation ou le solde.');
    if (draft.kind === 'progress') ensure(!invoices.some(invoice => invoice.kind === 'final' && active(invoice)),
      'Un solde actif existe déjà sur ce devis.');
    const lines = source.lines.map(line => {
      const positive = this.sumLine(billed, line.key);
      const negative = this.sumLine(reversed, line.key);
      const previous = { ht: positive.ht - negative.ht, tax: positive.tax - negative.tax };
      const basis = draft.kind === 'final' ? 10000 : draft.kind === 'progress'
        ? draft.progress[line.key] ?? draft.percentage : draft.percentage;
      const ht = scaled(line.ht, basis) - (draft.kind === 'deposit' ? 0 : previous.ht);
      const tax = scaled(line.tax, basis) - (draft.kind === 'deposit' ? 0 : previous.tax);
      ensure(ht >= 0 && tax >= 0, 'L’avancement de « ' + line.name + ' » doit couvrir le montant déjà facturé.');
      ensure(ht + previous.ht <= line.ht && tax + previous.tax <= line.tax,
        'Le montant demandé dépasse le solde de « ' + line.name + ' ».');
      const costTotal = line.ht > 0 ? Math.min(line.costTotal, Math.round(line.costTotal * (ht / line.ht))) : 0;
      const sized = withSplit(line, draft.kind === 'final' && (draft.splits?.[line.key] || line.split));
      if (draft.kind === 'final' && !invoices.length) return sized;
      return { ...sized, qty: 1000, price: ht, unit: 'forfait', discount: 0, ht, tax, gross: ht + tax, costTotal };
    }).filter(line => line.gross > 0 || (draft.kind === 'final' && !invoices.length));
    ensure(lines.some(line => line.gross > 0), 'Le montant à facturer est nul.');
    return {
      seller: source.seller, buyer: source.buyer, lines, totals: totals(lines),
      sourceNumber: source.number, orderNo: source.orderNo, delivery: source.delivery,
      contractGross: source.totals.gross,
      previousGross: sum(invoices.map(item => item.totals), 'gross') - sum(credits.map(item => item.totals), 'gross'),
      earlierReferences: [...invoices, ...credits].map(item => item.number)
    };
  }

  // Les tailles sont souvent connues après l'accord : la facture peut les préciser sans changer la quantité du devis.
  finalSplits(source, input) {
    const splits = {};
    for (const line of source.lines) {
      const split = lineSplit(input && Object.hasOwn(input, line.key) ? input[line.key] : null);
      if (!split.length) continue;
      ensure(sumQty(split) === line.qty, 'Les tailles de « ' + line.name + ' » doivent faire ' + line.qty / 1000 + ' au total.');
      splits[line.key] = split;
    }
    return splits;
  }

  draft(id, data) {
    const previous = id ? this.document(id) : null;
    ensure(!previous || !previous.number, 'Ce document émis est verrouillé.', 409);
    const kind = previous ? previous.kind : choice(data.kind, kinds, 'Type de document');
    const settings = this.settings();
    const sourceId = previous ? previous.sourceId : text(data.sourceId, 'Document source', 50);
    const derived = ['deposit','progress','final','credit'].includes(kind);
    ensure(derived === !!sourceId, 'Ce type de document nécessite une référence d’origine valide.');
    const source = derived ? this.document(sourceId) : null;
    const clientId = source ? source.clientId : data.clientId;
    const client = this.requiredRecord('clients', clientId, 'Client');
    ensure(source || !client.archived || (previous && client.id === previous.clientId), 'Ce client est archivé.');
    const projectId = source ? source.projectId : text(data.projectId, 'Projet', 50);
    if (projectId) {
      const project = this.requiredRecord('projects', projectId, 'Projet');
      ensure(!project.clientId || project.clientId === clientId, 'Le projet appartient à un autre client.');
    }
    const regime = source ? source.regime : choice(data.regime, ['standard', 'franchise', 'reverse', 'exempt'], 'Régime de TVA');
    const requestId = text(data.requestId, 'Identifiant du brouillon', 50);
    ensure(!requestId || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId), 'Identifiant du brouillon invalide.');
    if (!id && requestId && this.store.document(requestId)) return this.document(requestId);
    const draftId = id || requestId || randomUUID();
    let draft = {
      clientId, projectId, sourceId, regime, operation: source ? source.operation :
        choice(data.operation, Object.keys(operations), 'Nature de l’opération'),
      title: text(data.title, 'Objet', 180, true), notes: text(data.notes, 'Notes', 1500),
      taxNote: source ? source.taxNote : text(data.taxNote, 'Base légale de TVA', 300),
      orderNo: source ? source.orderNo : text(data.orderNo, 'Bon de commande', 100),
      delivery: source ? source.delivery : text(data.delivery, 'Adresse de livraison', 260) || client.delivery,
      due: date(data.due, kind === 'quote' ? 'Validité du devis' : 'Échéance', kind === 'credit'),
      serviceDate: date(data.serviceDate, 'Date de l’opération', true),
      warranty: source ? source.warranty : text(data.warranty, 'Garantie légale', 300),
      created: previous?.created || this.today(),
      actionUrl: documentUrl(data.actionUrl ?? previous?.actionUrl, kind),
      seller: settings, buyer: client
    };
    if (derived) {
      draft.percentage = kind === 'final' ? 10000 : integer(data.percentage, 'Pourcentage', 1, 10000);
      draft.progress = {};
      if (kind === 'progress' && data.progress && typeof data.progress === 'object') {
        for (const line of source.lines) {
          if (Object.hasOwn(data.progress, line.key)) {
            draft.progress[line.key] = integer(data.progress[line.key], 'Avancement de la ligne', 0, 10000);
          }
        }
      }
      if (kind === 'final') draft.splits = this.finalSplits(source, data.splits);
      draft = { ...draft, kind, ...this.generated({ ...draft, kind }) };
    } else {
      draft.lines = this.normalizeLines(data.lines, regime);
      draft.totals = totals(draft.lines);
    }
    ensure(draft.totals.gross <= 99999999999, 'Le montant total dépasse la limite de cette version.');
    const saved = this.store.draft(draftId, kind, draft);
    this.store.log(previous ? 'Brouillon modifié' : 'Brouillon créé', draftId, documentName({ ...draft, kind }) + ' · ' + draft.title);
    return saved;
  }

  issue(id, { freezeBranding = false } = {}) {
    const draft = this.document(id);
    if (draft.number) return draft;
    const issued = this.today();
    const derived = !!draft.sourceId;
    const data = derived ? { ...draft, ...this.generated(draft) }
      : { ...draft, seller: this.settings(), buyer: this.requiredRecord('clients', draft.clientId, 'Client') };
    ensure(data.totals.gross > 0, 'Le document doit comporter un montant positif.');
    if (freezeBranding) data.seller = { ...data.seller, ...branding(this.settings()) };
    const { seller, buyer } = data;
    if (derived && data.kind !== 'credit') {
      ensure(seller.vatRegime === this.settings().vatRegime,
        'Le régime fiscal a changé depuis le devis. Vérifie le traitement de la TVA avant de poursuivre cette facturation.');
    }
    ensure(seller.name && seller.siren && seller.street && seller.zip && seller.city && seller.vatRegime,
      'Complète le nom légal, le SIREN, l’adresse et le régime fiscal dans Paramètres.');
    ensure(seller.form !== 'company' || (seller.registry && seller.capital),
      'Complète la forme, l’immatriculation et le capital de la société.');
    ensure(buyer.name && buyer.street && buyer.zip && buyer.city, 'Complète l’adresse de facturation du client.');
    ensure(data.kind === 'credit' || !isOwnCompany(seller, buyer),
      'Le client choisi est ta propre entreprise (même SIREN). Modifie le brouillon et choisis le client qui achète.');
    ensure(data.kind === 'credit' || data.due >= issued, 'La validité ou l’échéance est antérieure à l’émission.');
    if (data.kind !== 'quote') {
      ensure(data.serviceDate, 'Renseigne la date de l’opération ou de la référence corrigée.');
      ensure(data.serviceDate <= issued, 'La date de l’opération est postérieure à la date d’émission.');
      ensure(buyer.type === 'person' || (seller.penalty && seller.discountTerms),
        'Renseigne les pénalités de retard et les conditions d’escompte dans Paramètres.');
      ensure(seller.paymentTerms, 'Renseigne les conditions de paiement dans Paramètres.');
    }
    ensure(data.regime !== 'franchise' || seller.vatRegime === 'franchise', 'Le profil fiscal doit être en franchise pour cette mention.');
    ensure(data.regime !== 'standard' || seller.vatRegime === 'vat', 'Le régime de TVA choisi diffère du profil de l’entreprise.');
    ensure(derived || seller.vatRegime !== 'franchise' || data.regime !== 'standard', 'La franchise ne permet pas de facturer la TVA.');
    ensure(data.regime !== 'standard' || data.totals.ht <= 15000 || seller.vatId, 'Renseigne le numéro de TVA de l’entreprise.');
    ensure(data.regime !== 'standard' || !data.lines.some(line => line.rate === 0 && line.ht > 0) || data.taxNote,
      'Précise le motif légal des lignes à TVA nulle.');
    ensure(data.regime !== 'reverse' || (seller.vatId && buyer.type !== 'person' && buyer.vatId && data.taxNote),
      'L’autoliquidation demande les identifiants TVA professionnels et sa base légale.');
    ensure(data.regime !== 'exempt' || data.taxNote, 'Précise la base légale de l’exonération.');
    const { id: ignoredId, number, state, decision, issued: oldIssued, ...snapshot } = data;
    const done = this.store.issue(id, data.kind, issued, snapshot);
    const source = done.sourceId ? this.document(done.sourceId) : null;
    moveDocumentStock(this.store, done, source, done.kind === 'credit' ? this.financials(source).credited : 0);
    return done;
  }

  discard(id) {
    const draft = this.document(id);
    ensure(!draft.number, 'Ce document émis est verrouillé.', 409);
    this.store.discard(id);
    this.store.log('Brouillon supprimé', id, draft.title);
  }

  decide(id, input) {
    const doc = this.document(id);
    const state = choice(input.state, ['accepted', 'refused'], 'Décision');
    ensure(doc.kind === 'quote' && doc.state === 'issued', 'Ce devis ne peut plus recevoir de décision.', 409);
    const at = date(input.date, 'Date de décision');
    ensure(at >= doc.issued && at <= this.today(), 'La décision doit suivre l’émission et être datée au plus tard aujourd’hui.');
    ensure(state !== 'accepted' || at <= doc.due, 'La date d’acceptation dépasse la validité du devis.');
    const reference = text(input.reference, 'Preuve de décision', 250, state === 'accepted');
    const result = this.store.decide(id, state, { date: at, reference });
    this.store.log(state === 'accepted' ? 'Devis accepté' : 'Devis refusé', id, doc.number);
    return result;
  }

  payment(id, input) {
    const invoice = this.document(id);
    ensure(invoice.number && invoiceKinds.includes(invoice.kind), 'Il faut une facture émise.');
    const at = date(input.date, 'Date du mouvement');
    const direction = choice(input.direction, ['receipt','refund'], 'Sens du mouvement');
    const amount = integer(input.amount, 'Montant', 1, 99999999999);
    const method = choice(input.method, ['Virement', 'Carte', 'Chèque', 'Espèces', 'Prélèvement', 'Autre'], 'Mode de règlement');
    const reference = text(input.reference, 'Référence du mouvement', 130);
    const paymentId = text(input.paymentId, 'Identifiant du règlement', 64) || randomUUID();
    const previous = this.store.payments().find(payment => payment.id === paymentId);
    if (previous) {
      ensure(previous.invoice === id && previous.date === at && previous.amount === (direction === 'refund' ? -amount : amount)
        && previous.method === method && previous.reference === reference, 'Identifiant de règlement déjà utilisé.', 409);
      return previous;
    }
    const lastCredit = this.store.documents().filter(doc => doc.kind === 'credit' && doc.sourceId === id && doc.number)
      .map(doc => doc.issued).sort().at(-1);
    ensure(at >= (direction === 'refund' && lastCredit ? lastCredit : invoice.issued) && at <= this.today(),
      'La date du mouvement doit suivre l’émission correspondante et ne peut pas être future.');
    const finance = this.financials(invoice);
    ensure(amount <= (direction === 'refund' ? finance.refund : finance.balance), 'Montant supérieur au solde autorisé.');
    const result = this.store.pay({
      id: paymentId, invoice: id, date: at, amount: direction === 'refund' ? -amount : amount,
      method, reference, recorded: new Date().toISOString()
    });
    this.store.log(direction === 'refund' ? 'Remboursement' : 'Encaissement', id, invoice.number);
    return result;
  }

  snapshot() {
    const docs = this.store.documents();
    const payments = this.store.payments();
    const originals = this.store.archivedPdfIds();
    const archivedQuotes = new Set(this.archivedQuotes());
    const settings = this.settings();
    return {
      mode: this.store.mode, today: this.today(), settings,
      clients: this.store.records('clients'), catalog: this.store.records('catalog').map(({photo,...item}) => ({...item,hasPhoto:!!photo})),
      suppliers: this.store.records('suppliers'), purchaseRefs: this.store.records('purchaseRefs'),
      fiscal: this.fiscalSettings(), taxRates:this.store.records('taxRates'),
      calculations:this.store.latestCalculations(), calculationHistory:this.store.calculationHistory(),
      projects: this.store.records('projects'), expenses: this.store.records('expenses'),
      tasks: this.store.records('tasks'), stock: this.store.stock(), stockMoves: this.store.stockMoves(),
      purchaseOrders: this.store.records('purchaseOrders').map(({seller, ...order}) => ({...order, hasOriginal: originals.has(order.id), seller: {...seller, logo: ''}})),
      docs: docs.map(doc => {
        const seller = doc.seller && { ...doc.seller, logo: '' };
        return { ...doc, seller, ownClient: !doc.number && isOwnCompany(settings, doc.buyer), hasOriginal: originals.has(doc.id), archived: quoteCanBeArchived(doc) && archivedQuotes.has(doc.id),
          ...this.financials(doc, docs, payments) };
      }),
      payments, audit: this.store.audit(), mails: this.store.mails()
    };
  }
}

module.exports = { Ledger, InputError, ensure, text, integer, date, choice, lineSplit, localDate, addDays, documentName, documentNames, operations, invoiceKinds, branding, sirenOf };
