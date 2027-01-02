import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mailerModule from '../lib/mailer.js';
import { createServer } from '../server.js';
import { mailText } from '../public/mail-ui.js';

const { buildMessage, createMailer, windowsProtection } = mailerModule;
const account = 'vendeur@exemple.fr';
const password = 'abcdefghijklmnop';
const protection = { available:true, protect:async value => 'coffre:' + [...value].reverse().join(''),
  unprotect:async value => [...value.slice(7)].reverse().join('') };

// Faux serveur de messagerie local : rien ne part sur Internet.
async function post(answers = {}) {
  const received = [];
  const commands = [];
  const server = net.createServer(socket => {
    let data = '';
    let content = false;
    const say = (key, usual) => { const answer = answers[key] ?? usual; if (answer === 'coupe') socket.destroy(); else socket.write(answer + '\r\n'); };
    socket.on('error', () => {});
    say('accueil', '220 bonjour');
    socket.on('data', chunk => {
      data += chunk;
      for (let end; (end = data.indexOf(content ? '\r\n.\r\n' : '\r\n')) >= 0;) {
        const part = data.slice(0, end);
        data = data.slice(end + (content ? 5 : 2));
        if (content) { content = false; received.push(part.replace(/^\.\./gm, '.')); say('fin', '250 recu'); continue; }
        commands.push(part);
        if (part.startsWith('EHLO')) say('ehlo', '250-bonjour\r\n250-SIZE 35882577\r\n250 AUTH PLAIN');
        else if (part.startsWith('AUTH PLAIN ')) say('auth', Buffer.from(part.slice(11), 'base64').toString() === '\0' + account + '\0' + password ? '235 accepte' : '535 refuse');
        else if (part.startsWith('RCPT')) say('rcpt', '250 ok');
        else if (part === 'DATA') { content = true; say('data', '354 continue'); }
        else if (part === 'QUIT') socket.end('221 au revoir\r\n');
        else say('mail', '250 ok');
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { received, commands, connect:() => net.connect(server.address().port, '127.0.0.1'), close:() => server.close() };
}

async function box(answers, run) {
  const directory = mkdtempSync(join(tmpdir(), 'capfacture-courrier-'));
  const mail = await post(answers);
  const mailer = createMailer(directory, { connect:mail.connect, protection, timeout:3000 });
  try { return await run({ directory, mail, mailer }); }
  finally { mail.close(); rmSync(directory, { recursive:true, force:true }); }
}

const letter = (extra = {}) => ({ requestId:randomUUID(), to:'client@exemple.fr', subject:'Devis n° 1 · Été', text:'Bonjour,\n.\nÀ bientôt', name:'VÉLO EXEMPLE',
  attachment:{ name:'DEV-2027-0001.pdf', content:Buffer.from('%PDF-essai') }, onSent:() => {}, ...extra });
const decoded = value => value.replace(/\r\n /g, '').replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, part) => Buffer.from(part, 'base64').toString());
const parts = message => message.split(/--capfacture-[\w-]+(?:--)?\r\n/).slice(1).map(part => { const [head, ...rest] = part.split('\r\n\r\n'); return { head, content:Buffer.from(rest.join(''), 'base64') }; });

test('Le message garde les accents, le texte et le PDF à l’identique', () => {
  const content = Buffer.from(Array.from({ length:5000 }, (_, index) => index % 256));
  const subject = 'Facture FAC-2027-0001 · Équipement été pour l’équipe cycliste de Guadeloupe 🚴 saison 2027';
  const message = buildMessage({ from:account, name:'L’Été "Vélo"', to:'client@exemple.fr', subject, text:'Bonjour,\nÀ bientôt', attachment:{ name:'FAC-2027-0001.pdf', content } });
  assert.ok(message.split('\r\n').every(line => line.length <= 78 && /^[\x20-\x7e]*$/.test(line)), 'lignes courtes et sans caractère fragile');
  assert.match(decoded(message), new RegExp('Subject: ' + subject));
  assert.match(decoded(message), /From: L’Été "Vélo" <vendeur@exemple\.fr>/);
  const [body, file] = parts(message);
  assert.equal(body.content.toString(), 'Bonjour,\r\nÀ bientôt');
  assert.match(file.head, /application\/pdf[\s\S]*filename="FAC-2027-0001\.pdf"/);
  assert.deepEqual(file.content, content);
  const trapped = buildMessage({ ...letter(), from:account, subject:'Devis\r\nBcc: autre@exemple.fr', attachment:{ name:'a"\r\nX: 1.pdf', content } });
  assert.doesNotMatch(trapped, /^(Bcc|X):/m, 'un objet ne peut pas ajouter de destinataire');
});

test('La boîte Gmail est vérifiée avant d’être gardée et le mot de passe n’est jamais en clair', async () => {
  await box({}, async ({ directory, mail, mailer }) => {
    const path = join(directory, 'messagerie.json');
    assert.deepEqual(mailer.status(), { available:true, email:'' });
    await assert.rejects(mailer.send(letter()), /Relie d’abord ta boîte Gmail/);
    await assert.rejects(mailer.connect({ email:account, password:'MonMotDePasse!' }), /16 lettres/);
    await assert.rejects(mailer.connect({ email:'vendeur@exemple.fr\r\nRCPT TO:<x@y.fr>', password }), /invalide/);
    assert.equal(mail.commands.length, 0, 'un format refusé ne contacte pas Gmail');
    await assert.rejects(mailer.connect({ email:account, password:'zzzzzzzzzzzzzzzz' }), /Gmail refuse la connexion/);
    assert.equal(existsSync(path), false);
    await mailer.connect({ email:account, password:'abcd efgh ijkl mnop' });
    assert.deepEqual(mailer.status(), { available:true, email:account });
    assert.doesNotMatch(readFileSync(path, 'utf8'), new RegExp(password));
    assert.equal(mail.received.length, 0, 'la vérification n’envoie aucun message');
    await createMailer(directory, { connect:mail.connect, protection }).send(letter());
    assert.equal(mail.received.length, 1, 'la boîte reste reliée après un redémarrage');
    mailer.disconnect();
    assert.equal(existsSync(path), false);
    assert.deepEqual(mailer.status(), { available:true, email:'' });
  });
});

test('Un double clic envoie un seul message et un échec peut être recommencé', async () => {
  const answers = {};
  await box(answers, async ({ mail, mailer }) => {
    await mailer.connect({ email:account, password });
    const noted = [];
    const request = letter({ onSent:to => noted.push(to) });
    await Promise.all([mailer.send(request), mailer.send(request)]);
    await mailer.send(request);
    assert.deepEqual([mail.received.length, noted], [1, ['client@exemple.fr']]);
    assert.ok(mail.commands.includes('RCPT TO:<client@exemple.fr>'));
    assert.equal(parts(mail.received[0])[0].content.toString(), 'Bonjour,\r\n.\r\nÀ bientôt');
    const again = letter({ onSent:to => noted.push(to) });
    answers.rcpt = '550 inconnu';
    await assert.rejects(mailer.send(again), /refuse l’adresse du destinataire/);
    delete answers.rcpt;
    answers.fin = 'coupe';
    await assert.rejects(mailer.send(again), /Regarde dans les messages envoyés/, 'une coupure pendant l’envoi reste signalée comme incertaine');
    answers.fin = '552 trop gros';
    await assert.rejects(mailer.send(again), /n’a pas envoyé le message : 552 trop gros/);
    delete answers.fin;
    answers.accueil = 'coupe';
    await assert.rejects(mailer.send(again), /Impossible de joindre Gmail/);
    delete answers.accueil;
    assert.equal(noted.length, 1, 'un échec n’est pas noté comme envoyé');
    await mailer.send(again);
    assert.equal(noted.length, 2);
    await mailer.send(letter({ onSent:() => { throw new Error('essai'); } }));
    for (const to of ['', 'client', 'a@b.fr, c@d.fr', 'a@b.fr>\r\nDATA']) await assert.rejects(mailer.send(letter({ to })), /destinataire/);
  });
});

test('Windows protège et relit le mot de passe', { skip:process.platform !== 'win32' }, async () => {
  const closed = await windowsProtection.protect(password);
  assert.doesNotMatch(Buffer.from(closed, 'base64').toString('latin1'), new RegExp(password));
  assert.equal(await windowsProtection.unprotect(closed), password);
});

test('Le PDF original part avec le document émis et l’envoi est noté', async () => {
  await box({}, async ({ directory, mail, mailer }) => {
    let print = 0;
    const server = createServer({ directory, mailer, pdfRenderer:() => Buffer.from('%PDF-' + ++print) });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const call = async (path, method = 'GET', data, mode = 'live') => {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + mode + '/' + path,
        { method, headers:{ 'X-CapFacture':'1', ...(data && { 'Content-Type':'application/json' }) }, body:data && JSON.stringify(data) });
      return { status:response.status, data:await response.json() };
    };
    try {
      const { settings, today } = (await call('state')).data;
      await call('settings', 'PUT', { ...settings, name:'EI MARTIN CAMILLE', tradeName:'VELO EXEMPLE', street:'12 chemin des Alizés', zip:'97129', city:'LAMENTIN',
        country:'Guadeloupe', siret:'12345678900011', vatRegime:'franchise', paymentTerms:'Virement' });
      const client = (await call('clients', 'POST', { name:'CLUB CYCLISTE EXEMPLE', type:'person', email:'club@exemple.fr', street:'1 rue du Stade', zip:'97110', city:'POINTE-A-PITRE', country:'Guadeloupe' })).data;
      const draft = (await call('documents', 'POST', { kind:'quote', title:'Tenues été', clientId:client.id, operation:'goods', regime:'franchise', due:today,
        lines:[{ name:'Maillot', qty:1000, unit:'u', price:3990, discount:0, rate:0, cost:0 }], requestId:randomUUID() })).data;
      const path = 'documents/' + draft.id + '/email';
      const request = { requestId:randomUUID(), to:'club@exemple.fr', subject:'Devis', text:'Bonjour' };
      assert.equal((await call(path, 'POST', request)).status, 409, 'un brouillon ne part pas');
      const issued = (await call('documents/' + draft.id + '/issue', 'POST')).data;
      assert.match((await call(path, 'POST', request)).data.error, /Relie d’abord/);
      assert.equal((await call('mail', 'PUT', { email:account, password })).status, 200);
      const sent = await call(path, 'POST', request);
      assert.deepEqual([sent.status, sent.data], [200, { ok:true }]);
      const file = parts(mail.received[0])[1];
      assert.equal(file.content.toString(), '%PDF-1', 'le PDF gardé à l’émission est envoyé tel quel');
      assert.ok(file.head.includes(issued.number + '.pdf'));
      assert.match(mail.received[0], /From: "VELO EXEMPLE" </);
      await call(path, 'POST', { ...request, requestId:randomUUID(), to:'tresorier@exemple.fr', reminder:true });
      const state = (await call('state')).data;
      assert.deepEqual([state.mail, state.mails[draft.id].to, state.mails[draft.id].reminder], [{ available:true, email:account }, 'tresorier@exemple.fr', true]);
      assert.deepEqual(state.audit.slice(0, 2).map(entry => entry.action), ['Relance envoyée', 'E-mail envoyé']);
      assert.doesNotMatch(JSON.stringify(state), new RegExp(password), 'le mot de passe ne revient jamais à l’écran');
      const sample = (await call('state', 'GET', undefined, 'demo')).data;
      assert.deepEqual(sample.mail, { available:false, email:'' });
      const shown = sample.docs.find(doc => doc.number);
      assert.match((await call('documents/' + shown.id + '/email', 'POST', { ...request, requestId:randomUUID() }, 'demo')).data.error, /démonstration/);
      assert.equal((await call('mail', 'DELETE', undefined, 'demo')).status, 409);
      assert.equal(mail.received.length, 2);
    } finally { server.close(); server.closeAllConnections(); await once(server, 'close'); }
  });
});

test('Le texte proposé suit le document', () => {
  const doc = { kind:'quote', number:'DEV-2027-0001', title:'Tenues', due:'2027-02-01', totals:{ gross:10000 }, balance:10000, seller:{ name:'EI MARTIN CAMILLE', tradeName:'VELO EXEMPLE' } };
  const quote = mailText(doc);
  assert.equal(quote.subject, 'Devis DEV-2027-0001 · Tenues');
  assert.match(quote.text, /ci-joint le devis DEV-2027-0001, d’un montant de 100,00\s€\. Il est valable jusqu’au 1er février 2027\.\n\nCordialement,\nVELO EXEMPLE$/);
  const invoice = { ...doc, kind:'invoice', number:'FAC-2027-0001' };
  assert.match(mailText(invoice).text, /la facture FAC-2027-0001, .* Le montant est à régler au plus tard le 1er février 2027\./);
  assert.match(mailText({ ...invoice, balance:4000 }).text, /Le solde de 40,00\s€ est à régler au plus tard/);
  assert.doesNotMatch(mailText({ ...invoice, balance:0 }).text, /à régler/);
  assert.match(mailText({ ...invoice, kind:'credit' }).subject, /^Avoir FAC/);
  assert.match(mailText({ ...invoice, kind:'deposit' }).subject, /^Facture d’acompte FAC/);
  assert.match(mailText(invoice, true).text, /arrivée à échéance le 1er février 2027, présente un solde de 100,00\s€\. Vous la trouverez ci-jointe/);
});
