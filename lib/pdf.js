'use strict';

const { documentNames, operations, invoiceKinds } = require('./domain');

const euro = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = cent => euro.format(cent / 100) + ' €';
const decimal = value => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(value);
const day = value => value ? value.split('-').reverse().join('/') : '—';
const codes = { '€': 128, '’': 146, '‘': 145, '“': 147, '”': 148, '–': 150, '—': 151, 'œ': 156, 'Œ': 140, '…': 133 };
const ink = '.08 .20 .17';
const soft = '.29 .36 .33';
const green = '.04 .32 .25';
const pale = '.92 .96 .94';

function pdfText(value) {
  return [...String(value).replace(/\s/g, ' ')].map(char => {
    const code = codes[char] ?? char.charCodeAt(0);
    if (code > 255) return '?';
    if (code === 40 || code === 41 || code === 92) return '\\' + char;
    return code >= 127 ? '\\' + code.toString(8).padStart(3, '0') : char;
  }).join('');
}

function wrap(value, limit) {
  if (!value) return [];
  limit = Math.max(12, limit);
  return String(value).split(/\r?\n/).flatMap(paragraph => {
    const chunks = [];
    let line = '';
    for (let word of paragraph.split(/\s+/)) {
      if (!word) continue;
      if (line && line.length + word.length + 1 > limit) { chunks.push(line); line = ''; }
      while (word.length > limit) { chunks.push(word.slice(0, limit)); word = word.slice(limit); }
      if (word) line += (line ? ' ' : '') + word;
    }
    chunks.push(line);
    return chunks;
  });
}

function jpeg(data) {
  if (!data) return null;
  const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
  if (bytes[0] !== 255 || bytes[1] !== 216) return null;
  for (let index = 2; index + 10 < bytes.length;) {
    if (bytes[index] !== 255) return null;
    const type = bytes[index + 1];
    if ([0xc0, 0xc1, 0xc2].includes(type)) {
      const height = bytes.readUInt16BE(index + 5);
      const width = bytes.readUInt16BE(index + 7);
      const components = bytes[index + 9];
      return width && height && [1,3].includes(components) ? { bytes, height, width, components } : null;
    }
    const size = bytes.readUInt16BE(index + 2);
    if (size < 2) return null;
    index += 2 + size;
  }
  return null;
}

function createPdf(doc, mode) {
  const { seller, buyer } = doc;
  const logo = jpeg(seller.logo);
  const pages = [];
  let commands;
  let y;
  const size = 842;
  const label = documentNames[doc.kind];
  const heading = label + (doc.number ? '  ·  ' + doc.number : '  ·  Brouillon');
  function text(x, pos, value, fontSize = 10, bold = false, color = ink) {
    commands.push(color + ' rg BT /' + (bold ? 'B' : 'R') + ' ' + fontSize + ' Tf 1 0 0 1 ' +
      x + ' ' + (size - pos) + ' Tm (' + pdfText(value) + ') Tj ET');
  }
  function rect(x, pos, width, height, color) {
    commands.push(color + ' rg ' + x + ' ' + (size - pos - height) + ' ' + width + ' ' + height + ' re f');
  }
  function page(first = false) {
    commands = [];
    pages.push(commands);
    rect(0, 0, 595, 6, green);
    const x = first && logo ? 118 : 40;
    if (first && logo) {
      const scale = Math.min(64 / logo.width, 40 / logo.height);
      const width = (logo.width * scale).toFixed(2);
      const height = (logo.height * scale).toFixed(2);
      commands.push('q ' + width + ' 0 0 ' + height + ' 40 779 cm /Logo Do Q');
    }
    text(x, 49, heading, 21, true);
    if (mode === 'demo' || !doc.number) text(x, 67, mode === 'demo' ? 'DÉMONSTRATION · DOCUMENT FICTIF' : 'BROUILLON', 9, true, green);
    y = 93;
  }
  function room(height) {
    if (y + height > 785) page();
  }
  function paragraph(value, options = {}) {
    const { x = 40, width = 105, fontSize = 10, bold = false, color = soft } = options;
    for (const line of wrap(value, width)) {
      room(15);
      text(x, y, line, fontSize, bold, color);
      y += 14;
    }
  }
  function contact(x, heading, party, isSeller) {
    text(x, 102, heading, 9, true, green);
    const name = isSeller && party.form === 'ei' ? party.name + ' · EI' : party.name;
    const fields = [name, isSeller ? party.tradeName : '', party.street,
      [party.zip, party.city, party.country].filter(Boolean).join(' '),
      party.siren ? 'SIREN ' + party.siren : '', party.siret ? 'SIRET ' + party.siret : '',
      party.registry, party.capital ? 'Capital social : ' + party.capital : '',
      party.vatId ? 'TVA ' + party.vatId : '', party.email, party.phone];
    let row = 120;
    for (const [index, field] of fields.entries()) {
      for (const line of wrap(field, 44)) {
        text(x, row, line, index === 0 ? 11 : 9, index === 0);
        row += 13;
      }
    }
    return row;
  }
  function tableHeader() {
    room(35);
    rect(40, y - 14, 515, 23, green);
    for (const [x, label] of [[48,'Désignation'],[290,'Qté'],[337,'PU HT'],[404,'Remise'],[454,'TVA'],[505,'Total HT']]) {
      text(x, y, label, 8.5, true, '1 1 1');
    }
    y += 26;
  }
  page(true);
  y = Math.max(contact(40, 'ÉMETTEUR', seller, true), contact(312, 'FACTURÉ À', buyer, false)) + 15;
  paragraph(doc.title, { width: 73, fontSize: 13, bold: true, color: ink });
  paragraph([doc.issued && 'Émission : ' + day(doc.issued), doc.kind === 'quote' && 'Valable au ' + day(doc.due),
    invoiceKinds.includes(doc.kind) && 'Échéance : ' + day(doc.due), doc.serviceDate && 'Opération : ' + day(doc.serviceDate)]
    .filter(Boolean).join('     ·     '));
  paragraph([operations[doc.operation], doc.orderNo && 'Commande client : ' + doc.orderNo,
    doc.sourceNumber && 'Référence : ' + doc.sourceNumber].filter(Boolean).join('     ·     '));
  if (doc.delivery) paragraph('Adresse de livraison : ' + doc.delivery);
  y += 13;
  tableHeader();
  doc.lines.forEach((line, index) => {
    const title = wrap(line.name, 45);
    const description = wrap(line.description, 52);
    const height = (title.length + description.length) * 12 + 11;
    if (y + height > 785) { page(); tableHeader(); }
    if (index % 2 === 0) rect(40, y - 12, 515, height, pale);
    title.forEach((part, i) => text(48, y + i * 12, part, 9, true));
    description.forEach((part, i) => text(48, y + (i + title.length) * 12, part, 8, false, soft));
    text(290, y, decimal(line.qty / 1000) + ' ' + line.unit, 7.5);
    text(337, y, money(line.price), 8);
    text(404, y, line.discount ? decimal(line.discount / 100) + ' %' : '—', 8);
    text(454, y, decimal(line.rate / 100) + ' %', 8);
    text(505, y, money(line.ht), 8);
    y += height;
  });
  y += 24;
  room(80 + doc.totals.rates.length * 15);
  rect(327, y - 15, 228, 70 + doc.totals.rates.length * 15, pale);
  const amount = (line, value, bold = false) => {
    text(338, y, line, bold ? 11 : 9, bold);
    text(466, y, money(value), bold ? 11 : 9, bold);
    y += 16;
  };
  amount('Total hors taxes', doc.totals.ht);
  for (const rate of doc.totals.rates) amount('TVA ' + decimal(rate.rate / 100) + ' %', rate.tax);
  amount(doc.kind === 'credit' ? 'Total à créditer TTC' : 'Total TTC', doc.totals.gross, true);
  y += 33;
  if (doc.contractGross != null) {
    paragraph('Total du devis : ' + money(doc.contractGross) + ' · Déjà facturé, net d’avoirs : ' + money(doc.previousGross));
    if (doc.earlierReferences.length) paragraph('Documents antérieurs : ' + doc.earlierReferences.join(', '));
  }
  if (doc.regime === 'franchise') paragraph('TVA non applicable, article 293 B du CGI.', { bold: true });
  if (doc.regime === 'reverse') paragraph('Autoliquidation. ' + doc.taxNote, { bold: true });
  if (doc.regime === 'exempt') paragraph('Exonération de TVA. ' + doc.taxNote, { bold: true });
  if (doc.regime === 'standard' && doc.taxNote) paragraph(doc.taxNote, { bold: true });
  if (doc.regime === 'standard' && seller.vatDebits) paragraph('Option pour le paiement de la taxe d’après les débits.');
  paragraph(doc.warranty);
  paragraph(doc.notes);
  paragraph(seller.insurance);
  if (doc.kind !== 'credit') {
    paragraph(seller.paymentTerms);
    if (seller.iban) paragraph('IBAN : ' + seller.iban + (seller.bic ? '   ·   BIC : ' + seller.bic : ''));
  }
  if (invoiceKinds.includes(doc.kind) && buyer.type !== 'person') {
    paragraph(seller.discountTerms);
    paragraph('Retard de paiement : ' + seller.penalty + '. Indemnité forfaitaire de 40 € pour frais de recouvrement.');
  }
  paragraph(seller.legal);
  if (doc.kind === 'quote') {
    y += 13;
    paragraph('Bon pour accord · Date et signature', { bold: true });
  }
  const objects = [null, null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  const logoId = logo ? objects.push(Buffer.concat([
    Buffer.from('<< /Type /XObject /Subtype /Image /Width ' + logo.width + ' /Height ' + logo.height +
      ' /ColorSpace /' + (logo.components === 3 ? 'DeviceRGB' : 'DeviceGray') +
      ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + logo.bytes.length + ' >>\nstream\n'),
    logo.bytes, Buffer.from('\nendstream')
  ])) : 0;
  const pageIds = [];
  pages.forEach((content, index) => {
    content.push(pale + ' rg 40 37 515 1 re f');
    content.push(soft + ' rg BT /R 8 Tf 1 0 0 1 40 24 Tm (' + pdfText(heading) + ') Tj ET');
    content.push(soft + ' rg BT /R 8 Tf 1 0 0 1 508 24 Tm (' + (index + 1) + ' / ' + pages.length + ') Tj ET');
    const stream = content.join('\n');
    const streamId = objects.push('<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + '\nendstream');
    pageIds.push(objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ' +
      streamId + ' 0 R /Resources << /Font << /R 3 0 R /B 4 0 R >>' +
      (logoId ? ' /XObject << /Logo ' + logoId + ' 0 R >>' : '') + ' >> >>'));
  });
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = '<< /Type /Pages /Count ' + pageIds.length + ' /Kids [' + pageIds.map(id => id + ' 0 R').join(' ') + '] >>';
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let length = chunks[0].length;
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(length);
    const data = Buffer.concat([Buffer.from((index + 1) + ' 0 obj\n'), Buffer.from(object), Buffer.from('\nendobj\n')]);
    chunks.push(data);
    length += data.length;
  });
  chunks.push(Buffer.from('xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' +
    offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + length + '\n%%EOF\n'));
  return Buffer.concat(chunks);
}

module.exports = { createPdf };
