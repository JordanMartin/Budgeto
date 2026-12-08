/**
 * Base de démonstration pour les captures de la colonne « Autre compte » (comptes de passage CERA et enfant,
 * retrait déposé sur le joint), sur la base des retouches du Budget :
 *   npx tsx scripts/capture-autre-compte.ts fichier.db
 * Données de juin à début décembre 2026. Codes de récupération : capturealex1 à capturealex299, de même pour Sam (usage unique).
 */
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { definirEspaceParDefaut } from '../src/acces.js';
import { openDb } from '../src/db.js';
import { commitImport } from '../src/domain/importer.js';
import { categorize } from '../src/domain/rules.js';
import { reconcile } from '../src/domain/reconcile.js';
import { setBudget } from '../src/domain/budgets.js';
import { createProjet, setObjectifEpargne } from '../src/domain/pilotage.js';
import { createRecurring } from '../src/domain/recurring.js';
import { createAccount, createCard, csvBrut, personneId, type Line } from '../test/helpers.js';

const file = process.argv[2] ?? 'capture.db';
rmSync(file, { force: true });
const db = openDb(file);
definirEspaceParDefaut(db, 1);

const ALEX = '00040000031';
const SAM = '00040000032';
const JOINT = '00040000033';
const LDDS = '00040000034';
const SAM2 = '00040000035';
const alex = createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
const sam = createAccount(db, { numero: SAM, nom: 'Courant Sam', titulaires: ['Sam'] });
const samPerso = createAccount(db, { numero: SAM2, nom: 'Compte perso Sam', titulaires: ['Sam'] });
const joint = createAccount(db, { numero: JOINT, nom: 'Compte joint', titulaires: ['Alex', 'Sam'] });
createAccount(db, { numero: LDDS, nom: 'LDDS commun', groupe: 'epargne', type: 'livret', titulaires: ['Alex', 'Sam'] });
// Courant Sam : visible en totaux seulement ; Compte perso Sam : privé.
db.prepare("UPDATE main.account SET visibilite = 'totaux' WHERE id = ?").run(sam);
db.prepare("UPDATE main.account SET visibilite = 'prive' WHERE id = ?").run(samPerso);
createCard(db, joint, '4810********6565', 'immediate', 'Alex');
// Comptes de passage : le CERA (reconnu par son motif), le compte de l'enfant (pas encore de motif).
const cera = createAccount(db, { nom: 'CERA prêt', nature: 'external', motif: 'VIR CERA', titulaires: ['Alex', 'Sam'], passage: true });
createAccount(db, { nom: 'Compte Léo', nature: 'external', passage: true });

const lines: Record<string, Line[]> = { [ALEX]: [], [SAM]: [], [JOINT]: [], [LDDS]: [], [SAM2]: [] };
const add = (num: string, op: string, lib: string, amount: number, cat = '', parent = '') =>
  lines[num].push({ op, lib, amount, num, compte: 'BoursoBank', solde: 0, cat, parent });
const mois = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
for (const m of mois) {
  const dec = m === '2026-12';
  add(ALEX, `${m}-01`, 'VIR SALAIRE ACME', 280000, 'Salaires', 'Revenus');
  add(SAM, `${m}-01`, 'VIR SALAIRE GLOBEX', 260000, 'Salaires', 'Revenus');
  add(ALEX, `${m}-02`, 'VIR VERS COMPTE JOINT', -120000);
  add(JOINT, `${m}-02`, 'VIR DE ALEX', 120000);
  add(SAM, `${m}-02`, 'VIR VERS COMPTE JOINT', -110000);
  add(JOINT, `${m}-02`, 'VIR SEPA SAM M. MOIS', 110000);
  add(JOINT, `${m}-03`, 'PRLV CREDIT IMMO', -95000, 'Prêt immobilier', 'Logement');
  add(ALEX, `${m}-03`, 'PRLV MUTUELLE', -6000, 'Santé', 'Santé');
  add(SAM, `${m}-03`, 'PRLV FREE MOBILE', -1999, 'Téléphone', 'Abonnements');
  add(SAM, `${m}-04`, 'PRLV ASSURANCE AUTO', -4800, 'Assurance', 'Transports');
  if (dec) continue;
  add(JOINT, `${m}-05`, 'PRLV EDF CLIENTS', -9600, 'Énergie', 'Logement');
  add(JOINT, `${m}-10`, 'VIR EPARGNE', -30000);
  add(LDDS, `${m}-10`, 'VIR EPARGNE', 30000);
  add(JOINT, `${m}-14`, 'CB CARREFOUR MKT', -18450, 'Courses', 'Alimentation');
  add(JOINT, `${m}-21`, 'CB CARREFOUR MKT', -22630, 'Courses', 'Alimentation');
  add(JOINT, `${m}-17`, 'CB BIOCOOP', -6420, 'Courses', 'Alimentation');
  add(ALEX, `${m}-18`, 'CB FNAC', -8999, 'Multimédia', 'Shopping');
  add(SAM, `${m}-16`, 'CB SPORT 2000', -6400, 'Sport', 'Loisirs');
  add(SAM2, `${m}-19`, 'CB MONOPRIX', -9000, 'Courses', 'Alimentation');
  add(SAM2, `${m}-01`, 'VIR SALAIRE FREELANCE', 50000, 'Salaires', 'Revenus');
}
for (const m of mois.slice(0, -1)) {
  add(JOINT, `${m}-06`, 'VIR CERA PRET HABITAT', -42000);
  add(ALEX, `${m}-12`, 'VIR ARGENT POCHE LEO', -3000);
}
add(SAM, '2026-11-20', 'RETRAIT DAB 20/11/26 PARIS', -5000);
add(JOINT, '2026-11-24', 'VERSEMENT ESPECES', 5000);
add(JOINT, '2026-12-02', 'CB CARREFOUR MKT', -14210, 'Courses', 'Alimentation');
add(JOINT, '2026-10-12', 'CB DARTY', -64900, 'Électroménager', 'Maison');
commitImport(db, Object.entries(lines).map(([num, l]) => ({ name: `${num}.csv`, content: csvBrut(l) })));
reconcile(db);
categorize(db);

const cat = (nom: string) => db.prepare('SELECT id FROM category WHERE nom = ?').pluck().get(nom) as number;
db.prepare('UPDATE main.account SET categorie_id = ? WHERE id = ?').run(cat('Prêt immobilier'), cera);
categorize(db);
setBudget(db, cat('Alimentation'), '2026-06', 50000);
setBudget(db, cat('Loisirs'), '2026-06', 10000);
setObjectifEpargne(db, '2026-06', 30000);
createProjet(db, { nom: 'Vélo', icone: 'bike', montant: 120000, part: 10000, mois_debut: '2026-09' });
createProjet(db, { nom: 'Cadeaux de Noël', icone: 'gift', montant: 40000, part: 8000, mois_debut: '2026-08', mois_cible: '2026-12' });
const ch = (nom: string, valeur: string, account: number, montant: number, category: string, jour: number) =>
  createRecurring(db, { nom, libelle_op: 'contient', libelle_valeur: valeur, account_id: account, montant_attendu: montant, category_id: cat(category), jour, periodicite: 'mensuel' });
ch('Crédit immobilier', 'CREDIT IMMO', joint, 95000, 'Prêt immobilier', 3);
ch('Électricité', 'EDF CLIENTS', joint, 9600, 'Énergie', 5);
ch('Mutuelle', 'MUTUELLE', alex, 6000, 'Santé', 3);
ch('Free Mobile', 'FREE MOBILE', sam, 1999, 'Téléphone', 3);
ch('Assurance auto', 'ASSURANCE AUTO', sam, 4800, 'Assurance', 4);
createRecurring(db, { nom: 'Salaire Alex', libelle_op: 'contient', libelle_valeur: 'SALAIRE ACME', account_id: alex, montant_attendu: 280000, jour: 1, sens: 'credit' });
createRecurring(db, { nom: 'Salaire Sam', libelle_op: 'contient', libelle_valeur: 'SALAIRE GLOBEX', account_id: sam, montant_attendu: 260000, jour: 1, sens: 'credit' });

for (const nom of ['Alex', 'Sam']) {
  const uid = Number(db.prepare('INSERT INTO utilisateur (nom, espace_id) VALUES (?, 1)').run(nom).lastInsertRowid);
  db.prepare('INSERT INTO membre (espace_id, utilisateur_id, personne_id, gestion) VALUES (1, ?, ?, 1)').run(uid, personneId(db, nom));
  for (let i = 0; i < 300; i++) {
    const code = `capture${nom.toLowerCase()}${i || ''}`;
    db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update(code).digest('hex'), uid);
  }
  db.prepare('INSERT INTO credential (id, public_key, utilisateur_id) VALUES (?, ?, ?)').run(`capture-${uid}`, Buffer.from('x'), uid);
  console.log(nom, `capture${nom.toLowerCase()}[1-299]`);
}
db.close();
