'use strict';

const { keyForReference, generatedReference } = require('./product-reference');
const latestVersion = 3;

function migrate(store) {
  store.transaction(() => {
    const version = store.db.prepare('PRAGMA user_version').get().user_version;
    if (version > latestVersion) throw new Error('Cette base nécessite une version plus récente de CapFacture.');
    if (version === 0) {
      store.db.exec(`
        UPDATE records SET data = json_insert(data,
          '$.firstName', '',
          '$.lastName', CASE WHEN json_extract(data, '$.type') = 'person' THEN json_extract(data, '$.name') ELSE '' END,
          '$.legalName', CASE WHEN json_extract(data, '$.type') <> 'person' THEN json_extract(data, '$.name') ELSE '' END,
          '$.tradeName', '',
          '$.siret', '',
          '$.ape', ''
        ) WHERE kind = 'clients';
        PRAGMA user_version = 1;
      `);
    }
    if (version < 2) {
      const products = store.records('catalog').reverse();
      const activeSuppliers = new Set(store.records('suppliers').filter(item => !item.archived).map(item => item.id));
      const offers = Map.groupBy(store.records('purchaseRefs').filter(item => !item.archived && activeSuppliers.has(item.supplierId)),
        item => item.productId);
      const reserved = new Set(products.map(product => keyForReference(product.sku)).filter(Boolean));
      const used = new Set();
      for (const product of products) {
        let code = (product.sku || '').trim();
        if (!code || used.has(keyForReference(code))) {
          const base = generatedReference(product.id);
          code = base;
          let suffix = 2;
          while (reserved.has(keyForReference(code)) || used.has(keyForReference(code))) code = base + '-' + suffix++;
        }
        const internalRefKey = keyForReference(code);
        used.add(internalRefKey);
        const options = offers.get(product.id);
        const defaultPurchaseId = options?.length === 1 ? options[0].id : '';
        store.save('catalog', {
          category:'', barcode:'', customsCode:'', origin:'', dispatch:'', defaultPurchaseId,
          ...product, internalRef:code, internalRefKey
        });
      }
      store.db.exec(`
        UPDATE records SET data=json_insert(data, '$.legacyVatBase', json('true')) WHERE kind='purchaseRefs';
        CREATE UNIQUE INDEX IF NOT EXISTS unique_product_reference
          ON records(json_extract(data,'$.internalRefKey')) WHERE kind='catalog';
        CREATE TABLE IF NOT EXISTS product_calculations (
          id TEXT PRIMARY KEY NOT NULL, product_id TEXT NOT NULL, created TEXT NOT NULL, day TEXT NOT NULL, data TEXT NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS product_calculations_product ON product_calculations(product_id);
        CREATE TRIGGER IF NOT EXISTS keep_product_calculation_update BEFORE UPDATE ON product_calculations
          BEGIN SELECT RAISE(ABORT,'Calcul enregistré verrouillé'); END;
        CREATE TRIGGER IF NOT EXISTS keep_product_calculation_delete BEFORE DELETE ON product_calculations
          BEGIN SELECT RAISE(ABORT,'Calcul enregistré verrouillé'); END;
        PRAGMA user_version=2;
      `);
    }
    if (version < 3) {
      // Un calcul enregistré reste verrouillé tant que son produit existe.
      store.db.exec(`
        DROP TRIGGER IF EXISTS keep_product_calculation_delete;
        CREATE TRIGGER keep_product_calculation_delete BEFORE DELETE ON product_calculations
          WHEN EXISTS (SELECT 1 FROM records WHERE kind='catalog' AND id=OLD.product_id)
          BEGIN SELECT RAISE(ABORT,'Calcul enregistré verrouillé'); END;
        PRAGMA user_version=3;
      `);
    }
  });
}

module.exports = { migrate };
