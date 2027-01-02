# CapFacture 1.4

Logiciel de gestion commerciale en français. Il fonctionne sur un PC Windows dans Chrome, Edge ou un navigateur récent. Il peut aussi démarrer sur Mac ou Linux avec Node.js. Le serveur écoute uniquement sur l’adresse locale du poste. Les données sont enregistrées dans SQLite.

## Première ouverture

1. Extrais toute l’archive dans un dossier de ton choix.
2. Ouvre **DEMARRER-CapFacture.cmd**. Le logiciel nécessite Node.js 22.13 ou une version LTS plus récente. Chrome ou Edge doit être installé pour émettre les PDF Cartes. [Télécharger Node.js](https://nodejs.org/)
3. Garde la fenêtre de démarrage ouverte. Si ton navigateur ne s’ouvre pas automatiquement, saisis **http://127.0.0.1:4786/**.
4. Essaie les fonctionnalités dans l’espace de démonstration. Les PDF créés dans cet espace portent la mention « Démonstration ».
5. Pour démarrer ton activité, clique sur **Passer en mode réel** et complète **Paramètres**. Les deux espaces disposent de bases différentes et d’une numérotation propre.

### Mettre à jour depuis CapFacture 1.0, 1.1 ou 1.2

1. Sauvegarde la base depuis les paramètres de l’ancienne version, dans chaque espace où tu as saisi des données.
2. Ferme l’ancienne fenêtre de démarrage. Extrais la nouvelle archive dans un autre dossier.
3. Si tu utilises l’emplacement par défaut, copie le dossier `donnees` de l’ancienne version à côté du nouveau fichier `server.js`. Si tu utilises déjà `CAPFACTURE_DATA`, continue à indiquer le même dossier.
   Si tu avais utilisé l’installateur 1.2, le dossier de données est `%LOCALAPPDATA%\CapFacture\Donnees`. Ferme CapFacture et le processus de lancement avant de copier la base, ou utilise la sauvegarde SQLite de l’étape 1.
4. Lance le nouveau fichier **DEMARRER-CapFacture.cmd**. Les migrations SQLite s’appliquent à la première ouverture de chaque espace. La migration 2 ajoute les champs produit et l’historique des calculs. Depuis la 1.0, la migration 1 ajoute aussi les champs Clients.

Les produits gardent leurs identifiants, leurs anciens prix et leurs liens. Une fiche qui partageait déjà une référence, ou qui en était dépourvue, reçoit une référence interne générée. Les offres historiques conservent leur ancienne base de TVA. Pour les anciens particuliers, le nom d’affichage complet est repris dans « Nom ».

Démarrage en ligne de commande depuis le dossier du projet

```sh
node server.js
```

Paramètres d’exécution facultatifs

| Variable | Rôle |
|---|---|
| `CAPFACTURE_PORT` | Port local. Le port par défaut est 4786. |
| `CAPFACTURE_DATA` | Dossier des bases. Par défaut, il s’agit du dossier `donnees` à côté du serveur. |
| `CAPFACTURE_BROWSER` | Chemin de Chrome, Edge ou Chromium si le navigateur n’est pas à son emplacement habituel. |

## Utilisation

- **Tableau de bord.** Le classement trie les clients par montant HT facturé sur la période, avec les avoirs en déduction. Les indicateurs facturés incluent les factures d’acompte et de situation pour les montants déjà émis. Les soldes et retards couvrent toutes les dates. Les encaissements sont présentés séparément. Ces indicateurs servent au pilotage commercial.
- **Devis.** Choisis un client, saisis des lignes ou reprends ton catalogue, puis enregistre le brouillon. La nature de l’opération (biens ou services) se règle d’après les articles choisis. Les cases rares (TVA particulière, projet, livraison, garantie) sont dans « Plus d’options ». Si tu fermes un formulaire commencé, CapFacture demande confirmation avant d’effacer ta saisie. Une fois émis, télécharge le PDF. Après accord, enregistre sa date et la référence du devis signé ou du courriel reçu. Conserve la pièce justificative.
- **Factures.** Crée une facture directe, ou ouvre un devis accepté et clique sur **Transformer en facture**. Après un acompte ou une situation, ce bouton devient **Facturer le solde**. Un acompte applique un pourcentage aux lignes. Une situation facture l’avancement cumulé, global ou par ligne, après déduction des montants déjà émis. Le solde reprend ce qui reste par ligne et par taux. Un changement de régime fiscal depuis le devis demande une vérification avant d’émettre les factures dérivées.
- **Règlements et avoirs.** Enregistre plusieurs encaissements pour une même facture. Pour corriger une facture émise, crée un avoir partiel ou total. Si le client a déjà trop payé, enregistre le remboursement lorsqu’il est réalisé. Les factures échues avec solde apparaissent en retard. Le bouton **Envoyer une relance** prépare le message avec le solde et joint la facture.
- **Envoyer par e-mail.** Sur un devis, une facture ou un avoir émis, clique sur **Envoyer par e-mail**. Relis le destinataire, l’objet et le texte : le PDF gardé à l’émission est déjà joint. Rien ne part sans ton clic. La date d’envoi et l’adresse s’affichent sur le document et dans le journal. Le message est aussi dans les messages envoyés de Gmail.
- **Relier Gmail, une seule fois.** Active la validation en deux étapes de ton compte Google, puis crée un **mot de passe d’application** sur [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) et colle-le dans CapFacture. N’utilise pas ton mot de passe habituel. Windows chiffre ce mot de passe pour ta session. Il reste sur cet ordinateur, hors de la base et des sauvegardes. Si tu changes d’ordinateur ou de mot de passe Google, relie la boîte de nouveau. **Paramètres → Envoi par e-mail** permet de la changer ou de la retirer.
- **Catalogue.** Enregistre tes articles, prestations ou ouvrages avec leur prix HT, leur coût de revient et leur taux de TVA. Si une marchandise n’a pas de coût, le document indique « Coût à renseigner » à la place de la marge. L’estimation de marge des documents reste dans l’interface et le PDF client affiche uniquement tes prix de vente.
- **Tailles, couleurs et stock.** Dans la fiche d’une marchandise, écris ses tailles et ses couleurs, séparées par une virgule. Choisis **Sur commande, sans stock** pour une tenue fabriquée après l’accord du client, ou **J’ai des pièces en stock**. Compte tes pièces une première fois, puis utilise **Ajouter des pièces** à chaque réception et **Corriger le stock** après un comptage. Le stock baisse quand la vente est facturée en entier : un acompte seul ne le change pas. Un avoir total remet les pièces en stock, un avoir partiel ne le change pas. Une taille presque épuisée est signalée dans le catalogue et sur le tableau de bord.
- **Répartition par taille.** Dans un devis ou une facture, choisis le produit dans le catalogue et remplis les cases S, M, L… La quantité se calcule toute seule et la répartition est imprimée sous la désignation. Si la fiche n’a pas encore de tailles, clique sur **Ajouter les tailles** dans la ligne : elles seront gardées dans la fiche. Si tu ne connais pas encore la répartition, laisse les cases vides : tu pourras les remplir en transformant le devis en facture, sans changer la quantité acceptée.
- **Clients.** Choisis Particulier ou Professionnel à la création. Pour un professionnel, recherche le nom, le SIREN ou le SIRET et choisis l’établissement proposé. Le filtre Guadeloupe se règle dans le formulaire. La recherche dépend d’Internet et des données publiées par l’administration. Saisis le téléphone et l’e-mail à la main. Un doublon de SIRET ou d’e-mail demande une confirmation. Les fiches historiques de type Organisme public restent disponibles.
- **Fournisseurs.** Choisis le pays ou territoire, puis renseigne le contact et la devise habituelle. Le préremplissage par SIRET est disponible pour la France hexagonale et la Guadeloupe. Ajoute une référence d’achat depuis la fiche, et associe-la au produit du catalogue pour la comparer aux autres fournisseurs.
- **Offres fournisseurs.** Le taux de change indique combien d’euros vaut une unité de la devise. Le formulaire de l’offre permet une estimation manuelle des frais et l’ajustement des bases. Dans cette estimation manuelle, les taxes laissées vides sont signalées et omises. Pour un calcul par trajet avec contrôle des taux manquants, ouvre la fiche du produit lié.
- **Supprimer.** La corbeille est dans chaque liste et sur chaque fiche, avec une confirmation. Un brouillon de devis, de facture ou de bon de commande est supprimé définitivement. Un produit jamais vendu l’est aussi, avec ses offres fournisseur et ses calculs de prix. Un produit déjà vendu, une dépense payée ou une fiche encore liée à d’autres est archivé, et « Voir les archives » permet de le retrouver. La vente d’un produit est reconnue par sa désignation dans une facture émise ou un devis accepté. Un devis émis sans accord s’archive. Une facture émise reste conservée et s’annule avec un avoir.
- **Projets, dépenses et planning.** Rattache tes documents, dépenses et interventions à un projet. Le suivi affiche l’écart entre le montant facturé et les dépenses saisies. Suis les interventions par date, personne assignée et statut.
- **Exports.** Le journal des ventes, le livre des recettes et le journal des dépenses se téléchargent au format CSV avec filtre de dates. Les fichiers s’ouvrent dans un tableur. Ils servent au transfert des données vers ton cabinet ou ton outil comptable.
- **Paramètres.** Renseigne ton identité, ton régime fiscal, tes informations de paiement, tes mentions et ton logo. La date d’émission est calculée selon l’heure de Guadeloupe. Les devis et factures ont chacun leur série. Les acomptes, situations, soldes et avoirs partagent la série des factures. Le compteur continue d’une année à l’autre.

## Apparence et mises à jour

Le bouton **Couleurs**, en haut de chaque page, ouvre **Paramètres → Couleurs du logiciel**. Choisis un thème prêt à l’emploi, ou règle une par une la barre de gauche, la barre du haut, le fond de la page, le bandeau de l’accueil et les boutons. Chaque choix est enregistré tout de suite pour les deux espaces. La couleur des textes s’adapte pour rester lisible. Le thème « D’origine » remet les couleurs de départ.

L’installation Windows lit les Releases GitHub. Si une version est prête pendant que tu travailles, CapFacture affiche **Nouvelle version prête**. Enregistre ta saisie, puis clique sur **Redémarrer**. La version installée et la dernière vérification sont dans **Paramètres → Mises à jour**. En cas d’indisponibilité de GitHub, la version locale reste utilisable.

## Documents Cartes

- **Une seule page quand c’est possible.** Chaque information apparaît une fois. Le SIRET, l’immatriculation et le numéro de TVA de ton entreprise sont en pied de page. Le cadre Livraison s’affiche si l’adresse est distincte. Le SIREN du client professionnel figure sur les factures et les avoirs. L’espacement se resserre si cela évite une page de plus.
- **Ton entreprise et ton client.** Ton nom commercial se règle dans **Paramètres → Identité de l’entreprise** et s’affiche en haut du document. Si le client choisi a le même SIREN que ton entreprise, le brouillon le signale et l’émission est refusée.
- Dans **Paramètres → Apparence des documents · Cartes**, règle les deux couleurs et importe, remplace ou masque le logo. La mise en page conserve le contraste des textes sur les aplats. Les documents existants et les nouveaux reprennent ces réglages. Le bouton « Original émis » télécharge les octets conservés à l’émission, lorsqu’un original existe.
- Active la signature ou le paiement dans ces paramètres, puis saisis le **lien HTTPS individuel** fourni par ton prestataire dans le brouillon. Le QR code et le lien sont facultatifs. CapFacture enregistre les paiements et les décisions selon le flux habituel.
- **Vue destinataire** ouvre le document seul. Le bouton **Télécharger la vue HTML** fournit le même document sous forme de fichier à transmettre. Les polices sont intégrées et la page s’ouvre localement.
- Après règlement, **Copie PDF avec règlement** affiche « Payée » et sa date. Le PDF original reste téléchargeable à l’identique.
- Dans **Fournisseurs → fiche fournisseur → Nouveau bon de commande**, ajoute des lignes manuelles ou choisis un produit. Les offres doivent avoir la même devise que le bon. Remplis les tailles commandées si tu les connais. Les bons émis ont une série BC dédiée.
- **Commande reçue.** Quand le colis arrive, ouvre le bon de commande et clique sur **Reçue**. Vérifie les quantités et les tailles : le stock des produits suivis augmente et la dépense est créée dans la même action. Si le colis est incomplet, enregistre ce que tu as reçu, puis le reste plus tard. Pour une commande payée d’avance, **Ajouter la dépense** marche dès l’émission du bon. Une commande n’a qu’une seule dépense. **Annuler** retire du stock les pièces d’une réception saisie par erreur, sans changer la dépense.
- Pour une commande en devise, le montant en euros est proposé avec le taux et les frais de paiement de l’offre. Corrige-le avec le montant débité sur ton compte. Les taxes et frais payés au transporteur se notent à part, dans **Dépenses**.

## Fiche produit et prix de revient

1. Ouvre **Catalogue → Nouveau produit**. Indique le nom, la photo et la catégorie. Ta référence est facultative : sans elle, CapFacture crée ART-0001, ART-0002, etc.
2. Choisis le **fournisseur** dans la liste ou crée-le sur place avec « + Nouveau fournisseur ». Inscris sa référence, le lien de l’annonce, le prix d’achat, la devise, la quantité, la **livraison Alibaba ou fournisseur** et les **frais de paiement Alibaba ou banque**. Le coût d’une pièce s’affiche aussitôt, avant douane et taxes. Le code douanier, le code-barres, l’origine et l’unité sont dans « Plus d’options ».
3. Après l’enregistrement, la page **Prix et marge** pose trois questions : combien tu l’achètes, ce que tu paies en plus jusqu’à l’arrivée et combien tu le vends. L’achat est prérempli avec l’offre du fournisseur. La Guadeloupe et les particuliers sont proposés au départ. La France hexagonale et les professionnels s’ajoutent d’un clic.
   La livraison et les frais de paiement de la commande se saisissent dans la devise d’achat, comme sur la page de paiement. Les frais acceptent un montant ou un pourcentage du total payé, articles et livraison. La livraison entre dans la valeur en douane. Les frais de paiement s’ajoutent au coût, sans entrer dans la base des taxes. « Transport payé à part » sert seulement à un transporteur réglé hors de cette commande.
4. Pour la **douane et l’octroi de mer**, saisis les taux donnés par le transitaire ou choisis « J’ai le total payé ». Une case vide reprend le barème enregistré dans **Paramètres → Fiscalité des produits**. Sans barème, le coût reste provisoire et la page nomme ce qui manque. Mets 0 si une taxe ne s’applique pas. En franchise de TVA, indique aussi la TVA payée à l’import.
5. Le **résultat** reste affiché à côté : coût réel d’une pièce, prix conseillé, bénéfice par pièce et sur le lot. Les particuliers sont en TTC, les professionnels en HT. Le prix conseillé à ,90 ou ,99 est arrondi vers le haut et sa marge est recalculée.
6. **Utiliser ce prix** enregistre le calcul et met à jour le prix HT, le coût et la TVA de la fiche. Tes prochains devis et factures reprennent ces valeurs. Les documents existants ne changent pas. **Enregistrer le calcul** garde seulement le calcul, sans toucher au prix de la fiche.
7. « Plus de détails, pour ton comptable ou ton transitaire » contient l’assurance, les autres frais, les montants et bases réels, la TVA et le détail complet. Les anciens calculs restent dans « Calculs enregistrés », avec leurs taux et leurs montants d’origine.

Pour une expédition de l’Union européenne vers la Guadeloupe, coche « Marchandise déjà dédouanée dans l’UE » uniquement si ce statut s’applique. Saisis les frais locaux HT en récupération de TVA et TTC en franchise. Les octrois sont intégrés au coût et exclus de la base de TVA du modèle. La vente en France depuis le stock de Guadeloupe reprend le coût du calcul Guadeloupe, avec une TVA de départ à 0.

**Estimation, à confirmer avec le transitaire ou le comptable.** Les taux de douane et d’octroi de mer sont à renseigner selon le classement et la provenance. Les montants réels sont utilisables pour ajuster les assiettes de l’estimation à ton dossier.

## Sauvegarde et restauration

Avec l’installation Windows, CapFacture copie ton espace réel **chaque jour d’utilisation**, au démarrage puis toutes les heures si tes données ont changé. Les 30 derniers jours d’utilisation sont gardés dans `%LOCALAPPDATA%\CapFacture\Sauvegardes\Quotidiennes`. La date de la dernière copie est dans **Paramètres → Sauvegarde locale**. Ces copies sont sur le même ordinateur : garde aussi une copie ailleurs, par exemple sur une clé USB.

Dans **Paramètres**, clique sur **Sauvegarder la base**. Garde la copie téléchargée en dehors du dossier de l’application et protège-la comme tes fichiers clients.

Pour restaurer une sauvegarde, ferme CapFacture et crée un nouveau dossier de données vide. Place la sauvegarde dans ce dossier sous le nom `live.sqlite` pour l’espace réel ou `demo.sqlite` pour la démonstration. Démarre CapFacture avec `CAPFACTURE_DATA` pointant vers ce dossier. Contrôle les derniers documents et les règlements. Pour choisir de nouveau l’ancienne base, relance l’application avec son dossier de données initial.

Exemple dans PowerShell depuis le dossier de CapFacture

```powershell
$env:CAPFACTURE_DATA = "D:\CapFacture-restauration"
node server.js --open
```

## Périmètre de la version

CapFacture fonctionne avec un profil entreprise, sur un poste. La facturation est en euros. Les bons de commande peuvent utiliser la devise du fournisseur. Il inclut des contrôles de saisie, le verrouillage des pièces émises et un historique local. Pour un usage réel, vérifie les mentions de ton activité, les dates de l’opération et les taux applicables avec ton cabinet. Cette version est livrée sans certification fiscale ni connexion à une plateforme agréée. Les PDF sont des documents de facturation classiques. Les échanges réglementaires Factur-X, Chorus Pro et e-reporting passent par ta solution habilitée.

Les transactions de signature et de paiement se font chez le prestataire indiqué par le lien. L’accord et le règlement reçus se saisissent dans CapFacture. Les relances automatiques, le rapprochement bancaire, l’OCR, l’IA, le catalogue Batiprix, la gestion d’équipe et le portail client public demandent des intégrations.

Fonctions de référence étudiées dans la documentation publique de Costructor

- [Présentation et fonctions](https://costructor.co/)
- [Comparatif des offres](https://costructor.co/tarifs/)
- [Acomptes](https://support.costructor.co/fr/article/comment-creer-une-facture-dacompte-fllvsr/)
- [Situations](https://support.costructor.co/fr/article/comment-creer-une-facture-de-situation-1ptizga/)
- [Mentions de facturation, ministère de l’Économie](https://www.economie.gouv.fr/entreprises/factures-mentions-obligatoires)
- [Facturation électronique des micro-entreprises, DGFiP](https://www.impots.gouv.fr/sites/default/files/media/1_metier/2_professionnel/EV/2_gestion/290_facturation_electronique/facturation-electronique---depliant-microentreprises.pdf)
- [Documentation de l’API publique Recherche d’entreprises](https://recherche-entreprises.api.gouv.fr/docs/)
- [Douane, importer un bien dans un DROM](https://www.douane.gouv.fr/demarche/importer-un-bien-dans-un-drom)
- [Légifrance, octroi de mer et base de TVA](https://www.legifrance.gouv.fr/loda/id/JORFTEXT000000253374)
- [DGFiP, TVA et livraisons de biens d’un DOM vers la métropole](https://www.impots.gouv.fr/professionnel/questions/je-fais-une-livraison-de-marchandises-en-metropole-depuis-un-dom-dois-je)

## Code source et tests

Le serveur, les calculs, le stockage, le PDF et l’interface sont inclus. Aucune installation de paquet npm n’est nécessaire.

```sh
npm run build
npm test
```

Le build vérifie les scripts du serveur et de l’interface statique. Les tests utilisent des bases temporaires. Ils couvrent la facturation existante, la migration SQLite, les calculs des frais d’achat, les écrans et le préremplissage des entreprises par des réponses d’API simulées.

### Publier une version

Une hausse de la version de `package.json` sur `main` lance les tests, le rendu PDF et la compilation Windows. Après succès, GitHub Actions publie une Release `vX.Y.Z` avec `CapFacture-Windows-amd64.zip` et vérifie l’empreinte SHA-256 fournie par GitHub.

L’archive contient un dossier racine `CapFacture/` avec `package.json`, `server.js`, `lib/`, `public/` et les composants Windows. Le code de l’installeur et du contrôle des mises à jour est dans `windows/updater/`. Le lanceur du raccourci Bureau est dans `windows/lanceur/`. Les programmes installés sont séparés des bases SQLite dans `%LOCALAPPDATA%\CapFacture\Donnees` et les sauvegardes avant migration restent sur le poste, dans `Sauvegardes`.
