/**
 * Base de démonstration pour les captures des catégories par défaut et des correspondances d'import :
 *   npx tsx scripts/capture-correspondances.ts fichier.db
 * Catégories par défaut, un import CSV Bourso (dont des catégories inconnues), des opérations Qonto et des
 * paiements carte avec code commerçant. Codes de récupération : capturealex, capturealex1 à capturealex299.
 */
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { definirEspaceParDefaut } from '../src/acces.js';
import { openDb } from '../src/db.js';
import { installerCategoriesParDefaut } from '../src/domain/categories-defaut.js';
import { commitImport, commitSources } from '../src/domain/importer.js';
import { definirCorrespondance } from '../src/domain/correspondances.js';
import { categorize } from '../src/domain/rules.js';
import type { CsvRow } from '../src/domain/csv.js';
import { createAccount, createCard, csvBrut, personneId, type Line } from '../test/helpers.js';

const file = process.argv[2] ?? 'capture.db';
rmSync(file, { force: true });
const db = openDb(file);
definirEspaceParDefaut(db, 1);
installerCategoriesParDefaut(db);

const PERSO = '00040000051';
const IBAN_PRO = 'FR7616958000010000000000052';
const perso = createAccount(db, { numero: PERSO, nom: 'Courant Alex', titulaires: ['Alex'] });
createAccount(db, { numero: IBAN_PRO, iban: IBAN_PRO, nom: 'Qonto pro', titulaires: ['Alex'] });
createCard(db, perso, '4810********9211', 'immediate', 'Alex');

const lines: Line[] = [];
const carte = (d: string, shop: string, amount: number, cat: string, parent: string) =>
  lines.push({ op: d, lib: `CARTE ${d.slice(8, 10)}/${d.slice(5, 7)}/26 ${shop} CB*9211`, amount, num: '4810********9211', compte: 'Carte', cat, parent });
const op = (d: string, lib: string, amount: number, cat: string, parent: string) => lines.push({ op: d, lib, amount, num: PERSO, compte: 'Courant', solde: 0, cat, parent });
for (const m of ['09', '10', '11']) {
  op(`2026-${m}-01`, 'VIR SEPA ACME SAS SALAIRE', 320000, 'Salaires', 'Revenus');
  op(`2026-${m}-05`, 'PRLV SEPA FONCIA GESTION', -96000, 'Loyer', 'Logement');
  op(`2026-${m}-08`, 'PRLV SEPA EDF CLIENTS PARTICULIERS', -11240, 'Électricité', 'Logement');
  op(`2026-${m}-20`, 'PRLV SEPA FREE MOBILE', -1999, 'Téléphone', 'Abonnements');
  op(`2026-${m}-15`, 'VIR VERS LIVRET A', -20000, 'Livrets', 'Épargne');
  carte(`2026-${m}-03`, 'CARREFOUR MARKET', -8450, 'Courses', 'Alimentation');
  carte(`2026-${m}-11`, 'LE PETIT BISTROT', -3850, 'Restaurants', 'Loisirs');
  carte(`2026-${m}-12`, 'TOTAL ENERGIES', -6200, 'Carburant', 'Transports');
  carte(`2026-${m}-14`, 'PHARMACIE DU CENTRE', -1890, 'Pharmacie', 'Santé');
  carte(`2026-${m}-18`, 'FNAC', -4999, 'Multimédia', 'Shopping');
  carte(`2026-${m}-22`, 'TRUFFAUT', -2490, 'Animaux', 'Vie quotidienne');
  carte(`2026-${m}-25`, 'LA POSTE', -620, 'Divers', 'Vie quotidienne');
}
carte('2026-11-27', 'STEAM PURCHASE', -1999, 'Jeux vidéo', 'Loisirs');
commitImport(db, [{ name: 'export-perso.csv', content: csvBrut(lines) }]);

const row = (i: number, d: string, lib: string, montant: number, categorie: string, source: 'qonto' | 'mcc'): CsvRow => ({
  line: i + 1, dateOp: d, dateValeur: d, libelle: lib, libelleSuggere: null, categorie, categorieParente: null, sourceCategorie: source, montant,
  commentaire: null, numero: IBAN_PRO, libelleCompte: 'Qonto pro', solde: null, pointage: null, isCard: false, last4: null, dateAchat: null,
  idExterne: `demo:${i}`, nature: montant < 0 ? 'carte' : 'virement', carteReglee: null,
});
const pro: [string, string, number, string][] = [
  ['2026-11-02', 'CB META ADS', -12000, 'marketing'],
  ['2026-11-04', 'CB OVH CLOUD', -2399, 'online_service'],
  ['2026-11-06', 'VIR CLIENT DUPONT FACTURE 2026-112', 180000, 'sales'],
  ['2026-11-09', 'CB PRET A MANGER', -1450, 'restaurant_and_bar'],
  ['2026-11-12', 'PRLV CABINET COMPTABLE', -9000, 'legal_and_accounting'],
  ['2026-11-16', 'CB WEWORK', -25000, 'office_rental'],
  ['2026-11-21', 'CB IMPRIMERIE MODERNE', -6400, 'manufacturing'],
];
commitSources(db, [{ name: 'Qonto', banque: 'Qonto', parsed: { rows: pro.map(([d, l, m, c], i) => row(i, d, l, m, c, 'qonto')), errors: [], format: 'qonto-api' } }]);

// Un choix de l'utilisateur : les déjeuners pro passent en cantine.
const cantine = db.prepare("SELECT category_id FROM category_cle WHERE cle = 'alimentation.cantine'").pluck().get() as number;
definirCorrespondance(db, 'qonto', 'restaurant_and_bar', { categoryId: cantine });
categorize(db);

for (const nom of ['Alex']) {
  const uid = Number(db.prepare('INSERT INTO utilisateur (nom, espace_id) VALUES (?, 1)').run(nom).lastInsertRowid);
  db.prepare('INSERT INTO membre (espace_id, utilisateur_id, personne_id, gestion) VALUES (1, ?, ?, 1)').run(uid, personneId(db, nom));
  for (let i = 0; i < 300; i++) {
    const code = `capture${nom.toLowerCase()}${i || ''}`;
    db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update(code).digest('hex'), uid);
  }
  db.prepare('INSERT INTO credential (id, public_key, utilisateur_id) VALUES (?, ?, ?)').run(`capture-${uid}`, Buffer.from('x'), uid);
}
db.close();
