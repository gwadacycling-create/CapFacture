import { esc, field, selectField, area, button, link, icon, money, tagged, empty, date, cents } from './ui.js';
import { countryChoices, countryName } from './country.mjs';
import { jpegImage } from './images.js';
import { markets, channels, readCalculation } from './purchase-cost.mjs';
import { scenarioForm, comparison, euros, pct } from './product-scenario.js';

const section = (title,controls) => `<section class="form-section"><h3>${title}</h3><div class="form-grid">${controls}</div></section>`;
const jpegUrl = (state,id) => '/api/' + state.mode + '/catalog/' + encodeURIComponent(id) + '/photo';
export const refsFor = (state, product) => state.purchaseRefs.filter(ref => ref.productId === product.id)
  .map(ref => ({ ...ref, supplier:state.suppliers.find(supplier => supplier.id === ref.supplierId) }))
  .filter(ref => !!ref.supplier);

const referenceLabel = ref => ref.supplier.name + ' · ' + ref.reference;
const activeRef = ref => !ref.archived && !ref.supplier.archived;

export function productForm(ctx,id) {
  const {state} = ctx;
  const data = state.catalog.find(item => item.id === id) || {};
  const refs = refsFor(state,data).filter(ref => activeRef(ref) || ref.id === data.defaultPurchaseId);
  const identity = section('Identification',field('Nom','name',data.name,'text','required',true) +
    field('Référence interne','internalRef',data.internalRef,'text','required maxlength="75"') +
    field('Catégorie','category',data.category) + field('Code-barres','barcode',data.barcode) +
    selectField('Type','type',[['goods','Marchandise'],['services','Prestation']],data.type || 'goods') +
    area('Description','description',data.description) +
    `<div class="field wide"><span>Photo du produit</span><div class="logo-input">
    ${data.hasPhoto ? `<img src="${jpegUrl(state,id)}" alt="Photo actuelle">` : ''}
    <input type="file" name="photoFile" accept="image/png,image/jpeg,image/webp" aria-label="Importer une photo">
    ${data.hasPhoto ? '<label class="inline-check"><input type="checkbox" name="removePhoto"> Retirer la photo</label>' : ''}
    </div></div>`);
  const trade = section('Origine et fournisseur',
    field('Code douanier SH / NC','customsCode',data.customsCode,'text','inputmode="numeric"') +
    selectField('Pays d’origine','origin',countryChoices,data.origin,'','Choisir le pays d’origine') +
    selectField('Pays d’expédition','dispatch',countryChoices,data.dispatch,'','Choisir le pays d’expédition') +
    selectField('Fournisseur et référence par défaut','defaultPurchaseId',
      refs.map(ref => [ref.id,referenceLabel(ref) + (activeRef(ref) ? '' : ' · Archivée')]),data.defaultPurchaseId,'','Aucune référence'));
  const billing = section('Valeurs proposées dans les devis et factures',
    field('Unité','unit',data.unit || 'u','text','required') +
    field('Prix HT (€)','price',(data.price || 0)/100,'number','required min="0" step=".01"') +
    field('Coût HT (€)','cost',(data.cost || 0)/100,'number','required min="0" step=".01"') +
    field('TVA (%)','rate',(data.rate ?? state.settings.rate)/100,'number','required min="0" max="100" step=".01"'));
  return ctx.formDialog(id ? 'Modifier la fiche produit' : 'Nouveau produit',identity + trade + billing,
    'Enregistrer la fiche',async form => {
      const values = Object.fromEntries(new FormData(form));
      const file = form.elements.photoFile.files[0];
      const photo = file ? await jpegImage(file,'une photo',580) : values.removePhoto ? '' : undefined;
      const { photoFile, removePhoto, price, cost, rate, ...other } = values;
      const result = await ctx.mutate('catalog' + (id ? '/' + id : ''),id ? 'PUT' : 'POST',{
        ...other, photo, price:cents(price,'Prix'), cost:cents(cost,'Coût'), rate:cents(rate,'TVA')
      },'Fiche produit enregistrée.');
      if (!id) ctx.go('catalog/' + result.id);
    },true);
}

export function productRows(state,items,{ market,channel,sort }) {
  if (!items.length) return empty('Aucun produit à afficher','Crée une fiche ou ajuste les filtres.');
  const saved = new Map(state.calculations.map(item => [item.productId,item]));
  const rows = items.map(product => ({ product, estimate:readCalculation(saved.get(product.id)?.results[market]) }));
  if (sort === 'margin' || sort === 'rate') {
    const field = sort === 'margin' ? 'margin' : 'marginRate';
    rows.sort((a,b) => {
      const left = a.estimate?.sales?.[channel]?.atPrice?.[field];
      const right = b.estimate?.sales?.[channel]?.atPrice?.[field];
      return left && right ? right.compare(left) : Number(!!right) - Number(!!left);
    });
  }
  return `<div class="table-wrap"><table><thead><tr><th>Produit</th><th>Coût unitaire</th><th>Prix de vente</th>
    <th>Marge unitaire</th><th>Taux de marge</th><th>État</th></tr></thead><tbody>
    ${rows.map(({product,estimate}) => {
      const sale = estimate?.sales?.[channel];
      const price = sale?.atPrice?.[sale.basis];
      const stockCost = sale?.cost ?? estimate?.costs?.unit;
      const details = [product.internalRef || product.sku,product.category].filter(Boolean).join(' · ');
      const cost = stockCost ? euros(stockCost) : estimate ? 'Incomplet' : product.cost ? money(product.cost) + ' · fiche' : '—';
      return `<tr><td><a href="#catalog/${esc(product.id)}" class="cell-title row-title">
        ${product.hasPhoto ? `<img class="product-thumb" src="${jpegUrl(state,product.id)}" alt="">` : ''}
        <span><strong>${esc(product.name)}</strong>${details ? '<small>' + esc(details) + '</small>' : ''}</span></a></td>
        <td>${cost}</td><td>${price ? euros(price) + ' ' + sale.basis.toUpperCase() : product.price ? money(product.price) + ' HT · fiche' : '—'}</td>
        <td>${euros(sale?.atPrice?.margin)}</td><td>${pct(sale?.atPrice?.marginRate)}</td>
        <td>${product.archived ? tagged('draft','Archivé') : sale?.available ? tagged(sale.tone,sale.badge) :
          tagged(estimate ? 'partial' : 'draft',estimate ? 'Calcul incomplet' : 'À simuler')}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

export function productPage(state,product,heading) {
  const refs = refsFor(state,product);
  const saved = state.calculations.find(item => item.productId === product.id);
  const history = state.calculationHistory.filter(item => item.productId === product.id);
  const opts = 'data-kind="catalog" data-id="' + esc(product.id) + '"';
  const controls = button('Modifier la fiche','edit-record','edit','',opts) +
    button(product.archived ? 'Réactiver' : 'Archiver','archive','archive','',opts);
  const identification = [product.internalRef,product.category,product.customsCode && 'SH / NC ' + product.customsCode,
    product.origin && 'Origine ' + countryName(product.origin),product.dispatch && 'Expédition ' + countryName(product.dispatch)].filter(Boolean).join(' · ');
  return `<a class="text-link back-link" href="#catalog">${icon('back',17)} Catalogue</a>` +
    heading(product.name,identification,controls) +
    `<div class="product-profile card">
      ${product.hasPhoto ? `<img class="product-image" src="${jpegUrl(state,product.id)}" alt="Photo de ${esc(product.name)}">` : ''}
      <div><h2>Fournisseurs liés</h2>${refs.length ? `<div class="product-buttons">${refs.map(ref =>
        link(referenceLabel(ref) + (ref.id === product.defaultPurchaseId ? ' · Par défaut' : '') +
          (activeRef(ref) ? '' : ' · Archivée'),'suppliers/' + ref.supplierId)).join('')}</div>` :
        '<p class="muted">Aucune référence d’achat liée.</p>'}
      ${product.barcode ? '<p>Code-barres · ' + esc(product.barcode) + '</p>' : ''}
      ${product.description ? '<p>' + esc(product.description) + '</p>' : ''}</div>
      ${!product.archived ? button('Lier une offre fournisseur','link-product-offer','plus','',opts) : ''}
    </div>` +
    (saved ? `<section class="card product-section"><div class="card-head"><div><h2>Dernier calcul enregistré</h2>
      <p>${date(saved.day)} · taux et montants conservés à cette date</p></div>
      ${button('Voir le détail','view-calc','reports','','data-id="' + esc(saved.id) + '"')}</div>${comparison(saved)}</section>` : '') +
    (product.type === 'goods' && !product.archived ? scenarioForm(state,product,refs.filter(activeRef),saved) : '') +
    (history.length ? `<section class="card product-section"><div class="card-head"><h2>Historique des calculs</h2></div>
      <div class="calculation-history">${history.map(item => button(date(item.day) + ' · ' +
        new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Guadeloupe'}).format(new Date(item.created)),
        'view-calc','time','','data-id="' + esc(item.id) + '"')).join('')}</div></section>` : '');
}
