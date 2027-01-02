import { $, esc, money, field, area, button, icon, mailto } from './ui.js';

const passwordPage = 'https://myaccount.google.com/apppasswords';
const securityPage = 'https://myaccount.google.com/signinoptions/twosv';
const outside = (label, address) => `<a class="text-link" href="${address}" target="_blank" rel="noopener noreferrer">${esc(label)} ${icon('external',15)}</a>`;
const nouns = { quote:'le devis', credit:'l’avoir', deposit:'la facture d’acompte', progress:'la facture de situation' };

const longDay = new Intl.DateTimeFormat('fr-FR',{ dateStyle:'long', timeZone:'UTC' });
const date = day => longDay.format(new Date(day)).replace(/^1 /,'1er ');

export function mailText(doc, reminder) {
  const sender = doc.seller.tradeName || doc.seller.name;
  const noun = nouns[doc.kind] || 'la facture';
  const title = noun.replace(/^(la |le |l’)/, '');
  const named = title[0].toUpperCase() + title.slice(1) + ' ' + doc.number;
  const end = '\n\nCordialement,\n' + sender;
  if (reminder) return { subject:'Relance de paiement · ' + doc.number,
    text:'Bonjour,\n\nSauf erreur de notre part, la facture ' + doc.number + ', arrivée à échéance le ' + date(doc.due) +
      ', présente un solde de ' + money(doc.balance) + '. Vous la trouverez ci-jointe.\n\nPourriez-vous nous indiquer la date de règlement prévue ? ' +
      'Si votre paiement est déjà parti, merci de ne pas tenir compte de ce message.' + end };
  const detail = doc.kind === 'quote' ? doc.due ? ' Il est valable jusqu’au ' + date(doc.due) + '.' : '' :
    doc.kind !== 'credit' && doc.balance > 0 && doc.due ? ' ' + (doc.balance === doc.totals.gross ? 'Le montant est à régler' : 'Le solde de ' + money(doc.balance) + ' est à régler') +
      ' au plus tard le ' + date(doc.due) + '.' : '';
  return { subject:named + ' · ' + doc.title,
    text:'Bonjour,\n\nVeuillez trouver ci-joint ' + noun + ' ' + doc.number + ', d’un montant de ' + money(doc.totals.gross) + '.' + detail + end };
}

const connectionFields = email => `<ol class="steps">
    <li>Active la validation en deux étapes de ton compte Google, si ce n’est pas déjà fait. ${outside('Ouvrir ce réglage',securityPage)}</li>
    <li>Crée un mot de passe d’application et nomme-le « CapFacture ». ${outside('Créer le mot de passe',passwordPage)}</li>
    <li>Copie les 16 lettres affichées par Google et colle-les ici.</li></ol>
  <div class="form-grid">${field('Adresse Gmail','email',email,'email','required maxlength="180" autocomplete="off"',true) +
    field('Mot de passe d’application','password','','password','required maxlength="40" autocomplete="off" spellcheck="false" placeholder="16 lettres données par Google"',true)}</div>
  <p class="muted form-note">N’écris pas ton mot de passe Gmail habituel. Celui-ci est chiffré par Windows et reste sur cet ordinateur : il n’est pas dans tes sauvegardes. Tu peux le supprimer quand tu veux dans ton compte Google.</p>`;

async function whileBusy(form, label, run) {
  const submit = $('button[type="submit"]', form);
  const usual = submit.textContent;
  submit.textContent = label;
  try { return await run(); } finally { submit.textContent = usual; }
}

export function connectForm(ctx, next, fallback = '') {
  return ctx.formDialog('Relier ta boîte Gmail', connectionFields(ctx.state.mail?.email || ctx.state.settings.email) + fallback, 'Vérifier et relier', async form => {
    const data = { email:form.elements.email.value, password:form.elements.password.value };
    await whileBusy(form, 'Vérification…', () => ctx.mutate('mail','PUT',data,'Boîte Gmail reliée.'));
    next?.();
  }, false, 'À faire une seule fois. Aucun message n’est envoyé pendant cette vérification.');
}

// « context » est appelé à chaque ouverture : l’état change dès que la boîte est reliée.
export function mailForm(context, id, reminder = false) {
  const ctx = context();
  const { state } = ctx;
  const doc = state.docs.find(item => item.id === id);
  const draft = mailText(doc, reminder);
  const demo = state.mode === 'demo';
  if (!demo && !state.mail.email) {
    const own = `<p class="form-note"><a class="text-link" href="${esc(mailto(doc.buyer.email, draft.subject, draft.text))}">Écrire plutôt dans ma messagerie, sans le PDF</a></p>`;
    return state.mail.available ? connectForm(ctx, () => mailForm(context, id, reminder), own) :
      ctx.formDialog('Envoyer par e-mail', '<p>L’envoi direct demande l’application Windows.</p>' + own, '', null);
  }
  const requestId = crypto.randomUUID();
  const attached = '/api/' + state.mode + '/documents/' + doc.id + (doc.hasOriginal ? '/original' : '/pdf');
  const sent = state.mails[doc.id];
  return ctx.formDialog(reminder ? 'Envoyer une relance' : 'Envoyer par e-mail',
    (demo ? '<p class="info-box">La démonstration n’envoie aucun e-mail. Passe en mode réel pour envoyer tes documents.</p>' : '') +
    (sent && !reminder ? `<p class="info-box warning">Ce document est déjà parti le ${esc(sentAt(sent))} à ${esc(sent.to)}.</p>` : '') +
    `<div class="form-grid">${field('Destinataire','to',doc.buyer.email,'email','required maxlength="180" placeholder="client@exemple.fr"',true) +
      field('Objet','subject',draft.subject,'text','required maxlength="200"',true) +
      area('Message','text',draft.text).replace('rows="3"','rows="9" required maxlength="5000"')}</div>
    <p class="attachment">${icon('quotes',18)}<span><strong>${esc(doc.number)}.pdf</strong> sera joint au message.</span>
      <a class="text-link" href="${attached}">Télécharger pour vérifier</a></p>
    ${demo ? '' : `<p class="muted form-note">Envoyé depuis ${esc(state.mail.email)}. Tu retrouveras le message dans les messages envoyés de Gmail.</p>`}`,
    'Envoyer', demo ? null : async form => {
      const { to, subject, text } = form.elements;
      const data = { requestId, reminder, to:to.value, subject:subject.value, text:text.value };
      await whileBusy(form, 'Envoi en cours…', () => ctx.mutate('documents/' + doc.id + '/email','POST',data,'E-mail envoyé à ' + to.value.trim() + '.'));
    });
}

const sentAt = mail => new Intl.DateTimeFormat('fr-FR',{ dateStyle:'short', timeStyle:'short', timeZone:'America/Guadeloupe' }).format(new Date(mail.at));
export const lastMail = mail => mail ? `<p class="form-note">${mail.reminder ? 'Relance envoyée' : 'Envoyé'} le ${esc(sentAt(mail))} à ${esc(mail.to)}</p>` : '';

export function mailSettings(state) {
  if (state.mode === 'demo' || !state.mail.available) return '';
  return '<h2>Envoi par e-mail</h2>' + (state.mail.email ? `<p>Tes documents partent depuis <strong>${esc(state.mail.email)}</strong>.</p>
      ${button('Changer de boîte ou de mot de passe','connect-mail','mail')}${button('Retirer cette boîte','disconnect-mail','close')}` :
    `<p>Relie ta boîte Gmail pour envoyer tes devis et factures avec le PDF joint.</p>${button('Relier ma boîte Gmail','connect-mail','mail')}`);
}

export function disconnectForm(ctx) {
  return ctx.formDialog('Retirer cette boîte ?', `<p>CapFacture oubliera <strong>${esc(ctx.state.mail.email)}</strong> et son mot de passe d’application. Tes documents et tes messages déjà envoyés ne changent pas.</p>
    <p>Pour finir, supprime aussi le mot de passe « CapFacture » dans ton compte Google. ${outside('Ouvrir la page Google',passwordPage)}</p>`,
    'Retirer la boîte', () => ctx.mutate('mail','DELETE',undefined,'Boîte Gmail retirée.'));
}
