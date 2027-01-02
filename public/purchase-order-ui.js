import { $, $$, area, button, cents, date, esc, field, icon, link, money, selectField, tagged } from './ui.js';
import { currencies, deliveryModes, incoterms } from './purchase-cost.mjs';
import { hasVariants, pieces, splitLabels, stockStarted, sumQty, tracksStock } from './stock.mjs';
import { activeReceipts, orderExpense, orderProduct, orderStatus, receivedQty, remainingLine, suggestedExpense } from './purchase-receipt.mjs';
import { bindSizeSetup, piecesLabel, readSplit, sizeSetup, splitEditor } from './stock-ui.js';

const attrs = (key, value) => key + '="' + esc(value) + '"';
const path = (supplier, order) => 'suppliers/' + supplier + '/' + order;

function lineEditor(state, supplierId, line = {}) {
  const product = orderProduct(line, { supplierId }, state);
  const values = line.qty ? [line.qty / 1000, line.price / 100] : [line.quantity || 1, line.unitPrice];
  return `<div class="editor-line" data-order-line data-product="${esc(product?.id || '')}"><div class="editor-line-head">
    <strong>Ligne fournisseur</strong>${button('Retirer','order-remove-line','trash','delete-line','data-order-remove')}</div>
    <div class="form-grid">${field('Désignation', 'lineName', line.name, 'text', 'required maxlength="180"', true)}
    ${field('Référence fournisseur', 'lineReference', line.reference, 'text', 'maxlength="100"')}
    ${field('Quantité', 'lineQuantity', values[0], 'number', 'required min=".001" step=".001"')}
    ${field('Prix unitaire HT', 'linePrice', values[1], 'number', 'required min="0" step=".01"')}
    <div data-order-vat-line>${field('TVA (%)', 'lineVat', (line.rate || 0) / 100, 'number', 'min="0" max="100" step=".01"')}</div>
    ${area('Détail', 'lineDescription', line.description)}</div>${splitEditor(state, product, line.split) || sizeSetup(product)}</div>`;
}

// Dès qu'une taille est remplie, la quantité commandée est leur total.
function refreshSizes(form) {
  $$('[data-order-line]', form).filter(row => $('[data-split]', row)).forEach(row => {
    const total = sumQty(readSplit(row));
    const qty = $('input[name="lineQuantity"]', row);
    if (total) qty.value = total / 1000;
    qty.readOnly = total > 0;
    $('[data-split-total]', row).textContent = total ? pieces(total) + ' au total' : 'facultatif, tu peux les préciser à la réception';
  });
}

export function purchaseOrderForm(ctx, supplierId, id) {
  const supplier = ctx.state.suppliers.find(item => item.id === supplierId);
  const order = ctx.state.purchaseOrders.find(item => item.id === id && item.supplierId === supplierId);
  if (!supplier) throw new Error('Fournisseur introuvable.');
  const offers = ctx.state.purchaseRefs.filter(item => item.supplierId === supplierId && !item.archived);
  const offered = new Set(offers.map(ref => ref.productId));
  const choices = [...offers.map(ref => [ref.id, ref.name + ' · ' + ref.reference]),
    ...ctx.state.catalog.filter(item => item.type === 'goods' && !item.archived && !offered.has(item.id)).map(item => ['product:' + item.id, item.name])];
  const editor = line => lineEditor(ctx.state, supplierId, line);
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
    ${selectField('Ajouter un produit', 'offer', choices, '', 'data-order-offer', 'Choisir un produit')}<p class="muted form-note" data-order-note aria-live="polite"></p>
    <div data-order-lines>${(order?.lines || [{}]).map(editor).join('')}</div>
    ${button('Ajouter une ligne','order-add-line','plus','','data-order-add')}</section>`;
  const form = ctx.formDialog(order ? 'Modifier le bon de commande' : 'Nouveau bon de commande', content,
    'Enregistrer le brouillon', async form => {
      const values = Object.fromEntries(new FormData(form));
      const lines = $$('[data-order-line]', form).map(row => ({
        productId: row.dataset.product, split: readSplit(row), name: $('input[name="lineName"]', row).value,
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
  refreshSizes(form);
  form.addEventListener('input', () => refreshSizes(form));
  bindSizeSetup(form, ctx, () => refreshSizes(form));
  form.addEventListener('click', event => {
    if (event.target.closest('[data-order-add]')) target.insertAdjacentHTML('beforeend', editor());
    if (event.target.closest('[data-order-remove]') && target.children.length > 1)
      event.target.closest('[data-order-line]').remove();
  });
  const note = $('[data-order-note]', form);
  form.elements.offer.addEventListener('change', event => {
    note.textContent = '';
    const product = ctx.state.catalog.find(item => 'product:' + item.id === event.target.value);
    const offer = product ? { productId: product.id, name: product.name } : offers.find(item => item.id === event.target.value);
    event.target.value = '';
    if (!offer) return;
    if (!product && offer.currency !== form.elements.currency.value) {
      note.textContent = 'Cette offre est en ' + offer.currency + '. Choisis d’abord cette devise pour le bon de commande.';
      return;
    }
    const emptyLine = target.children.length === 1 && !$('input[name="lineName"]', target).value;
    if (emptyLine) target.innerHTML = editor(offer);
    else target.insertAdjacentHTML('beforeend', editor(offer));
    refreshSizes(form);
    if (Number(offer.orderShipping) > 0 && !Number(form.elements.freight.value)) {
      form.elements.freight.value = offer.orderShipping;
      note.textContent = 'La livraison de cette offre est reprise dans le fret.';
    }
  });
}

const inCurrency = (value, currency) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(value / 100);

function expenseFields(order, refs) {
  const { rate, fee, ht, tax } = suggestedExpense(order, refs);
  const foreign = order.currency !== 'EUR';
  const hint = ht === null ? 'La commande est de ' + inCurrency(order.totals.gross, order.currency) + '. Écris le montant en euros débité sur ton compte.' :
    (foreign ? 'Calculé avec le taux de ton offre, ' + String(rate).replace('.', ',') + '. ' : '') +
    (fee ? 'Frais de paiement compris : ' + money(fee) + '. ' : '') + 'Corrige avec le montant vraiment débité.';
  return `<section class="form-section" data-expense-section><label class="inline-check"><input type="checkbox" name="expense" checked> Créer la dépense</label>
    <div data-expense-fields><div class="form-grid">
      ${field(order.vat ? 'Montant HT (€)' : 'Montant payé au fournisseur (€)', 'ht', ht === null ? '' : ht / 100, 'number', 'required min=".01" step=".01"')}
      ${order.vat ? field('TVA (€)', 'tax', tax / 100, 'number', 'min="0" step=".01"') : ''}
      ${field('Payée le (vide si pas encore payée)', 'paid', '', 'date', 'data-paid')}</div>
      <p class="muted form-note">${esc(hint)} Les taxes et frais payés au transporteur se notent à part, dans Dépenses.</p></div></section>`;
}

const readExpense = form => !form.elements.expense?.checked ? null : { ht: cents(form.elements.ht.value, 'Montant payé'),
  tax: cents(form.elements.tax?.value || '0', 'TVA'), paid: form.elements.paid.value };

function bindExpense(form, today) {
  const toggle = form.elements.expense;
  if (!toggle) return;
  form.elements.paid.max = today;
  const refresh = () => {
    $('[data-expense-fields]', form).hidden = !toggle.checked;
    $$('[data-expense-fields] input', form).forEach(input => { input.disabled = !toggle.checked; });
  };
  toggle.addEventListener('change', refresh);
  refresh();
}

function receiveLine(state, order, line) {
  const product = orderProduct(line, order, state);
  const left = remainingLine(order, line);
  const received = receivedQty(order, line);
  const sized = hasVariants(product) || left.split.length > 0;
  const caption = 'Commandé : ' + pieces(line.qty) + (received ? ' · déjà reçu : ' + pieces(received) : '');
  const note = !product ? 'Pas relié à une fiche produit : le stock ne change pas.' :
    !tracksStock(product) ? 'Vendu sur commande : le stock ne change pas.' :
      !stockStarted(state.stock, product) ? 'Stock jamais compté : pense à ajouter aussi les pièces que tu avais déjà.' : '';
  return `<div class="editor-line" data-receive-line="${esc(line.key)}" data-left="${left.qty}" ${sized ? 'data-sized' : ''}>
    <div class="receive-head"><strong>${esc(line.name)}</strong><span class="muted">${esc(caption)}</span></div>
    ${sized ? splitEditor(state, product || { type: 'goods' }, left.split, 'Tailles reçues') :
      field('Quantité reçue', 'received', left.qty / 1000, 'number', 'min="0" max="99999" step=".001"')}
    ${note ? '<p class="muted form-note">' + esc(note) + '</p>' : ''}</div>`;
}

export function receiveForm(ctx, id) {
  const { state } = ctx;
  const order = state.purchaseOrders.find(item => item.id === id);
  const requestId = crypto.randomUUID();
  const form = ctx.formDialog('Commande reçue', `<p>Vérifie les quantités qui sont vraiment dans le colis. S’il en manque, tu pourras enregistrer le reste plus tard.</p>
    ${order.lines.map(line => receiveLine(state, order, line)).join('')}
    <div class="form-grid receive-date">${field('Reçue le', 'day', state.today, 'date', 'required max="' + state.today + '"')}
      ${field('Note (facultatif)', 'note', '', 'text', 'maxlength="200"')}</div>
    ${orderExpense(order, state.expenses) ? '' : expenseFields(order, state.purchaseRefs)}`, 'Enregistrer la réception', form => {
    const items = $$('[data-receive-line]', form).map(row => {
      const split = readSplit(row);
      return { key: row.dataset.receiveLine, split, qty: 'sized' in row.dataset ? sumQty(split) : Math.round(Number($('input[name="received"]', row).value || 0) * 1000) };
    }).filter(item => item.qty > 0);
    if (!items.length) throw new Error('Renseigne au moins une quantité reçue.');
    const expense = readExpense(form);
    return ctx.mutate('purchaseOrders/' + id + '/receive', 'POST', { requestId, day: form.elements.day.value, note: form.elements.note.value, items, expense },
      expense ? 'Réception et dépense enregistrées.' : 'Réception enregistrée.');
  }, true, order.number + ' · ' + order.buyer.name);
  const refresh = () => $$('[data-sized]', form).forEach(row => {
    const total = sumQty(readSplit(row));
    $('[data-split-total]', row).textContent = pieces(total) + ' sur ' + pieces(Number(row.dataset.left));
  });
  form.addEventListener('input', refresh);
  refresh();
  bindExpense(form, state.today);
}

export function orderExpenseForm(ctx, id) {
  const { state } = ctx;
  const order = state.purchaseOrders.find(item => item.id === id);
  const requestId = crypto.randomUUID();
  const form = ctx.formDialog('Dépense de la commande', expenseFields(order, state.purchaseRefs), 'Créer la dépense',
    form => ctx.mutate('purchaseOrders/' + id + '/receive', 'POST', { requestId, day: state.today, items: [], expense: readExpense(form) }, 'Dépense enregistrée.'),
    false, order.number + ' · ' + order.buyer.name);
  form.elements.expense.closest('label').hidden = true;
  bindExpense(form, state.today);
}

function trackingCard(state, order) {
  if (!order.number) return '';
  const status = orderStatus(order);
  const expense = orderExpense(order, state.expenses);
  const id = attrs('data-id', order.id);
  const receipts = activeReceipts(order);
  return `<section class="card side-card"><h2>Suivi</h2><p>${tagged(status.id, status.label)}</p>
    ${receipts.length ? `<ul class="stock-history">${receipts.map(receipt => `<li><span>${date(receipt.day)} · ${esc(piecesLabel(sumQty(receipt.items)))}
      <small>${esc([...receipt.items.map(item => { const line = order.lines.find(entry => entry.key === item.key);
        return line.name + (item.split ? ' (' + splitLabels(item.split).join(' ; ') + ')' : ' × ' + pieces(item.qty)); }), receipt.note].filter(Boolean).join(' · '))}</small></span>
      <button type="button" class="text-link naked-btn" data-action="cancel-receipt" ${id} ${attrs('data-receipt', receipt.id)}>Annuler</button></li>`).join('')}</ul>` : ''}
    ${expense ? `<p><strong>Dépense</strong> · ${money(expense.ht + expense.tax)}<br><span class="muted">${expense.paid ? 'Payée le ' + date(expense.paid) : 'À régler'}</span></p>${link('Voir les dépenses', 'expenses')}` :
      button('Ajouter la dépense', 'order-expense', 'expenses', '', id)}</section>`;
}

export function purchaseOrderPage(state, order, heading, base) {
  const resource = base + 'purchaseOrders/' + order.id;
  const id = attrs('data-id', order.id);
  return `<a class="text-link back-link" href="#suppliers/${esc(order.supplierId)}">${icon('back',17)} Fournisseur</a>` +
    heading(order.title, (order.number || 'Brouillon') + ' · Bon de commande',
      order.number ? orderStatus(order).id === 'paid' ? '' : button('Reçue','receive-order','check','primary',id) : button('Modifier','new-purchase-order','edit','',id + ' ' + attrs('data-supplier', order.supplierId)) +
      button('Supprimer','discard-order','trash','danger',id) + button('Émettre le bon','issue-purchase-order','check','primary',id)) +
    `<div class="detail-grid">
      <iframe class="document-preview" title="Aperçu du bon de commande" src="${resource}/view"></iframe>
      <aside class="detail-aside">${trackingCard(state, order)}<section class="card side-card"><h2>Actions</h2>
        <a class="btn" href="${resource}/pdf">${icon('download',17)} Télécharger le PDF</a>
        ${order.hasOriginal ? `<a class="btn" href="${resource}/original">${icon('download',17)} Original émis</a>` : ''}
        <a class="btn" href="${resource}/view" target="_blank" rel="noopener">${icon('external',17)} Vue fournisseur</a>
        ${order.number ? `<a class="btn" href="${resource}/html">${icon('download',17)} Télécharger la vue HTML</a>` : ''}
      </section></aside>
    </div>`;
}
