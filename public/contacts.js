import { $, $$, esc, field, area, selectField, icon, clientTypes } from './ui.js';
import { countries, countryName, countryChoices, hasRegistry } from './country.mjs';
import { currencies } from './purchase-cost.mjs';

const raw = form => Object.fromEntries(new FormData(form));
const section = (name, body) => `<section class="form-section"><h3>${name}</h3><div class="form-grid">${body}</div></section>`;
const required = 'required';
const compactId = value => String(value || '').replace(/\s/g, '');
const numAttrs = 'inputmode="numeric" autocomplete="off"';
const help = 'Les coordonnées téléphoniques et les e-mails se renseignent à la main.';

function lookupBox() {
  return `<section class="company-lookup" data-company-lookup hidden>
    <h3>Rechercher une entreprise</h3>
    <label class="inline-search global-input">${icon('search',17)}
    <input type="search" data-company-query placeholder="Nom, SIREN ou SIRET" aria-label="Nom de l’entreprise, SIREN ou SIRET" autocomplete="off" maxlength="150"></label>
    <label class="inline-check"><input type="checkbox" data-company-gp> Guadeloupe uniquement</label>
    <div class="lookup-message muted" data-company-status aria-live="polite"></div><div data-company-results></div>
  </section>`;
}

function statusOf(result) {
  const values = [];
  if (result.companyStatus === 'C') values.push('Entreprise cessée');
  if (result.establishmentStatus === 'F') values.push('Établissement fermé');
  if (values.length) return { text: values.join(' · '), className:'late' };
  if (result.establishmentStatus === 'A') return { text: 'Établissement actif', className:'active' };
  if (result.companyStatus === 'A') return { text: 'Entreprise active', className:'active' };
  return { text:'Statut indisponible', className:'draft' };
}

export function companyAutofill(result, context) {
  if (context === 'supplier') {
    return { name:result.name, siret:result.siret, country:result.country,
      address:[result.street, [result.zip,result.city].filter(Boolean).join(' ')].filter(Boolean).join('\n') };
  }
  return { legalName:result.name, tradeName:result.tradeName, siren:result.siren, siret:result.siret,
    ape:result.ape, street:result.street, zip:result.zip, city:result.city,
    country:result.country === 'FR' ? 'France' : countryName(result.country) };
}

function applyCompany(form, values) {
  for (const [field, value] of Object.entries(values)) {
    if (form.elements[field]) form.elements[field].value = value ?? '';
  }
}

function bindLookup(ctx, form, scope, pick) {
  const panel = $('[data-company-lookup]', form);
  const input = $('[data-company-query]', panel);
  const zone = $('[data-company-gp]', panel);
  const status = $('[data-company-status]', panel);
  const list = $('[data-company-results]', panel);
  const dialog = form.closest('dialog');
  let timer;
  let controller;
  let results = [];
  let requestId = 0;
  function cancel() {
    clearTimeout(timer);
    controller?.abort();
    requestId++;
  }
  function reset(visible, inGuadeloupe = false) {
    cancel();
    panel.hidden = !visible;
    input.disabled = !visible;
    input.value = '';
    zone.checked = inGuadeloupe;
    status.textContent = '';
    list.innerHTML = '';
    results = [];
  }
  function schedule() {
    cancel();
    const context = scope();
    const term = input.value.trim();
    const characters = /^\d[\d\s]*$/.test(term) ? compactId(term) : term;
    list.innerHTML = '';
    results = [];
    if (!context || characters.length < 3) {
      status.textContent = term ? 'Saisis au moins 3 caractères.' : '';
      return;
    }
    const current = requestId;
    status.textContent = 'Recherche en cours…';
    timer = setTimeout(async () => {
      controller = new AbortController();
      const query = new URLSearchParams({ ...context, q:term, guadeloupe:zone.checked ? '1' : '0' });
      try {
        const response = await ctx.companySearch(query, controller.signal);
        if (current !== requestId || !scope() || !dialog.open || !form.isConnected) return;
        results = response.results;
        status.textContent = results.length
          ? response.partial ? 'D’autres établissements peuvent exister. Recherche leur SIRET s’ils sont absents.' :
            'Sélectionne l’établissement à utiliser.'
          : 'Aucun établissement trouvé. Certaines données peuvent être masquées. La saisie manuelle reste disponible.';
        list.innerHTML = results.map((item, index) => {
          const state = statusOf(item);
          return `<button class="lookup-result" type="button" data-company-choice="${index}">
            <span><strong>${esc(item.name || 'Nom indisponible')}</strong><small>${esc([
              item.city || 'Ville indisponible', item.siret ? 'SIRET ' + item.siret : 'SIRET indisponible',
              item.headquarters ? 'Siège' : '', item.masked ? 'Données partielles' : ''
            ].filter(Boolean).join(' · '))}</small></span><span class="status ${state.className}">${state.text}</span></button>`;
        }).join('');
      } catch (error) {
        if (current === requestId && error.name !== 'AbortError' && dialog.open) status.textContent =
          error.status ? error.message : 'La recherche est indisponible. Tu peux continuer à la main.';
      }
    }, 400);
  }
  function closed() {
    if (dialog.open && form.isConnected) return;
    cancel();
    dialog.removeEventListener('close', closed);
  }
  dialog.addEventListener('close', closed);
  input.addEventListener('input', schedule);
  input.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
  zone.addEventListener('change', schedule);
  list.addEventListener('click', event => {
    const target = event.target.closest('[data-company-choice]');
    const selected = target && results[target.dataset.companyChoice];
    if (!selected || !scope()) return;
    const refusal = pick(selected);
    list.innerHTML = '';
    results = [];
    input.value = selected.siret || selected.siren || '';
    const notices = [refusal || 'Établissement sélectionné. Les champs restent modifiables.'];
    const state = statusOf(selected);
    if (state.className === 'late') notices.push(state.text + '.');
    if (selected.masked) notices.push('Certaines données sont masquées ou indisponibles.');
    if (!refusal) notices.push(help);
    status.textContent = notices.join(' ');
  });
  return { reset };
}

function validateIds(data) {
  for (const [key, count] of [['siren',9],['siret',14]]) {
    const value = compactId(data[key]);
    if (value && !new RegExp('^\\d{' + count + '}$').test(value)) {
      throw new Error('Le ' + key.toUpperCase() + ' doit contenir ' + count + ' chiffres.');
    }
  }
  if (data.siren && data.siret && !compactId(data.siret).startsWith(compactId(data.siren))) {
    throw new Error('Le SIRET doit correspondre au SIREN.');
  }
}

export function clientForm(ctx, id) {
  const record = ctx.state.clients.find(client => client.id === id) || {};
  const types = Object.entries(clientTypes).filter(([type]) => type !== 'public' || record.type === 'public');
  const individual = field('Prénom', 'firstName', record.firstName) +
    field('Nom', 'lastName', record.lastName ?? (record.type === 'person' ? record.name : ''), 'text', required);
  const company = field('Raison sociale', 'legalName', record.legalName ?? record.name, 'text', required, true) +
    field('Nom commercial', 'tradeName', record.tradeName) + field('Nom du contact', 'contact', record.contact) +
    field('SIREN', 'siren', record.siren, 'text', numAttrs) +
    field('SIRET', 'siret', record.siret, 'text', numAttrs) + field('Code APE', 'ape', record.ape) +
    field('Identifiant TVA', 'vatId', record.vatId);
  const contact = field('Téléphone', 'phone', record.phone, 'tel') + field('E-mail', 'email', record.email, 'email') +
    field('Adresse de facturation', 'street', record.street, 'text', '', true) +
    field('Code postal', 'zip', record.zip) + field('Ville', 'city', record.city) + field('Pays ou territoire', 'country', record.country || 'Guadeloupe') +
    field('Adresse de livraison distincte', 'delivery', record.delivery, 'text', '', true) + area('Notes internes', 'notes', record.notes);
  const body = section('Type de client', selectField('Type de client', 'type', types, record.type, required, 'Choisir le type', true)) +
    lookupBox() + `<fieldset class="identity-fields" data-identity="person" hidden disabled>${section('Identité', individual)}</fieldset>
    <fieldset class="identity-fields" data-identity="company" hidden disabled>${section('Entreprise', company)}</fieldset>` +
    section('Coordonnées', contact) + `<div class="duplicate-alert" data-duplicate hidden>
    <p data-duplicate-message role="status"></p><label class="inline-check"><input type="checkbox" name="allowDuplicate">
    Enregistrer malgré le doublon</label></div>`;
  const form = ctx.formDialog(id ? 'Modifier le client' : 'Nouveau client', body, 'Enregistrer', async form => {
    const data = raw(form);
    validateIds(data);
    try {
      await ctx.mutate('clients' + (id ? '/' + id : ''), id ? 'PUT' : 'POST',
        { ...data, allowDuplicate:data.allowDuplicate === 'on' }, 'Fiche client enregistrée.');
    } catch (error) {
      if (error.status === 409) announce(error.message);
      throw error;
    }
  }, true);
  const type = form.elements.type;
  const duplicate = $('[data-duplicate]', form);
  const duplicateMessage = $('[data-duplicate-message]', form);
  function announce(message) {
    duplicate.hidden = !message;
    duplicateMessage.textContent = message;
  }
  function duplicates() {
    const email = form.elements.email.value.trim().toLowerCase();
    const siret = professional() ? compactId(form.elements.siret.value) : '';
    const matches = ctx.state.clients.filter(client => client.id !== id && (
      (siret && client.siret === siret) || (email && email === client.email?.toLowerCase())
    ));
    const message = matches.length ? 'SIRET ou e-mail déjà utilisé par ' +
      matches.slice(0, 3).map(client => client.name).join(', ') + (matches.length > 3 ? ' et d’autres clients.' : '.') : '';
    if (message !== duplicateMessage.textContent) form.elements.allowDuplicate.checked = false;
    announce(message);
  }
  const professional = () => ['business','public'].includes(type.value);
  const lookup = bindLookup(ctx, form, () => professional() ? { context:'client', type:type.value } : null,
    result => { applyCompany(form, companyAutofill(result, 'client')); duplicates(); });
  function sync() {
    for (const group of $$('[data-identity]', form)) {
      const shown = group.dataset.identity === 'person' ? type.value === 'person' : professional();
      group.hidden = !shown;
      group.disabled = !shown;
    }
    lookup.reset(professional());
    duplicates();
  }
  type.addEventListener('change', sync);
  form.elements.siret.addEventListener('input', duplicates);
  form.elements.email.addEventListener('input', duplicates);
  sync();
  return form;
}

export function supplierForm(ctx, id) {
  const record = ctx.state.suppliers.find(item => item.id === id) || {};
  const body = section('Identification', selectField('Pays ou territoire', 'country', countryChoices, record.country,
    required, 'Choisir un pays ou territoire', true)) + lookupBox() +
    section('Fournisseur', field('Nom du fournisseur', 'name', record.name, 'text', required, true) +
      field('SIRET', 'siret', record.siret, 'text', numAttrs) +
      selectField('Devise habituelle', 'currency', currencies, record.currency || 'EUR') +
      field('Site web', 'website', record.website, 'url') +
      field('Boutique Alibaba', 'alibaba', record.alibaba, 'url')) +
    section('Contact', field('Nom du contact', 'contact', record.contact) +
      field('Téléphone', 'phone', record.phone, 'tel') + field('E-mail', 'email', record.email, 'email') +
      field('WhatsApp', 'whatsapp', record.whatsapp, 'tel') + field('WeChat', 'wechat', record.wechat) +
      area('Adresse', 'address', record.address) + area('Notes', 'notes', record.notes));
  const form = ctx.formDialog(id ? 'Modifier le fournisseur' : 'Nouveau fournisseur', body,
    'Enregistrer', async form => {
      const data = raw(form);
      validateIds(data);
      const result = await ctx.mutate('suppliers' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', data, 'Fournisseur enregistré.');
      if (!id) ctx.go('suppliers/' + result.id);
    }, true);
  const country = form.elements.country;
  const siret = form.elements.siret;
  const lookup = bindLookup(ctx, form, () => hasRegistry(country.value) ?
    { context:'supplier', country:country.value } : null, result => {
    if (!hasRegistry(result.country)) {
      return 'Ce résultat est situé hors de France hexagonale et de Guadeloupe. Renseigne la fiche manuellement.';
    }
    applyCompany(form, companyAutofill(result, 'supplier'));
    syncFields();
    return '';
  });
  function syncFields() {
    siret.disabled = !hasRegistry(country.value);
    siret.closest('label').hidden = siret.disabled;
    const prefix = countries.find(([code]) => code === country.value)?.[2] || '';
    form.elements.phone.placeholder = prefix;
    form.elements.whatsapp.placeholder = prefix;
  }
  country.addEventListener('change', () => {
    if (country.value !== record.country) siret.value = '';
    syncFields();
    lookup.reset(!siret.disabled, country.value === 'GP');
  });
  syncFields();
  lookup.reset(!siret.disabled, country.value === 'GP');
  return form;
}
