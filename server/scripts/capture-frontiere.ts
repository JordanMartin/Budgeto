/**
 * Base de démonstration pour les captures « frontière du foyer » (comptes perso, joint, compte de passage) :
 *   npx tsx scripts/capture-frontiere.ts fichier.db
 * Affiche un code de récupération par membre (Alex, Sam) pour ouvrir une session.
 */
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { definirEspaceParDefaut } from '../src/acces.js';
import { openDb } from '../src/db.js';
import { commitImport } from '../src/domain/importer.js';
import { categorize } from '../src/domain/rules.js';
import { reconcile } from '../src/domain/reconcile.js';
import { createAccount, createCard, csvBrut, personneId, type Line } from '../test/helpers.js';

const file = process.argv[2] ?? 'capture.db';
rmSync(file, { force: true });
const db = openDb(file);
definirEspaceParDefaut(db, 1);

const ALEX = '00040000031';
const SAM = '00040000032';
const JOINT = '00040000033';
const LDDS = '00040000034';
createAccount(db, { numero: ALEX, nom: 'Courant Alex', titulaires: ['Alex'] });
const sam = createAccount(db, { numero: SAM, nom: 'Courant Sam', titulaires: ['Sam'] });
const joint = createAccount(db, { numero: JOINT, nom: 'Compte joint', titulaires: ['Alex', 'Sam'] });
createAccount(db, { numero: LDDS, nom: 'LDDS commun', groupe: 'epargne', type: 'livret', titulaires: ['Alex', 'Sam'] });
db.prepare("UPDATE main.account SET visibilite = 'prive' WHERE id = ?").run(sam);
createCard(db, joint, '4810********6565', 'deferred', 'Alex');

const cat = (nom: string, parent?: number, couleur?: string) =>
  Number(db.prepare('INSERT INTO main.category (nom, parent_id, couleur) VALUES (?, ?, ?)').run(nom, parent ?? null, couleur ?? null).lastInsertRowid);
const logement = cat('Logement', undefined, '#3340c7');
const pret = cat('Prêt immobilier', logement);
const cera = createAccount(db, { nom: 'Prêt CERA', nature: 'external', motif: 'VIR CERA PRET', titulaires: ['Alex', 'Sam'], passage: true });
db.prepare("UPDATE main.account SET categorie_id = ?, institution = 'Crédit Agricole' WHERE id = ?").run(pret, cera);
createAccount(db, { nom: 'PEA Alex', nature: 'external', groupe: 'placement', type: 'pea', motif: 'VIR PEA ALEX', titulaires: ['Alex'] });
db.prepare("INSERT INTO main.balance_snapshot (account_id, date, montant, source) VALUES ((SELECT id FROM account WHERE nom = 'PEA Alex'), '2026-11-15', 320000, 'manual')").run();

const lines: Record<string, Line[]> = { [ALEX]: [], [SAM]: [], [JOINT]: [], [LDDS]: [] };
const add = (num: string, op: string, lib: string, amount: number, cat = '', parent = '') =>
  lines[num].push({ op, lib, amount, num, compte: 'BoursoBank', solde: 0, cat, parent });
for (const m of ['2026-10', '2026-11', '2026-12']) {
  add(ALEX, `${m}-01`, 'VIR SALAIRE ACME', 280000, 'Salaires', 'Revenus');
  add(SAM, `${m}-01`, 'VIR SALAIRE GLOBEX', 260000, 'Salaires', 'Revenus');
  add(ALEX, `${m}-02`, 'VIR VERS COMPTE JOINT', -120000);
  add(JOINT, `${m}-02`, 'VIR DE ALEX', 120000);
  add(SAM, `${m}-04`, 'VIR VERS COMPTE JOINT', -110000);
  add(JOINT, `${m}-04`, 'VIR SEPA SAM M. MOIS', 110000);
  add(JOINT, `${m}-03`, 'VIR CERA PRET', -85000);
  add(ALEX, `${m}-03`, 'PRLV MUTUELLE', -6000, 'Santé', 'Santé');
  if (m === '2026-12') continue;
  add(JOINT, `${m}-05`, 'PRLV EDF CLIENTS', -9600, 'Énergie', 'Logement');
  add(JOINT, `${m}-06`, 'PRLV LOYER GARAGE', -12000, 'Loyer', 'Logement');
  add(JOINT, `${m}-10`, 'VIR EPARGNE', -30000);
  add(LDDS, `${m}-10`, 'VIR EPARGNE', 30000);
  add(ALEX, `${m}-12`, 'VIR PEA ALEX', -20000);
  add(JOINT, `${m}-14`, 'CB CARREFOUR MKT', -18450, 'Courses', 'Alimentation');
  add(JOINT, `${m}-21`, 'CB CARREFOUR MKT', -22630, 'Courses', 'Alimentation');
  add(ALEX, `${m}-18`, 'CB FNAC', -8999, 'Multimédia', 'Shopping');
  add(SAM, `${m}-16`, 'CB SPORT 2000', -6400, 'Sport', 'Loisirs');
}
commitImport(db, Object.entries(lines).map(([num, l]) => ({ name: `${num}.csv`, content: csvBrut(l) })));
reconcile(db);
categorize(db);

for (const nom of ['Alex', 'Sam']) {
  const uid = Number(db.prepare('INSERT INTO utilisateur (nom, espace_id) VALUES (?, 1)').run(nom).lastInsertRowid);
  db.prepare('INSERT INTO membre (espace_id, utilisateur_id, personne_id, gestion) VALUES (1, ?, ?, 1)').run(uid, personneId(db, nom));
  const code = `capture${nom.toLowerCase()}`;
  db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update(code).digest('hex'), uid);
  // Passkey factice : l'application sort de l'écran de premier lancement.
  db.prepare('INSERT INTO credential (id, public_key, utilisateur_id) VALUES (?, ?, ?)').run(`capture-${uid}`, Buffer.from('x'), uid);
  console.log(nom, code);
}
db.close();
