'use strict';

const { DatabaseSync } = require('node:sqlite');
const { backup } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { dirname } = require('node:path');
const { migrate } = require('./migrations');

const tables = new Set(['clients', 'catalog', 'projects', 'expenses', 'tasks', 'settings', 'suppliers', 'purchaseRefs', 'taxRates', 'purchaseOrders']);
const modes = new Set(['demo', 'live']);

class Store {
  constructor(filename, mode) {
    if (!modes.has(mode)) throw new Error('Espace inconnu.');
    mkdirSync(dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS records (
        kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY (kind, id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, number TEXT UNIQUE,
        issued TEXT, state TEXT NOT NULL, data TEXT NOT NULL, decision TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY NOT NULL, invoice TEXT NOT NULL REFERENCES documents(id),
        data TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS counters (series TEXT PRIMARY KEY NOT NULL, value INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, action TEXT NOT NULL,
        entity TEXT NOT NULL, description TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS metadata (mode TEXT NOT NULL UNIQUE) STRICT;
      CREATE TABLE IF NOT EXISTS document_pdfs (id TEXT PRIMARY KEY NOT NULL, content BLOB NOT NULL) STRICT;
      CREATE TRIGGER IF NOT EXISTS keep_pdf_update BEFORE UPDATE ON document_pdfs
        BEGIN SELECT RAISE(ABORT,'PDF émis verrouillé'); END;
      CREATE TRIGGER IF NOT EXISTS keep_pdf_delete BEFORE DELETE ON document_pdfs
        BEGIN SELECT RAISE(ABORT,'PDF émis verrouillé'); END;
      CREATE TRIGGER IF NOT EXISTS immutable_document BEFORE UPDATE ON documents
        WHEN OLD.number IS NOT NULL AND (
          NEW.number IS NOT OLD.number OR NEW.data IS NOT OLD.data OR NEW.id IS NOT OLD.id
          OR NEW.issued IS NOT OLD.issued OR NEW.kind IS NOT OLD.kind
          OR OLD.state IN ('accepted','refused') OR OLD.kind <> 'quote'
          OR NEW.state NOT IN ('accepted','refused') OR NEW.decision IS NULL
        ) BEGIN SELECT RAISE(ABORT,'Document émis verrouillé'); END;
      CREATE TRIGGER IF NOT EXISTS keep_document BEFORE DELETE ON documents
        WHEN OLD.number IS NOT NULL BEGIN SELECT RAISE(ABORT,'Document émis verrouillé'); END;
      CREATE TRIGGER IF NOT EXISTS keep_audit_update BEFORE UPDATE ON audit
        BEGIN SELECT RAISE(ABORT,'Historique verrouillé'); END;
      CREATE TRIGGER IF NOT EXISTS keep_audit_delete BEFORE DELETE ON audit
        BEGIN SELECT RAISE(ABORT,'Historique verrouillé'); END;
      CREATE TRIGGER IF NOT EXISTS keep_payment_update BEFORE UPDATE ON payments
        BEGIN SELECT RAISE(ABORT,'Règlement verrouillé'); END;
      CREATE TRIGGER IF NOT EXISTS keep_payment_delete BEFORE DELETE ON payments
        BEGIN SELECT RAISE(ABORT,'Règlement verrouillé'); END;
    `);
    const existing = this.db.prepare('SELECT mode FROM metadata').all();
    if (existing.length && (existing.length !== 1 || existing[0].mode !== mode)) {
      this.db.close();
      throw new Error('La base ne correspond pas à cet espace.');
    }
    this.db.prepare('INSERT OR IGNORE INTO metadata (mode) VALUES (?)').run(mode);
    this.mode = mode;
    try { migrate(this); }
    catch (error) { this.db.close(); throw error; }
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  record(kind, id) {
    const row = this.db.prepare('SELECT data FROM records WHERE kind = ? AND id = ?').get(kind, id);
    return row ? JSON.parse(row.data) : null;
  }

  records(kind) {
    return this.db.prepare('SELECT data FROM records WHERE kind = ? ORDER BY rowid DESC')
      .all(kind).map(row => JSON.parse(row.data));
  }

  save(kind, data) {
    if (!tables.has(kind)) throw new Error('Type de fiche inconnu.');
    this.db.prepare(`INSERT INTO records (kind,id,data) VALUES (?,?,?)
      ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data`).run(kind, data.id, JSON.stringify(data));
    return data;
  }

  remove(kind, id) {
    this.db.prepare('DELETE FROM records WHERE kind = ? AND id = ?').run(kind, id);
  }

  calculation(id) {
    const row = this.db.prepare('SELECT data FROM product_calculations WHERE id=?').get(id);
    return row ? JSON.parse(row.data) : null;
  }

  appendCalculation(data) {
    this.db.prepare('INSERT INTO product_calculations(id,product_id,created,day,data) VALUES(?,?,?,?,?)')
      .run(data.id,data.productId,data.created,data.day,JSON.stringify(data));
    return data;
  }

  removeCalculations(productId) {
    this.db.prepare('DELETE FROM product_calculations WHERE product_id=?').run(productId);
  }

  latestCalculations() {
    return this.db.prepare(`SELECT data FROM product_calculations
      WHERE rowid IN (SELECT MAX(rowid) FROM product_calculations GROUP BY product_id)`).all()
      .map(row => JSON.parse(row.data));
  }

  calculationHistory() {
    return this.db.prepare('SELECT id, product_id AS productId, created, day FROM product_calculations ORDER BY rowid DESC').all();
  }

  appendStockMove(move) {
    this.db.prepare(`INSERT INTO stock_moves (id,product_id,size,color,qty,reason,day,created,document_id,origin_id,note)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(move.id, move.productId, move.size, move.color, move.qty, move.reason, move.day,
      new Date().toISOString(), move.documentId, move.originId, move.note);
  }

  stock() {
    return this.db.prepare(`SELECT product_id AS productId, size, color, SUM(qty) AS qty FROM stock_moves
      GROUP BY product_id, size, color`).all().map(row => ({ ...row }));
  }

  stockMoves() {
    return this.db.prepare(`SELECT id, product_id AS productId, size, color, qty, reason, day, document_id AS documentId,
      origin_id AS originId, note FROM stock_moves ORDER BY rowid DESC LIMIT 1000`).all().map(row => ({ ...row }));
  }

  stockMovesFor(column, id) {
    if (!['document_id','origin_id'].includes(column)) throw new Error('Lien de stock inconnu.');
    return this.db.prepare(`SELECT product_id AS productId, size, color, qty, reason, origin_id AS originId
      FROM stock_moves WHERE ${column} = ? ORDER BY rowid`).all(id).map(row => ({ ...row }));
  }

  hasStockMove(id) { return !!this.db.prepare('SELECT 1 FROM stock_moves WHERE id=?').get(id); }

  removeStock(productId) { this.db.prepare('DELETE FROM stock_moves WHERE product_id=?').run(productId); }

  unpack(row) {
    return row ? {
      ...JSON.parse(row.data), id: row.id, kind: row.kind, number: row.number, issued: row.issued,
      state: row.state, decision: row.decision ? JSON.parse(row.decision) : null
    } : null;
  }

  document(id) {
    return this.unpack(this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id));
  }

  documents() {
    return this.db.prepare('SELECT * FROM documents ORDER BY rowid DESC').all().map(row => this.unpack(row));
  }

  draft(id, kind, data) {
    this.db.prepare(`INSERT INTO documents (id,kind,state,data) VALUES (?,?,'draft',?)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE documents.number IS NULL`)
      .run(id, kind, JSON.stringify(data));
    return this.document(id);
  }

  discard(id) {
    this.db.prepare('DELETE FROM documents WHERE id = ? AND number IS NULL').run(id);
  }

  issue(id, kind, date, data) {
    const series = kind === 'quote' ? 'DEV' : 'FAC';
    const previous = this.db.prepare(`SELECT issued FROM documents WHERE number LIKE ?
      ORDER BY issued DESC LIMIT 1`).get(series + '-%');
    if (previous && previous.issued > date) throw new RangeError('La date précède le dernier document numéroté.');
    const value = this.nextCounter(series);
    const number = series + '-' + date.slice(0, 4) + '-' + String(value).padStart(5, '0');
    this.db.prepare(`UPDATE documents SET number=?, issued=?, state='issued', data=? WHERE id=?`)
      .run(number, date, JSON.stringify(data), id);
    this.log('Émission', id, number);
    return this.document(id);
  }

  nextCounter(series) {
    return this.db.prepare(`INSERT INTO counters (series,value) VALUES (?,1)
      ON CONFLICT(series) DO UPDATE SET value=value+1 RETURNING value`).get(series).value;
  }

  archivePdf(id, content) {
    this.db.prepare('INSERT INTO document_pdfs (id,content) VALUES (?,?)').run(id, content);
  }

  archivedPdfIds() {
    return new Set(this.db.prepare('SELECT id FROM document_pdfs').all().map(row => row.id));
  }

  archivedPdf(id) {
    return this.db.prepare('SELECT content FROM document_pdfs WHERE id=?').get(id)?.content;
  }

  decide(id, state, decision) {
    this.db.prepare('UPDATE documents SET state=?, decision=? WHERE id=?')
      .run(state, JSON.stringify(decision), id);
    return this.document(id);
  }

  payments() {
    return this.db.prepare('SELECT data FROM payments ORDER BY rowid DESC').all().map(row => JSON.parse(row.data));
  }

  pay(data) {
    this.db.prepare('INSERT INTO payments (id,invoice,data) VALUES (?,?,?)')
      .run(data.id, data.invoice, JSON.stringify(data));
    return data;
  }

  log(action, entity, description) {
    this.db.prepare('INSERT INTO audit (at,action,entity,description) VALUES (?,?,?,?)')
      .run(new Date().toISOString(), action, entity, description);
  }

  audit() {
    return this.db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 500').all();
  }

  // Dernier envoi de chaque document, lu dans le journal.
  mails() {
    return Object.fromEntries(this.db.prepare(`SELECT entity, action, at, description, MAX(id) FROM audit
      WHERE action IN ('E-mail envoyé','Relance envoyée') GROUP BY entity`).all().map(row =>
      [row.entity, { at: row.at, to: row.description.split(' · ').at(-1), reminder: row.action === 'Relance envoyée' }]));
  }

  backup(filename) { return backup(this.db, filename); }
}

module.exports = { Store, randomUUID };
