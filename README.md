# Budgeto

Outil personnel de finances : import des exports CSV Boursorama, transactions filtrables, vue 360 des comptes, anomalies. Mono-utilisateur, protégé par passkey.

V2 : catégorisation automatique (règles, puis catégorie reprise du fichier à l’import, puis LLM sur les libellés inconnus ; une correction devient une règle), écran Analyse (dépenses et revenus par mois, par catégorie, épargne, contributions), budgets mensuels par catégorie, découpage d'une transaction en plusieurs catégories.

V3 : charges fixes. Chaque charge (loyer, électricité, abonnements…) est reconnue par un motif de libellé, comme une règle, puis rapprochée de ses opérations réelles échéance par échéance : payée, montant changé, à venir, pas encore importée ou absente. Les absences et changements de montant des 3 derniers mois remontent dans Anomalies. La détection propose les débits réguliers non suivis. Une répartition en % par personne montre ce que chacun paie, ce mois-ci et en moyenne mensuelle.

Écran Budget : les budgets par catégorie (« enveloppes ») et les charges fixes sont réunis sur un même écran, avec un total prévu du mois (charges fixes + enveloppes). Une opération rattachée à une charge fixe active ne compte pas dans les enveloppes ni dans les dépenses hors budget. Les anciens liens `#/budgets` et `#/charges` mènent à `#/budget`.

Placements (option d’un compte, dans l’écran Comptes : « Suivre par positions ») : sur un compte de placement (PEA, compte-titres, crypto, assurance-vie), on saisit la quantité détenue de chaque titre et ses cours à la main. La vue 360 valorise ces comptes par quantité × dernier cours + liquidités, et Anomalies signale les cours absents ou de plus de 31 jours. Pas d'achats, de ventes ni de PRU : on met la quantité à jour quand elle change. Les cours sont isolés par titre (`instrument.source_cours`) pour brancher une API plus tard.

Foyer et configuration : aucune donnée propre à un foyer n'est en dur. Les personnes du foyer (prénoms ou libellés) se déclarent dans Configuration ; elles servent de propriétaires de comptes (ou « Commun » pour un compte partagé), de contributeurs et de parts dans les charges fixes. Les contributions sont explicites : la règle automatique « virement d'un compte d'une personne vers un compte commun = contribution » (désactivable, avec la liste des liens qu'elle reconnaît) et des règles par début de libellé pour les virements venant de comptes non suivis. La catégorisation (règles, catégories de base) est une section de Configuration ; `#/categorisation` y mène. Les comptes et cartes (propriétaire, mode de débit, date de fin, comptes externes) se règlent sur l'écran Comptes. Une installation neuve démarre sans personne ni règle.

## Premiers pas sur une installation neuve

1. Configuration → Personnes du foyer : ajouter chaque membre.
2. Importer les exports CSV : chaque compte inconnu demande son propriétaire (une personne, ou « Commun »).
3. Configuration → Règles de contribution : ajouter une règle par libellé pour les virements reçus d'un compte non suivi.

## Démarrer en local

```bash
npm install
npm run dev            # API sur :3000 (tsx watch) + front Vite sur :5173
```

Ouvrir http://localhost:5173 : au premier lancement, l'application demande de créer une passkey et affiche 10 codes de récupération à usage unique.

Des exports fictifs (perso, joint, livrets) se génèrent avec :

```bash
cd server && npx tsx scripts/demo-data.ts demo   # écrit demo/export-*.csv
```

## Commandes

| Commande | Rôle |
| --- | --- |
| `npm test` | Tests de l'API (parseur, dédoublonnage, débit différé, transferts, soldes, authentification, règles, LLM simulé, découpage, statistiques, budgets, charges fixes) |
| `npm run typecheck` | Types de l'API et du front |
| `npm run build` | Build du front (`web/dist`) et de l'API (`server/dist`) |

## Organisation

- `server/` : API Fastify + SQLite (better-sqlite3, mode WAL, FTS5). Migrations versionnées dans `server/migrations/`, appliquées au démarrage.
  - `src/domain/csv.ts` : parseur des deux variantes d'export Bourso (brut et livret, ou réenregistré par Excel).
  - `src/domain/importer.ts` : aperçu, import tracé et annulable, empreintes de dédoublonnage.
  - `src/domain/matching.ts` : rapprochement des règlements carte, appariement des transferts, contrôle des soldes en date de valeur.
  - `src/domain/reconcile.ts` : recalcul idempotent des types (règlement carte, transfert interne, contribution, intérêts).
  - `src/domain/rules.ts` : règles de catégorisation et recalcul idempotent des catégories (`categorize`).
  - `src/domain/llm.ts` : suggestions de catégorie par l'API Claude pour les libellés inconnus (libellés masqués, une seule demande par libellé).
  - `src/domain/recurring.ts` : charges fixes (V3) : rattachement des transactions par motif (recalculé par `reconcile`, sauf rattachement manuel), échéances et statuts, alertes, détection, répartition entre les personnes.
  - `src/domain/placements.ts` : titres, quantités détenues, cours saisis, liquidités et valorisation des comptes de placement.
  - `src/domain/stats.ts`, `src/domain/budgets.ts`, `src/domain/splits.ts` : statistiques, budgets mensuels historisés, découpage. Tous lisent la vue SQL `ligne_budget` (une ligne par transaction, ou par part).
  - `src/auth.ts` : passkeys WebAuthn, codes de récupération, sessions. Toutes les routes métier exigent une session.
- `web/` : React + Vite. `src/ds/` reprend le design system V1 (tokens et composants), icônes Lucide.

## Variables d'environnement (API)

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `ORIGIN` | `http://localhost:5173` | URL exacte vue par le navigateur, vérifiée par WebAuthn. En https, le cookie de session passe en `Secure`. |
| `RP_ID` | nom d'hôte de `ORIGIN` | Domaine des passkeys. |
| `DB_FILE` | `data/budgeto.db` | Fichier SQLite. |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Écoute de l'API. |
| `ANTHROPIC_API_KEY` | — | Active les suggestions de catégorie par LLM (section Catégorisation de Configuration). Sans clé, tout le reste fonctionne. |
| `LLM_MODEL` | `claude-opus-5-5` | Modèle utilisé pour ces suggestions. |

## Déploiement (Coolify)

`docker-compose.yml` : service `api` (Node, non exposé, volume `sqlite-data`) et service `web` (nginx, sert le front et transmet `/api/`). Un seul domaine, posé sur `web`. Définir `ORIGIN` avec l'URL https publique.

Essai local : `docker compose -f docker-compose.yml -f docker-compose.local.yml up --build`, puis http://localhost:8080.

Sauvegarde quotidienne (tâche planifiée Coolify sur `api`) : `node dist/cli/backup.js /data/db/backups 14`. Elle utilise l'API de sauvegarde SQLite (équivalent de `sqlite3 .backup`), sûre en mode WAL. Le fichier de sauvegarde fait foi, pas le snapshot du volume.
