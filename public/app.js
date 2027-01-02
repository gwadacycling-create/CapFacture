import { $, esc, money, compact, date, decimal, total, names, clientTypes, statusNames, ranges, paths,
  icon, button, iconButton, tagged, avatar, link, empty, select, selectField, interval, shiftMonth, shiftDay, mailto } from './ui.js';
import { recordForm, documentForm, movementForm, decisionForm, settingsForm, settingsPayload, expenseFamilies } from './forms.js';
import { countryChoices } from './country.mjs';
import { supplierRows, supplierPage, comparisonPage, referenceForm, referenceDetail } from './supplier-ui.js';
import { productRows, productPage, refsFor } from './product-ui.js';
import { stockForm, stockImpact, impactNotice, linesWithoutSizes, lowProducts } from './stock-ui.js';
import { bindProductPage, historyDetail } from './product-scenario.js';
import { fiscalPage, bindFiscalPage, rateForm } from './fiscal-ui.js';
import { markets, channels } from './purchase-cost.mjs';
import { removalPlan, quoteCanBeArchived } from './removal.mjs';
import { purchaseOrderForm, purchaseOrderPage, receiveForm, orderExpenseForm } from './purchase-order-ui.js';
import { applyTheme, appearanceForm, bindAppearance } from './appearance-ui.js';

const url = new URL(location.href);
let mode = url.searchParams.get('mode') === 'live' ? 'live' : 'demo';
let state;
let period = 'six';
let reportPeriod = 'year';
let search = '';
let filter = '';
let archives = false;
let mobileMenu = false;
let toastTimer;
let updateStatus;
let restarting = false;
const unsavedForms = new WeakSet();
const catalogFilter = {market:'GP',channel:'b2c',sort:'name',category:''};
const dialog = $('#dialog');
const byId = (list, id) => list.find(item => item.id === id);
const issuedSales = () => state.docs.filter(doc => doc.number && doc.kind !== 'quote');
const docsFor = kind => sortedDocs(state.docs.filter(doc => kind === 'quotes' ? doc.kind === 'quote' : doc.kind !== 'quote'));
const sortedDocs = list => [...list].sort((a,b) => (b.issued || b.created).localeCompare(a.issued || a.created) ||
  (b.number || '').localeCompare(a.number || ''));
const current = () => {
  const [route, id, selection] = location.hash.slice(1).split('/');
  return { route: Object.hasOwn(paths, route) ? route : 'dashboard', id, selection };
};
const go = path => {
  if (location.hash === '#' + path) render();
  else location.hash = path;
};
const base = () => '/api/' + mode + '/';
const exists = (list, id) => byId(list, id) || {};
const main = $('#main');
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.data?.type !== 'capfacture:document-size') return;
  const height = event.data.height;
  if (!Number.isFinite(height) || height < 300 || height > 300000) return;
  const frame = $('.document-preview', main);
  if (frame?.contentWindow === event.source) frame.style.height = Math.ceil(height) + 'px';
});
const layout = menu => menu.map(route => {
  const active = current().route === route;
  return `<a href="#${route}" class="nav-link${active ? ' active' : ''}" ${active ? 'aria-current="page"' : ''}>
    ${icon(route,19)}<span>${paths[route]}</span></a>`;
}).join('');

async function api(path, method = 'GET', data, signal) {
  const request = { method, headers: {}, signal };
  if (method !== 'GET' || path.startsWith('companies?')) request.headers['X-CapFacture'] = '1';
  if (data !== undefined) {
    request.headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(data);
  }
  const response = await fetch(base() + path, request);
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'Impossible de terminer l’action.');
    error.status = response.status;
    throw error;
  }
  return result;
}
async function load() { state = await api('state'); }
function message(text, error = false) {
  clearTimeout(toastTimer);
  const toast = $('#toast');
  toast.className = 'toast visible' + (error ? ' error' : '');
  toast.innerHTML = icon(error ? 'alert' : 'check',18) + '<span>' + esc(text) + '</span>';
  toastTimer = setTimeout(() => { toast.className = 'toast'; }, 4700);
}
async function mutate(path, method, data, feedback) {
  const result = await api(path, method, data);
  await load();
  render();
  if (feedback) message(feedback);
  return result;
}
function context() {
  return { state, formDialog, mutate, go, message,
    companySearch: (query, signal) => api('companies?' + query, 'GET', undefined, signal) };
}

let unsaved = false;
function askBeforeLeaving(show) {
  const notice = $('[data-leave]', dialog);
  notice.hidden = !show;
  $('[data-form-actions]', dialog).hidden = show;
  if (show) $('[data-action="stay"]', dialog).focus();
}
function leaveDialog() {
  if (!unsaved) return dialog.close();
  // Un deuxième appui sur Échap revient à la saisie : seul « Abandonner » l’efface.
  askBeforeLeaving($('[data-leave]', dialog).hidden);
}

function formDialog(title, body, submit, onSubmit, wide = false, hint = '') {
  if (dialog.open) dialog.close();
  unsaved = false;
  dialog.className = 'dialog' + (wide ? ' dialog-wide' : '');
  dialog.innerHTML = `<div class="dialog-head"><div><h2 id="dialog-title">${esc(title)}</h2>${hint ? '<p>' + esc(hint) + '</p>' : ''}</div>
    <button class="icon-btn" type="button" data-action="close" aria-label="Fermer">${icon('close')}</button></div>
    <form><div class="dialog-body">${body}</div>${onSubmit ?
      `<footer class="dialog-footer"><p class="form-error" data-error role="alert"></p>
        <div data-form-actions>${button('Annuler','close')}<button class="btn primary" type="submit">${esc(submit)}</button></div>
        <div class="leave-notice" data-leave role="alert" hidden><p>Ta saisie n’est pas enregistrée.</p>
          ${button('Abandonner','abandon','','danger')}${button('Continuer la saisie','stay','','primary')}</div></footer>` : ''}</form>`;
  const form = $('form', dialog);
  if (onSubmit) {
    const changed = () => { unsaved = true; };
    form.addEventListener('input', changed);
    form.addEventListener('change', changed);
    // Une case à corriger dans une partie repliée doit être visible.
    form.addEventListener('invalid', event => { const folded = event.target.closest('details'); if (folded) folded.open = true; }, true);
  }
  dialog.onkeydown = event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    leaveDialog();
  };
  dialog.oncancel = event => {
    if (event.target !== dialog || !unsaved) return;
    event.preventDefault();
    askBeforeLeaving(true);
  };
  dialog.onclose = () => { unsaved = false; };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!onSubmit) return;
    const submit = $('button[type="submit"]', form);
    const error = $('[data-error]', form);
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      await onSubmit(form);
      if (dialog.open && dialog.contains(form)) dialog.close();
    } catch (issue) { error.textContent = issue.message; }
    finally { submit.disabled = false; }
  });
  dialog.showModal();
  return form;
}

function heading(title, subtitle, controls = '') {
  return `<div class="page-heading"><div><h1>${esc(title)}</h1>${subtitle ? '<p>' + esc(subtitle) + '</p>' : ''}</div>
    ${controls ? '<div class="heading-actions">' + controls + '</div>' : ''}</div>`;
}
const actionId = id => 'data-id="' + esc(id) + '"';
const newRecord = (label, kind) => button(label, 'new-record', 'plus', 'primary', 'data-kind="' + kind + '"');
const newDoc = (label, kind, primary = true) => button(label, 'new-doc', 'plus', primary ? 'primary' : '', 'data-kind="' + kind + '"');

const companyLabel = () => state.settings.tradeName || state.settings.name || 'Mon entreprise';

function menu() {
  const label = companyLabel();
  $('#sidebar').innerHTML = `<a class="brand" href="#dashboard"><img src="/icon.svg" width="38" height="38" alt="">
    <span><strong>CapFacture</strong><small>Gestion & facturation</small></span></a>
    <div class="side-business">${avatar(label,0)}<div><strong>${esc(label)}</strong><small>${mode === 'demo' ? 'Espace de démonstration' : 'Espace professionnel'}</small></div></div>
    <div class="nav-list"><div class="nav-group"><p>Ventes</p>${layout(['dashboard','quotes','invoices','clients','catalog'])}</div>
    <div class="nav-group"><p>Activité</p>${layout(['suppliers','projects','tasks','expenses','reports'])}</div></div>
    <div class="side-footer">${layout(['settings'])}
      ${button(mode === 'demo' ? 'Passer en mode réel' : 'Ouvrir la démonstration','switch','external','switch-mode')}
    </div>`;
  $('#shell').classList.toggle('show-sidebar', mobileMenu);
}
function topbar() {
  const route = current().route;
  const label = companyLabel();
  $('#top').innerHTML = `<div class="breadcrumbs">
      <button class="icon-btn mobile-button" data-action="menu" aria-label="Menu" aria-expanded="${mobileMenu}">${icon('menu')}</button>
      <span>Gestion commerciale</span><span class="crumb-mark">/</span><strong>${paths[route]}</strong>
    </div><div class="top-actions"><button class="top-search" type="button" data-action="global-search">
    ${icon('search',17)}<span>Rechercher</span><kbd>Ctrl K</kbd></button>
    <button class="top-search" type="button" data-action="colors" aria-label="Couleurs du logiciel">${icon('palette',17)}<span>Couleurs</span></button>
    <span class="workspace-pill">${mode === 'demo' ? 'Espace de démonstration' : 'Espace professionnel'}</span>${avatar(label,0)}</div>`;
}

function monthBuckets(range) {
  const today = state.today;
  if (range === 'month') {
    return [1,8,15,22,29].filter(day => day <= Number(today.slice(8))).map((day, i) => ({
      key: today.slice(0,7) + '-' + String(day).padStart(2,'0'), title: String(day), week: i
    }));
  }
  const count = range === 'six' ? 6 : range === 'year' ? Number(today.slice(5,7)) : 12;
  const formatter = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
  return Array.from({ length: count }, (_, index) => {
    const start = shiftMonth(today, index - count + 1);
    return { key: start.slice(0,7), title: formatter.format(new Date(start)).replace('.', '') };
  });
}
function plottedKey(day, range) {
  return range === 'month' ? day.slice(0,7) + '-' + String((Math.ceil(Number(day.slice(8))/7) - 1) * 7 + 1).padStart(2,'0') : day.slice(0,7);
}
function chart(range) {
  const months = monthBuckets(range);
  const net = new Map(months.map(month => [month.key, { sales: 0, cash: 0 }]));
  for (const doc of issuedSales()) {
    const bucket = net.get(plottedKey(doc.issued, range));
    if (bucket) bucket.sales += doc.totals.gross * (doc.kind === 'credit' ? -1 : 1);
  }
  for (const payment of state.payments) {
    const bucket = net.get(plottedKey(payment.date, range));
    if (bucket) bucket.cash += payment.amount;
  }
  const records = [...net.values()];
  const values = records.flatMap(entry => [entry.sales, entry.cash]);
  const step = Math.max(10000, Math.ceil(Math.max(10000, ...values.map(Math.abs)) / 300000) * 100000);
  const min = Math.min(0, ...values) < 0 ? Math.floor(Math.min(...values) / step) * step : 0;
  const max = Math.max(step * 3, Math.ceil(Math.max(...values) / step) * step);
  const top = 14, bottom = 190, left = 74, right = 677;
  const xy = (value, axis) => axis === 'y' ? bottom - (value - min) / (max - min) * (bottom-top) :
    months.length === 1 ? (right+left)/2 : left + 20 + value * (right-left-40)/(months.length-1);
  const line = label => records.map((entry,i) => xy(i,'x').toFixed(2) + ',' + xy(entry[label],'y').toFixed(2)).join(' ');
  const p = line('sales');
  const grid = Array.from({length: 4}, (_, i) => {
    const value = min + (max-min)*i/3;
    const y = xy(value, 'y');
    return `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="var(--line)" stroke-dasharray="3 4"/>
      <text x="${left-12}" y="${y+4}" text-anchor="end">${esc(compact(value))} €</text>`;
  }).join('');
  return `<svg class="trend-chart" viewBox="0 0 690 225" role="img" aria-label="Évolution du montant facturé et encaissé toutes taxes comprises">
    <defs><linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="var(--green)" stop-opacity=".55"/>
    <stop offset="1" stop-color="var(--green)" stop-opacity=".06"/></linearGradient></defs>
    ${grid}<polygon points="${xy(0,'x')},${xy(0,'y')} ${p} ${xy(months.length-1,'x')},${xy(0,'y')}" fill="url(#chartFill)"/>
    <polyline points="${p}" fill="none" stroke="var(--link)" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${line('cash')}" fill="none" stroke="var(--chart-cash)" stroke-width="2" stroke-dasharray="4 5" stroke-linecap="round"/>
    ${months.map((month,i) => `<g><circle cx="${xy(i,'x')}" cy="${xy(records[i].sales,'y')}" r="3.3" fill="var(--link)"><title>
    ${esc(month.title + ' · Facturé ' + money(records[i].sales) + ' TTC · Encaissé ' + money(records[i].cash) + ' TTC')}</title></circle>
    <text x="${xy(i,'x')}" y="214" text-anchor="middle">${esc(month.title + (i === months.length - 1 ? ' *' : ''))}</text></g>`).join('')}</svg>`;
}

function ranking(sales, maximum = 5) {
  const clients = new Map();
  for (const doc of sales) {
    const current = clients.get(doc.clientId) || { id: doc.clientId, name: exists(state.clients,doc.clientId).name || doc.buyer.name, ht: 0, count: 0 };
    current.ht += doc.totals.ht * (doc.kind === 'credit' ? -1 : 1);
    if (doc.kind !== 'credit') current.count++;
    clients.set(doc.clientId, current);
  }
  return [...clients.values()].filter(item => item.ht > 0).sort((a,b) => b.ht - a.ht || a.name.localeCompare(b.name)).slice(0,maximum);
}
function rankingCard(sales) {
  const ranks = ranking(sales, 4);
  return `<section class="card rank-card"><div class="card-head"><div><h2>Meilleurs clients</h2><p>Facturé HT, déduction faite des avoirs</p></div>
    <span class="card-symbol">${icon('clients',19)}</span></div>
    ${ranks.length ? `<div class="ranking">${ranks.map((customer,i) =>
      `<a class="rank-line" href="#clients/${esc(customer.id)}">${avatar(customer.name,i)}
       <span class="rank-name"><strong>${esc(customer.name)}</strong><span class="rank-track"><i style="width:${Math.max(3,customer.ht/ranks[0].ht*100)}%"></i></span></span>
       <strong>${money(customer.ht)}</strong></a>`).join('')}</div>` :
      empty('Aucun client facturé', 'Le classement se remplit à l’émission des factures.')}
    <div class="card-footer">${link('Voir les clients','clients')}</div></section>`;
}

function metric(title, value, caption, glyph, theme) {
  return `<div class="card metric"><div class="metric-head"><span>${esc(title)}</span>
    <span class="metric-icon ${theme}">${icon(glyph,19)}</span></div><strong>${money(value)}</strong><p>${esc(caption)}</p></div>`;
}

const countLabel = (count, singular, plural) => count + ' ' + (count === 1 ? singular : plural);

function dashboardBanner(invoices, late) {
  const soon = shiftDay(state.today, 7);
  const low = lowProducts(state);
  const reminder = state.docs.filter(doc => doc.kind === 'quote' && doc.state === 'issued' && !doc.archived &&
    doc.due >= state.today && (doc.issued <= shiftDay(state.today,-7) || doc.due <= soon)).length;
  const due = invoices.filter(doc => doc.due >= state.today && doc.due <= soon)
    .sort((a,b) => a.due.localeCompare(b.due));
  return `<section class="hero"><div class="hero-copy"><h2>À suivre</h2>
      <ul class="hero-items">
        <li><a href="#invoices"><strong>${countLabel(late.length,'facture en retard','factures en retard')}</strong> · ${money(total(late,doc => doc.balance))}</a></li>
        <li><a href="#quotes"><strong>${countLabel(reminder,'devis à relancer','devis à relancer')}</strong></a></li>
        <li><a href="#invoices${due[0] ? '/' + esc(due[0].id) : ''}"><strong>${countLabel(due.length,'échéance dans les 7 jours','échéances dans les 7 jours')}</strong>
        ${due[0] ? ' · première le ' + date(due[0].due) : ''}</a></li>
        ${low.length ? `<li><a href="#catalog${low.length === 1 ? '/' + esc(low[0].id) : ''}"><strong>${countLabel(low.length,'produit à réassortir','produits à réassortir')}</strong></a></li>` : ''}
      </ul></div>${button('Masquer le bandeau','toggle-banner','','hero-link')}</section>`;
}

function dashboard() {
  const bounds = interval(state.today, period);
  const sales = issuedSales().filter(doc => bounds.includes(doc.issued));
  const invoices = issuedSales().filter(doc => doc.kind !== 'credit' && doc.balance > 0);
  const late = invoices.filter(doc => doc.status === 'late');
  const receipts = state.payments.filter(payment => bounds.includes(payment.date));
  const name = mode === 'live' ? state.settings.tradeName || state.settings.name : '';
  return heading(name ? 'Tableau de bord · ' + name : 'Tableau de bord',
    'Suis tes ventes, tes règlements et tes clients.', select('period',Object.entries(ranges),period,'data-period aria-label="Période du tableau de bord"') +
    newDoc('Nouveau devis','quote',false) + newDoc('Nouvelle facture','invoice') +
    (!state.appearance.showBanner ? button('Afficher le bandeau','toggle-banner') : '')) +
    (mode === 'live' && !state.settings.siren ? `<div class="info-box setup"><span>Complète le profil de ton entreprise pour pouvoir émettre des documents.</span>${link('Configurer','settings')}</div>` : '') +
    (state.appearance.showBanner ? dashboardBanner(invoices,late) : '') +
    `<section class="metrics" aria-label="Indicateurs de facturation">
    ${metric('Facturé HT',total(sales,doc => doc.totals.ht*(doc.kind==='credit'?-1:1)),'Avoirs déduits sur la période','reports','mint')}
    ${metric('Encaissé TTC',total(receipts,payment => payment.amount),'Règlements nets sur la période','cash','mint')}
    ${metric('À encaisser TTC',total(invoices,doc => doc.balance),countLabel(invoices.length,'facture ouverte','factures ouvertes') + ', toutes dates','time','sand')}
    ${metric('En retard TTC',total(late,doc => doc.balance),countLabel(late.length,'facture échue','factures échues') + ', toutes dates','alert','rose')}
    </section>
    <div class="dashboard-grid"><section class="card chart-card"><div class="card-head"><div>
    <h2>Évolution de l’activité</h2><p>Facturation et règlements par mois ou par semaine</p></div>
    <span class="card-symbol">${icon('reports',19)}</span></div>
    <div class="chart-body">${chart(period)}</div><div class="legend"><span><i></i> Facturé TTC</span><span><i></i> Encaissé TTC</span><span>* Mois en cours, données incomplètes</span>
    ${period === 'all' ? '<span>Graphique sur les 12 derniers mois</span>' : ''}</div></section>${rankingCard(sales)}</div>
    <section class="card recent"><div class="card-head"><div><h2>Documents récents</h2><p>Devis, factures et avoirs</p></div>${link('Toutes les factures','invoices')}</div>
    ${docsTable(sortedDocs(state.docs.filter(doc => !doc.archived)).slice(0,5),true)}</section>`;
}

function docsTable(docs, concise = false) {
  if (!docs.length) return empty('Aucun document', 'Les devis et factures apparaîtront ici.');
  return `<div class="table-wrap"><table><thead><tr><th>Document</th><th>Client</th><th>Statut</th><th>${concise ? 'Date' : 'Date / échéance'}</th>
    <th class="amount">Total TTC</th>${concise ? '' : '<th class="amount">À encaisser</th>'}<th class="actions-cell"><span class="sr-only">Ouvrir</span></th></tr></thead><tbody>
    ${docs.map(doc => {
      const href = '#' + (doc.kind === 'quote' ? 'quotes' : 'invoices') + '/' + doc.id;
      const label = doc.kind === 'quote' && doc.status === 'issued' && doc.due < state.today ? 'Expiré' : undefined;
      const status = label ? 'late' : doc.status;
      return `<tr><td><a class="cell-title" href="${href}">${esc(doc.title)}</a><small>${esc(doc.number || names[doc.kind])}</small></td>
        <td>${esc(doc.buyer.name)}</td><td>${tagged(status,label)}</td><td>${date(doc.issued || doc.created)}
        ${!concise && doc.due ? '<small>' + date(doc.due) + '</small>' : ''}</td>
        <td class="amount strong">${money(doc.totals.gross * (doc.kind === 'credit' ? -1 : 1))}</td>
        ${!concise ? '<td class="amount">' + (doc.number && !['quote','credit'].includes(doc.kind) ? money(doc.balance) : '—') + '</td>' : ''}
        <td class="actions-cell"><div class="row-actions">${concise ? '' : !doc.number ? iconButton('Supprimer le brouillon ' + doc.title,'discard','trash',actionId(doc.id)) :
          quoteCanBeArchived(doc) ? iconButton((doc.archived ? 'Remettre dans la liste ' : 'Archiver ') + doc.number,'archive-quote','archive',actionId(doc.id)) : ''}
        <a class="icon-link" href="${href}" aria-label="Ouvrir ${esc(doc.title)}">${icon('right',17)}</a></div></td></tr>`;
    }).join('')}</tbody></table></div>`;
}
function matched(...values) {
  const needle = search.toLocaleLowerCase('fr').trim();
  return !needle || values.join(' ').toLocaleLowerCase('fr').includes(needle);
}
function listFilter(placeholder, entries = [], extra = '', filterLabel = 'Tous les statuts') {
  return `<div class="list-filters"><label class="inline-search">${icon('search',17)}
  <input type="search" value="${esc(search)}" data-list-search placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"></label>
  ${entries.length ? select('status',entries,filter,'data-filter aria-label="' + esc(filterLabel) + '"',filterLabel) : ''}${extra}</div>`;
}
function docListing(route) {
  const quote = route === 'quotes';
  return heading(paths[route], quote ? 'Prépare tes offres et suis les réponses de tes clients.' : 'Émets tes factures et suis les règlements.',
    newDoc(quote ? 'Nouveau devis' : 'Nouvelle facture', quote ? 'quote' : 'invoice')) +
    `<section class="card">${listFilter('Rechercher un document', (quote ? ['draft','issued','accepted','refused','expired'] :
      ['draft','issued','partial','paid','late','credited','refundDue']).map(key => [key, statusNames[key] || 'Expiré']), quote ? `<label class="inline-check">
        <input type="checkbox" data-archives ${archives ? 'checked' : ''}> Voir les archives</label>` : '')}
    <div data-list-content>${docResults(route)}</div></section>`;
}
function docResults(route) {
  return docsTable(docsFor(route).filter(doc => {
    const status = route === 'quotes' && doc.status === 'issued' && doc.due < state.today ? 'expired' : doc.status;
    return doc.archived === (archives && route === 'quotes') &&
      matched(doc.title, doc.number, doc.buyer.name, names[doc.kind]) && (!filter || status === filter);
  }));
}

// Une facture qui reprend tout le devis est une simple facture. « Solde » sert après un acompte ou une situation.
const docName = doc => doc.kind === 'final' && !doc.earlierReferences?.length ? names.invoice : names[doc.kind];

function marginCard(doc) {
  // Un acompte ou une vente sans coût connu donnerait une marge de 100 %, qui serait fausse.
  if (doc.kind === 'credit' || doc.kind === 'deposit') return '';
  const unknown = doc.operation === 'services' ? [] : doc.lines.filter(line => line.ht > 0 && !line.cost);
  const body = unknown.length ? `<p>Coût à renseigner pour ${unknown.map(line => '<b>' + esc(line.name) + '</b>').join(', ')}.</p>
      <p class="muted form-note">La marge s’affiche quand chaque ligne a un coût. Calcule-le dans la fiche du produit, puis reporte-le dans la ligne.</p>` :
    `<dl class="small-totals"><div><dt>Coût des lignes</dt><dd>${money(doc.totals.costTotal)}</dd></div>
      <div><dt>Marge brute HT</dt><dd>${money(doc.totals.ht - doc.totals.costTotal)}</dd></div></dl>`;
  return `<section class="card side-card"><h2>Estimation interne</h2>${body}</section>`;
}

function sizesNotice(doc) {
  if (doc.kind === 'credit' || doc.kind === 'deposit' || doc.kind === 'progress') return '';
  const missing = linesWithoutSizes(state,doc);
  if (!missing.length || (doc.number && (doc.kind !== 'quote' || state.docs.some(item => item.sourceId === doc.id && item.kind === 'final')))) return '';
  return `<div class="info-box"><span>Tailles pas encore précisées pour ${missing.map(line => '<b>' + esc(line.name) + '</b>').join(', ')}.
    ${doc.kind === 'quote' ? 'Tu pourras les remplir en transformant le devis en facture.' : 'Clique sur « Modifier » pour les ajouter avant d’émettre.'}</span></div>`;
}

function docDetail(doc) {
  const quote = doc.kind === 'quote';
  const credit = doc.kind === 'credit';
  const links = state.docs.filter(item => item.sourceId === doc.id);
  const quoteNet = total(links.filter(item => item.number && item.kind !== 'credit'), item => item.totals.gross) -
    total(state.docs.filter(item => item.number && item.kind === 'credit' && links.some(link => item.sourceId === link.id)), item => item.totals.gross);
  const payments = state.payments.filter(item => item.invoice === doc.id).sort((a,b) => b.date.localeCompare(a.date));
  const controls = [];
  if (!doc.number) {
    controls.push(button('Modifier','edit-doc','edit','',actionId(doc.id)));
    controls.push(button('Émettre le document','issue','check','primary',actionId(doc.id)));
  }
  if (doc.number && !quote && !credit && doc.balance > 0) controls.push(button('Enregistrer un règlement','receipt','cash','primary',actionId(doc.id)));
  if (doc.number && !quote && doc.refund > 0) controls.push(button('Enregistrer un remboursement','refund','cash','primary',actionId(doc.id)));
  const billable = quote && doc.state === 'accepted' && quoteNet < doc.totals.gross;
  const started = links.some(item => item.number && item.kind !== 'credit');
  const derive = (kind, label, primary = false) => button(label,'derive','plus',primary ? 'primary' : '','data-kind="' + kind + '" data-source="' + doc.id + '"');
  if (billable && !links.some(item => item.kind === 'final' && !item.number))
    controls.push(derive('final',started ? 'Facturer le solde' : 'Transformer en facture',true));
  const resource = base() + 'documents/' + doc.id;
  const pdf = `<a class="btn" href="${resource}/pdf">${icon('download',17)} Télécharger le PDF</a>`;
  const recipientView = `<a class="btn" href="${resource}/view" target="_blank" rel="noopener">${icon('external',17)} Vue destinataire</a>`;
  const email = mailto(doc.buyer.email, docName(doc) + ' ' + doc.number + ' · ' + doc.title,
    'Bonjour,\n\nVeuillez trouver ci-joint votre document ' + doc.number +
    '.\n\n' + (doc.seller.tradeName || doc.seller.name));
  const overdue = mailto(doc.buyer.email, 'Relance de paiement · ' + doc.number,
    'Bonjour,\n\nSauf erreur de notre part, la facture ' + doc.number + ', arrivée à échéance le ' + date(doc.due) +
    ', présente un solde de ' + money(doc.balance) + '.\n\nPourriez-vous nous indiquer la date de règlement prévue ? ' +
    'Si votre paiement est déjà parti, merci de ne pas tenir compte de ce message.\n\nCordialement,\n' +
    (doc.seller.tradeName || doc.seller.name));
  return `<a class="text-link back-link" href="#${quote ? 'quotes' : 'invoices'}">${icon('back',17)} ${quote ? 'Tous les devis' : 'Toutes les factures'}</a>` +
    heading(doc.title, (doc.number || 'Brouillon') + ' · ' + docName(doc), controls.join('')) +
    (doc.ownClient ? `<div class="info-box warning" role="alert"><span>Le client choisi, <b>${esc(doc.buyer.name)}</b>, est ta propre entreprise (même SIREN). Modifie le brouillon et choisis le client qui achète. Pour afficher ce nom comme vendeur, renseigne « Nom commercial » dans Paramètres.</span></div>` : '') +
    sizesNotice(doc) + `<div class="detail-grid"><iframe class="document-preview" title="Aperçu du document" src="${resource}/view"></iframe>
    <div class="detail-aside"><section class="card side-card"><h2>Actions</h2>${pdf}${doc.hasOriginal ? `<a class="btn" href="${resource}/original">${icon('download',17)} Original émis</a>` : ''}${recipientView}
    ${doc.number ? `<a class="btn" href="${resource}/html">${icon('download',17)} Télécharger la vue HTML</a>` : ''}
    ${doc.status === 'paid' ? `<a class="btn" href="${resource}/pdf?copie=reglement">${icon('download',17)} Copie PDF avec règlement</a>` : ''}
    ${doc.number ? `<a class="btn" href="${esc(email)}">${icon('mail',17)} Préparer l’e-mail</a>` : ''}
    ${doc.number && doc.status === 'late' ? `<a class="btn" href="${esc(overdue)}">${icon('mail',17)} Préparer une relance</a>` : ''}
    ${['quote','invoice'].includes(doc.kind) ? button('Dupliquer en brouillon','duplicate','quotes','',actionId(doc.id)) : ''}
    ${!doc.number ? button('Supprimer le brouillon','discard','trash','danger',actionId(doc.id)) : ''}
    ${quoteCanBeArchived(doc) ? button(doc.archived ? 'Remettre dans la liste' : 'Archiver ce devis','archive-quote','archive','',actionId(doc.id)) : ''}
    ${quote && doc.state === 'issued' ? button('Enregistrer l’acceptation','accept','check','',actionId(doc.id)) +
       button('Enregistrer le refus','refuse','close','',actionId(doc.id)) : ''}
    ${billable ? derive('deposit','Créer un acompte') + derive('progress','Créer une situation') : ''}
    ${!quote && !credit && doc.number && doc.credited < doc.totals.gross ? button('Créer un avoir','derive','plus','',
      'data-kind="credit" data-source="' + doc.id + '"') +
      '<p class="muted form-note">Une facture émise ne se supprime pas. Pour l’annuler, crée un avoir.</p>' : ''}</section>
    ${!quote && !credit && doc.number ? `<section class="card side-card"><h2>Règlements</h2>
      <dl class="small-totals"><div><dt>Net encaissé</dt><dd>${money(doc.received)}</dd></div>
      <div><dt>Avoirs</dt><dd>${money(doc.credited)}</dd></div><div><dt>À encaisser</dt><dd>${money(doc.balance)}</dd></div>
      ${doc.refund ? '<div><dt>À rembourser</dt><dd>' + money(doc.refund) + '</dd></div>' : ''}</dl>
      ${payments.map(payment => `<div class="payment-item"><span>${date(payment.date)} · ${esc(payment.method)}</span><strong>${money(payment.amount)}</strong></div>`).join('')}</section>` : ''}
    ${marginCard(doc)}
    ${doc.decision ? `<section class="card side-card"><h2>Décision du client</h2><p>${date(doc.decision.date)}</p><p>${esc(doc.decision.reference)}</p></section>` : ''}
    ${links.length ? `<section class="card side-card"><h2>Documents liés</h2>
    ${links.map(item => link(item.number || docName(item) + ' · brouillon','invoices/' + item.id)).join('')}</section>` : ''}
    </div></div>`;
}

const recordMeta = {
  clients: ['Nouveau client','Coordonnées, historique et facturation par client.','Rechercher un client'],
  suppliers: ['Nouveau fournisseur','Contacts, références et prix de revient des achats.','Rechercher un nom ou une référence'],
  catalog: ['Nouveau produit','Coûts de revient, prix et marges par marché.','Rechercher un produit ou une référence'],
  projects: ['Nouveau projet','Chantiers, commandes et prestations en cours.','Rechercher un projet'],
  expenses: ['Nouvelle dépense','Achats, fournisseurs et règlements de tes dépenses.','Rechercher une dépense'],
  tasks: ['Nouvelle intervention','Planning des interventions et des visites.','Rechercher une intervention']
};
function recordListing(route) {
  const [label, subtitle, query] = recordMeta[route];
  const states = route === 'suppliers' ? countryChoices : route === 'clients'
    ? [['person','Particulier'],['professional','Professionnel']] :
      ['projects','tasks'].includes(route) ? Object.entries(statusNames).filter(([id]) =>
        ['planned','active','finished'].includes(id)) : [];
  const filterLabel = route === 'suppliers' ? 'Tous les pays et territoires' :
    route === 'clients' ? 'Tous les types' : 'Tous les statuts';
  const productFilters = route === 'catalog' ? [
    select('market',markets,catalogFilter.market,'data-catalog-filter="market" aria-label="Marché"'),
    select('channel',channels,catalogFilter.channel,'data-catalog-filter="channel" aria-label="Type de client"'),
    select('category',[...new Set(state.catalog.map(item => item.category).filter(Boolean))].sort().map(value => [value,value]),
      catalogFilter.category,'data-catalog-filter="category" aria-label="Catégorie"','Toutes les catégories'),
    select('sort',[['name','Nom'],['margin','Marge nette décroissante'],['rate','Taux de marge décroissant']],
      catalogFilter.sort,'data-catalog-filter="sort" aria-label="Trier les produits"')
  ].join('') : '';
  return heading(paths[route], subtitle, (route === 'suppliers' ?
    '<a class="btn" href="#suppliers/compare">' + icon('reports',17) + ' Comparer par produit</a>' : '') + newRecord(label,route)) +
    `<section class="card">${listFilter(query,states,`<label class="inline-check">
        <input type="checkbox" data-archives ${archives ? 'checked' : ''}> Voir les archives</label>` + productFilters, filterLabel)}
    <div data-list-content>${recordResults(route)}</div></section>`;
}
function recordResults(route) {
  if (route === 'catalog') return productRows(state,state.catalog.filter(item => item.archived === archives &&
    (!catalogFilter.category || item.category === catalogFilter.category) &&
    matched(item.name,item.internalRef,item.sku,item.category,item.barcode,item.customsCode))
    .sort((a,b) => a.name.localeCompare(b.name,'fr')),catalogFilter);
  if (route === 'suppliers') {
    const references = new Map();
    for (const ref of state.purchaseRefs) {
      if (!references.has(ref.supplierId)) references.set(ref.supplierId, []);
      references.get(ref.supplierId).push(ref.reference, ref.name);
    }
    return supplierRows(state,state.suppliers.filter(item => item.archived === archives &&
      (!filter || item.country === filter) && matched(item.name, ...(references.get(item.id) || [])))
      .sort((a,b) => a.name.localeCompare(b.name, 'fr')));
  }
  const records = state[route].filter(item => {
    const category = route === 'clients' ? item.type === 'person' ? 'person' : 'professional' : item.state;
    return item.archived === archives && (!filter || category === filter) &&
      matched(item.name,item.email,item.vendor,item.sku,item.assignee,item.contact,item.tradeName,item.siren,item.siret);
  });
  if (route === 'tasks') records.sort((a,b) => (a.date+a.time).localeCompare(b.date+b.time));
  else if (route === 'expenses') records.sort((a,b) => b.date.localeCompare(a.date));
  else records.sort((a,b) => a.name.localeCompare(b.name));
  if (!records.length) return empty('Aucune fiche à afficher', 'Crée une fiche ou ajuste la recherche.');
  const headers = {
    clients: ['Client','Type','Coordonnées','Facturé HT'],
    projects: ['Projet','Client','État','Avancement'],
    expenses: ['Dépense','Fournisseur','Date / règlement','Montant TTC'],
    tasks: ['Intervention','Projet','Date / heure','État']
  }[route];
  const allSales = route === 'clients' ? issuedSales() : [];
  return `<div class="table-wrap"><table><thead><tr>${headers.map(label => '<th>' + label + '</th>').join('')}
    <th class="actions-cell"><span class="sr-only">Actions</span></th></tr></thead><tbody>
    ${records.map((item,i) => {
      const detail = ['clients','projects'].includes(route);
      const href = '#' + route + '/' + item.id;
      let columns;
      let caption;
      if (route === 'clients') {
        caption = [item.city || item.contact, item.siret].filter(Boolean).join(' · ');
        const revenue = total(allSales.filter(doc => doc.clientId === item.id),doc => doc.totals.ht*(doc.kind==='credit'?-1:1));
        columns = `<td>${clientTypes[item.type]}</td><td>${esc(item.email || '—')}${item.phone ? '<small>' + esc(item.phone) + '</small>' : ''}</td>
          <td class="strong">${money(revenue)}</td>`;
      } else if (route === 'projects') {
        caption = item.start ? date(item.start) + (item.end ? ' au ' + date(item.end) : '') : '';
        columns = `<td>${esc(exists(state.clients,item.clientId).name || '—')}</td><td>${tagged(item.state)}</td>
          <td><div class="table-progress"><progress value="${item.progress}" max="100"></progress><span>${item.progress} %</span></div></td>`;
      } else if (route === 'expenses') {
        caption = expenseFamilies[item.category];
        columns = `<td>${esc(item.vendor || '—')}</td><td>${date(item.date)}<small>${item.paid ? 'Payée le ' + date(item.paid) : 'À régler'}</small></td>
          <td class="strong">${money(item.ht+item.tax)}</td>`;
      } else {
        caption = item.assignee;
        columns = `<td>${esc(exists(state.projects,item.projectId).name || '—')}</td>
          <td>${date(item.date)}${item.time ? '<small>' + esc(item.time) + '</small>' : ''}</td><td>${tagged(item.state)}</td>`;
      }
      const cell = `<span><strong>${esc(item.name)}</strong>${caption ? '<small>' + esc(caption) + '</small>' : ''}</span>`;
      const attrs = 'data-kind="' + route + '" ' + actionId(item.id);
      return `<tr><td>${detail ? `<a href="${href}" class="cell-title row-title">${route === 'clients' ? avatar(item.name,i) : ''}${cell}</a>` : cell}</td>
        ${columns}<td class="actions-cell"><div class="row-actions">${detail ? `<a class="icon-link" href="${href}" aria-label="Ouvrir ${esc(item.name)}">${icon('right',17)}</a>` :
          `<button class="icon-btn" type="button" aria-label="Modifier ${esc(item.name)}" data-action="edit-record" ${attrs}>${icon('edit',17)}</button>`}
        <button class="icon-btn" type="button" aria-label="${item.archived ? 'Réactiver' : 'Archiver'} ${esc(item.name)}" data-action="archive" ${attrs}>${icon('archive',17)}</button>
        ${iconButton('Supprimer ' + item.name,'delete-record','trash',attrs)}</div></td></tr>`;
    }).join('')}</tbody></table></div>`;
}

function recordDetail(route, item) {
  const client = route === 'clients';
  const sales = issuedSales().filter(doc => client ? doc.clientId === item.id : doc.projectId === item.id);
  const related = state.docs.filter(doc => client ? doc.clientId === item.id : doc.projectId === item.id);
  const revenue = total(sales,doc => doc.totals.ht*(doc.kind==='credit'?-1:1));
  const open = total(sales,doc => doc.balance);
  const expenses = state.expenses.filter(expense => expense.projectId === item.id && !expense.archived);
  const tasks = state.tasks.filter(task => task.projectId === item.id && !task.archived).sort((a,b) => a.date.localeCompare(b.date));
  const expenseHT = total(expenses,expense => expense.ht);
  const contacts = client ? [item.tradeName,item.contact,item.street,[item.zip,item.city,item.country].filter(Boolean).join(' '),
    item.email,item.phone,item.siren && 'SIREN ' + item.siren,item.siret && 'SIRET ' + item.siret,
    item.ape && 'APE ' + item.ape,item.vatId && 'TVA ' + item.vatId].filter(Boolean) : [];
  const attributes = 'data-kind="' + route + '" ' + actionId(item.id);
  return `<a class="text-link back-link" href="#${route}">${icon('back',17)} ${paths[route]}</a>` +
    heading(item.name, client ? clientTypes[item.type] : 'Suivi du projet', button('Modifier','edit-record','edit','',attributes) +
      (client ? button(item.archived ? 'Réactiver' : 'Archiver','archive','archive','',attributes) : '') +
       button('Supprimer','delete-record','trash','danger',attributes) +
      (client && !item.archived ? button('Nouveau devis','new-doc','plus','primary','data-kind="quote" data-client="' + item.id + '"') : '')) +
    `<div class="entity-metrics">
      ${metric('Facturé HT',revenue,'Avoirs déduits','reports','mint')}
      ${metric('À encaisser TTC',open,'Solde des factures','time','sand')}
      ${!client ? metric('Dépenses HT',expenseHT,'Achats et frais affectés','expenses','rose') : ''}
      ${!client ? metric('Écart facturé / dépenses',revenue-expenseHT,'Hors coûts internes et charges','wallet','mint') : ''}
    </div><div class="detail-grid"><section class="card recent"><div class="card-head"><div><h2>Documents associés</h2></div></div>
    ${docsTable(sortedDocs(related),true)}</section><div class="detail-aside"><section class="card side-card"><h2>${client ? 'Coordonnées' : 'Suivi'}</h2>
      ${client ? contacts.map(part => '<p>' + esc(part) + '</p>').join('') :
        tagged(item.state) + `<progress value="${item.progress}" max="100"></progress><p>${item.progress} % · Budget HT ${money(item.budget)}</p>
          <p>${date(item.start)} au ${date(item.end)}</p>`}
      ${item.notes ? '<p class="note-text">' + esc(item.notes) + '</p>' : ''}
      ${item.archived ? '<p>Cette fiche est archivée.</p>' : ''}</section>
      ${tasks.length ? `<section class="card side-card"><h2>Interventions</h2>${tasks.map(task => '<p>' + esc(task.name) + ' · ' + date(task.date) + '</p>').join('')}
        ${link('Voir le planning','tasks')}</section>` : ''}</div></div>`;
}

function reportsPage() {
  const bounds = interval(state.today,reportPeriod);
  const query = '?' + new URLSearchParams({ from: bounds.from, to: bounds.to }).toString();
  const formats = [
    ['sales','Journal des ventes','Factures émises, ventilation des totaux et avoirs déduits.','invoices'],
    ['receipts','Livre des recettes','Encaissements et remboursements par date de règlement.','cash'],
    ['expenses','Journal des dépenses','Achats, TVA et dates de règlement.','expenses']
  ];
  return heading(paths.reports,'Télécharge tes données et consulte l’historique des opérations.',
    select('report-period',Object.entries(ranges),reportPeriod,'data-report-period aria-label="Période des exports"')) +
    `<div class="export-grid">${formats.map(([key,title,description,glyph]) => `<article class="card export-card">
      <span class="metric-icon mint">${icon(glyph,20)}</span><h2>${title}</h2><p>${description}</p>
      <a class="btn" href="${base()}exports/${key}${esc(query)}">${icon('download',17)} Télécharger le CSV</a></article>`).join('')}</div>
    <section class="card recent"><div class="card-head"><div><h2>Journal des opérations</h2><p>500 dernières opérations dans cet espace</p></div></div>
    ${state.audit.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Action</th><th>Description</th></tr></thead>
    <tbody>${state.audit.slice(0,500).map(entry => `<tr><td>${esc(new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Guadeloupe'}).format(new Date(entry.at)))}</td>
      <td class="strong">${esc(entry.action)}</td><td>${esc(entry.description)}</td></tr>`).join('')}</tbody></table></div>` :
      empty('Aucune opération enregistrée','Les créations et émissions apparaîtront ici.')}</section>`;
}
function backupStatus() {
  const copies = state.backups;
  if (!copies || mode === 'demo') return '';
  if (copies.failed) return '<p class="info-box warning" role="alert">La dernière copie automatique a échoué. Clique sur « Sauvegarder la base » et garde le fichier.</p>';
  const last = copies.lastAt && new Date(copies.lastAt);
  return `<p><strong>Copie automatique chaque jour.</strong> ${last ? 'Dernière copie le ' + esc(last.toLocaleDateString('fr-FR')) + ' à ' +
      esc(last.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})) + '. ' : 'La première arrive dans un instant. '}CapFacture garde les ${copies.keep} derniers jours d’utilisation.</p>
    <p class="muted form-note">Dossier : <span class="path">${esc(copies.directory)}</span></p>
    <p class="muted form-note">Ces copies restent sur cet ordinateur. Garde aussi une copie sur une clé USB de temps en temps.</p>`;
}
function settingsPage() {
  return heading('Paramètres','Identité, mentions des documents et sauvegarde des données.') +
    `<div class="settings-grid"><div>${appearanceForm(state.appearance.theme)}${settingsForm(state)}</div><aside class="card side-card">
    <h2>Mises à jour</h2><div id="update-settings"></div>
    <h2>Fiscalité des produits</h2>${link('TVA, barèmes et seuil de marge','settings/taxes')}
    <h2>Sauvegarde locale</h2>${backupStatus()}<p>Télécharge une copie de la base ${mode === 'demo' ? 'de démonstration' : 'de ton entreprise'}.</p>
    <a class="btn" href="${base()}backup">${icon('download',17)} Sauvegarder la base</a>
    <h2>Espace de travail</h2><p>${mode === 'demo' ? 'Voici des données fictives. Ton espace réel utilise sa propre base.' :
      'Tes données réelles sont enregistrées sur cet ordinateur.'}</p>
    ${button(mode === 'demo' ? 'Passer en mode réel' : 'Ouvrir la démonstration','switch','external')}
    </aside></div>`;
}

function render() {
  if (!state) return;
  const { route, id, selection } = current();
  document.title = paths[route] + ' · CapFacture';
  applyTheme(state.appearance.theme);
  menu();
  topbar();
  let view;
  let product;
  if (route === 'dashboard') view = dashboard();
  else if (route === 'quotes' || route === 'invoices') {
    const doc = state.docs.find(item => item.id === id && (route === 'quotes') === (item.kind === 'quote'));
    view = id ? doc ? docDetail(doc) : empty('Document introuvable','Consulte les documents de cet espace.',link('Revenir',route)) : docListing(route);
  } else if (route === 'reports') view = reportsPage();
  else if (route === 'settings') view = id === 'taxes' ? fiscalPage(state,heading) : settingsPage();
  else if (route === 'catalog' && id) {
    product = byId(state.catalog,id);
    view = product ? productPage(state,product,heading) : empty('Produit introuvable','Consulte les produits de cet espace.',link('Revenir','catalog'));
  }
  else if (route === 'suppliers' && id === 'compare') view = comparisonPage(state,selection,heading);
  else if (route === 'suppliers' && id) {
    const supplier = byId(state.suppliers,id);
    const order = state.purchaseOrders.find(item => item.id === selection && item.supplierId === id);
    view = supplier ? (order ? purchaseOrderPage(state, order, heading, base()) : supplierPage(state,supplier,heading)) :
      empty('Fournisseur introuvable','Consulte les fournisseurs de cet espace.',link('Revenir','suppliers'));
  }
  else {
    const record = byId(state[route],id);
    view = id && ['clients','projects'].includes(route) ?
      record ? recordDetail(route,record) : empty('Fiche introuvable','Consulte les fiches de cet espace.',link('Revenir',route)) : recordListing(route);
  }
  main.innerHTML = view;
  paintUpdate();
  if (product) bindProductPage(context(),product,refsFor(state,product));
  if (route === 'settings' && id === 'taxes') bindFiscalPage(context());
  if (route === 'settings' && id !== 'taxes') bindAppearance($('#appearance-form'), { state, api, message });
  if (route === 'settings' && id !== 'taxes') $('#settings-form').addEventListener('submit',async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = $('button[type="submit"]',form);
    const error = $('[data-error]',form);
    submit.disabled = true;
    error.textContent = '';
    try { await mutate('settings','PUT',await settingsPayload(form,state.settings),'Paramètres enregistrés.'); }
    catch (issue) { error.textContent = issue.message; }
    finally { submit.disabled = false; }
  });
}
function refreshResults() {
  const content = $('[data-list-content]');
  if (!content) return;
  const { route } = current();
  content.innerHTML = ['quotes','invoices'].includes(route) ? docResults(route) : recordResults(route);
}
function globalSearch() {
  const form = formDialog('Rechercher dans CapFacture', `<label class="inline-search global-input">${icon('search',18)}
    <input autofocus type="search" placeholder="Nom, client ou numéro de document" aria-label="Rechercher dans CapFacture"></label>
    <div class="global-results"></div>`, '', null);
  const output = $('.global-results',form);
  $('input',form).addEventListener('input',event => {
    const term = event.target.value.trim().toLocaleLowerCase('fr');
    if (!term) { output.innerHTML = ''; return; }
    const matches = text => text.toLocaleLowerCase('fr').includes(term);
    const customers = state.clients.filter(item => matches(item.name + ' ' + item.email)).slice(0,7).map(item =>
      [item.name, 'Client', 'clients/' + item.id]);
    const documents = state.docs.filter(item => matches(item.title + ' ' + (item.number || '') + ' ' + item.buyer.name)).slice(0,10)
      .map(item => [item.title,item.number || names[item.kind],(item.kind === 'quote' ? 'quotes' : 'invoices') + '/' + item.id]);
    output.innerHTML = [...customers,...documents].map(([label,sub,href]) => `<a class="search-result" href="#${href}">
      <span><strong>${esc(label)}</strong><small>${esc(sub)}</small></span>${icon('right',17)}</a>`).join('') ||
      '<p class="muted">Aucun résultat.</p>';
  });
}
function chooseMode() {
  const next = mode === 'demo' ? 'live' : 'demo';
  formDialog(next === 'live' ? 'Ouvrir ton espace réel' : 'Ouvrir la démonstration',
    `<p>${next === 'live' ? 'Ton espace réel utilise une base vide au premier démarrage. Tu peux y configurer ton entreprise.' :
      'Cet espace contient des clients et documents fictifs pour essayer les fonctions.'}</p>`,
    'Changer d’espace', async () => {
      const previous = mode;
      mode = next;
      try { await load(); }
      catch (error) { mode = previous; throw error; }
      const target = new URL(location.href);
      target.searchParams.set('mode',mode);
      target.hash = 'dashboard';
      history.replaceState(null,'',target);
      filter = '';
      search = '';
      archives = false;
      catalogFilter.category = '';
      mobileMenu = false;
      render();
    });
}

function paintUpdate() {
  const panel = $('#update-settings');
  if (panel) {
    panel.innerHTML = updateStatus ? `<p>Version installée · <strong>${esc(updateStatus.version)}</strong></p>
      <p>Dernière vérification · ${updateStatus.lastChecked ? esc(new Date(updateStatus.lastChecked).toLocaleString('fr-FR')) : 'Aucune vérification'}</p>
      ${updateStatus.checkStatus === 'indisponible' ? '<p>La dernière vérification a échoué.</p>' : ''}
      ${!updateStatus.enabled ? '<p>Mises à jour automatiques disponibles avec l’installation Windows.</p>' : ''}` : '<p>Lecture de la version…</p>';
  }
  const alert = $('#update-alert');
  if (alert) {
    alert.hidden = !updateStatus?.available;
    const label = $('[data-update-version]',alert);
    if (label) label.textContent = updateStatus?.available ? 'Nouvelle version prête · ' + updateStatus.available : '';
  }
}

async function refreshUpdate() {
  try { updateStatus = await api('updates'); paintUpdate(); } catch { /* L’application reste utilisable. */ }
}

for (const name of ['input','change']) document.addEventListener(name, event => {
  const form = event.target.closest('form');
  if (form) unsavedForms.add(form);
});
document.addEventListener('capfacture:saved', event => unsavedForms.delete(event.target));

const actions = {
  'restart-update': async element => {
    if (restarting) return;
    if (dialog.open || [...main.querySelectorAll('form')].some(form => unsavedForms.has(form))) {
      message('Enregistre ou annule la saisie ouverte avant de redémarrer.',true);
      return;
    }
    restarting = true;
    try { await api('updates/restart','POST'); }
    catch (error) { restarting = false; throw error; }
    element.disabled = true;
    message('CapFacture redémarre avec la nouvelle version.');
  },
  'colors': () => {
    const form = $('#appearance-form');
    if (form) form.scrollIntoView({ behavior:'smooth', block:'center' });
    else go('settings');
  },
  'toggle-banner': async () => {
    state.appearance = await api('appearance','PUT',{ showBanner:!state.appearance.showBanner });
    render();
  },
  'close': () => leaveDialog(),
  'abandon': () => dialog.close(),
  'stay': () => { askBeforeLeaving(false); $('.dialog-body input, .dialog-body select, .dialog-body textarea', dialog)?.focus(); },
  'menu': () => { mobileMenu = !mobileMenu; menu(); topbar(); },
  'switch': chooseMode,
  'global-search': globalSearch,
  'new-doc': element => documentForm(context(),element.dataset.kind,undefined,undefined,element.dataset.client),
  'derive': element => documentForm(context(),element.dataset.kind,undefined,element.dataset.source),
  'edit-doc': element => documentForm(context(),undefined,element.dataset.id),
  'duplicate': async element => {
    const doc = byId(state.docs,element.dataset.id);
    const quote = doc.kind === 'quote';
    const { vatRegime, quoteDays, paymentDays } = state.settings;
    const regime = ['reverse','exempt'].includes(doc.regime) ? doc.regime :
      vatRegime === 'vat' ? 'standard' : 'franchise';
    const result = await mutate('documents','POST',{
      kind:doc.kind, title:doc.title, clientId:doc.clientId, projectId:doc.projectId, lines:doc.lines,
      operation:doc.operation, regime, taxNote:doc.taxNote, delivery:doc.delivery, warranty:doc.warranty,
      notes:doc.notes, due:shiftDay(state.today,quote ? quoteDays : paymentDays), serviceDate:'',
      requestId:crypto.randomUUID()
    },'Brouillon dupliqué. Vérifie sa date et ses taux de TVA.');
    go((quote ? 'quotes' : 'invoices') + '/' + result.id);
  },
  'new-record': element => recordForm(context(),element.dataset.kind),
  'edit-record': element => recordForm(context(),element.dataset.kind,element.dataset.id),
  'stock-receipt': element => stockForm(context(),element.dataset.id,'receipt'),
  'stock-count': element => stockForm(context(),element.dataset.id,'count'),
  'choose-supplier': element => {
    const choice = recordForm(context(),'catalog',element.dataset.id).elements['buy-choice'];
    choice.scrollIntoView({block:'center'});
    choice.focus();
  },
  'new-purchase-order': element => purchaseOrderForm(context(), element.dataset.supplier, element.dataset.id),
  'issue-purchase-order': element => {
    const order = byId(state.purchaseOrders, element.dataset.id);
    formDialog('Émettre le bon de commande',
      '<p>Un numéro de bon de commande sera attribué et le PDF sera conservé.</p>', 'Émettre',
      () => mutate('purchaseOrders/' + order.id + '/issue', 'POST', undefined, 'Bon de commande émis.'));
  },
  'receive-order': element => receiveForm(context(), element.dataset.id),
  'order-expense': element => orderExpenseForm(context(), element.dataset.id),
  'cancel-receipt': element => {
    const order = byId(state.purchaseOrders, element.dataset.id);
    formDialog('Annuler cette réception ?', `<p>Les pièces ajoutées au stock par cette réception seront retirées.</p>
      ${state.expenses.some(expense => expense.orderId === order.id) ? '<p>La dépense ne change pas. Corrige-la dans Dépenses si besoin.</p>' : ''}`, 'Retirer les pièces',
      () => mutate('purchaseOrders/' + order.id + '/cancel-receipt', 'POST', { receiptId: element.dataset.receipt }, 'Réception annulée.'));
  },
  'new-purchase': element => referenceForm(context(),element.dataset.supplier),
  'edit-purchase': element => referenceForm(context(),element.dataset.supplier,element.dataset.id),
  'view-purchase': element => referenceDetail(context(),element.dataset.id),
  'tax-rule': element => rateForm(context(),element.dataset.id),
  'view-calc': async element => historyDetail(context(),await api('calculations/' + element.dataset.id)),
  'link-product-offer': element => {
    const suppliers = state.suppliers.filter(item => !item.archived);
    if (!suppliers.length) {
      message('Crée d’abord un fournisseur pour lui attribuer une offre.');
      go('suppliers');
      return;
    }
    const productId = element.dataset.id;
    const available = state.purchaseRefs.filter(ref => !ref.archived && !ref.productId &&
      suppliers.some(supplier => supplier.id === ref.supplierId));
    const content = selectField('Offre existante','offer',available.map(ref => [
      ref.id,byId(suppliers,ref.supplierId).name + ' · ' + ref.reference
    ]),'','','Créer une nouvelle offre') +
      selectField('Fournisseur pour une nouvelle offre','supplier',suppliers.map(item => [item.id,item.name]),suppliers[0].id);
    formDialog('Ajouter une offre fournisseur','<div class="form-grid">' + content + '</div>','Continuer',form => {
      const chosen = byId(available,form.elements.offer.value);
      return referenceForm(context(),chosen?.supplierId || form.elements.supplier.value,chosen?.id,productId);
    });
  },
  'delete-record': element => {
    const { kind,id } = element.dataset;
    const record = byId(state[kind],id);
    const plan = removalPlan(kind,record,state);
    const keep = plan.archive && record.archived;
    formDialog(keep ? 'Cette fiche doit être gardée' : plan.archive ? 'Archiver au lieu de supprimer ?' : 'Supprimer définitivement ?',
      `<p><strong>${esc(record.name)}</strong></p>${plan.reason ? '<p>' + esc(plan.reason) + '</p>' : ''}
      <p>${keep ? 'Elle est déjà archivée.' : plan.archive ? 'La fiche sera archivée. Tu la retrouveras avec « Voir les archives ».' :
        'Cette action ne peut pas être annulée.'}</p>`, plan.archive ? 'Archiver' : 'Supprimer', keep ? null : async () => {
        const result = await mutate(kind + '/' + id, 'DELETE');
        message(result.archived ? 'Fiche archivée.' : 'Fiche supprimée.');
        if (current().id === id) go(kind);
      });
  },
  'archive-quote': async element => {
    const doc = byId(state.docs,element.dataset.id);
    await mutate('documents/' + doc.id + '/archive','PUT',{archived:!doc.archived},doc.archived ? 'Devis remis dans la liste.' : 'Devis archivé.');
  },
  'discard-order': element => {
    const order = byId(state.purchaseOrders,element.dataset.id);
    formDialog('Supprimer ce brouillon ?','<p><strong>' + esc(order.title) + '</strong></p><p>Ce bon de commande n’est pas émis. Il sera supprimé définitivement.</p>',
      'Supprimer',async () => {
        await mutate('purchaseOrders/' + order.id,'DELETE',undefined,'Brouillon supprimé.');
        if (current().selection === order.id) go('suppliers/' + order.supplierId);
      });
  },
  'archive': async element => {
    const { kind,id } = element.dataset;
    const item = byId(state[kind],id);
    await mutate(kind + '/' + id + '/archive','PUT',{archived:!item.archived},item.archived ? 'Fiche réactivée.' : 'Fiche archivée.');
  },
  'issue': element => {
    const doc = byId(state.docs,element.dataset.id);
    formDialog('Émettre ' + (doc.kind === 'quote' ? 'le devis' : doc.kind === 'credit' ? 'l’avoir' : 'la facture'),
      `<p>Un numéro définitif sera attribué le ${date(state.today)} et les données du document seront verrouillées.</p>
      <div class="info-box">${esc(doc.title)} <strong>${money(doc.totals.gross)}</strong></div>${impactNotice(doc.number ? [] : stockImpact(state,doc))}`,'Émettre',
      () => mutate('documents/' + doc.id + '/issue','POST',undefined,'Document émis.'));
  },
  'discard': element => {
    const doc = byId(state.docs,element.dataset.id);
    formDialog('Supprimer ce brouillon ?', `<p><strong>${esc(doc.title)}</strong> · ${esc(doc.buyer.name)}</p>
      <p>Le brouillon et ses lignes seront supprimés définitivement.</p>`, 'Supprimer',async () => {
      await mutate('documents/' + doc.id,'DELETE',undefined,'Brouillon supprimé.');
      if (current().id === doc.id) go(doc.kind === 'quote' ? 'quotes' : 'invoices');
    });
  },
  'accept': element => decisionForm(context(),byId(state.docs,element.dataset.id),'accepted'),
  'refuse': element => decisionForm(context(),byId(state.docs,element.dataset.id),'refused'),
  'receipt': element => movementForm(context(),byId(state.docs,element.dataset.id),'receipt'),
  'refund': element => movementForm(context(),byId(state.docs,element.dataset.id),'refund')
};
document.addEventListener('click',async event => {
  const element = event.target.closest('[data-action]');
  if (!element) {
    if (event.target.closest('.search-result')) dialog.close();
    if (event.target.closest('#sidebar a') && mobileMenu) { mobileMenu = false; menu(); topbar(); }
    return;
  }
  const action = actions[element.dataset.action];
  if (!action || element.disabled || !state) return;
  element.disabled = true;
  try { await action(element); }
  catch (error) { message(error.message,true); }
  finally { element.disabled = false; }
});
document.addEventListener('input',event => {
  if (!event.target.matches('[data-list-search]')) return;
  search = event.target.value;
  refreshResults();
});
document.addEventListener('change',event => {
  const target = event.target;
  if (target.matches('[data-period]')) { period = target.value; render(); }
  if (target.matches('[data-report-period]')) { reportPeriod = target.value; render(); }
  if (target.matches('[data-filter]')) { filter = target.value; refreshResults(); }
  if (target.matches('[data-archives]')) { archives = target.checked; refreshResults(); }
  if (target.matches('[data-catalog-filter]')) { catalogFilter[target.dataset.catalogFilter] = target.value; refreshResults(); }
  if (target.matches('[data-compare-product]')) go('suppliers/compare' + (target.value ? '/' + target.value : ''));
});
document.addEventListener('keydown',event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && state) {
    event.preventDefault();
    globalSearch();
  }
});
window.addEventListener('beforeunload',event => { if (unsaved && dialog.open) event.preventDefault(); });
window.addEventListener('hashchange',() => {
  search = '';
  filter = '';
  archives = false;
  mobileMenu = false;
  render();
  main.focus({preventScroll:true});
  window.scrollTo({top:0});
});
try {
  await load();
  render();
  if ($('#update-alert')) {
    refreshUpdate();
    setInterval(refreshUpdate, 12000);
  }
}
catch (error) { main.innerHTML = empty('CapFacture est indisponible',error.message); }
