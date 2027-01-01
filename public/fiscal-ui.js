import { $, esc, field, selectField, button, link, date, empty, tagged } from './ui.js';
import { countryChoices, countryName } from './country.mjs';
import { markets, regimes, taxFields, decimalInput, estimationNotice, regionalAboveThreshold } from './purchase-cost.mjs';

const importTaxes = taxFields.filter(([key]) => key !== 'vat');
const rateInput = (label,name,value) => field(label,name,value,'text','inputmode="decimal"');
const country = code => code ? countryName(code) : 'Toutes';
const marketName = Object.fromEntries(markets);

export function fiscalPage(state, heading) {
  const { fiscal, taxRates } = state;
  const rows = [...taxRates].sort((a,b) => Number(a.archived)-Number(b.archived) || a.code.localeCompare(b.code) || b.from.localeCompare(a.from));
  return '<a class="text-link back-link" href="#settings">← Paramètres</a>' +
    heading('Fiscalité des produits',estimationNotice,button('Ajouter un barème','tax-rule','plus','primary')) +
    `<section class="card settings-card"><form id="product-fiscal" class="form-grid">
      ${selectField('Régime de TVA des simulations','regime',regimes,fiscal.regime,'required','Choisir le régime')}
      ${rateInput('Seuil d’alerte du taux de marge (%)','threshold',fiscal.threshold)}
      ${markets.map(([key,label]) => field('TVA ' + label + ' (%)','vat-' + key,fiscal.vats[key].map(rate => rate.replace('.',',')).join(' ; '),'text','required')).join('')}
      <p class="muted form-note wide">Sépare les taux par des points-virgules. Le premier taux sert de taux par défaut. Les autres sont proposés dans la fiche.</p>
      <div class="settings-footer wide"><p class="form-error" data-fiscal-error role="alert"></p>
        <button class="btn primary" type="submit">Enregistrer les paramètres fiscaux</button></div>
    </form></section>
    <section class="card"><div class="card-head"><div><h2>Barèmes par code douanier</h2>
      <p>Un champ vide indique un taux à renseigner. Saisis 0 seulement lorsqu’il s’applique.</p></div></div>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Code / territoire</th><th>Origine</th><th>Début</th>
      ${importTaxes.map(([,label]) => '<th>' + label + '</th>').join('')}<th>Source</th><th>Actions</th></tr></thead><tbody>
      ${rows.map(row => {
        const attrs = 'data-id="' + esc(row.id) + '"';
        return `<tr><td><strong>${esc(row.code)}</strong><small>${marketName[row.market]}</small>
          ${row.archived ? tagged('draft','Archivé') : ''}</td><td>${esc(country(row.origin))}</td><td>${date(row.from)}</td>
          ${importTaxes.map(([key]) => '<td>' + (row.rates[key] !== '' ? esc(row.rates[key]).replace('.',',') + ' %' : '—') + '</td>').join('')}
          <td class="tariff-source">${esc(row.source)}</td><td><div class="row-actions">
          ${button('Modifier','tax-rule','edit','',attrs)}
          ${button(row.archived ? 'Réactiver' : 'Archiver','archive','archive','',attrs + ' data-kind="taxRates"')}</div></td></tr>`;
      }).join('')}</tbody></table></div>` : empty('Aucun barème saisi','Ajoute les taux validés pour tes codes douaniers.')}
    </section>`;
}

export function bindFiscalPage(ctx) {
  const form = $('#product-fiscal');
  if (!form) return;
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const submit = $('button[type="submit"]',form);
    const error = $('[data-fiscal-error]',form);
    const data = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    error.textContent = '';
    try {
      const vats = Object.fromEntries(markets.map(([key]) => [key,data['vat-' + key].split(';').map(value => value.trim()).filter(Boolean)]));
      await ctx.mutate('fiscal','PUT',{regime:data.regime,threshold:data.threshold,vats},'Paramètres fiscaux enregistrés.');
    } catch (issue) { error.textContent = issue.message; }
    finally { submit.disabled = false; }
  });
}

export function rateForm(ctx,id) {
  const record = ctx.state.taxRates.find(item => item.id === id) || {};
  const html = `<div class="form-grid">
    ${field('Code douanier (6, 8 ou 10 chiffres)','code',record.code,'text','required inputmode="numeric"')}
    ${selectField('Territoire','market',markets,record.market || 'GP')}
    ${selectField('Origine','origin',countryChoices,record.origin,'','Toutes les origines')}
    ${field('Date de début','from',record.from || ctx.state.today,'date','required')}
    ${importTaxes.map(([key,label]) => rateInput(label + ' (%)',key,record.rates?.[key])).join('')}
    ${field('Source (référence ou URL)','source',record.source,'text','required',true)}
    <p class="muted form-note wide" data-rate-note></p></div>`;
  const form = ctx.formDialog(id ? 'Modifier le barème' : 'Nouveau barème',html,'Enregistrer',form => {
    const data = Object.fromEntries(new FormData(form));
    data.rates = Object.fromEntries(importTaxes.map(([key]) => [key,data[key]]));
    return ctx.mutate('taxRates' + (id ? '/' + id : ''),id ? 'PUT' : 'POST',data,'Barème enregistré.');
  });
  const input = form.elements.regional;
  const note = $('[data-rate-note]',form);
  function warn() {
    try {
      note.textContent = regionalAboveThreshold(decimalInput(input.value,'Octroi de mer régional'))
        ? 'Au-dessus de 2,5 %. Vérifie si un supplément régional s’applique.' : '';
    } catch { note.textContent = ''; }
  }
  input.addEventListener('input',warn);
  warn();
}
