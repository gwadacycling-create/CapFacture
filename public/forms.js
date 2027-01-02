import { $, $$, esc, options, field, area, selectField, icon, names, statusNames,
  money, shiftDay, cents, button, decimal, date } from './ui.js';
import { clientForm, supplierForm } from './contacts.js';
import { productForm } from './product-ui.js';
import { jpegImage } from './images.js';
import { splitEditor, readSplit, stockHint, sizeSetup, bindSizeSetup } from './stock-ui.js';
import { pieces, sumQty } from './stock.mjs';

const projectStates = ['planned', 'active', 'finished'].map(state => [state, statusNames[state]]);
const regimeOptions = [['franchise','Franchise en base'],['standard','TVA facturée'],['reverse','Autoliquidation'],['exempt','Exonération']];
const operations = [['services','Prestations de services'],['goods','Livraison de biens'],['mixed','Biens et services']];
export const expenseFamilies = { materials: 'Matériaux / marchandises', subcontract: 'Sous-traitance',
  transport: 'Transport', other: 'Autre dépense' };
const number = (label, name, value = 0, step = '.01', max = '') =>
  field(label, name, value, 'number', 'min="0" step="' + step + '"' + (max ? ' max="' + max + '"' : ''));
const addr = data => field('Adresse de facturation', 'street', data.street, 'text', '', true) +
  field('Code postal', 'zip', data.zip) + field('Ville', 'city', data.city) +
  field('Pays', 'country', data.country || 'France');
const section = (heading, content) => `<section class="form-section"><h3>${esc(heading)}</h3><div class="form-grid">${content}</div></section>`;
const required = 'required';
const val = (form, name, fallback = '') => form.elements[name]?.value ?? fallback;
const labelOf = (list, key) => list.find(([value]) => value === key)?.[1] || '';
// La nature se déduit des articles : un maillot du catalogue est une livraison de biens.
function operationFor(types) {
  const known = new Set(types.filter(Boolean));
  return known.size === 2 ? 'mixed' : known.has('goods') ? 'goods' : 'services';
}
const raw = form => Object.fromEntries(new FormData(form).entries());
const valueOr = (x, y) => x ?? y;
const mapping = {
  projects: ['Nouveau projet', 'Modifier le projet'], expenses: ['Nouvelle dépense', 'Modifier la dépense'],
  tasks: ['Nouvelle intervention', 'Modifier l’intervention']
};

function projectItems(state, selected) {
  return state.projects.filter(item => !item.archived || item.id === selected).map(project => [project.id, project.name]);
}
function clientItems(state, selected) {
  return state.clients.filter(item => !item.archived || item.id === selected).sort((a,b) => a.name.localeCompare(b.name))
    .map(item => [item.id, item.name]);
}

export function recordForm(ctx, kind, id) {
  if (kind === 'clients') return clientForm(ctx, id);
  if (kind === 'suppliers') return supplierForm(ctx, id);
  if (kind === 'catalog') return productForm(ctx, id);
  const { state, formDialog, mutate } = ctx;
  const data = state[kind].find(item => item.id === id) || {};
  let html;
  let transform = result => result;
  if (kind === 'projects') {
    html = field('Nom du projet', 'name', data.name, 'text', required, true) +
      selectField('Client', 'clientId', clientItems(state, data.clientId), data.clientId, '', 'Aucun client') +
      selectField('Statut', 'state', projectStates, data.state || 'planned') +
      field('Début', 'start', data.start, 'date') + field('Fin estimée', 'end', data.end, 'date') +
      number('Avancement (%)', 'progress', data.progress || 0, '1', '100') +
      number('Budget HT (€)', 'budget', (data.budget || 0) / 100) + area('Notes du projet', 'notes', data.notes);
    transform = result => ({ ...result, budget: cents(result.budget, 'Budget'), progress: Number(result.progress) });
  }
  if (kind === 'expenses') {
    html = field('Objet de la dépense', 'name', data.name, 'text', required, true) +
      field('Fournisseur', 'vendor', data.vendor) + field('Référence fournisseur', 'reference', data.reference) +
      selectField('Catégorie', 'category', Object.entries(expenseFamilies), data.category || 'materials') +
      selectField('Projet', 'projectId', projectItems(state, data.projectId), data.projectId, '', 'Aucun projet') +
      field('Date de la dépense', 'date', data.date || state.today, 'date', required) +
      field('Réglée le', 'paid', data.paid, 'date', 'max="' + state.today + '"') +
      number('Montant HT (€)', 'ht', (data.ht || 0) / 100) +
      number('TVA (€)', 'tax', (data.tax || 0) / 100) + area('Notes', 'notes', data.notes);
    transform = result => ({ ...result, ht: cents(result.ht, 'Montant HT'), tax: cents(result.tax, 'TVA') });
  }
  if (kind === 'tasks') html = field('Objet de l’intervention', 'name', data.name, 'text', required, true) +
    selectField('Projet', 'projectId', projectItems(state, data.projectId), data.projectId, '', 'Aucun projet') +
    field('Personne assignée', 'assignee', data.assignee) +
    field('Date', 'date', data.date || state.today, 'date', required) +
    field('Heure', 'time', data.time, 'time') +
    selectField('Statut', 'state', projectStates, data.state || 'planned') + area('Notes', 'notes', data.notes);
  return formDialog(mapping[kind][data.id ? 1 : 0], `<div class="form-grid">${html}</div>`, 'Enregistrer',
    form => mutate(kind + (data.id ? '/' + data.id : ''), data.id ? 'PUT' : 'POST', transform(raw(form)), 'Fiche enregistrée.'));
}

// Une ligne garde le lien avec sa fiche produit. Les anciennes lignes le retrouvent par la désignation exacte.
function lineProduct(state, line) {
  const name = (line.name || '').trim().toLocaleLowerCase('fr');
  return line.productId ? state.catalog.find(item => item.id === line.productId) :
    name ? state.catalog.find(item => !item.archived && item.name.trim().toLocaleLowerCase('fr') === name) : undefined;
}

function lineRow(line = {}, settings, state) {
  const product = lineProduct(state, line);
  return `<div class="editor-line" data-type="${esc(line.type || product?.type || '')}" data-product="${esc(product?.id || '')}">
    <div class="editor-line-head"><span class="line-count"></span><strong>Article ou prestation</strong>
    <button class="icon-btn delete-line" type="button" aria-label="Retirer la ligne" data-line-remove>${icon('trash',16)}</button></div>
    <div class="form-grid">
      ${field('Désignation', 'lineName', line.name, 'text', required, true)}
      ${field('Détail', 'lineDescription', line.description, 'text', '', true)}
    </div>
    <div class="line-numbers">
      ${number('Quantité', 'qty', valueOr(line.qty,1000)/1000, '.001')}
      ${field('Unité', 'unit', line.unit || 'u', 'text', required)}
      ${number('Prix HT (€)', 'price', (line.price || 0)/100)}
      ${number('Remise (%)', 'discount', (line.discount || 0)/100, '.01', '100')}
      ${number('TVA (%)', 'rate', valueOr(line.rate,settings.rate)/100, '.01', '100')}
      ${number('Coût HT (€)', 'cost', (line.cost || 0)/100)}
    </div>
    ${splitEditor(state, product, line.split) || sizeSetup(product)}${stockHint(state, product) ? '<p class="muted form-note">' + esc(stockHint(state, product)) + '</p>' : ''}
  </div>`;
}

function readLines(form) {
  return $$('.editor-line', form).map(row => {
    const read = name => $('input[name="' + name + '"]', row).value;
    return { productId: row.dataset.product, split: readSplit(row), name: read('lineName'), description: read('lineDescription'), unit: read('unit'),
      qty: cents(read('qty'), 'Quantité', 1000), price: cents(read('price'), 'Prix'),
      discount: cents(read('discount'), 'Remise'), rate: cents(read('rate'), 'TVA'), cost: cents(read('cost'), 'Coût') };
  });
}
function refreshLines(form) {
  $$('.editor-line', form).forEach((row, i) => {
    $('.line-count', row).textContent = i + 1;
    if (!$('[data-split]', row)) return;
    // Dès qu'une taille est remplie, la quantité de la ligne est leur total.
    const total = sumQty(readSplit(row));
    const qty = $('input[name="qty"]', row);
    if (total) qty.value = total / 1000;
    qty.readOnly = total > 0;
    $('[data-split-total]', row).textContent = total ? pieces(total) + ' au total' : 'facultatif, tu peux les ajouter plus tard';
  });
  const result = $('[data-estimate]', form);
  try {
    let ht = 0;
    let vat = 0;
    const standard = val(form, 'regime') === 'standard';
    $$('input[name="rate"]', form).forEach(input => {
      input.disabled = !standard;
      const box = input.closest('label') || input.parentElement;
      box.hidden = !standard;
    });
    for (const line of readLines(form)) {
      if (line.discount > 10000) throw new Error();
      const net = Number((BigInt(line.qty) * BigInt(line.price) * BigInt(10000 - line.discount) + 5000000n) / 10000000n);
      ht += net;
      vat += standard ? Number((BigInt(net) * BigInt(line.rate) + 5000n) / 10000n) : 0;
    }
    result.innerHTML = `<span>HT <strong>${money(ht)}</strong></span><span>TVA <strong>${money(vat)}</strong></span><span>TTC <strong>${money(ht+vat)}</strong></span>`;
  } catch { result.textContent = 'Vérifie les montants des lignes.'; }
}

export function documentForm(ctx, kind, id, sourceId, defaultClient = '') {
  const { state, formDialog, mutate, go } = ctx;
  const doc = state.docs.find(item => item.id === id);
  kind = doc?.kind || kind;
  sourceId = doc?.sourceId || sourceId;
  const source = state.docs.find(item => item.id === sourceId);
  if (!source && !state.clients.some(client => !client.archived) && !doc) {
    ctx.message('Crée d’abord un client pour lui attribuer le document.');
    recordForm(ctx, 'clients');
    return;
  }
  const settings = state.settings;
  const today = state.today;
  const requestId = doc ? '' : crypto.randomUUID();
  const isQuote = kind === 'quote';
  const isCredit = kind === 'credit';
  const activeClient = doc?.clientId || defaultClient;
  const choices = clientItems(state, activeClient);
  const title = kind === 'quote' ? 'Nouveau devis' : {
    invoice: 'Nouvelle facture', final: 'Facture de solde', credit: 'Nouvel avoir',
    progress: 'Facture de situation', deposit: 'Facture d’acompte'
  }[kind];
  const firstInvoice = kind === 'final' && source && !state.docs.some(item => item.sourceId === source.id && item.number && item.kind !== 'credit');
  const intro = source ? `<div class="info-box">${esc(source.number)} · ${esc(source.buyer.name)} <strong>${money(source.totals.gross)}</strong></div>` :
    !isQuote && !settings.vatRegime ? '<div class="info-box">Renseigne ton régime de TVA dans Paramètres avant d’émettre une facture.</div>' : '';
  const usual = { operation: operationFor(state.catalog.filter(item => !item.archived).map(item => item.type)),
    regime: settings.vatRegime === 'vat' ? 'standard' : 'franchise' };
  const serviceDate = field(isQuote ? 'Date prévisionnelle de la prestation' : 'Date de l’opération', 'serviceDate',
    doc?.serviceDate || (isQuote ? '' : isCredit ? (source?.serviceDate || today) : today), 'date', isQuote ? '' : required);
  const main = field('Objet', 'title', doc?.title || (source ? (firstInvoice ? '' : names[kind] + ' · ') + source.title : ''), 'text', required, true) +
    (source ? '' : selectField('Client', 'clientId', choices, activeClient, required, 'Choisir un client')) +
    (!isCredit ? field(isQuote ? 'Valable jusqu’au' : 'Échéance', 'due',
      doc?.due || shiftDay(today, isQuote ? settings.quoteDays : settings.paymentDays), 'date', required) : '') +
    (isQuote ? '' : serviceDate) + (source ? area('Notes visibles sur le document', 'notes', doc?.notes) : '');
  const actionLink = !isCredit && (isQuote ? settings.documentSignature : settings.documentPayment)
    ? field(isQuote ? 'Lien HTTPS de signature pour ce devis' : 'Lien HTTPS de paiement pour cette facture',
      'actionUrl', doc?.actionUrl, 'url', 'maxlength="900"', true) : '';
  // Les cases rares restent repliées, sauf si le document en utilise déjà une.
  const special = doc && ((doc.regime !== usual.regime) || doc.taxNote || doc.orderNo || doc.warranty || doc.projectId || doc.actionUrl);
  const more = source ? '' : `<details class="more-options" data-more-options ${special ? 'open' : ''}>
    <summary>Plus d’options <span class="muted" data-options-summary></span></summary><div class="form-grid">
    ${selectField('Nature de l’opération', 'operation', operations, doc?.operation || usual.operation) +
      selectField('Régime de TVA', 'regime', regimeOptions, doc?.regime || usual.regime) +
      field('Base légale de TVA si applicable', 'taxNote', doc?.taxNote, 'text', '', true) +
      (isQuote ? serviceDate : '') +
      selectField('Projet', 'projectId', projectItems(state, doc?.projectId), doc?.projectId, '', 'Aucun projet') +
      field('Bon de commande du client', 'orderNo', doc?.orderNo) +
      field('Adresse de livraison distincte', 'delivery', doc?.delivery) +
      field('Mention de garantie si applicable', 'warranty', doc?.warranty, 'text', '', true) + actionLink}</div></details>`;
  const notes = source ? '' : `<section class="form-section"><div class="form-grid">${area('Notes visibles sur le document', 'notes', doc?.notes)}</div></section>`;
  let lines;
  if (!source) {
    const available = state.catalog.filter(item => !item.archived)
      .map(item => [item.id, item.name + ' · ' + (item.price ? money(item.price) : 'prix à calculer')]);
    lines = `<section class="form-section"><div class="section-title"><h3>Lignes du document</h3>
      <select aria-label="Ajouter depuis le catalogue" data-catalog>${options(available, '', 'Ajouter depuis le catalogue')}</select></div>
      <div data-lines>${(doc?.lines || [{}]).map(line => lineRow(line, settings, state)).join('')}</div>
      <button type="button" class="btn" data-line-add>${icon('plus',17)} Ajouter une ligne</button>
      <div class="editor-totals" data-estimate></div></section>`;
  } else {
    const defaultPercentage = (doc?.percentage ?? (kind === 'deposit' ? 3000 : kind === 'progress' ? 6000 : 10000)) / 100;
    const caption = kind === 'deposit' ? 'Part du devis à facturer (%)' :
      kind === 'credit' ? 'Part du montant restant à créditer (%)' : 'Avancement global cumulé (%)';
    const progress = kind !== 'progress' ? '' : `<details class="progress-edit"><summary>Avancement par ligne</summary>
      <p class="muted">Une case vide reprend le pourcentage global. Les montants déjà facturés sont déduits.</p>
      <div class="form-grid">${source.lines.map(line => {
        const custom = doc?.progress?.[line.key];
        return number(line.name + ' (%)', 'progress-' + line.key, custom == null ? '' : custom/100, '.01', '100');
      }).join('')}</div></details>`;
    const explanation = firstInvoice ? 'La facture reprend toutes les lignes et les prix du devis accepté.' : kind === 'final' ? 'Les acomptes, situations et avoirs émis sur le devis sont pris en compte dans le solde.' :
      kind === 'credit' ? 'L’avoir reprend les taux de TVA de la facture et se limite au montant restant à créditer.' +
        (state.stockMoves.some(move => move.documentId === source.id) ? ' Une annulation totale remet les pièces en stock. Un avoir partiel ne change pas le stock.' : '') :
        kind === 'deposit' ? 'Le pourcentage s’applique au total du devis, avec sa ventilation de TVA.' : '';
    const sized = kind !== 'final' ? [] : source.lines.map(line => ({ line, product: line.productId && state.catalog.find(item => item.id === line.productId) }))
      .filter(({ line, product }) => product && (product.type === 'goods' || line.split?.length));
    lines = kind === 'final' ? `<p class="info-box">${explanation}</p>` + sized.map(({ line, product }) =>
      `<div class="editor-line" data-split-line="${esc(line.key)}" data-expected="${line.qty}" data-product="${esc(product.id)}">${splitEditor(state, product, doc?.splits?.[line.key] || line.split, line.name) ||
        '<strong>' + esc(line.name) + '</strong>' + sizeSetup(product)}</div>`).join('') :
      section('Calcul du document', number(caption, 'percentage', defaultPercentage, '.01', '100') +
        (explanation ? `<p class="muted form-note">${explanation}</p>` : '')) + progress;
  }
  const form = formDialog(doc ? 'Modifier le brouillon' : firstInvoice ? 'Nouvelle facture' : title,
    intro + section('Informations', main + (source ? actionLink : '')) + lines + notes + more,
    'Enregistrer le brouillon', async form => {
      const data = { ...raw(form), kind, sourceId: sourceId || '', requestId };
      if (!source) data.lines = readLines(form);
      else {
        data.percentage = kind === 'final' ? 10000 : cents(data.percentage, 'Pourcentage');
        data.splits = Object.fromEntries($$('[data-split-line]', form).map(row => [row.dataset.splitLine, readSplit(row)]).filter(([, split]) => split.length));
        data.progress = {};
        if (kind === 'progress') for (const line of source.lines) {
          const value = val(form, 'progress-' + line.key);
          if (value !== '') data.progress[line.key] = cents(value, 'Avancement par ligne');
        }
      }
      const result = await mutate('documents' + (doc ? '/' + doc.id : ''), doc ? 'PUT' : 'POST', data, 'Brouillon enregistré.');
      go((isQuote ? 'quotes' : 'invoices') + '/' + result.id);
    }, true);
  if (!source) {
    const filteredProjects = () => {
      const clientId = val(form, 'clientId');
      const select = form.elements.projectId;
      const previous = select.value;
      const allowed = new Set(state.projects.filter(project => !project.clientId || project.clientId === clientId).map(project => project.id));
      select.innerHTML = options(projectItems(state, doc?.projectId).filter(([id]) => allowed.has(id)), previous, 'Aucun projet');
      if (allowed.has(previous)) select.value = previous;
    };
    let chosenOperation = !!doc;
    const refreshOptions = () => {
      const types = $$('.editor-line', form).map(row => row.dataset.type);
      if (!chosenOperation && types.some(Boolean)) form.elements.operation.value = operationFor(types);
      $('[data-options-summary]', form).textContent = '· ' + labelOf(operations, val(form, 'operation')) + ' · ' +
        labelOf(regimeOptions, val(form, 'regime'));
    };
    form.addEventListener('input', event => {
      if (event.target.name === 'operation') chosenOperation = true;
      refreshLines(form);
      refreshOptions();
    });
    form.elements.clientId.addEventListener('change', filteredProjects);
    form.addEventListener('click', event => {
      if (event.target.closest('[data-line-add]')) {
        $('[data-lines]', form).insertAdjacentHTML('beforeend', lineRow({}, settings, state));
        $$('input[name="lineName"]', form).at(-1).focus();
      }
      const remove = event.target.closest('[data-line-remove]');
      if (remove && $$('.editor-line', form).length > 1) remove.closest('.editor-line').remove();
      refreshLines(form);
      refreshOptions();
    });
    $('[data-catalog]', form).addEventListener('change', event => {
      const selected = state.catalog.find(item => item.id === event.target.value);
      if (!selected) return;
      const lines = $('[data-lines]', form);
      const html = lineRow({ ...selected, productId: selected.id }, settings, state);
      const existing = $$('.editor-line', form);
      if (existing.length === 1 && !$('input[name="lineName"]', existing[0]).value) lines.innerHTML = html;
      else lines.insertAdjacentHTML('beforeend', html);
      event.target.value = '';
      refreshLines(form);
      refreshOptions();
    });
    bindSizeSetup(form, ctx, () => refreshLines(form));
    filteredProjects();
    refreshLines(form);
    refreshOptions();
  } else {
    const refreshSplits = () => $$('[data-split-line]', form).filter(row => $('[data-split]', row)).forEach(row => {
      const total = sumQty(readSplit(row));
      const expected = Number(row.dataset.expected);
      $('[data-split-total]', row).textContent = total ? pieces(total) + ' sur ' + pieces(expected) : pieces(expected) + ' à répartir, facultatif';
      row.classList.toggle('split-wrong', total > 0 && total !== expected);
    });
    form.addEventListener('input', refreshSplits);
    bindSizeSetup(form, ctx, refreshSplits);
    refreshSplits();
  }
  return form;
}

export function movementForm(ctx, doc, direction) {
  const { state, formDialog, mutate } = ctx;
  const maximum = direction === 'refund' ? doc.refund : doc.balance;
  const paymentId = crypto.randomUUID();
  formDialog(direction === 'refund' ? 'Enregistrer un remboursement' : 'Enregistrer un encaissement',
    `<div class="info-box">${esc(doc.number)} <strong>${money(maximum)}</strong></div><div class="form-grid">
    ${field('Montant (€)', 'amount', (maximum / 100).toFixed(2), 'number', 'required min=".01" max="' + maximum/100 + '" step=".01"')}
    ${field('Date du mouvement', 'date', state.today, 'date', 'required max="' + state.today + '"')}
    ${selectField('Mode de règlement', 'method', ['Virement','Carte','Chèque','Espèces','Prélèvement','Autre'].map(item => [item,item]), 'Virement')}
    ${field('Référence', 'reference')}</div>`, 'Enregistrer', form => {
      const data = raw(form);
      return mutate('documents/' + doc.id + '/payment', 'POST',
        { ...data, amount: cents(data.amount, 'Montant'), direction, paymentId }, 'Mouvement enregistré.');
    });
}

export function decisionForm(ctx, doc, state) {
  const accepted = state === 'accepted';
  ctx.formDialog(accepted ? 'Enregistrer l’acceptation' : 'Enregistrer le refus',
    `<p class="muted">${accepted ? 'Indique la référence du devis signé ou de l’accord écrit reçu.' : 'Renseigne la date et, si nécessaire, le motif du refus.'}</p>
    <div class="form-grid">${field('Date de décision', 'date', accepted && doc.due < ctx.state.today ? doc.due : ctx.state.today, 'date', 'required min="' + doc.issued +
      '" max="' + (accepted && doc.due < ctx.state.today ? doc.due : ctx.state.today) + '"')}
    ${field(accepted ? 'Référence de l’accord' : 'Motif ou référence', 'reference', '', 'text', accepted ? required : '', true)}</div>`,
    'Enregistrer', form => ctx.mutate('documents/' + doc.id + '/decision', 'POST',
      { ...raw(form), state }, accepted ? 'Acceptation enregistrée.' : 'Refus enregistré.'));
}

export function settingsForm(state) {
  const data = state.settings;
  return `<form class="settings-form" id="settings-form">
    <div class="card settings-card">${section('Identité de l’entreprise',
      field('Nom légal / raison sociale', 'name', data.name, 'text', '', true) +
      field('Nom commercial', 'tradeName', data.tradeName) +
      selectField('Statut', 'form', [['ei','Entrepreneur individuel'],['company','Société']], data.form) +
      addr(data) + field('SIREN', 'siren', data.siren) + field('SIRET', 'siret', data.siret) +
      field('Forme détaillée et immatriculation (société)', 'registry', data.registry) +
      field('Capital social (société)', 'capital', data.capital) +
      field('E-mail', 'email', data.email, 'email') + field('Téléphone', 'phone', data.phone, 'tel'))}
    </div>
    <div class="card settings-card">${section('Apparence des documents · Cartes',
      field('Couleur principale', 'documentColor', data.documentColor, 'color') +
      field('Couleur d’accent', 'documentAccent', data.documentAccent, 'color') +
      selectField('Format du logo', 'documentLogoSize', [['small','Petit'],['medium','Moyen'],['large','Grand'],['hidden','Masqué']], data.documentLogoSize) +
      `<div class="field wide"><span>Logo des documents</span><div class="logo-input">${data.logo ? `<img src="${esc(data.logo)}" alt="Logo de l’entreprise">` : ''}
      <input type="file" name="logoFile" accept="image/png,image/jpeg,image/webp" aria-label="Importer un logo">
      <label class="inline-check"><input type="checkbox" name="removeLogo"> Retirer le logo</label></div></div>` +
      `<label class="inline-check wide"><input type="checkbox" name="documentSignature" ${data.documentSignature ? 'checked' : ''}>
        Afficher le lien et le QR code de signature sur les devis</label>
      <label class="inline-check wide"><input type="checkbox" name="documentPayment" ${data.documentPayment ? 'checked' : ''}>
        Afficher le lien et le QR code de paiement sur les factures</label>
      <p class="muted form-note">Renseigne le lien HTTPS de ton prestataire dans chaque brouillon. Les PDF courants et les aperçus reprennent les couleurs et le logo actuels, y compris pour les documents déjà émis. Le bouton « Original émis » donne accès au PDF conservé à l’émission.</p>`)}
    </div>
    <div class="card settings-card">${section('TVA et règlement',
      selectField('Régime de l’entreprise', 'vatRegime', [['franchise','Franchise en base'],['vat','Assujetti avec TVA']], data.vatRegime, '', 'Sélectionner le régime') +
      field('Identifiant TVA', 'vatId', data.vatId) + number('Taux TVA par défaut (%)', 'rate', data.rate/100, '.01', '100') +
      number('Délai de paiement (jours)', 'paymentDays', data.paymentDays, '1', '60') +
      number('Validité du devis (jours)', 'quoteDays', data.quoteDays, '1', '365') +
      field('Conditions de paiement', 'paymentTerms', data.paymentTerms) +
      field('IBAN', 'iban', data.iban) + field('BIC', 'bic', data.bic) +
      field('Pénalités de retard professionnels', 'penalty', data.penalty) +
      field('Conditions d’escompte', 'discountTerms', data.discountTerms) +
      `<label class="inline-check wide"><input type="checkbox" name="vatDebits" ${data.vatDebits ? 'checked' : ''}>
        Option de TVA sur les débits</label>` +
      area('Assurance professionnelle', 'insurance', data.insurance) + area('Mentions complémentaires', 'legal', data.legal))}
    </div>
    <footer class="settings-footer"><p class="form-error" data-error role="alert"></p>
      <button class="btn primary" type="submit">${icon('check',17)} Enregistrer les paramètres</button></footer>
  </form>`;
}

export async function settingsPayload(form, settings) {
  const data = raw(form);
  const file = form.elements.logoFile.files[0];
  const logo = file ? await jpegImage(file,'un logo') : data.removeLogo ? '' : settings.logo;
  delete data.logoFile;
  delete data.removeLogo;
  return { ...data, logo, documentSignature: data.documentSignature === 'on', documentPayment: data.documentPayment === 'on',
    vatDebits: data.vatDebits === 'on', rate: cents(data.rate, 'Taux TVA'),
    paymentDays: Number(data.paymentDays), quoteDays: Number(data.quoteDays) };
}
