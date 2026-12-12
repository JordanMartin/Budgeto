# Budgeto

Application de budget pour un foyer : import des relevés bancaires, transactions catégorisées, analyse des dépenses et revenus, pilotage du mois (charges fixes, enveloppes, projets, épargne). Plusieurs membres, chacun avec sa connexion par passkey. Aucune donnée propre à un foyer n'est en dur : une installation neuve démarre sans personne, sans compte ni marchand au carnet, avec des catégories par défaut que le foyer renomme, fusionne ou supprime à sa guise. À la création d'un espace (ou à l'inscription), on choisit le jeu de départ : « Personnel ou foyer », ou « Professionnel » (chiffre d'affaires, achats, sous-traitance, locaux, personnel, TVA et cotisations…), pour suivre le compte d'une entreprise ou d'un indépendant.

## Fonctionnement

**Import.** L'écran Import liste les sources du foyer et un catalogue pour en ajouter : connexion bancaire par Enable Banking (agrégateur DSP2, la plupart des banques européennes), synchronisation Qonto par API, exports CSV Boursorama (variantes « comptes courants » et « livrets »). Connecter ou retirer une source est réservé aux membres qui gèrent le foyer ; tout membre synchronise. L'aperçu signale les comptes et cartes inconnus, à configurer avant d'importer ; chaque import est tracé et annulable, les doublons sont écartés par empreinte. Une fois importées, les opérations ne dépendent plus de la banque : la catégorie donnée par la source (texte Bourso, code Qonto, code commerçant MCC transmis par Enable Banking) est traduite par une table de correspondances par source, livrée pré-remplie vers les catégories par défaut et corrigeable dans Catégories › Correspondances d'import ; un code jamais vu reste « à associer », avec une suggestion. Les catégories techniques de la banque (règlement du débit différé, crédit carte, virements reçus ou émis, mouvements internes, épargne) ne sont pas reprises.

**Rapprochements.** Débit différé (les achats carte comptent à leur date d'achat, la ligne de règlement est rapprochée), transferts entre comptes appariés, contrôle des soldes. Les écarts remontent dans Anomalies.

**Foyer et membres.** Les personnes du foyer se déclarent dans Configuration. Chaque compte a ses titulaires (plusieurs = compte joint) et chaque carte son porteur : chaque opération est ainsi rattachée à une personne, ou « partagée ». Un membre se connecte avec sa passkey ; les membres qui gèrent le foyer invitent les autres. Vue **Foyer** (tous les comptes visibles) ou **Moi** (ses opérations). Les titulaires choisissent la visibilité de chaque compte pour les autres membres : tout, totaux seulement, ou privé (appliqué côté serveur).

**Frontière du foyer.** Un virement entre deux comptes du périmètre regardé est neutre ; ce qui en sort ou y entre (compte privé d'un autre membre, compte externe) est une dépense ou un revenu. Deux sortes de comptes externes : placement (PEA, assurance-vie… : solde saisi à la main, compte dans le patrimoine) et compte de passage (un compte qui sert à payer, comme un prêt : ce qu'on y verse est une dépense, avec une catégorie par défaut). Les placements peuvent être suivis par positions (quantités et cours saisis).

**Catégories.** Deux niveaux, avec icône et couleur. La catégorie d'une opération vient de son marchand : le libellé, débarrassé de la date, des numéros et du moyen de paiement, mène à un tiers du carnet, qui porte une catégorie et d'éventuelles exceptions (selon le sens, le compte ou le montant). Un tiers peut aussi se reconnaître à des règles de libellé : « contient », « est exactement », « ne contient pas », combinées par « et » (contient « DURAND » et ne contient pas « REMBOURSEMENT ») ; une règle passe avant les libellés appris, et entre deux tiers la règle la plus précise l'emporte. La fiche montre, avant d'enregistrer, les opérations que les règles rattacheraient. Classer un tiers range toutes ses opérations, passées et à venir ; corriger une opération propose de l'apprendre « toujours ». Ce que l'application devine sans l'avoir appris reste une proposition, affichée en pointillé avec son origine : catégorie de la banque (correspondances d'import), annuaire d'enseignes livré avec l'application, mot du libellé. Les propositions comptent dans le budget et l'analyse, et se valident dans la revue : une ligne par tiers, les plus gros montants d'abord, au clavier (Entrée accepte, quelques lettres cherchent une autre catégorie, Ctrl+Z ou Cmd+Z annule ; « Tout accepter » valide d'un coup les propositions affichées). Un tiers généraliste peut être marqué « à chaque fois » : chacune de ses opérations passe par la revue. Une catégorie se supprime (ses opérations reviennent aux propositions, les tiers et enveloppes qui la citent sont supprimés) ou se fusionne dans une autre (opérations, marchands, enveloppes, charges fixes et sous-catégories passent sur la cible). Une opération peut être découpée en plusieurs catégories.

**Analyse.** Dépenses et revenus par mois et par catégorie, par personne, épargne, flux du foyer, avec un panneau de détail par mois ou par poste.

**Budget.** Pilotage du mois en pots : revenus fixes, charges fixes, enveloppes par catégorie, projets (montant visé, date facultative, part mise de côté chaque mois), épargne. Charges et revenus fixes sont reconnus par un motif de libellé et suivis échéance par échéance (payée, montant changé, à venir, absente), avec une répartition facultative entre les personnes. La détection propose les prélèvements et virements réguliers non suivis ; un paiement carte n'est proposé que s'il revient une fois par période au même montant (abonnement), pas les achats du quotidien. Un achat ponctuel au-delà d'un seuil se finance par un projet, s'étale sur quelques mois, se prend sur l'épargne ou reste dans le mois. Vue Année.

**Navigation.** Recherche rapide (Ctrl K / ⌘ K) : écrans, actions, catégories, comptes, charges et revenus fixes, projets, enveloppes et opérations. Raccourcis G puis une lettre pour changer d'écran.

## Premiers pas sur une installation neuve

1. Au premier lancement, créer sa passkey (le premier membre gère le foyer) et garder les codes de récupération.
2. Configuration → Foyer : ajouter chaque personne ; Configuration → Membres : inviter les autres.
3. Importer les relevés (ou connecter sa banque, Qonto) : chaque compte inconnu demande ses titulaires et sa visibilité, chaque carte son porteur.
4. Comptes : déclarer les comptes externes (placements, comptes de passage).
5. Catégories : associer les catégories de banque « à associer », ajuster les catégories par défaut, puis valider les tiers dans la revue (les plus gros montants d'abord).
6. Budget : valider les charges et revenus fixes détectés, poser les enveloppes, les projets et l'objectif d'épargne.

## Démarrer en local

```bash
npm install
npm run dev            # API sur :3000 (tsx watch) + front Vite sur :5173
npm run dev:https      # idem en https://localhost:5173 (certificat auto-signé), pour l'adresse de retour Enable Banking
```

Ouvrir http://localhost:5173 : au premier lancement, l'application demande de créer une passkey et affiche 10 codes de récupération à usage unique.

Des exports fictifs (perso, joint, livrets) se génèrent avec :

```bash
cd server && npx tsx scripts/demo-data.ts demo   # écrit demo/export-*.csv
```

## Commandes

| Commande | Rôle |
| --- | --- |
| `npm test` | Tests de l'API (import, rapprochements, authentification et membres, visibilité des comptes, carnet des tiers et catégories, statistiques, budget, charges fixes, projets) |
| `npm run typecheck` | Types de l'API et du front |
| `npm run build` | Build du front (`web/dist`) et de l'API (`server/dist`) |

## Organisation

- `server/` : API Fastify + SQLite (better-sqlite3, mode WAL). Migrations versionnées dans `server/migrations/`, appliquées au démarrage.
  - `src/domain/csv.ts`, `src/domain/qonto.ts`, `src/domain/enablebanking.ts` : lecture des exports Boursorama, synchronisation Qonto et Enable Banking, vers des lignes d'import neutres (nature d'opération comprise). Seuls ces fichiers connaissent la banque.
  - `src/domain/importer.ts` : aperçu, import tracé et annulable, empreintes de dédoublonnage.
  - `src/domain/matching.ts`, `src/domain/reconcile.ts` : rapprochement des règlements carte, appariement des transferts, contrôle des soldes, recalcul idempotent des types d'opération.
  - `src/domain/marchands.ts`, `src/domain/revue.ts`, `src/domain/annuaire.ts` : carnet des tiers et recalcul des catégories (`categorize`), revue par tiers, annuaire d'enseignes qui propose. `src/domain/rules.ts` : outils sur les libellés. `src/domain/categories.ts`, `src/domain/categorisation.ts` : création, suppression et fusion des catégories, vue d'ensemble.
  - `src/domain/categories-defaut.ts` : jeux de catégories installés dans un espace neuf, personnel ou professionnel (clés stables, distinctes d'un jeu à l'autre) ; `src/domain/correspondances.ts` : correspondances des catégories d'import par source (associations livrées, dictionnaire de libellés, choix de l'utilisateur) ; `src/domain/mcc.ts` : codes commerçant.
  - `src/domain/personnes.ts` : personne de chaque opération (porteur de carte, titulaire du compte).
  - `src/domain/recurring.ts` : charges et revenus fixes (rattachement par motif, échéances, alertes, détection, répartition).
  - `src/domain/stats.ts`, `src/domain/budgets.ts`, `src/domain/pilotage.ts`, `src/domain/dashboard.ts` : analyse, enveloppes, pilotage du mois et de l'année, accueil. Ils lisent la vue SQL `ligne_budget` (une ligne par opération, ou par part, avec la frontière du foyer).
  - `src/domain/placements.ts`, `src/domain/splits.ts`, `src/domain/suppression.ts` : positions des placements, découpage, suppression d'un compte.
  - `src/acces.ts` : visibilité des comptes pour le membre connecté (fonction SQL `acces(account_id)`). Toute lecture d'opérations filtre dessus.
  - `src/auth.ts`, `src/membres.ts` : passkeys WebAuthn, codes de récupération, sessions, invitations. Toutes les routes métier exigent une session.
- `web/` : React + Vite. `src/ds/` reprend le design system (tokens et composants), icônes Lucide.

## Variables d'environnement (API)

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `ORIGIN` | `http://localhost:5173` | URL exacte vue par le navigateur, vérifiée par WebAuthn. En https, le cookie de session passe en `Secure`. |
| `RP_ID` | nom d'hôte de `ORIGIN` | Domaine des passkeys. |
| `SETUP_TOKEN` | tiré au démarrage | Code à saisir pour créer le premier compte (gestionnaire du foyer). Non défini sur un vrai domaine : un code est tiré à chaque démarrage et écrit dans les logs de l'API tant qu'aucune passkey n'existe. Inutile sur localhost. |
| `SECRETS_KEY` | fichier `secrets.key` à côté de la base | Clé (32 octets en base64, ex. `openssl rand -base64 32`) qui chiffre en base la clé secrète Qonto et la clé privée Enable Banking. À définir et à conserver hors des sauvegardes de la base : sans elle, une sauvegarde ne livre pas ces secrets. La changer oblige à ressaisir ces secrets. |
| `DB_FILE` | `data/budgeto.db` | Fichier SQLite. |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Écoute de l'API. |
| `ENABLE_BANKING_APP_ID` + `ENABLE_BANKING_PRIVATE_KEY` (ou `ENABLE_BANKING_PRIVATE_KEY_FILE`) | | Application Enable Banking du foyer (sinon saisie dans l'écran Import). Déclarer l'adresse de retour `ORIGIN/retour-banque` dans l'application (en production Enable Banking n'accepte que https : en local, `npm run dev:https` et `https://localhost:5173/retour-banque` ; si localhost est refusé, `ORIGIN=https://budgeto.localtest.me:5173 npm run dev:https`, nom public qui pointe vers 127.0.0.1). `ENABLE_BANKING_API_URL` pour un faux serveur (`server/scripts/fake-enablebanking.ts`). |
| `QONTO_LOGIN` / `QONTO_SECRET_KEY` | | Clé API Qonto (sinon saisie dans l'écran Import). `QONTO_API_URL` et `QONTO_STAGING_TOKEN` pour le bac à sable. |

## Déploiement (Coolify)

`docker-compose.yml` : service `api` (Node, non exposé, volume `sqlite-data`) et service `web` (nginx, sert le front et transmet `/api/`). Un seul domaine, posé sur `web`. Définir `ORIGIN` avec l'URL https publique.

Sécurité de l'instance :

- Premier compte : saisir le code d'installation (`SETUP_TOKEN`, ou celui écrit dans les logs de `api` au démarrage).
- Identifiants Qonto et Enable Banking : de préférence en variables d'environnement Coolify. Saisis dans l'écran Import, ils sont stockés en clair dans la base, donc dans les sauvegardes.
- Pas de previews de pull request sur un dépôt public : elles exécuteraient le code de n'importe quelle PR sur le serveur.
- Les échecs de connexion (passkey, code de récupération, code d'installation, invitation) sont limités à 10 par adresse et 100 au total par quart d'heure.
- nginx ajoute les en-têtes de sécurité (`deploy/security-headers.conf` : CSP, HSTS, anti-iframe).

Essai local : `docker compose -f docker-compose.yml -f docker-compose.local.yml up --build`, puis http://localhost:8080.

Sauvegarde quotidienne (tâche planifiée Coolify sur `api`) : `node dist/cli/backup.js /data/db/backups 14`. Elle utilise l'API de sauvegarde SQLite (équivalent de `sqlite3 .backup`), sûre en mode WAL. Le fichier de sauvegarde fait foi, pas le snapshot du volume.
