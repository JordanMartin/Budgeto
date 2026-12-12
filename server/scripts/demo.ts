/**
 * Base de démonstration : un espace avec deux comptes, une carte à débit différé et un an d'opérations fictives,
 * pour essayer l'application sans connecter de banque.
 *
 *   DB_FILE=data/demo.db npx tsx scripts/demo.ts
 *   DB_FILE=data/demo.db npm run dev      (puis « Code de récupération » sur l'écran de connexion)
 *
 * Le script refuse une base qui contient déjà un utilisateur.
 */
import { createHash, randomBytes } from 'node:crypto';
import { definirEspaceParDefaut } from '../src/acces.js';
import { openDb } from '../src/db.js';
import type { CsvRow } from '../src/domain/csv.js';
import { importerLignes } from '../src/domain/importer.js';
import { creerRegle } from '../src/domain/regles.js';
import { creerEspace } from '../src/espaces.js';

const fichier = process.env.DB_FILE ?? 'data/demo.db';
const db = openDb(fichier);
if (db.prepare('SELECT 1 FROM utilisateur').get()) {
  console.error(`${fichier} contient déjà un utilisateur : choisissez un autre fichier (DB_FILE).`);
  process.exit(1);
}
const uid = Number(db.prepare("INSERT INTO utilisateur (nom, admin) VALUES ('Camille', 1)").run().lastInsertRowid);
const espace = creerEspace(db, uid, 'Maison', 'personnel');
definirEspaceParDefaut(db, espace);
// Une passkey factice : l'écran de connexion s'affiche (et non la création du premier compte).
db.prepare("INSERT INTO credential (id, public_key, counter, transports, nom, utilisateur_id) VALUES ('demo', x'00', 0, '[]', 'Démonstration', ?)").run(uid);
const code = randomBytes(6).toString('hex');
db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update(code).digest('hex'), uid);

const COURANT = 'FR7600000000000000000000001';
const LIVRET = 'FR7600000000000000000000002';
const CARTE = '4970000000001234';
const rows: CsvRow[] = [];
let n = 0;
/** Tirage reproductible : la même base à chaque lancement. */
let graine = 42;
const alea = () => ((graine = (graine * 1103515245 + 12345) % 2147483648), graine / 2147483648);
const op = (date: string, libelle: string, euros: number, o: Partial<CsvRow> = {}) =>
  rows.push({
    line: ++n, dateOp: date, dateValeur: date, libelle, libelleSuggere: null, categorie: null, categorieParente: null, sourceCategorie: null, montant: Math.round(euros * 100),
    commentaire: null, numero: COURANT, libelleCompte: 'Compte courant', solde: null, pointage: null, isCard: false, last4: null, dateAchat: null, idExterne: `demo-${n}`, nature: null, carteReglee: null, ...o,
  });
const carte = (date: string, libelle: string, euros: number) => op(date, libelle, euros, { numero: CARTE, libelleCompte: 'Carte 1234', isCard: true, last4: '1234', dateAchat: date });

const aujourdhui = new Date();
const jour = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
for (let m = 11; m >= 0; m--) {
  const le = (j: number) => jour(new Date(aujourdhui.getFullYear(), aujourdhui.getMonth() - m, j));
  const passe = (j: number) => le(j) <= jour(aujourdhui);
  const mois = le(1).slice(5, 7);
  if (passe(28)) op(le(28), `VIR SEPA ACME SAS SALAIRE ${mois}`, 2850);
  if (passe(3)) op(le(3), 'PRLV SEPA AGENCE DU PARC LOYER', -980);
  if (passe(5)) op(le(5), 'VIR SEPA VERS LIVRET', -300);
  if (passe(5)) op(le(5), 'VIR SEPA DEPUIS COMPTE COURANT', 300, { numero: LIVRET, libelleCompte: 'Livret' });
  if (passe(10)) op(le(10), 'PRLV SEPA EDF CLIENTS PARTICULIERS', -(70 + Math.round(alea() * 30)));
  if (passe(12)) op(le(12), 'PRLV SEPA FREE TELECOM', -29.99);
  if (passe(15)) op(le(15), 'PRLV SEPA MUTUELLE GENERALE', -46.5);
  let cartes = 0;
  const achat = (j: number, libelle: string, euros: number) => {
    if (!passe(j)) return;
    carte(le(j), libelle, -euros);
    cartes += euros;
  };
  for (const j of [2, 9, 16, 23]) achat(j, `CARTE ${String(j).padStart(2, '0')}/${mois} CARREFOUR MARKET`, 60 + Math.round(alea() * 6000) / 100);
  for (const j of [4, 11, 18, 25]) achat(j, 'BOULANGERIE DU PORT', 4 + Math.round(alea() * 900) / 100);
  achat(7, 'TOTALENERGIES 0412', 55 + Math.round(alea() * 2500) / 100);
  achat(14, 'SNCF CONNECT', 30 + Math.round(alea() * 9000) / 100);
  achat(20, 'RESTAURANT LE COMPTOIR', 25 + Math.round(alea() * 4000) / 100);
  if (m % 3 === 0) achat(22, 'PHARMACIE DE LA GARE', 12 + Math.round(alea() * 2000) / 100);
  if (m % 4 === 1) achat(26, 'DECATHLON', 40 + Math.round(alea() * 6000) / 100);
  // Le relevé de la carte à débit différé, prélevé sur le compte courant : à faire ignorer, ses achats sont déjà comptés.
  if (passe(30) && cartes) op(le(30), 'RELEVE DIFFERE CARTE 4970XXXXXXXX1234', -Math.round(cartes * 100) / 100);
  if (m === 6) {
    op(le(17), 'VIR SEPA DEPUIS LIVRET', 1200);
    op(le(17), 'VIR SEPA VERS COMPTE COURANT', -1200, { numero: LIVRET, libelleCompte: 'Livret' });
    carte(le(19), 'GARAGE DES LILAS', -1150);
  }
  if (m === 2) op(le(21), 'VIR SEPA CPAM REMBOURSEMENT', 38.4);
}
const r = importerLignes(db, { source: 'csv', nom: 'Démonstration', format: 'demo', rows, utilisateurId: uid, creerComptes: true });
const cat = (cle: string) => db.prepare('SELECT category_id FROM category_cle WHERE cle = ?').pluck().get(cle) as number | undefined;
const regle = (texte: string, cle: string) => {
  const id = cat(cle);
  if (id) creerRegle(db, { conditions: [[{ op: 'contient', valeur: texte }]], action: 'categorie', category_id: id });
};
regle('CARREFOUR MARKET', 'alimentation');
regle('LOYER', 'logement');
regle('SALAIRE', 'revenus');
console.log(`${r.nouvelles} opérations fictives dans ${fichier} (${r.comptesCrees.join(', ')}).`);
console.log(`Code de récupération pour se connecter : ${code}`);
