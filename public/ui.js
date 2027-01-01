export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const currency = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const compactCurrency = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const longDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' });
export const money = value => currency.format((value ?? 0) / 100);
export const compact = value => compactCurrency.format((value ?? 0) / 100);
export const date = value => value ? longDate.format(new Date(value.slice(0, 10))) : '—';
export const decimal = value => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(value);
export const total = (list, select) => list.reduce((sum, item) => sum + select(item), 0);
export const initials = name => (name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
export const names = { quote: 'Devis', invoice: 'Facture', deposit: 'Acompte', progress: 'Situation', final: 'Solde', credit: 'Avoir' };
export const clientTypes = { business: 'Professionnel', person: 'Particulier', public: 'Organisme public' };
export const statusNames = { draft: 'Brouillon', issued: 'Émis', accepted: 'Accepté', refused: 'Refusé',
  paid: 'Payée', late: 'En retard', partial: 'Partiellement payée', credited: 'Créditée',
  refundDue: 'À rembourser', planned: 'À venir', active: 'En cours', finished: 'Terminé' };
export const ranges = { year: 'Cette année', six: 'Six derniers mois', month: 'Ce mois', all: 'Toutes les dates' };
export const paths = {
  dashboard: 'Tableau de bord', quotes: 'Devis', invoices: 'Factures', clients: 'Clients',
  catalog: 'Catalogue', suppliers: 'Fournisseurs', projects: 'Projets', tasks: 'Planning', expenses: 'Dépenses',
  reports: 'Exports et journal', settings: 'Paramètres'
};

const symbols = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  quotes: '<path d="M5 21h14V7l-4-4H5z"/><path d="M14 3v5h5M8 12h8m-8 4h6"/>',
  invoices: '<path d="M5 3l2 1.5L9.5 3l2.5 1.5L14.5 3 17 4.5 19 3v18l-2-1.5-2.5 1.5-2.5-1.5L9.5 21 7 19.5 5 21z"/><path d="M8 9h8m-8 4h8m-8 4h4"/>',
  clients: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16-2a4 4 0 0 0-3-3.9M15 4a4 4 0 0 1 0 8"/><circle cx="10" cy="8" r="4"/>',
  catalog: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10M7.5 5l9 4"/>',
  suppliers: '<path d="M3 6h12v11H3zM15 10h4l2 3v4h-6"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
  projects: '<path d="M3 7h7l2 2h9v10H3zM3 7V5h7l2 2h7v2"/>',
  tasks: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-14 5h2m4 0h3m-9 3h2"/>',
  expenses: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18m-14 5h3m4 0h3"/>',
  reports: '<path d="M4 20h17M6 17v-5m5 5V8m5 9V4m5 13V9"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5v.1a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  external: '<path d="M6 18 18 6M8 6h10v10"/>',
  cash: '<path d="M3 7h18v11H3zM3 11a4 4 0 0 0 4-4m10 0a4 4 0 0 0 4 4m0 3a4 4 0 0 0-4 4M7 18a4 4 0 0 0-4-4"/><circle cx="12" cy="12.5" r="2"/>',
  time: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  alert: '<path d="m12 4 9 16H3zM12 9v5m0 3h.01"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  edit: '<path d="m14 5 5 5M4 20l5-1L21 7l-5-5L4 14z"/>',
  archive: '<path d="M4 8h16v12H4zM3 4h18v4H3zm5 8h6"/>',
  trash: '<path d="M4 7h16m-14 0 1 13h10l1-13M9 7V4h6v3m-5 4v5m4-5v5"/>',
  back: '<path d="M19 12H5m5 5-5-5 5-5"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.6 0 2.2-1 2-2.3-.3-1.7.6-2.7 2.2-2.7H18a3 3 0 0 0 3-3c0-5.5-4-10-9-10z"/><path d="M7.5 12h.01M9.5 7.8h.01M14.5 7.8h.01"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3c-1 .6-1 1-1 2m0 3h.01"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 8V5l14-2v3m4 5h-6v4h6m-4-2h.01"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'
};
export const icon = (name, size = 20) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${symbols[name] || symbols.quotes}</svg>`;
export const button = (label, action, glyph = '', variant = '', details = '') => `<button type="button" class="btn ${variant}" data-action="${esc(action)}" ${details}>${glyph ? icon(glyph, 17) : ''}${esc(label)}</button>`;
export const tagged = (status, label) => `<span class="status ${esc(status)}"><i></i>${esc(label || statusNames[status] || status)}</span>`;
export const avatar = (name, color = 0) => `<span class="avatar av${color % 5}" aria-hidden="true">${esc(initials(name))}</span>`;
export const iconButton = (label, action, glyph, details = '') =>
  `<button type="button" class="icon-btn" title="${esc(label)}" aria-label="${esc(label)}" data-action="${esc(action)}" ${details}>${icon(glyph, 17)}</button>`;
export const link = (label, path, glyph = 'right') => `<a class="text-link" href="#${esc(path)}">${esc(label)} ${icon(glyph, 15)}</a>`;
export const empty = (title, description, control = '') => `<div class="empty"><span class="empty-icon">${icon('quotes', 24)}</span><strong>${esc(title)}</strong><p>${esc(description)}</p>${control}</div>`;

export function options(items, selected, blank) {
  return (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') +
    items.map(([id, label]) => `<option value="${esc(id)}" ${String(id) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('');
}
export const select = (name, items, selected, extra = '', blank) => `<select name="${name}" ${extra}>${options(items, selected, blank)}</select>`;
export const field = (label, name, value = '', type = 'text', attrs = '', wide = false) =>
  `<label class="field${wide ? ' wide' : ''}"><span>${esc(label)}</span><input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
export const area = (label, name, value = '', wide = true) => `<label class="field${wide ? ' wide' : ''}"><span>${esc(label)}</span><textarea name="${name}" rows="3">${esc(value)}</textarea></label>`;
export const selectField = (label, name, items, selected, extra = '', blank, wide = false) =>
  `<label class="field${wide ? ' wide' : ''}"><span>${esc(label)}</span>${select(name, items, selected, extra, blank)}</label>`;

export function shiftDay(day, offset) {
  const d = new Date(day);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
export function shiftMonth(day, offset) {
  const d = new Date(day.slice(0, 7) + '-01');
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 10);
}
export function interval(today, range) {
  const from = range === 'year' ? today.slice(0, 4) + '-01-01' :
    range === 'month' ? today.slice(0, 7) + '-01' : range === 'six' ? shiftMonth(today, -5) : '';
  return { from, to: range === 'all' ? '2099-12-31' : today, includes: value => !!value &&
    value >= from && (range === 'all' || value <= today) };
}
export function cents(value, label, factor = 100) {
  const normalized = String(value ?? '').trim().replace(',', '.');
  if (normalized === '') return 0;
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) throw new Error('Montant ou quantité invalide pour « ' + label + ' ».');
  const [whole, fraction = ''] = normalized.split('.');
  const precision = String(factor).length - 1;
  if (fraction.length > precision) throw new Error('Trop de décimales pour « ' + label + ' ».');
  const result = Number(whole) * factor + Number(fraction.padEnd(precision, '0'));
  if (!Number.isSafeInteger(result)) throw new Error('Valeur trop grande pour « ' + label + ' ».');
  return result;
}
export function mailto(email, subject, body) {
  const clean = /^[^\s?&#@]+@[^\s?&#@]+\.[^\s?&#@]+$/.test(email || '') ? email : '';
  return 'mailto:' + encodeURIComponent(clean).replace('%40', '@') + '?subject=' + encodeURIComponent(subject) +
    '&body=' + encodeURIComponent(body);
}
