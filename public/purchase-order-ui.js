import { $, $$, area, button, cents, esc, field, icon, selectField } from './ui.js';
import { currencies, deliveryModes, incoterms } from './purchase-cost.mjs';

const attrs = (key, value) => key + '="' + esc(value) + '"';
const path = (supplier, order) => 'suppliers/' + supplier + '/' + order;

function lineEditor(line = {}) {
  const values = line.qty ? [line.qty / 1000, line.price / 100] : [line.quantity || 1, line.unitPrice];
  return `<div class="editor-line" data-order-line><div class="editor-line-head">
    <strong>Ligne fournisseur</strong>${button('Retirer','order-remove-line','trash','delete-line','data-order-remove')}</div>
    <div class="form-grid">${field('Désignation', 'lineName', line.name, 'text', 'required maxlength="180"', true)}
    ${field('Référence fournisseur', 'lineReference', line.reference, 'text', 'maxlength="100"')}
    ${field('Quantité', 'lineQuantity', values[0], 'number', 'required min=".001" step=".001"')}
    ${field('Prix unitaire HT', 'linePrice', values[1], 'number', 'required min="0" step=".01"')}
    <div data-order-vat-line>${field('TVA (%)', 'lineVat', (line.rate || 0) / 100, 'number', 'min="0" max="100" step=".01"')}</div>
    ${area('Détail', 'lineDescription', line.description)}</div></div>`;
}

export function purchaseOrderForm(ctx, supplierId, id) {
  const supplier = ctx.state.suppliers.find(item => item.id === supplierId);
  const order = ctx.state.purchaseOrders.find(item => item.id === id && item.supplierId === supplierId);
  if (!supplier) throw new Error('Fournisseur introuvable.');
  const offers = ctx.state.purchaseRefs.filter(item => item.supplierId === supplierId && !item.archived);
  const fields = field('Objet', 'title', order?.title, 'text', 'required maxlength="180"', true) +
    selectField('Devise', 'currency', currencies, order?.currency || supplier.currency) +
    field('Date de livraison', 'due', order?.due, 'date') +
    area('Adresse de livraison', 'delivery', order?.delivery) +
    selectField('Incoterm', 'incoterm', incoterms.map(code => [code, code]), order?.incoterm, '', 'Non renseigné') +
    selectField('Transport', 'shippingMode', deliveryModes, order?.transport, '', 'Non renseigné') +
    field('Fret hors TVA dans la devise du bon', 'freight', (order?.freight ?? 0) / 100, 'number', 'min="0" step=".01"') +
    field('Conditions de paiement', 'paymentTerms', order?.paymentTerms) +
    area('Documents demandés', 'requiredDocuments', order?.requiredDocuments) +
    area('Notes visibles sur le bon', 'notes', order?.notes) +
    `<label class="inline-check wide"><input type="checkbox" name="vat" ${order?.vat ? 'checked' : ''}> Ventiler la TVA</label>`;
  const content = `<div class="form-grid">${fields}</div><section class="form-section">
    ${selectField('Ajouter une référence fournisseur', 'offer', offers.map(ref => [ref.id, ref.name + ' · ' + ref.reference]), '',
      'data-order-offer', 'Choisir une référence')}
    <div data-order-lines>${(order?.lines || [{}]).map(lineEditor).join('')}</div>
    ${button('Ajouter une ligne','order-add-line','plus','','data-order-add')}</section>`;
  const form = ctx.formDialog(order ? 'Modifier le bon de commande' : 'Nouveau bon de commande', content,
    'Enregistrer le brouillon', async form => {
      const values = Object.fromEntries(new FormData(form));
      const lines = $$('[data-order-line]', form).map(row => ({
        name: $('input[name="lineName"]', row).value,
        reference: $('input[name="lineReference"]', row).value,
        description: $('textarea[name="lineDescription"]', row).value,
        price: cents($('input[name="linePrice"]', row).value, 'Prix unitaire'),
        qty: Math.round(Number($('input[name="lineQuantity"]', row).value) * 1000),
        rate: cents($('input[name="lineVat"]', row).value || '0', 'Taux de TVA')
      }));
      const result = await ctx.mutate('purchaseOrders' + (id ? '/' + id : ''), id ? 'PUT' : 'POST',
        { ...values, supplierId, lines, vat: values.vat === 'on', freight: cents(values.freight || '0', 'Fret') }, 'Bon de commande enregistré.');
      ctx.go(path(supplierId, result.id));
    }, true, supplier.name);
  const target = $('[data-order-lines]', form);
  const showVat = () => { target.classList.toggle('order-with-vat', form.elements.vat.checked); };
  form.elements.vat.addEventListener('change', showVat);
  showVat();
  form.addEventListener('click', event => {
    if (event.target.closest('[data-order-add]')) target.insertAdjacentHTML('beforeend', lineEditor());
    if (event.target.closest('[data-order-remove]') && target.children.length > 1)
      event.target.closest('[data-order-line]').remove();
  });
  form.elements.offer.addEventListener('change', event => {
    const offer = offers.find(item => item.id === event.target.value);
    event.target.value = '';
    if (!offer) return;
    if (offer.currency !== form.elements.currency.value) {
      ctx.message('Cette offre est en ' + offer.currency + '. Vérifie la devise du bon de commande.', true);
      return;
    }
    const emptyLine = target.children.length === 1 && !$('input[name="lineName"]', target).value;
    if (emptyLine) target.innerHTML = lineEditor(offer);
    else target.insertAdjacentHTML('beforeend', lineEditor(offer));
  });
}

export function purchaseOrderPage(order, heading, base) {
  const resource = base + 'purchaseOrders/' + order.id;
  const id = attrs('data-id', order.id);
  return `<a class="text-link back-link" href="#suppliers/${esc(order.supplierId)}">${icon('back',17)} Fournisseur</a>` +
    heading(order.title, (order.number || 'Brouillon') + ' · Bon de commande',
      order.number ? '' : button('Modifier','new-purchase-order','edit','',id + ' ' + attrs('data-supplier', order.supplierId)) +
      button('Supprimer','discard-order','trash','danger',id) + button('Émettre le bon','issue-purchase-order','check','primary',id)) +
    `<div class="detail-grid">
      <iframe class="document-preview" title="Aperçu du bon de commande" src="${resource}/view"></iframe>
      <aside class="card side-card"><h2>Actions</h2>
        <a class="btn" href="${resource}/pdf">${icon('download',17)} Télécharger le PDF</a>
        ${order.hasOriginal ? `<a class="btn" href="${resource}/original">${icon('download',17)} Original émis</a>` : ''}
        <a class="btn" href="${resource}/view" target="_blank" rel="noopener">${icon('external',17)} Vue fournisseur</a>
        ${order.number ? `<a class="btn" href="${resource}/html">${icon('download',17)} Télécharger la vue HTML</a>` : ''}
      </aside>
    </div>`;
}
