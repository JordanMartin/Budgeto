/**
 * Base de démonstration pour les captures de la revue des catégories et du carnet de marchands :
 *   npx tsx scripts/capture-carnet.ts fichier.db
 * Catégories par défaut, des opérations sans catégorie de banque (comme une synchronisation DSP2), et un
 * carnet déjà commencé : quelques marchands validés, une exception, un marchand « à chaque fois ».
 * Codes de récupération : capturealex, capturealex1 à capturealex299.
 */
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { definirEspaceParDefaut } from '../src/acces.js';
import { openDb } from '../src/db.js';
import { installerCategoriesParDefaut } from '../src/domain/categories-defaut.js';
import { commitImport } from '../src/domain/importer.js';
import { categorize, createMarchand } from '../src/domain/marchands.js';
import { createAccount, csvBrut, personneId, type Line } from '../test/helpers.js';

const file = process.argv[2] ?? 'capture.db';
rmSync(file, { force: true });
const db = openDb(file);
definirEspaceParDefaut(db, 1);
installerCategoriesParDefaut(db);

const PERSO = '00040000051';
const JOINT = '00040000052';
createAccount(db, { numero: PERSO, nom: 'Courant Alex', titulaires: ['Alex'] });
createAccount(db, { numero: JOINT, nom: 'Joint', titulaires: ['Alex', 'Sam'] });

const lines: Line[] = [];
const op = (num: string, d: string, lib: string, amount: number) => lines.push({ op: d, lib, amount, num, compte: 'Courant', solde: 0, cat: '', parent: '' });
const carte = (num: string, d: string, shop: string, amount: number) => op(num, d, `CARTE ${d.slice(8, 10)}/${d.slice(5, 7)}/26 ${shop}`, amount);
let seed = 7;
const rnd = (a: number, b: number) => {
  seed = (seed * 9301 + 49297) % 233280;
  return Math.round(a + (seed / 233280) * (b - a));
};
for (const m of ['06', '07', '08', '09', '10', '11']) {
  op(PERSO, `2026-${m}-01`, 'VIR INST ACME SAS', 320000);
  op(JOINT, `2026-${m}-05`, 'PRLV SEPA FONCIA GESTION', -96000);
  op(JOINT, `2026-${m}-08`, 'PRLV SEPA EDF CLIENTS PARTICULIERS', -rnd(9000, 13000));
  op(JOINT, `2026-${m}-12`, 'PRLV SEPA MAIF NIORT CEDEX', -6430);
  op(PERSO, `2026-${m}-20`, 'PRLV SEPA FREE TELECOM', -2999);
  op(PERSO, `2026-${m}-15`, 'VIR VIREMENT PAPA', 5000);
  op(PERSO, `2026-${m}-16`, 'VIR SEPA VERS JOINT', -80000);
  op(JOINT, `2026-${m}-16`, 'VIR SEPA DEPUIS COURANT ALEX', 80000);
  for (const day of ['03', '10', '17', '24']) {
    carte(JOINT, `2026-${m}-${day}`, 'GRAND FRAIS', -rnd(3000, 9000));
    carte(PERSO, `2026-${m}-${day}`, 'AUCHAN.FR', -rnd(4000, 12000));
  }
  carte(PERSO, `2026-${m}-06`, 'AMAZON PAYMENTS', -rnd(1500, 6000));
  carte(PERSO, `2026-${m}-09`, 'MGP VINTED', -rnd(800, 3500));
  carte(JOINT, `2026-${m}-11`, 'FOURNIL DE BULLY', -rnd(400, 1200));
  carte(JOINT, `2026-${m}-13`, 'GASTALDI ORSOLANI', -rnd(1500, 4000));
  carte(PERSO, `2026-${m}-14`, 'SPOTIFY', -1199);
  carte(PERSO, `2026-${m}-19`, 'PISCINE MUNICIPALE', -480);
  carte(JOINT, `2026-${m}-21`, 'LE BISTROT DU PORT', -rnd(3000, 7000));
  carte(PERSO, `2026-${m}-23`, 'ATMB PEAGE', -rnd(800, 2500));
  op(PERSO, `2026-${m}-25`, `VIR SEPA M DURAND PARKING ${m}/2026`, -9000);
}
op(PERSO, '2026-09-26', 'VIR SEPA M DURAND REGULARISATION 2025', -2350);
op(PERSO, '2026-11-26', 'VIR SEPA M DURAND REMBOURSEMENT DINER', -4200);
carte(PERSO, '2026-11-27', 'DECATHLON', -8999);
carte(PERSO, '2026-10-02', 'CASTORAMA', -14590);
commitImport(db, [{ name: 'demo.csv', content: csvBrut(lines) }]);
const cle = (k: string) => db.prepare('SELECT category_id FROM category_cle WHERE cle = ?').pluck().get(k) as number;
createMarchand(db, { nom: 'Loyer (Foncia)', alias: ['FONCIA GESTION'], categorie_id: cle('logement.loyer'), origine: 'revue' });
createMarchand(db, { nom: 'Auchan', enseigne: 'Auchan', alias: ['AUCHAN.FR'], categorie_id: cle('alimentation.courses'), origine: 'revue', exceptions: [{ montant_max: 5000, categorie_id: cle('transports.carburant') }] });
createMarchand(db, { nom: 'Free', enseigne: 'Free', alias: ['FREE TELECOM'], categorie_id: cle('abonnements.internet'), origine: 'correction' });
createMarchand(db, { nom: 'Amazon', enseigne: 'Amazon', alias: ['AMAZON PAYMENTS'], a_chaque_fois: true, origine: 'revue' });
// Un tiers reconnu par des règles de libellé.
createMarchand(db, { nom: 'Sport', categorie_id: cle('loisirs.sport'), origine: 'manuel', conditions: [[{ op: 'contient', valeur: 'PISCINE' }], [{ op: 'contient', valeur: 'DECATHLON' }]] });
db.prepare("UPDATE main.\"transaction\" SET category_id = ?, category_source = 'manual' WHERE libelle_brut LIKE '%AMAZON%' AND date_op < '2026-09-01'").run(cle('shopping.maison'));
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
