/**
 * Base de démonstration pour les captures du tri des opérations sans catégorie :
 *   npx tsx scripts/capture-tri.ts fichier.db
 * Catégories et règles de base, et des opérations sans catégorie de banque (comme une synchronisation DSP2).
 * Codes de récupération : capturealex, capturealex1 à capturealex299.
 */
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { installerCategoriesParDefaut } from '../src/domain/categories-defaut.js';
import { commitImport } from '../src/domain/importer.js';
import { installerReglesDeBase } from '../src/domain/regles-base.js';
import { categorize } from '../src/domain/rules.js';
import { createAccount, csvBrut, personneId, type Line } from '../test/helpers.js';

const file = process.argv[2] ?? 'capture.db';
rmSync(file, { force: true });
const db = openDb(file);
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
}
carte(PERSO, '2026-11-27', 'DECATHLON', -8999);
carte(PERSO, '2026-10-02', 'CASTORAMA', -14590);
commitImport(db, [{ name: 'demo.csv', content: csvBrut(lines) }]);
installerReglesDeBase(db);
categorize(db);

for (const nom of ['Alex']) {
  const uid = Number(db.prepare('INSERT INTO utilisateur (personne_id, gestion) VALUES (?, 1)').run(personneId(db, nom)).lastInsertRowid);
  for (let i = 0; i < 300; i++) {
    const code = `capture${nom.toLowerCase()}${i || ''}`;
    db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update(code).digest('hex'), uid);
  }
  db.prepare('INSERT INTO credential (id, public_key, utilisateur_id) VALUES (?, ?, ?)').run(`capture-${uid}`, Buffer.from('x'), uid);
}
db.close();
