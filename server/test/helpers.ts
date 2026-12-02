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

export function createAccount(db: DB, a: { numero?: string; nom: string; nature?: 'imported' | 'external'; groupe?: string; proprietaire?: string; iban?: string; motif?: string; type?: string }): number {
  return Number(
    db
      .prepare('INSERT INTO account (nature, type, nom, numero, groupe_360, proprietaire, iban, motif_libelle, institution) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(a.nature ?? 'imported', a.type ?? 'courant', a.nom, a.numero ?? null, a.groupe ?? 'courant', a.proprietaire ?? null, a.iban ?? null, a.motif ?? null, 'BoursoBank').lastInsertRowid,
  );
}

export function createCard(db: DB, accountId: number, numero: string, mode: 'deferred' | 'immediate' = 'deferred'): number {
  const id = Number(db.prepare('INSERT INTO card (account_id, last4, numero_masque, nom) VALUES (?, ?, ?, ?)').run(accountId, numero.slice(-4), numero, 'Carte ' + numero.slice(-4)).lastInsertRowid);
  db.prepare('INSERT INTO card_mode (card_id, mode, date_effet) VALUES (?, ?, ?)').run(id, mode, '1900-01-01');
  return id;
}
