import { $, esc, field, icon } from './ui.js';
import { originalTheme, themeTokens } from './interface-theme.mjs';

const presets = {
  'Couleurs d’origine': originalTheme,
  'Océan': { sidebar:'#143448', top:'#eef7fa', banner:'#19657b', primary:'#15617b' },
  'Madras': { sidebar:'#2e1840', top:'#f7eef5', banner:'#622d50', primary:'#92275a' },
  'Lumière': { sidebar:'#fff4dc', top:'#fffbf6', banner:'#f6c784', primary:'#9a4f15' }
};
const fields = {
  sidebar:'Barre latérale gauche', top:'Barre du haut',
  banner:'Bandeau du tableau de bord', primary:'Couleur principale'
};

export function applyTheme(theme) {
  const root = document.documentElement;
  if (!root) return;
  for (const [name, value] of Object.entries(themeTokens(theme))) root.style.setProperty(name, value);
  $('meta[name="theme-color"]')?.setAttribute('content', theme.top);
}

export function appearanceForm(theme) {
  return `<form class="card settings-card appearance-form" id="appearance-form">
    <h2>Apparence du logiciel</h2>
    <div class="theme-presets" aria-label="Thèmes prêts à l’emploi">
      ${Object.keys(presets).map(name => `<button class="btn" type="button" data-preset="${esc(name)}">${esc(name)}</button>`).join('')}
    </div>
    <div class="form-grid">${Object.entries(fields).map(([key, label]) => field(label, key, theme[key], 'color')).join('')}</div>
    <div class="theme-preview" aria-label="Aperçu du thème"><span>Menu</span><div><span>Barre du haut</span><strong>Bandeau</strong><small>Couleur principale</small></div></div>
    <p class="form-error" data-theme-error role="alert"></p>
    <div class="theme-actions">
      <button class="btn primary" type="submit">${icon('check',17)} Enregistrer</button>
      <button class="btn" type="button" data-theme-cancel>Annuler</button>
      <button class="btn" type="button" data-theme-reset>Revenir aux couleurs d’origine</button>
      <button class="btn" type="button" data-theme-copy>Utiliser les mêmes couleurs pour mes documents</button>
    </div></form>`;
}

export function bindAppearance(form, { state, api, message }) {
  if (!form) return;
  const clearDirty = () => form.dispatchEvent(new Event('capfacture:saved', { bubbles:true }));
  const markDirty = () => form.dispatchEvent(new Event('capfacture:dirty', { bubbles:true }));
  const read = () => Object.fromEntries(Object.keys(fields).map(key => [key, form.elements[key].value]));
  const load = theme => {
    for (const [key, value] of Object.entries(theme)) form.elements[key].value = value;
    applyTheme(theme);
  };
  form.addEventListener('input', () => applyTheme(read()));
  form.addEventListener('click', async event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.preset) { load(presets[target.dataset.preset]); markDirty(); }
    if (target.hasAttribute('data-theme-reset')) { load(originalTheme); markDirty(); }
    if (target.hasAttribute('data-theme-cancel')) { load(state.appearance.theme); clearDirty(); }
    if (target.hasAttribute('data-theme-copy')) {
      const theme = read();
      await save(target, async () => {
        state.settings = await api('appearance/documents', 'PUT', {
          documentColor: theme.primary, documentAccent: theme.banner
        });
        const settings = $('#settings-form');
        settings.elements.documentColor.value = state.settings.documentColor;
        settings.elements.documentAccent.value = state.settings.documentAccent;
        message('Couleurs des documents enregistrées.');
      });
    }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    return save($('button[type="submit"]', form), async () => {
      state.appearance = await api('appearance','PUT',{ theme:read() });
      load(state.appearance.theme);
      clearDirty();
      message('Apparence du logiciel enregistrée.');
    });
  });
  async function save(button, work) {
    const error = $('[data-theme-error]', form);
    button.disabled = true;
    error.textContent = '';
    try { await work(); }
    catch (issue) { error.textContent = issue.message; }
    finally { button.disabled = false; }
  }
}
