'use strict';

const tls = require('node:tls');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { InputError, ensure, text } = require('./domain');

const gmail = { host: 'smtp.gmail.com', port: 465, servername: 'smtp.gmail.com' };
const address = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const ascii = value => /^[\x20-\x7e]*$/.test(value);
const oneLine = value => String(value).replace(/[\r\n\t]+/g, ' ').trim();
const wrap = encoded => encoded.replace(/.{76}(?=.)/g, '$&\r\n');
const refusal = message => new InputError(message, 502);

// Un en-tête avec des accents est découpé en mots encodés de 75 caractères maximum.
function encodedWords(value) {
  const words = [];
  let part = '';
  for (const char of value) {
    if (Buffer.byteLength(part + char) > 42) { words.push(part); part = ''; }
    part += char;
  }
  return [...words, part].map(word => '=?UTF-8?B?' + Buffer.from(word).toString('base64') + '?=').join('\r\n ');
}

const headerText = value => ascii(value) && value.length <= 65 ? value : encodedWords(value);
const headerName = value => !value ? '' : ascii(value) && value.length <= 65 ? '"' + value.replace(/["\\]/g, '\\$&') + '" ' : encodedWords(value) + ' ';

function buildMessage({ from, name, to, subject, text: content, attachment, date = new Date(), id = randomUUID() }) {
  const boundary = 'capfacture-' + id;
  const file = attachment.name.replace(/[^\w.-]/g, '_');
  return [
    'From: ' + headerName(oneLine(name || '')) + '<' + from + '>', 'To: <' + to + '>', 'Subject: ' + headerText(oneLine(subject)),
    'Date: ' + date.toUTCString().replace('GMT', '+0000'), 'Message-ID: <' + id + '@' + from.split('@')[1] + '>',
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed;\r\n boundary="' + boundary + '"', '',
    '--' + boundary, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    wrap(Buffer.from(content.replace(/\r?\n/g, '\r\n')).toString('base64')),
    '--' + boundary, 'Content-Type: application/pdf;\r\n name="' + file + '"', 'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment;\r\n filename="' + file + '"', '', wrap(Buffer.from(attachment.content).toString('base64')),
    '--' + boundary + '--', ''
  ].join('\r\n');
}

// Lit les réponses du serveur, une réponse pouvant tenir sur plusieurs lignes.
function conversation(socket, timeout) {
  const replies = [];
  let pending;
  let rest = '';
  let failure;
  const fail = error => { failure ||= error; pending?.reject(failure); pending = null; };
  socket.setEncoding('latin1');
  socket.setTimeout(timeout, () => { fail(new Error('Délai dépassé')); socket.destroy(); });
  socket.on('error', fail);
  socket.on('close', () => fail(new Error('Connexion fermée')));
  socket.on('data', chunk => {
    rest += chunk;
    for (let end; (end = rest.indexOf('\n')) >= 0; rest = rest.slice(end + 1)) {
      const line = rest.slice(0, end).trim();
      if (!/^\d{3}( |$)/.test(line)) continue;
      const reply = { code: Number(line.slice(0, 3)), text: line.slice(4) };
      if (pending) { pending.resolve(reply); pending = null; } else replies.push(reply);
    }
  });
  return {
    read: () => replies.length ? Promise.resolve(replies.shift()) : failure ? Promise.reject(failure) :
      new Promise((resolve, reject) => { pending = { resolve, reject }; }),
    write: value => socket.write(value + '\r\n')
  };
}

// Se connecte à Gmail. Sans message, vérifie seulement que l'adresse et le mot de passe sont acceptés.
async function smtp({ user, password, to, message, connect = () => tls.connect(gmail), timeout = 45000 }) {
  const socket = connect();
  const talk = conversation(socket, timeout);
  const step = async (command, code, refused) => {
    if (command) talk.write(command);
    const reply = await talk.read();
    if (reply.code !== code) throw refused ? refused(reply) : refusal('Gmail a répondu : ' + reply.code + ' ' + reply.text.slice(0, 160));
  };
  let delivering = false;
  try {
    await step('', 220);
    await step('EHLO [127.0.0.1]', 250);
    await step('AUTH PLAIN ' + Buffer.from('\0' + user + '\0' + password).toString('base64'), 235, () =>
      refusal('Gmail refuse la connexion. Vérifie l’adresse, puis crée un nouveau mot de passe d’application.'));
    if (message) {
      await step('MAIL FROM:<' + user + '>', 250);
      await step('RCPT TO:<' + to + '>', 250, () => refusal('Gmail refuse l’adresse du destinataire. Vérifie-la.'));
      await step('DATA', 354);
      delivering = true;
      await step(message.replace(/^\./gm, '..') + '\r\n.', 250, reply => {
        delivering = false;
        return refusal('Gmail n’a pas envoyé le message : ' + reply.code + ' ' + reply.text.slice(0, 160));
      });
      delivering = false;
    }
    talk.write('QUIT');
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw refusal(delivering ? 'La réponse de Gmail n’est pas arrivée. Regarde dans les messages envoyés de Gmail avant de recommencer.' :
      'Impossible de joindre Gmail. Vérifie ta connexion Internet, puis recommence.');
  } finally { socket.end(); socket.unref?.(); }
}

// Windows chiffre le mot de passe pour cette session Windows. Il passe par l'entrée standard, jamais par la ligne de commande.
function windowsVault(verb, value) {
  return new Promise((resolve, reject) => {
    const program = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;" +
      '$value=[Convert]::FromBase64String([Console]::In.ReadToEnd());[Console]::Out.Write([Convert]::ToBase64String(' +
      '[Security.Cryptography.ProtectedData]::' + verb + "($value,$null,'CurrentUser')))";
    const child = spawn(program, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: 20000 });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', code => code === 0 && output ? resolve(output) : reject(new Error('Protection Windows indisponible')));
    child.stdin.end(value);
  });
}

const windowsProtection = {
  available: process.platform === 'win32',
  protect: value => windowsVault('Protect', Buffer.from(value).toString('base64')),
  unprotect: async value => Buffer.from(await windowsVault('Unprotect', value), 'base64').toString()
};

function createMailer(directory, { connect, protection = windowsProtection, timeout } = {}) {
  const path = join(directory, 'messagerie.json');
  const sent = new Map();
  let secret;
  const stored = () => {
    try {
      const data = JSON.parse(readFileSync(path, 'utf8'));
      return address.test(data.email) && typeof data.secret === 'string' ? data : null;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      return null;
    }
  };
  const recipient = (value, label) => {
    const clean = text(value, label, 180, true);
    ensure(address.test(clean), label + ' invalide.');
    return clean;
  };
  const deliver = async (account, { to, subject, text: content, name, attachment, onSent }) => {
    try { secret ||= await protection.unprotect(account.secret); }
    catch { throw refusal('Windows ne peut plus lire le mot de passe enregistré. Relie de nouveau ta boîte Gmail dans Paramètres.'); }
    const message = buildMessage({ from: account.email, name, to, subject, text: content, attachment });
    await smtp({ user: account.email, password: secret, to, message, connect, timeout });
    // Le message est parti : un journal indisponible ne doit pas pousser à l'envoyer une deuxième fois.
    try { onSent(to); } catch (error) { console.error('Journal des envois :', error.message); }
    return { ok: true };
  };
  return {
    status: () => ({ available: protection.available, email: protection.available && stored()?.email || '' }),
    async connect(input) {
      ensure(protection.available, 'L’envoi d’e-mails demande Windows.');
      const email = recipient(input.email, 'Adresse Gmail');
      const password = String(input.password || '').replace(/\s/g, '');
      ensure(/^[a-z0-9]{16}$/i.test(password), 'Le mot de passe d’application fait 16 lettres. N’écris pas ton mot de passe Gmail habituel.');
      await smtp({ user: email, password, connect, timeout });
      const data = JSON.stringify({ email, secret: await protection.protect(password) });
      mkdirSync(directory, { recursive: true });
      const temp = join(directory, '.messagerie-' + randomUUID());
      try {
        writeFileSync(temp, data, { mode: 0o600, flag: 'wx' });
        renameSync(temp, path);
      } finally { rmSync(temp, { force: true }); }
      secret = password;
      return { email };
    },
    disconnect() {
      rmSync(path, { force: true });
      secret = undefined;
      return { ok: true };
    },
    // Un double clic ou une page rechargée ne doit jamais envoyer deux fois le même message.
    async send(input) {
      const account = stored();
      ensure(account, 'Relie d’abord ta boîte Gmail.', 409);
      ensure(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.requestId || ''), 'Identifiant d’envoi invalide.');
      const values = { ...input, to: recipient(input.to, 'Adresse du destinataire'), subject: text(input.subject, 'Objet', 200, true), text: text(input.text, 'Message', 5000, true) };
      if (!sent.has(input.requestId)) {
        const delivery = deliver(account, values);
        sent.set(input.requestId, delivery);
        delivery.catch(() => sent.delete(input.requestId));
        if (sent.size > 200) sent.delete(sent.keys().next().value);
      }
      return sent.get(input.requestId);
    }
  };
}

module.exports = { buildMessage, createMailer, windowsProtection };
