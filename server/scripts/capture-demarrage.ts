/**
 * Base neuve pour les captures du premier lancement guidé :
 *   npx tsx scripts/capture-demarrage.ts fichier.db dossier-csv
 * Crée un membre « gestion » sans personne (parcours de démarrage à faire), affiche son code de récupération
 * et écrit des exports CSV de démonstration (courant, joint, livret) dans dossier-csv.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { csvBrut, type Line } from '../test/helpers.js';

const file = process.argv[2] ?? 'capture.db';
const dir = process.argv[3] ?? 'capture-csv';
rmSync(file, { force: true });
const db = openDb(file);
const uid = Number(db.prepare('INSERT INTO utilisateur (personne_id, gestion) VALUES (NULL, 1)').run().lastInsertRowid);
db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update('capturealex').digest('hex'), uid);
db.prepare('INSERT INTO credential (id, public_key, utilisateur_id) VALUES (?, ?, ?)').run(`capture-${uid}`, Buffer.from('x'), uid);
db.close();

const COURANT = '00040000041';
const JOINT = '00040000043';
const lines: Line[] = [];
const LIB: Record<string, string> = { [COURANT]: 'COMPTE COURANT', [JOINT]: 'COMPTE JOINT' };
const SOLDE: Record<string, number> = { [COURANT]: 184250, [JOINT]: 96310 };
const add = (num: string, op: string, lib: string, amount: number) => lines.push({ op, lib, amount, num, compte: LIB[num], solde: SOLDE[num] });
let k = 0;
const v = (c: number) => c + ((k++ * 3717) % 2300) - 1100;
for (const m of ['2026-08', '2026-09', '2026-10', '2026-11']) {
  add(COURANT, `${m}-01`, 'VIR SALAIRE ACME', 280000);
  add(COURANT, `${m}-02`, 'VIR VERS COMPTE JOINT', -120000);
  add(JOINT, `${m}-02`, 'VIR DE ALEX', 120000);
  add(JOINT, `${m}-04`, 'VIR SEPA SAM', 110000);
  add(JOINT, `${m}-05`, 'PRLV SEPA EDF CLIENTS', -9600);
  add(JOINT, `${m}-06`, 'PRLV SEPA LOYER FONCIA', -95000);
  add(COURANT, `${m}-08`, 'PRLV SEPA NETFLIX', -1399);
  add(COURANT, `${m}-10`, 'PRLV SEPA FREE MOBILE', -1999);
  add(JOINT, `${m}-14`, 'CARTE 14/' + m.slice(5) + ' CARREFOUR MARKET', v(-18450));
  add(JOINT, `${m}-21`, 'CARTE 21/' + m.slice(5) + ' BOULANGERIE PAUL', v(-1240));
  add(COURANT, `${m}-18`, 'CARTE 18/' + m.slice(5) + ' FNAC', v(-4999));
}
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'export-operations-boursobank.csv'), csvBrut(lines));
console.log('code : capturealex');
