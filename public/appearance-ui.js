import { $, $$, esc, icon } from './ui.js';
import { originalTheme, themeTokens } from './interface-theme.mjs';

const presets = {
  'D’origine': originalTheme,
  'Forêt': { sidebar:'#145442', top:'#e5f4b7', page:'#eaf3e4', banner:'#1d6b54', primary:'#145442' },
  'Océan': { sidebar:'#143448', top:'#d8ecf3', page:'#e8f3f7', banner:'#19657b', primary:'#15617b' },
  'Madras': { sidebar:'#2e1840', top:'#f3dfec', page:'#fbf0f5', banner:'#622d50', primary:'#92275a' },
  'Lumière': { sidebar:'#ffdf9e', top:'#fff0d0', page:'#fff8ea', banner:'#f6c784', primary:'#9a4f15' },
  'Nuit': { sidebar:'#0f1b2d', top:'#16263d', page:'#22344f', banner:'#2f5d8c', primary:'#1f5f99' }
};
const fields = {
  sidebar:'Barre de gauche', top:'Barre du haut', page:'Fond de la page',
  banner:'Bandeau de l’accueil', primary:'Boutons et menu actif'
};

export function applyTheme(theme) {
  const root = document.documentElement;
  if (!root) return;
  for (const [name, value] of Object.entries(themeTokens(theme))) root.style.setProperty(name, value);
  $('meta[name="theme-color"]')?.setAttribute('content', theme.top);
}

const matches = (preset, theme) => Object.keys(fields).every(key => preset[key] === theme[key]);

// A miniature of the window: left bar, top bar, page, banner and active menu entry.
const miniature = theme => `<svg viewBox="0 0 96 58" aria-hidden="true"><rect width="96" height="58" fill="${theme.page}"/>
  <rect x="24" width="72" height="10" fill="${theme.top}"/><rect width="24" height="58" fill="${theme.sidebar}"/>
  <rect x="4" y="15" width="16" height="6" rx="2" fill="${themeTokens(theme)['--side-active']}"/><rect x="30" y="16" width="60" height="13" rx="2" fill="${theme.banner}"/>
  <rect x="30" y="34" width="28" height="18" rx="2" fill="#fff"/><rect x="62" y="34" width="28" height="18" rx="2" fill="#fff"/></svg>`;

export function appearanceForm(theme) {
  return `<form class="card settings-card appearance-form" id="appearance-form">
    <h2>Couleurs du logiciel</h2>
    <p class="muted">Choisis un thème, ou clique sur une couleur pour la changer. C’est enregistré tout de suite.</p>
    <div class="theme-presets" role="group" aria-label="Thèmes prêts à l’emploi">
      ${Object.entries(presets).map(([name, preset]) => `<button class="theme-tile" type="button" data-preset="${esc(name)}"
        aria-pressed="${matches(preset, theme)}">${miniature(preset)}${esc(name)}</button>`).join('')}
    </div>
    <div class="color-fields">${Object.entries(fields).map(([key, label]) => `<label class="color-field">
      <input type="color" name="${key}" value="${esc(theme[key])}" aria-label="${esc(label)}">
      <span><strong>${esc(label)}</strong><small>Changer la couleur</small></span></label>`).join('')}</div>
    <p class="form-error" data-theme-error role="alert"></p>
    <div class="theme-actions">
      <button class="btn" type="button" data-theme-copy>${icon('quotes',17)} Utiliser ces couleurs pour mes devis et factures</button>
    </div></form>`;
}

export function bindAppearance(form, { state, api, message }) {
  if (!form) return;
  const error = $('[data-theme-error]', form);
  const read = () => Object.fromEntries(Object.keys(fields).map(key => [key, form.elements[key].value]));
  const show = theme => {
    for (const key of Object.keys(fields)) form.elements[key].value = theme[key];
    for (const tile of $$('[data-preset]', form)) tile.setAttribute('aria-pressed', matches(presets[tile.dataset.preset], theme));
    applyTheme(theme);
  };
  let pending = Promise.resolve();
  function save() {
    const theme = read();
    const previous = state.appearance;
    state.appearance = { ...previous, theme };
    show(theme);
    error.textContent = '';
    pending = pending.then(async () => {
      try {
        await api('appearance','PUT',{ theme });
        form.dispatchEvent(new Event('capfacture:saved', { bubbles:true }));
        message('Couleurs enregistrées.');
      } catch (issue) {
        state.appearance = previous;
        show(previous.theme);
        error.textContent = issue.message;
      }
    });
    return pending;
  }
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', () => applyTheme(read()));
  form.addEventListener('change', save);
  form.addEventListener('click', async event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.preset) {
      show(presets[target.dataset.preset]);
      await save();
    }
    if (target.hasAttribute('data-theme-copy')) {
      const theme = read();
      target.disabled = true;
      error.textContent = '';
      try {
        state.settings = await api('appearance/documents', 'PUT', {
          documentColor: theme.primary, documentAccent: theme.banner
        });
        const settings = $('#settings-form');
        settings.elements.documentColor.value = state.settings.documentColor;
        settings.elements.documentAccent.value = state.settings.documentAccent;
        message('Couleurs des devis et factures enregistrées.');
      } catch (issue) { error.textContent = issue.message; }
      finally { target.disabled = false; }
    }
  });
}
