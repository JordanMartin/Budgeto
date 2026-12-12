import { createHash } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { definirEspaceParDefaut } from '../src/acces.js';
import { ajouterMembre, type Role } from '../src/auth.js';
import type { Config } from '../src/config.js';
import { openDb, type DB } from '../src/db.js';
import { creerEspace } from '../src/espaces.js';
import type { CsvRow } from '../src/domain/csv.js';
import type { Fetcher } from '../src/domain/enablebanking.js';
import type { JeuCategories } from '../src/domain/categories-defaut.js';

export const CONFIG: Config = {
  port: 0, host: '127.0.0.1', dbFile: ':memory:', origin: 'http://localhost:5173', rpId: 'localhost', webDist: null, setupToken: null, inscriptionLibre: false,
};

/** Base de test avec un premier utilisateur et son espace (1) ; les appels directs (hors requête) y travaillent. */
export function memoryDb(jeu: JeuCategories = 'personnel'): DB {
  const db = openDb(':memory:');
  const uid = Number(db.prepare("INSERT INTO utilisateur (nom, admin) VALUES ('Alex', 1)").run().lastInsertRowid);
  creerEspace(db, uid, 'Maison', jeu);
  definirEspaceParDefaut(db, 1);
  return db;
}

export const appDeTest = (db: DB, ebFetcher?: Fetcher) => buildApp(db, CONFIG, { ebFetcher });

/** Ouvre une session par un code de récupération : pour l'utilisateur 1, ou un nouvel utilisateur membre de l'espace. */
export async function connecter(db: DB, app: Awaited<ReturnType<typeof buildApp>>, o: { nouveau?: string; role?: Role; espaceId?: number } = {}) {
  let uid = 1;
  if (o.nouveau) {
    uid = Number(db.prepare('INSERT INTO utilisateur (nom) VALUES (?)').run(o.nouveau).lastInsertRowid);
    if (o.espaceId !== 0) ajouterMembre(db, o.espaceId ?? 1, uid, o.role ?? 'edition');
  }
  const code = `code${uid}${Math.random().toString(16).slice(2, 10)}`;
  db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update(code).digest('hex'), uid);
  const r = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code } });
  if (r.statusCode !== 200) throw new Error(`Connexion refusée (${r.statusCode})`);
  return { uid, cookies: { bg_sid: r.cookies.find((c) => c.name === 'bg_sid')!.value } };
}

/** Ligne d'import minimale. */
export function ligne(o: Partial<CsvRow> & { dateOp: string; libelle: string; montant: number }): CsvRow {
  return {
    line: 1, dateValeur: o.dateOp, libelleSuggere: null, categorie: null, categorieParente: null, sourceCategorie: null, commentaire: null, numero: 'FR001',
    libelleCompte: 'Compte courant', solde: null, pointage: null, isCard: false, last4: null, dateAchat: null, idExterne: null, nature: null, carteReglee: null, ...o,
  };
}

export const categorie = (db: DB, cle: string) => db.prepare('SELECT category_id FROM category_cle WHERE cle = ?').pluck().get(cle) as number;

export const HEADER = 'Date Opération;Date Valeur;Libellé;Libellé Suggéré;Catégorie;Catégorie Parente;Solde;Commentaire;Numéro Compte;Libellé Compte;Solde;Pointage';

/** Fichier CSV au format de la banque en ligne prise en charge (comptes courants : JJ/MM/AAAA). */
export function csv(lignes: { op: string; lib: string; montant: string; num: string; compte: string; solde?: string; cat?: string; parent?: string }[]): string {
  const fr = (iso: string) => iso.split('-').reverse().join('/');
  return '﻿' + [HEADER, ...lignes.map((l) => [fr(l.op), fr(l.op), l.lib, '', l.cat ?? '', l.parent ?? '', l.montant, '', l.num, l.compte, l.solde ?? '0', 'Non'].join(';'))].join('\r\n') + '\r\n';
}
