import { createHash } from 'node:crypto';
import type { buildApp } from '../src/app.js';
import { openDb, type DB } from '../src/db.js';
import { definirEspaceParDefaut } from '../src/acces.js';

export const HEADER =
  'Date Opération;Date Valeur;Libellé;Libellé Suggéré;Catégorie;Catégorie Parente;Solde;Commentaire;Numéro Compte;Libellé Compte;Solde;Pointage';

export interface Line {
  op: string; // ISO
  val?: string;
  lib: string;
  sugg?: string;
  cat?: string;
  parent?: string;
  amount: number; // centimes
  num: string;
  compte: string;
  solde?: number; // centimes
}

const frAmount = (c: number) => {
  const neg = c < 0;
  const abs = Math.abs(c);
  const ent = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const dec = abs % 100;
  return (neg ? '-' : '') + ent + (dec ? ',' + String(dec).padStart(2, '0') : '');
};
const dot = (c: number) => (c / 100).toFixed(2);
const frDate = (iso: string) => iso.split('-').reverse().join('/');

/** Variante « comptes courants » (export brut ou réenregistrement Excel) : JJ/MM/AAAA, sans guillemets, CRLF. */
export function csvBrut(lines: Line[], { trailingEmpty = true } = {}): string {
  const body = lines.map((l) =>
    [frDate(l.op), frDate(l.val ?? l.op), l.lib, l.sugg ?? '', l.cat ?? '', l.parent ?? '', frAmount(l.amount), '', l.num, l.compte, l.solde != null ? dot(l.solde) : '0', 'Non'].join(';'),
  );
  const empty = trailingEmpty ? [';;;;;;;;;;;', ';;;;;;;;;;;'] : [];
  return '﻿' + [HEADER, ...body, ...empty].join('\r\n') + '\r\n';
}

/** Variante « livrets » : AAAA-MM-JJ, guillemets sur les textes et montants ≥ 1 000, LF. */
export function csvLivret(lines: Line[]): string {
  const q = (s: string) => `"${s}"`;
  const body = lines.map((l) => {
    const amt = frAmount(l.amount);
    return [l.op, l.val ?? l.op, q(l.lib), q(l.sugg ?? ''), q(l.cat ?? ''), q(l.parent ?? ''), Math.abs(l.amount) >= 100000 ? q(amt) : amt, q(''), q(l.num), q(l.compte), l.solde != null ? dot(l.solde) : '0', q('Non')].join(';');
  });
  return '﻿' + [HEADER, ...body].join('\n') + '\n';
}

/** Base de test : les appels directs (hors requête) travaillent dans l'espace 1. */
export function memoryDb(): DB {
  const db = openDb(':memory:');
  definirEspaceParDefaut(db, 1);
  return db;
}

/** Personne du foyer (créée si besoin) : son identifiant. */
export function personneId(db: DB, nom: string): number {
  const id = db.prepare('SELECT id FROM personne WHERE nom = ?').pluck().get(nom) as number | undefined;
  return id ?? Number(db.prepare('INSERT INTO main.personne (nom, ordre) VALUES (?, (SELECT COALESCE(MAX(ordre), 0) + 1 FROM personne))').run(nom).lastInsertRowid);
}

export function createAccount(
  db: DB,
  a: { numero?: string; nom: string; nature?: 'imported' | 'external'; groupe?: string; titulaires?: string[]; iban?: string; motif?: string; type?: string; passage?: boolean },
): number {
  const id = Number(
    db
      .prepare('INSERT INTO main.account (nature, type, nom, numero, groupe_360, iban, motif_libelle, institution, passage, actif) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(a.nature ?? 'imported', a.type ?? 'courant', a.nom, a.numero ?? null, a.groupe ?? 'courant', a.iban ?? null, a.motif ?? null, 'BoursoBank', a.passage ? 1 : 0, 1)
      .lastInsertRowid,
  );
  for (const t of a.titulaires ?? []) db.prepare('INSERT INTO main.account_titulaire (account_id, personne_id) VALUES (?, ?)').run(id, personneId(db, t));
  return id;
}

export function createCard(db: DB, accountId: number, numero: string, mode: 'deferred' | 'immediate' = 'deferred', porteur?: string): number {
  const id = Number(
    db
      .prepare('INSERT INTO main.card (account_id, last4, numero_masque, nom, porteur_id) VALUES (?, ?, ?, ?, ?)')
      .run(accountId, numero.slice(-4), numero, 'Carte ' + numero.slice(-4), porteur ? personneId(db, porteur) : null).lastInsertRowid,
  );
  db.prepare('INSERT INTO main.card_mode (card_id, mode, date_effet) VALUES (?, ?, ?)').run(id, mode, '1900-01-01');
  return id;
}

/**
 * Crée un utilisateur, membre de l'espace 1 où il représente une personne, et ouvre sa session (par un code de
 * récupération).
 */
export async function connecter(db: DB, app: Awaited<ReturnType<typeof buildApp>>, nom: string | null, gestion = 0, espaceId = 1) {
  const pid = nom ? personneId(db, nom) : null;
  const uid = Number(db.prepare('INSERT INTO utilisateur (nom, espace_id) VALUES (?, ?)').run(nom, espaceId).lastInsertRowid);
  db.prepare('INSERT INTO membre (espace_id, utilisateur_id, personne_id, gestion) VALUES (?, ?, ?, ?)').run(espaceId, uid, pid, gestion);
  const code = `code${uid}${Math.random().toString(16).slice(2, 10)}`;
  db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update(code).digest('hex'), uid);
  const r = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code } });
  if (r.statusCode !== 200) throw new Error(`Connexion refusée (${r.statusCode})`);
  return { uid, pid, cookies: { bg_sid: r.cookies.find((c) => c.name === 'bg_sid')!.value } };
}


/**
 * Catégories portant les noms donnés par les lignes d'un fichier (catégorie et parente), créées avant
 * l'import : la correspondance par le nom les retrouve. (L'import ne crée plus de catégories.)
 */
export function categoriesDesLignes(db: DB, lines: { cat?: string; parent?: string }[]): void {
  const find = (p: number | null, n: string) =>
    db.prepare('SELECT id FROM category WHERE nom = ? AND parent_id IS ?').pluck().get(n, p) as number | undefined;
  const create = (p: number | null, n: string) => Number(db.prepare('INSERT INTO main.category (parent_id, nom) VALUES (?, ?)').run(p, n).lastInsertRowid);
  for (const l of lines) {
    if (!l.cat) continue;
    if (!l.parent || l.parent === l.cat) {
      find(null, l.cat) ?? create(null, l.cat);
      continue;
    }
    const p = find(null, l.parent) ?? create(null, l.parent);
    find(p, l.cat) ?? create(p, l.cat);
  }
}
