'use strict';

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const QRCode = require('./vendor/qrcode');
const { documentNames, invoiceKinds, operations, sirenOf } = require('./domain');
const { splitLabels } = require('../public/stock.mjs');

const publicPath = join(__dirname, '..', 'public');
const style = readFileSync(join(publicPath, 'document.css'), 'utf8');
const script = readFileSync(join(publicPath, 'document-pages.js'), 'utf8');
const fontRanges = {
  'latin-ext': 'U+100-24F,U+2C7,U+2DD,U+300-36F,U+1E00-1EFF',
  latin: 'U+20-FF,U+131,U+152-153,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2039-203A,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215',
  extra: 'U+2021,U+2070-209F,U+2150-215F,U+2190,U+2192,U+2260,U+2264-2265'
};
const fonts = Object.entries(fontRanges).map(([name, range]) => {
  const font = readFileSync(join(publicPath, 'fonts', 'figtree-' + name + '.woff2')).toString('base64');
  return `@font-face{font-family:Figtree;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:300 900;font-display:block;unicode-range:${range}}`;
}).join('\n');
const scriptHash = createHash('sha256').update(script).digest('base64');
const policy = `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const decimal = value => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(value);
const day = value => value ? value.split('-').reverse().join('/') : '';
const city = party => [party.zip, party.city, party.country].filter(Boolean).join(' ');
const statesEi = name => /(^|[\s,(])(ei|entrepreneur individuel)($|[\s,)])/i.test(name || '');
const legalName = party => [party.name, party.form === 'ei' && !statesEi(party.name) ? 'EI' : ''].filter(Boolean).join(', ');
const ids = party => [
  party.siret ? 'SIRET ' + party.siret : party.siren && 'SIREN ' + party.siren,
  party.registry, party.capital && 'Capital social : ' + party.capital, party.vatId && 'TVA ' + party.vatId
].filter(Boolean);
const textLines = fields => fields.filter(Boolean).map(esc).join('\n');
const amount = (value, currency) => new Intl.NumberFormat('fr-FR', {
  style: 'currency', currency, currencyDisplay: 'narrowSymbol'
}).format((value ?? 0) / 100);
const hex = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
const rgb = value => value.slice(1).match(/../g).map(part => parseInt(part, 16));
const mix = (value, ratio) => '#' + rgb(value).map(part =>
  Math.round(part * ratio + 255 * (1 - ratio)).toString(16).padStart(2, '0')).join('');

function foreground(color) {
  const channels = rgb(color).map(channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  const luminance = .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
  return luminance > .179 ? '#000000' : '#ffffff';
}

function theme(seller) {
  const primary = hex(seller.documentColor, '#3b1145').toLowerCase();
  const accent = hex(seller.documentAccent, '#ff6a4a');
  const original = primary === '#3b1145';
  const pale = original ? '#f6f0f7' : mix(primary, .07);
  const line = original ? '#e6dbe9' : mix(primary, .15);
  const track = original ? '#dccbe0' : mix(primary, .23);
  const logo = { small: [15,14], medium: [19,19], large: [29,23] }[seller.documentLogoSize] || [19,19];
  return {
    variables: [
      ['primary', primary], ['accent', accent], ['on-primary', foreground(primary)], ['on-accent', foreground(accent)],
      ['primary-readable', foreground(primary) === '#ffffff' ? primary : '#26102c'],
      ['pale', pale], ['line', line], ['track', track],
      ['logo-width', logo[0] + 'mm'], ['logo-height', logo[1] + 'mm']
    ].map(([name, value]) => '--' + name + ':' + value).join(';'),
    className: seller.documentLogoSize === 'hidden' ? 'logo-hidden' : ''
  };
}

function qr(url) {
  const matrix = QRCode(0, 'M');
  matrix.addData(url, 'Byte');
  matrix.make();
  const edge = matrix.getModuleCount();
  const modules = [];
  for (let y = 0; y < edge; y++) {
    for (let x = 0; x < edge; x++) {
      if (matrix.isDark(y, x)) modules.push(`M${x + 4} ${y + 4}h1v1h-1z`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${edge + 8} ${edge + 8}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${modules.join('')}" fill="#000"/></svg>`;
  return {
    src: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'),
    width: Math.min(42, Math.max(24, Math.ceil((edge + 8) * .32)))
  };
}

function actionLink(doc, settings, today) {
  if (!doc.actionUrl) return null;
  let url;
  try { url = new URL(doc.actionUrl); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 900) return null;
  if (doc.kind === 'quote' && settings.documentSignature && !['accepted', 'refused'].includes(doc.state) &&
    (!doc.due || !today || doc.due >= today)) {
    return { label: 'Accepter ce devis', detail: 'Ouvrez le lien personnel pour signer ce devis.', url };
  }
  if (invoiceKinds.includes(doc.kind) && settings.documentPayment && doc.status !== 'paid' &&
    (!doc.number || doc.balance > 0)) {
    return { label: 'Payer cette facture', detail: 'Lien de règlement de cette facture.', url };
  }
  return null;
}

function heroAside(doc, buyerStatus, settings, today) {
  if (buyerStatus.status === 'paid') {
    return `<aside class="hero-aside paid"><h2>Payée</h2>${buyerStatus.date ? `<p>Réglée le ${day(buyerStatus.date)}${buyerStatus.method ? ' · ' + esc(buyerStatus.method) : ''}</p>` : ''}</aside>`;
  }
  const action = actionLink(doc, settings, today);
  if (action) {
    const code = qr(action.url.href);
    return `<aside class="hero-aside"><a href="${esc(action.url.href)}" target="_blank" rel="noopener noreferrer" aria-label="${action.label}">
      <img class="qr" src="${code.src}" style="width:${code.width}mm;height:${code.width}mm" alt="QR code · ${action.label}"></a>
      <h2>${action.label}</h2><p>${action.detail}</p>
      <a href="${esc(action.url.href)}" target="_blank" rel="noopener noreferrer">${esc(action.url.hostname)} · Ouvrir le lien</a></aside>`;
  }
  if (doc.kind === 'purchase') {
    return `<aside class="hero-aside"><h2>Confirmation</h2><p>Merci de confirmer les prix, les quantités et la date d’expédition.</p>
      ${doc.incoterm ? `<p>${esc(doc.incoterm)}${doc.shippingMode ? ' · ' + esc(doc.shippingMode) : ''}</p>` : ''}</aside>`;
  }
  const [label, value] = keyFact(doc);
  return `<aside class="hero-aside"><h2>${label}</h2><p class="key-fact">${esc(value)}</p></aside>`;
}

// The coloured card carries one fact. The details below only list the others.
function keyFact(doc) {
  if (doc.kind === 'credit') return ['Facture corrigée', doc.sourceNumber];
  if (doc.decision?.date && ['accepted', 'refused'].includes(doc.state)) {
    return [doc.state === 'accepted' ? 'Devis accepté le' : 'Devis refusé le', day(doc.decision.date)];
  }
  return [doc.kind === 'quote' ? 'Valable jusqu’au' : 'Échéance', day(doc.due)];
}

function partyCard(title, party, identifiers) {
  return `<section class="infobox"><h2>${title}</h2><strong>${esc(party.name)}</strong>
    <p>${textLines([party.attention || party.contact, party.street, city(party), identifiers.join(' · '),
      [party.email, party.phone].filter(Boolean).join(' · ')])}</p></section>`;
}

// A quote needs the client’s name and address. An invoice to a business also carries its SIREN and VAT number.
function buyerIds(doc) {
  if (doc.kind === 'purchase') return ids(doc.buyer);
  if (doc.kind === 'quote' || doc.buyer.type === 'person') return [];
  const siren = sirenOf(doc.buyer);
  return [siren && 'SIREN ' + siren, doc.buyer.vatId && 'TVA ' + doc.buyer.vatId].filter(Boolean);
}

function detailCards(doc, aside) {
  const purchase = doc.kind === 'purchase';
  const quote = doc.kind === 'quote';
  const delivery = doc.delivery || (purchase ? [doc.seller.tradeName || doc.seller.name, doc.seller.street, city(doc.seller)].filter(Boolean).join('\n') : '');
  const metadata = [
    [purchase ? 'Date' : quote ? 'Date du devis' : 'Date d’émission', doc.number ? day(doc.issued) : 'À l’émission'],
    [purchase ? 'Livraison prévue' : quote ? 'Valable jusqu’au' : 'Échéance', day(doc.due)],
    [quote ? 'Date prévue' : 'Date de l’opération', day(doc.serviceDate)],
    ['Opération', !quote && operations[doc.operation]],
    [doc.kind === 'credit' ? 'Facture corrigée' : 'Document d’origine', doc.sourceNumber],
    ['Commande client', doc.orderNo],
    ['Incoterm', doc.incoterm],
    ['Transport', doc.shippingMode],
    ['Devise', purchase && doc.currency]
  ];
  const details = metadata.filter(([label, value]) => value && !aside.includes(`<h2>${label}</h2>`)).map(([label, value]) =>
    `<div><dt>${label}</dt><dd${/^\d\d\/\d\d\/\d{4}$/.test(value) ? ' class="date"' : ''}>${esc(value)}</dd></div>`);
  return `<div class="info">${partyCard(purchase ? 'Fournisseur / Supplier' : 'Client', doc.buyer, buyerIds(doc))}
    ${delivery ? `<section class="infobox"><h2>${purchase ? 'Livraison / Ship to' : 'Livraison'}</h2><p>${esc(delivery)}</p></section>` : ''}
    ${details.length ? `<dl class="infobox meta">${details.join('')}</dl>` : ''}</div>`;
}

function documentTable(doc, source, money) {
  const purchase = doc.kind === 'purchase';
  const vat = doc.regime === 'standard';
  const deposit = doc.kind === 'deposit' && source;
  const percent = value => decimal(value / 100) + ' %';
  const headings = purchase ? ['Désignation', 'Réf. fournisseur', 'Qté', 'Prix unitaire', ...(vat ? ['TVA'] : []), vat ? 'Total HT' : 'Total'] :
    deposit ? ['Désignation', 'Base HT', 'Part', ...(vat ? ['TVA'] : []), 'Total HT'] :
      ['Désignation', 'Qté', 'Prix unitaire HT', ...(vat ? ['TVA'] : []), 'Total HT'];
  const widths = purchase ? (vat ? [34,15,8,17,9,17] : [43,15,8,17,17]) : vat ? [48,10,16,9,17] : [54,9,19,18];
  const baseline = new Map((source?.lines || []).map(line => [line.key, line]));
  const rows = doc.lines.map(line => {
    const details = [line.description, ...splitLabels(line.split, purchase ? ['Tailles / Sizes', 'Couleurs / Colors'] : undefined), line.discount ? 'Remise : ' + percent(line.discount) : ''].filter(Boolean);
    const quantity = [decimal(line.qty / 1000), line.unit].filter(Boolean).join(' ');
    const cols = purchase ? [line.reference || '—', quantity, money(line.price)] :
      deposit ? [money(baseline.get(line.key)?.ht), percent(doc.percentage)] : [quantity, money(line.price)];
    if (vat) cols.push(percent(line.rate));
    return `<tr><td><strong>${esc(line.name)}</strong>${details.length ? `<small>${textLines(details)}</small>` : ''}</td>
      ${cols.map(value => '<td>' + esc(value) + '</td>').join('')}<td>${esc(money(line.ht))}</td></tr>`;
  });
  return `<div class="table-box"><table><colgroup>${widths.map(width => `<col style="width:${width}%">`).join('')}</colgroup>
    <thead><tr>${headings.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

const totalLine = (label, value, major = false) => `<div${major ? ' class="major"' : ''}><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
const note = (value, heading) => value ? `<div>${heading ? `<h2>${heading}</h2>` : ''}<p>${esc(value)}</p></div>` : '';

function summary(doc, money, totalLabel) {
  const purchase = doc.kind === 'purchase';
  const invoice = invoiceKinds.includes(doc.kind);
  const seller = doc.seller;
  const payment = purchase ? doc.paymentTerms : [seller.paymentTerms, seller.iban && 'IBAN : ' + seller.iban,
    seller.iban && seller.bic && 'BIC : ' + seller.bic].filter(Boolean).join('\n');
  const conditions = [
    doc.kind !== 'credit' && note(payment, 'Paiement'),
    purchase && note(doc.requiredDocuments, 'Documents demandés / Required documents'),
    doc.warranty && note(doc.warranty, 'Garantie'),
    doc.kind === 'quote' && '<div class="sign"><h2>Bon pour accord</h2><p>Nom, date et signature du client</p></div>',
    purchase && '<div class="sign"><h2>Pour l’acheteur / For the buyer</h2><p>Nom, date et signature</p></div>'
  ].filter(Boolean).join('');
  const totals = [totalLine(purchase ? 'Marchandises / Goods' : 'Total HT', money(doc.totals.ht))];
  if (purchase && doc.freight) totals.push(totalLine('Transport / Freight', money(doc.freight)));
  if (doc.regime === 'standard') {
    const breakdown = doc.totals.rates.map(item => totalLine('TVA ' + decimal(item.rate / 100) + ' %', money(item.tax)));
    if (breakdown.length > 16) totals.push('<div class="many-rates">' + breakdown.join('') + '</div>');
    else totals.push(...breakdown);
  } else if (!purchase) {
    totals.push(totalLine('TVA', { franchise: 'Non applicable', reverse: 'Autoliquidation', exempt: 'Exonérée' }[doc.regime]));
  }
  totals.push(totalLine(totalLabel, money(doc.totals.gross), true));
  const settled = Math.max(0, (doc.received || 0) + (doc.credited || 0));
  const fraction = Math.min(100, 100 * settled / Math.max(doc.totals.gross, 1));
  if (invoice && doc.number) {
    totals.push(`<div class="meter" aria-hidden="true"><i style="width:${fraction}%"></i></div>`);
    if (doc.received) totals.push(totalLine('Déjà réglé', money(doc.received)));
    if (doc.credited) totals.push(totalLine('Avoirs', money(doc.credited)));
    totals.push(totalLine('Reste à payer', money(doc.balance)));
  }
  return `<section class="summary"><div class="conditions">${conditions}</div><div class="totals"><dl>${totals.join('')}</dl></div></section>`;
}

function legal(doc, money) {
  const { seller, buyer } = doc;
  const taxNote = {
    franchise: 'TVA non applicable, article 293 B du CGI.',
    reverse: 'Autoliquidation. ' + (doc.taxNote || ''),
    exempt: ('Exonération de TVA. ' + (doc.taxNote || '')).trim(),
    standard: doc.taxNote
  }[doc.regime];
  const entries = [
    taxNote && `<p><strong>${esc(taxNote)}</strong></p>`,
    doc.regime === 'standard' && seller.vatDebits && '<p>Option pour le paiement de la taxe d’après les débits.</p>',
    doc.contractGross != null && doc.earlierReferences?.length > 0 && `<p>Total du devis : ${esc(money(doc.contractGross))} · Déjà facturé, net d’avoirs : ${esc(money(doc.previousGross))}</p>`,
    doc.earlierReferences?.length && `<p>Documents antérieurs : ${esc(doc.earlierReferences.join(', '))}</p>`,
    doc.notes && `<p>${esc(doc.notes)}</p>`,
    doc.kind !== 'purchase' && seller.insurance && `<p>${esc(seller.insurance)}</p>`,
    invoiceKinds.includes(doc.kind) && buyer.type !== 'person' && `<p>${esc(seller.discountTerms)}</p>
      <p>Retard de paiement : ${esc(seller.penalty)}. Indemnité forfaitaire de 40 € pour frais de recouvrement.</p>`,
    doc.kind !== 'purchase' && seller.legal && `<p>${esc(seller.legal)}</p>`
  ].filter(Boolean);
  return entries.length ? '<section class="legal">' + entries.join('') + '</section>' : '';
}

function renderDocument(doc, { mode, source, settings = doc.seller, today, paid = {} } = {}) {
  const { seller } = doc;
  const label = doc.kind === 'purchase' ? 'Bon de commande' : doc.kind === 'final' ? 'Facture' : documentNames[doc.kind];
  const number = doc.number || 'Brouillon';
  const money = value => amount(value, doc.currency || 'EUR');
  const totalLabel = doc.kind === 'purchase' ? (doc.vat ? 'Total TTC ' : 'Total ') + doc.currency : doc.kind === 'credit' ? 'Total de l’avoir TTC' :
    doc.regime === 'standard' ? 'Total TTC' : doc.kind === 'quote' ? 'Total à payer' : 'Total de la facture';
  const isPending = invoiceKinds.includes(doc.kind) && doc.number && doc.status !== 'paid' && doc.balance > 0;
  const total = money(isPending ? doc.balance : doc.totals.gross);
  const branding = theme(seller);
  const brandName = seller.tradeName || legalName(seller);
  const logo = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(seller.logo || '')
    ? `<img class="logo" src="${esc(seller.logo)}" alt="Logo de l’entreprise">`
    : `<span class="initials" aria-hidden="true">${esc(brandName.split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase())}</span>`;
  const footer = [legalName(seller), ...ids(seller)].filter(Boolean).join(' · ');
  const aside = heroAside(doc, { status: doc.status, ...paid }, settings, today);
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="${esc(policy)}"><meta name="referrer" content="no-referrer">
    <title>${esc(label + ' · ' + number)}</title><style>${fonts}\n${style}</style></head>
    <body class="${branding.className}" style="${branding.variables}"><main id="pages"></main>
    <template id="sheet-template"><article class="sheet"><div class="sheet-body"></div><footer class="sheet-footer">
      <span>${esc(footer)}</span><span data-page-number></span></footer></article></template>
    <template id="document-content">
      <header class="brand">${logo}<div class="brand-text"><strong class="brand-name">${esc(brandName)}</strong>
        <p class="brand-detail">${textLines([seller.tradeName && legalName(seller),
          [seller.street, city(seller)].filter(Boolean).join(', '),
          [seller.email, seller.phone].filter(Boolean).join(' · ')])}</p></div>
        ${mode === 'demo' ? '<span class="flags">Démonstration</span>' : ''}</header>
      <div class="running-head">${esc(label + ' · ' + number)}</div>
      <div class="hero"><section class="hero-main"><div class="hero-head"><h1>${label}</h1><span class="number">${esc(number)}</span></div>
        <div><p>${esc(isPending ? 'Reste à payer' : totalLabel)}</p><strong class="hero-amount${total.length > 14 ? ' amount-long' : ''}">${esc(total)}</strong></div>
      </section>${aside}</div>
      ${doc.title ? `<h2 class="title">${esc(doc.title)}</h2>` : ''}${detailCards(doc, aside)}
      ${documentTable(doc, source, money)}${summary(doc, money, totalLabel)}${legal(doc, money)}
    </template><script>${script}</script></body></html>`;
}

module.exports = { renderDocument, policy };
