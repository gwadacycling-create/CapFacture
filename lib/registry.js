'use strict';

const { ensure, InputError } = require('./domain');
const { hasRegistry } = require('../public/country.mjs');

const endpoint = 'https://recherche-entreprises.api.gouv.fr/search';
const unavailable = 'La recherche d’entreprises est indisponible. Tu peux remplir la fiche manuellement.';
const rateMessage = 'La recherche d’entreprises reçoit trop de requêtes. Réessaie dans un instant ou saisis la fiche manuellement.';

function publicText(value) {
  return typeof value === 'string' ? value.replace(/\[(?:ND|NON DIFFUSIBLE|PROT[ÉE]G[ÉE])\]/gi, '').trim() : '';
}

function inGuadeloupe(establishment) {
  const department = publicText(establishment.departement);
  if (department) return department === '971';
  const communeCode = publicText(establishment.commune);
  if (/^\d{5}$/.test(communeCode)) return communeCode.startsWith('971');
  const zip = publicText(establishment.code_postal);
  return zip.startsWith('971') && !['97133','97150'].includes(zip);
}

function territory(establishment) {
  if (inGuadeloupe(establishment)) return 'GP';
  const zip = publicText(establishment.code_postal);
  const frenchDepartment = publicText(establishment.departement);
  if (zip === '97133') return 'BL';
  if (zip === '97150') return 'MF';
  const code = frenchDepartment.slice(0, 3) || zip.slice(0, 3);
  return ({ '972':'MQ', '973':'GF', '974':'RE', '975':'PM', '976':'YT', '977':'BL', '978':'MF',
    '986':'WF', '987':'PF', '988':'NC' })[code] || 'FR';
}

function selectEstablishments(company, exact, guadeloupe) {
  const main = company.siege;
  const matching = Array.isArray(company.matching_etablissements) ? company.matching_etablissements : [];
  const establishments = [...matching, main].filter(item => item && typeof item === 'object');
  if (exact) {
    const matched = establishments.find(item => publicText(item.siret) === exact);
    return matched && (!guadeloupe || inGuadeloupe(matched)) ? [matched] : [];
  }
  const eligible = establishments.filter(item => !guadeloupe || inGuadeloupe(item));
  const distinct = new Map();
  for (const establishment of eligible) {
    const siret = publicText(establishment.siret);
    const key = siret || [publicText(establishment.adresse), publicText(establishment.libelle_commune)].join('|');
    if (!distinct.has(key)) distinct.set(key, establishment);
  }
  const result = [...distinct.values()];
  if (!result.length && !guadeloupe) result.push({});
  return result.sort((a,b) => Number(publicText(b.siret) === publicText(main?.siret)) -
    Number(publicText(a.siret) === publicText(main?.siret)));
}

function resultFor(company, establishment) {
  const zip = publicText(establishment.code_postal);
  const city = publicText(establishment.libelle_commune);
  const fullAddress = publicText(establishment.adresse);
  const suffix = [zip, city].filter(Boolean).join(' ');
  let street = fullAddress;
  if (suffix && (fullAddress.toLocaleUpperCase('fr') === suffix.toLocaleUpperCase('fr') ||
    fullAddress.toLocaleUpperCase('fr').endsWith(' ' + suffix.toLocaleUpperCase('fr')))) {
    street = fullAddress.slice(0, -suffix.length).trim().replace(/,$/, '');
  }
  const siret = publicText(establishment.siret);
  const name = publicText(company.nom_raison_sociale) || publicText(company.nom_complet);
  const masked = !name || !street || !zip || !city || !siret ||
    /\[(?:ND|NON DIFFUSIBLE|PROT[ÉE]G[ÉE])\]/i.test(String(establishment.adresse)) ||
    ['P','N'].includes(establishment.statut_diffusion_etablissement) ||
    ['P','N'].includes(company.statut_diffusion);
  return {
    name, siret, siren: publicText(company.siren), tradeName: publicText(establishment.nom_commercial),
    ape: publicText(establishment.activite_principale) || publicText(company.activite_principale),
    street, zip, city, country: territory(establishment), masked,
    companyStatus: publicText(company.etat_administratif), establishmentStatus: publicText(establishment.etat_administratif),
    headquarters: !!siret && siret === publicText(company.siege?.siret)
  };
}

function createRegistry({ fetcher = globalThis.fetch, now = Date.now } = {}) {
  let recent = [];
  let retryUntil = 0;

  async function fetchCompanies(term, guadeloupe, signal) {
    const at = now();
    recent = recent.filter(value => at - value < 1000);
    if (at < retryUntil || recent.length >= 6) throw new InputError(rateMessage, 429);
    recent.push(at);
    const params = new URLSearchParams({ q: term, page: '1', per_page: '10' });
    if (guadeloupe) params.set('departement', '971');
    try {
      const response = await fetcher(endpoint + '?' + params, {
        signal, redirect: 'error',
        headers: { Accept: 'application/json', 'User-Agent': 'CapFacture/1.1 Recherche-entreprises' }
      });
      if (response.status === 429) {
        const retry = response.headers.get('Retry-After') || '';
        const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - now();
        retryUntil = now() + Math.max(1000, Number.isFinite(delay) ? delay : 5000);
        throw new InputError(rateMessage, 429);
      }
      if (!response.ok) throw new InputError(unavailable, 503);
      const data = await response.json();
      if (!Array.isArray(data?.results)) throw new InputError(unavailable, 503);
      return data.results.filter(item => item && typeof item === 'object').slice(0, 10);
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError(unavailable, 503);
    }
  }

  return async function search(params, abort) {
    const context = params.get('context');
    ensure((context === 'client' && ['business','public'].includes(params.get('type'))) ||
      (context === 'supplier' && hasRegistry(params.get('country'))),
    'La recherche est réservée aux fiches professionnelles concernées.', 400);
    let term = (params.get('q') || '').trim();
    ensure(term.length <= 150, 'La recherche est trop longue.');
    if (/^[\d\s]+$/.test(term)) term = term.replace(/\s/g, '');
    ensure(term.length >= 3, 'Saisis au moins 3 caractères.');
    const exact = /^\d{14}$/.test(term) ? term : '';
    const siren = /^\d{9}$/.test(term) ? term : '';
    const guadeloupe = params.get('guadeloupe') === '1';
    const signal = AbortSignal.any([abort, AbortSignal.timeout(6500)]);
    let companies = await fetchCompanies(term, guadeloupe, signal);
    let partial = false;
    // La recherche directe par SIREN ne renvoie pas les établissements secondaires.
    const company = siren && companies.find(item => item.siren === siren);
    const name = company && (publicText(company.nom_raison_sociale) || publicText(company.nom_complet));
    if (name && name !== term && (company.nombre_etablissements > 1 || guadeloupe) &&
      !company.matching_etablissements?.length) {
      try {
        const found = (await fetchCompanies(name, guadeloupe, signal)).find(item => item.siren === siren);
        companies = companies.map(item => item === company ?
          { ...item, matching_etablissements: found?.matching_etablissements || [] } : item);
      } catch (error) {
        if (abort.aborted) throw error;
        if (!selectEstablishments(company, '', guadeloupe).length) throw error;
        partial = true;
      }
    }
    const results = [];
    for (const item of companies) {
      const matches = selectEstablishments(item, exact, guadeloupe);
      if (!exact && item.nombre_etablissements > matches.length) partial = true;
      for (const establishment of matches) results.push(resultFor(item, establishment));
    }
    return { results, partial };
  };
}

module.exports = { createRegistry };