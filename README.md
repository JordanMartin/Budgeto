# Budgeto

Budgeto fait deux choses : il reçoit vos opérations bancaires et vous aide à les classer. Le reste (analyse, budget) se lit sur ce classement. Plusieurs espaces séparés (personnel, professionnel…), chacun avec ses membres, connectés par passkey. Rien de propre à une personne ou à une banque n'est en dur : une installation neuve démarre vide, avec un jeu de catégories de départ.

## Fonctionnement

**Comptes.** L'écran Comptes réunit les sources et les comptes suivis : connexion bancaire par Enable Banking (agrégateur DSP2, la plupart des banques européennes), synchronisation Qonto par API, fichiers CSV (format Boursorama pour l'instant). À la connexion d'une banque, on choisit les comptes à suivre. Un import ne double jamais une opération déjà présente et peut être annulé. « Ne plus suivre » un compte supprime ses opérations.

**Classer.** L'écran À classer regroupe les opérations sans catégorie par libellé. Choisir une catégorie pour un libellé classe toutes ses opérations et crée la règle qui classera les suivantes ; on peut aussi cocher plusieurs libellés, ou plusieurs opérations, et leur donner une catégorie d'un coup. Les propositions (catégorie transmise par la banque, enseignes connues) ne sont jamais appliquées d'office : elles s'acceptent en un clic.

**Règles.** Une règle porte sur le libellé : « contient », « est exactement », « commence par », « ne contient pas », combinés par « et » dans un groupe et par « ou » entre les groupes, avec un sens (entrées, sorties ou les deux) et un compte facultatifs. Elle classe dans une catégorie, ou elle **ignore** l'opération. Quand plusieurs règles valent, la plus précise l'emporte. Un choix fait à la main n'est jamais remplacé par une règle.

**Ignorer.** Rien n'est neutralisé d'office. Un virement entre vos comptes, le relevé mensuel d'une carte à débit différé (les achats sont déjà importés un à un) : c'est vous qui les faites ignorer, à la main ou par une règle. Une opération ignorée reste visible, grisée, dans Transactions et ne compte ni en revenu ni en dépense.

**Catégories.** Deux niveaux, avec icône et couleur, rangés en trois familles : dépenses, revenus, épargne. La famille décide du côté où compte une opération : un remboursement rangé dans une catégorie de dépenses réduit cette dépense ; l'épargne est nette (versements moins retraits) et un retrait d'épargne ne compte jamais comme un revenu.

**Analyse.** Dépenses, revenus et épargne par mois et par catégorie, avec un panneau de détail par mois ou par poste.

**Budget.** Un diagramme de flux sur la période choisie : les revenus à gauche, les dépenses par catégorie, l'épargne et le reste à droite. Cliquer une branche montre ses sous-catégories et ses opérations.

**Espaces et membres.** Chaque espace a ses comptes, ses catégories et ses règles, étanches. On y invite quelqu'un en **édition** (tout faire) ou en **consultation** (tout voir, ne rien modifier).

**Navigation.** Recherche rapide (Ctrl K / ⌘ K) : écrans, catégories, comptes et opérations. Raccourcis G puis une lettre pour changer d'écran.

## Premiers pas sur une installation neuve

1. Au premier lancement, créer sa passkey et garder les codes de récupération. Le premier compte administre l'instance.
2. Ajouter ses comptes : connecter sa banque (ou Qonto) et choisir les comptes à suivre, ou importer un fichier CSV.
3. À classer : une catégorie par libellé, « Ignorer » pour les mouvements internes.
4. Lire l'Analyse et le Budget. L'Accueil rappelle ces étapes tant qu'elles ne sont pas faites.

## Démarrer en local

```bash
npm install
npm run dev            # API sur :3000 (tsx watch) + front Vite sur :5173
npm run dev:https      # idem en https://localhost:5173 (certificat auto-signé), pour l'adresse de retour Enable Banking
```

Ouvrir http://localhost:5173 : au premier lancement, l'application demande de créer une passkey et affiche 10 codes de récupération à usage unique.

Pour essayer sans connecter de banque, une base de démonstration (deux comptes, une carte, un an d'opérations fictives) :

```bash
DB_FILE=data/demo.db npm run demo -w server    # affiche un code de récupération
DB_FILE=data/demo.db npm run dev               # puis « Code de récupération » sur l'écran de connexion
```

## Commandes

| Commande | Rôle |
| --- | --- |
| `npm test` | Tests de l'API (import, règles, classement, statistiques, sources, rôles et étanchéité des espaces) |
| `npm run typecheck` | Types de l'API et du front |
| `npm run build` | Build du front (`web/dist`) et de l'API (`server/dist`) |

## Organisation

- `server/` : API Fastify + SQLite (better-sqlite3, mode WAL). Un seul schéma, `server/migrations/001_schema.sql`, appliqué au démarrage. Une base d'avant la refonte n'est pas reprise : elle est renommée à côté, et l'application repart d'une base vide.
  - `src/domain/csv.ts`, `src/domain/qonto.ts`, `src/domain/enablebanking.ts` : lecture des fichiers, synchronisation Qonto et Enable Banking, vers des lignes d'import neutres. Seuls ces fichiers connaissent la banque.
  - `src/domain/importer.ts` : import tracé et annulable, empreintes de dédoublonnage, création des comptes.
  - `src/domain/regles.ts` : règles de libellé (conditions, précision, application). `src/domain/libelles.ts` : libellé épuré qui regroupe les opérations.
  - `src/domain/transactions.ts` : liste filtrée, groupes à classer, classement, export CSV.
  - `src/domain/propositions.ts`, `src/domain/annuaire.ts`, `src/domain/mcc.ts` : propositions de catégorie (catégorie de la banque, enseignes, codes commerçant).
  - `src/domain/categories.ts`, `src/domain/categories-defaut.ts` : catégories et jeux de départ (personnel, professionnel).
  - `src/domain/stats.ts` : chiffres de l'Analyse et du Budget.
  - `src/acces.ts`, `src/schema-espaces.ts` : étanchéité des espaces (chaque requête ne voit que l'espace ouvert).
  - `src/auth.ts`, `src/espaces.ts`, `src/admin.ts` : passkeys WebAuthn, codes de récupération, sessions, invitations et rôles, espaces, administration de l'instance.
  - `src/sources.ts`, `src/routes.ts` : routes des sources et des données de l'espace.
- `web/` : React + Vite. `src/ds/` porte le design system (tokens et composants), icônes Lucide.

## Variables d'environnement (API)

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `ORIGIN` | `http://localhost:5173` | URL exacte vue par le navigateur, vérifiée par WebAuthn. En https, le cookie de session passe en `Secure`. |
| `RP_ID` | nom d'hôte de `ORIGIN` | Domaine des passkeys. |
| `SETUP_TOKEN` | tiré au démarrage | Code à saisir pour créer le premier compte (administrateur de l'instance). Non défini sur un vrai domaine : un code est tiré à chaque démarrage et écrit dans les logs de l'API tant qu'aucune passkey n'existe. Inutile sur localhost. |
| `SECRETS_KEY` | fichier `secrets.key` à côté de la base | Clé (32 octets en base64, ex. `openssl rand -base64 32`) qui chiffre en base la clé secrète Qonto et la clé privée Enable Banking. À définir et à conserver hors des sauvegardes de la base : sans elle, une sauvegarde ne livre pas ces secrets. La changer oblige à ressaisir ces secrets. |
| `INSCRIPTION_LIBRE` | non | `1` : chacun peut créer son compte et son espace sans lien d'inscription. Sinon l'administrateur de l'instance crée les liens dans Configuration. |
| `DB_FILE` | `data/budgeto.db` | Fichier SQLite. |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Écoute de l'API. |
| `ENABLE_BANKING_APP_ID` + `ENABLE_BANKING_PRIVATE_KEY` (ou `ENABLE_BANKING_PRIVATE_KEY_FILE`) | | Application Enable Banking de l'installation (sinon saisie dans l'écran Comptes). Déclarer l'adresse de retour `ORIGIN/retour-banque` dans l'application (en production Enable Banking n'accepte que https : en local, `npm run dev:https` et `https://localhost:5173/retour-banque` ; si localhost est refusé, `ORIGIN=https://budgeto.localtest.me:5173 npm run dev:https`, nom public qui pointe vers 127.0.0.1). `ENABLE_BANKING_API_URL` pour un faux serveur (`server/scripts/fake-enablebanking.ts`). |
| `QONTO_LOGIN` / `QONTO_SECRET_KEY` | | Clé API Qonto (sinon saisie dans l'écran Comptes). `QONTO_API_URL` et `QONTO_STAGING_TOKEN` pour le bac à sable. |

## Déploiement (Coolify)

`docker-compose.yml` : service `api` (Node, non exposé, volume `sqlite-data`) et service `web` (nginx, sert le front et transmet `/api/`). Un seul domaine, posé sur `web`. Définir `ORIGIN` avec l'URL https publique.

Sécurité de l'instance :

- Premier compte : saisir le code d'installation (`SETUP_TOKEN`, ou celui écrit dans les logs de `api` au démarrage).
- Identifiants Qonto et Enable Banking : de préférence en variables d'environnement Coolify. Saisis dans l'écran Comptes, ils sont chiffrés en base avec `SECRETS_KEY`.
- Pas de previews de pull request sur un dépôt public : elles exécuteraient le code de n'importe quelle PR sur le serveur.
- Les échecs de connexion (passkey, code de récupération, code d'installation, invitation) sont limités à 10 par adresse et 100 au total par quart d'heure.
- nginx ajoute les en-têtes de sécurité (`deploy/security-headers.conf` : CSP, HSTS, anti-iframe).

Essai local : `docker compose -f docker-compose.yml -f docker-compose.local.yml up --build`, puis http://localhost:8080.

Sauvegarde quotidienne (tâche planifiée Coolify sur `api`) : `node dist/cli/backup.js /data/db/backups 14`. Elle utilise l'API de sauvegarde SQLite (équivalent de `sqlite3 .backup`), sûre en mode WAL. Le fichier de sauvegarde fait foi, pas le snapshot du volume.
