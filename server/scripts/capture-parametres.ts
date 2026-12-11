/**
 * Base de démonstration pour les captures de la Configuration en onglets (personnes et accès, instance) :
 *   npx tsx scripts/capture-carnet.ts fichier.db && npx tsx scripts/capture-parametres.ts fichier.db
 * Ajoute à la base du carnet : Alex administrateur, Sam membre connecté, Léa invitée en consultation, une personne
 * sans connexion, un deuxième espace et deux liens d'inscription. Code de récupération : capturealex.
 */
import { createHash } from 'node:crypto';
import { definirEspaceParDefaut } from '../src/acces.js';
import { openDb } from '../src/db.js';
import { personneId } from '../test/helpers.js';

const db = openDb(process.argv[2] ?? 'capture.db');
definirEspaceParDefaut(db, 1);
const h = (s: string) => createHash('sha256').update(s).digest('hex');
db.prepare("UPDATE espace SET nom = 'Maison' WHERE id = 1").run();
const alex = db.prepare("SELECT id FROM utilisateur WHERE nom = 'Alex'").pluck().get() as number;
db.prepare('UPDATE utilisateur SET admin = 1 WHERE id = ?').run(alex);
db.prepare("INSERT INTO main.credential (id, public_key, utilisateur_id, nom) VALUES ('capture-iphone', ?, ?, 'iPhone')").run(Buffer.from('x'), alex);

const sam = Number(db.prepare("INSERT INTO utilisateur (nom, espace_id) VALUES ('Sam', 1)").run().lastInsertRowid);
db.prepare('INSERT INTO membre (espace_id, utilisateur_id, personne_id, gestion) VALUES (1, ?, ?, 0)').run(sam, personneId(db, 'Sam'));
db.prepare("INSERT INTO main.credential (id, public_key, utilisateur_id) VALUES ('capture-sam', ?, ?)").run(Buffer.from('x'), sam);
db.prepare("INSERT INTO main.session (id, expires_at, utilisateur_id) VALUES (?, datetime('now', '+28 days'), ?)").run(h('sam-sid'), sam);

const lea = personneId(db, 'Léa');
db.prepare("INSERT INTO main.invitation (token_hash, personne_id, cree_par, expires_at, espace_id, consultation) VALUES (?, ?, ?, datetime('now', '+47 hours'), 1, 1)").run(h('inv-lea'), lea, alex);
personneId(db, 'Grand-mère');

const asso = Number(db.prepare("INSERT INTO espace (nom, created_at) VALUES ('Asso du quartier', '2026-12-09 10:00:00')").run().lastInsertRowid);
const dom = Number(db.prepare("INSERT INTO utilisateur (nom, espace_id) VALUES ('Dominique', ?)").run(asso).lastInsertRowid);
db.prepare('INSERT INTO membre (espace_id, utilisateur_id, gestion) VALUES (?, ?, 1)').run(asso, dom);
db.prepare('INSERT INTO membre (espace_id, utilisateur_id, gestion, consultation) VALUES (?, ?, 0, 1)').run(asso, alex);

db.prepare("INSERT INTO inscription (token_hash, note, cree_par, expires_at) VALUES (?, 'Camille', ?, datetime('now', '+6 days'))").run(h('ins-camille'), alex);
const morgan = Number(db.prepare("INSERT INTO utilisateur (nom) VALUES ('Morgan')").run().lastInsertRowid);
db.prepare("INSERT INTO inscription (token_hash, note, cree_par, expires_at, used_at, utilisateur_id) VALUES (?, 'Morgan', ?, datetime('now', '+1 days'), datetime('now', '-2 days'), ?)").run(h('ins-morgan'), alex, morgan);
db.prepare('UPDATE membre SET demarrage_fait = 1').run();
db.close();
