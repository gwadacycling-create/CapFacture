# CapFacture

Logiciel de gestion commerciale en français pour les petites entreprises de Guadeloupe et de France : devis, factures, acomptes, avoirs, clients, fournisseurs, bons de commande, fiches produit, octroi de mer et marges.

CapFacture fonctionne en local sur ton ordinateur. Les données restent dans une base SQLite et ne font pas partie de ce dépôt.

## Démarrer

Il faut [Node.js](https://nodejs.org/) 22.13 ou plus récent. Aucun paquet npm n'est à installer.

```sh
node server.js --open
```

Sous Windows, tu peux aussi ouvrir `DEMARRER-CapFacture.cmd`.

## Vérifier

```sh
npm run build
npm test
```

Le guide complet est dans [LISEZ-MOI.md](LISEZ-MOI.md).
