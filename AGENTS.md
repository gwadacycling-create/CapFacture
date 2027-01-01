# Consignes pour les agents de code

CapFacture est une application locale : serveur Node.js (`server.js`), logique métier dans `lib/`, interface sans framework dans `public/`, tests dans `test/`. Lis `LISEZ-MOI.md` avant de modifier un module.

## Commandes

- `npm run build` : vérifie les scripts.
- `npm test` : lance les tests. Le test de rendu PDF est ignoré si `CAPFACTURE_BROWSER` n'indique pas le chemin de Chrome, Edge ou Chromium.
- `node server.js` : démarre sur http://127.0.0.1:4786/

Le build et les tests doivent passer avant chaque proposition de modification.

## Règles

- Ce dépôt est public. N'ajoute jamais de base SQLite, de facture réelle, de donnée client, de clé ou de mot de passe. Les exemples restent fictifs.
- Interface, messages et documentation en français.
- Pas de nouvelle dépendance npm sans accord.
- Les données d’une pièce émise et son PDF original archivé restent intacts. Le PDF courant, l’impression et les vues Cartes appliquent uniquement les couleurs, le logo et sa taille actuels aux données figées. Une correction de la pièce passe par un avoir.
- Montants en centimes ou en décimal exact, avec les fonctions de `lib/money.js`. Jamais de calcul d'argent en nombre flottant.
- Un changement de structure de la base passe par une nouvelle migration dans `lib/migrations.js`, sans perte de données, avec un test.
- N'invente aucun taux de douane, d'octroi de mer ou de TVA.
- Travaille sur une branche et propose une pull request avec un résumé en français.
