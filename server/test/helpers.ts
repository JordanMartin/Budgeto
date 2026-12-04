import { createHash } from 'node:crypto';
import type { buildApp } from '../src/app.js';
import { openDb, type DB } from '../src/db.js';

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

export function memoryDb(): DB {
  return openDb(':memory:');
}

/** Personne du foyer (créée si besoin) : son identifiant. */
export function personneId(db: DB, nom: string): number {
  const id = db.prepare('SELECT id FROM personne WHERE nom = ?').pluck().get(nom) as number | undefined;
  return id ?? Number(db.prepare('INSERT INTO personne (nom, ordre) VALUES (?, (SELECT COALESCE(MAX(ordre), 0) + 1 FROM personne))').run(nom).lastInsertRowid);
}

export function createAccount(
  db: DB,
  a: { numero?: string; nom: string; nature?: 'imported' | 'external'; groupe?: string; titulaires?: string[]; iban?: string; motif?: string; type?: string; nonSuivi?: boolean },
): number {
  const id = Number(
    db
      .prepare('INSERT INTO account (nature, type, nom, numero, groupe_360, iban, motif_libelle, institution, non_suivi, actif) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(a.nature ?? 'imported', a.type ?? 'courant', a.nom, a.numero ?? null, a.groupe ?? 'courant', a.iban ?? null, a.motif ?? null, 'BoursoBank', a.nonSuivi ? 1 : 0, a.nonSuivi ? 0 : 1)
      .lastInsertRowid,
  );
  for (const t of a.titulaires ?? []) db.prepare('INSERT INTO account_titulaire (account_id, personne_id) VALUES (?, ?)').run(id, personneId(db, t));
  return id;
}

export function createCard(db: DB, accountId: number, numero: string, mode: 'deferred' | 'immediate' = 'deferred', porteur?: string): number {
  const id = Number(
    db
      .prepare('INSERT INTO card (account_id, last4, numero_masque, nom, porteur_id) VALUES (?, ?, ?, ?, ?)')
      .run(accountId, numero.slice(-4), numero, 'Carte ' + numero.slice(-4), porteur ? personneId(db, porteur) : null).lastInsertRowid,
  );
  db.prepare('INSERT INTO card_mode (card_id, mode, date_effet) VALUES (?, ?, ?)').run(id, mode, '1900-01-01');
  return id;
}

/** Crée un utilisateur rattaché à une personne et ouvre sa session (par un code de récupération). */
export async function connecter(db: DB, app: Awaited<ReturnType<typeof buildApp>>, nom: string | null, gestion = 0) {
  const pid = nom ? personneId(db, nom) : null;
  const uid = Number(db.prepare('INSERT INTO utilisateur (personne_id, gestion) VALUES (?, ?)').run(pid, gestion).lastInsertRowid);
  const code = `code${uid}${Math.random().toString(16).slice(2, 10)}`;
  db.prepare('INSERT INTO recovery_code (hash, utilisateur_id) VALUES (?, ?)').run(createHash('sha256').update(code).digest('hex'), uid);
  const r = await app.inject({ method: 'POST', url: '/api/auth/recovery', payload: { code } });
  if (r.statusCode !== 200) throw new Error(`Connexion refusée (${r.statusCode})`);
  return { uid, pid, cookies: { bg_sid: r.cookies.find((c) => c.name === 'bg_sid')!.value } };
}

