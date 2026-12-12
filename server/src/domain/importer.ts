import type { DB } from '../db.js';
import { fingerprints, type CsvRow } from './csv.js';
import { cleLibelle, normalizeLabel } from './libelles.js';
import { codeCategorie, proposeur } from './propositions.js';
import { libelleQonto } from './qonto.js';
import { appliquerRegles } from './regles.js';

/**
 * Import de lignes d'opérations, quelle que soit leur source (banque connectée, Qonto, fichier CSV).
 *
 * Chaque identifiant de compte donné par la source est un compte de Budgeto. Les lignes d'un compte non suivi
 * sont écartées. Les opérations déjà présentes (même empreinte, ou même compte, même montant à un jour près par
 * une autre source) ne sont pas reprises. Aucune opération n'est neutralisée d'office : seules les règles de
 * l'utilisateur classent ou font ignorer une opération ; la catégorie de la banque et l'annuaire ne donnent
 * qu'une proposition.
 */

export interface Import {
  source: 'eb' | 'qonto' | 'csv';
  /** Nom montré dans l'historique (banque, nom du fichier). */
  nom: string;
  /** Format de la source : les doublons entre sources se cherchent entre formats différents. */
  format: string;
  rows: CsvRow[];
  utilisateurId?: number | null;
  /** Fichier : un identifiant de compte inconnu crée un compte suivi. */
  creerComptes?: boolean;
  institution?: string | null;
}

export interface ResultatImport {
  lotId: number | null;
  nouvelles: number;
  doublons: number;
  /** Lignes de comptes non suivis ou inconnus. */
  ecartees: number;
  comptesCrees: string[];
  /** Nouvelles opérations classées ou ignorées par une règle. */
  classees: number;
}

const jour = (d: string) => Date.parse(d + 'T00:00:00Z') / 86_400_000;
const decale = (d: string, n: number) => new Date((jour(d) + n) * 86_400_000).toISOString().slice(0, 10);

const categorieLisible = (r: CsvRow) => {
  const code = codeCategorie(r);
  if (!code) return null;
  return r.sourceCategorie === 'mcc' ? `Code commerçant ${code}` : r.sourceCategorie === 'qonto' ? libelleQonto(code) : code;
};

export function importerLignes(db: DB, imp: Import): ResultatImport {
  const res: ResultatImport = { lotId: null, nouvelles: 0, doublons: 0, ecartees: 0, comptesCrees: [], classees: 0 };
  if (!imp.rows.length) return res;
  const empreintes = fingerprints(imp.rows);
  const nouveaux: number[] = [];
  db.transaction(() => {
    // Comptes des lignes.
    const comptes = new Map<string, { id: number; suivi: number; carte: number } | null>();
    const lireCompte = db.prepare('SELECT id, suivi, carte FROM compte WHERE numero = ?');
    for (const r of imp.rows) {
      if (comptes.has(r.numero)) continue;
      let c = (lireCompte.get(r.numero) as { id: number; suivi: number; carte: number } | undefined) ?? null;
      if (!c && imp.creerComptes) {
        const nom = r.isCard ? `Carte ${r.last4 ?? r.numero.slice(-4)}` : r.libelleCompte?.trim() || r.numero;
        const id = Number(
          db.prepare('INSERT INTO main.compte (nom, numero, institution, source, carte, suivi) VALUES (?, ?, ?, ?, ?, 1)').run(nom, r.numero, imp.institution ?? null, imp.source, r.isCard ? 1 : 0)
            .lastInsertRowid,
        );
        c = { id, suivi: 1, carte: r.isCard ? 1 : 0 };
        res.comptesCrees.push(nom);
      }
      comptes.set(r.numero, c);
    }

    // Lignes retenues : compte suivi, empreinte inconnue.
    const connue = db.prepare('SELECT 1 FROM "transaction" WHERE empreinte = ?');
    const retenues: { r: CsvRow; empreinte: string; compteId: number; date: string }[] = [];
    imp.rows.forEach((r, i) => {
      const c = comptes.get(r.numero);
      if (!c || !c.suivi) return void res.ecartees++;
      if (connue.get(empreintes[i])) return void res.doublons++;
      retenues.push({ r, empreinte: empreintes[i], compteId: c.id, date: r.dateAchat ?? r.dateOp });
    });

    // Opérations déjà présentes par une autre source sur le même compte : même montant, à un jour près (deux pour
    // une carte, dont la date d'achat sert de repère), chacune ne couvrant qu'une ligne.
    const parCompte = new Map<number, typeof retenues>();
    for (const x of retenues) parCompte.set(x.compteId, [...(parCompte.get(x.compteId) ?? []), x]);
    const autres = db.prepare('SELECT date, date_op, montant FROM "transaction" WHERE compte_id = ? AND date BETWEEN ? AND ? AND (format IS NULL OR format <> ?)');
    const aInserer: typeof retenues = [];
    for (const [compteId, lignes] of parCompte) {
      const carte = lignes[0].r.isCard;
      const marge = carte ? 2 : 1;
      const dates = lignes.map((x) => (carte ? x.date : x.r.dateOp)).sort();
      const pool = (autres.all(compteId, decale(dates[0], -marge - 3), decale(dates[dates.length - 1], marge + 3), imp.format) as { date: string; date_op: string; montant: number }[]).map(
        (t) => ({ ...t, pris: false }),
      );
      for (const x of lignes) {
        const d = carte ? x.date : x.r.dateOp;
        const m = pool.find((t) => !t.pris && t.montant === x.r.montant && Math.abs(jour(carte ? t.date : t.date_op) - jour(d)) <= marge);
        if (m) {
          m.pris = true;
          res.doublons++;
        } else aInserer.push(x);
      }
    }
    if (!aInserer.length) return;

    const dates = aInserer.map((x) => x.r.dateOp).sort();
    res.lotId = Number(
      db.prepare('INSERT INTO main.import_lot (source, nom, periode_min, periode_max, nb_nouvelles, nb_doublons, utilisateur_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(imp.source, imp.nom, dates[0], dates[dates.length - 1], aInserer.length, res.doublons, imp.utilisateurId ?? null).lastInsertRowid,
    );
    const proposer = proposeur(db);
    const ins = db.prepare(
      `INSERT INTO main."transaction" (compte_id, import_lot_id, date, date_op, montant, libelle_brut, libelle_suggere, note, nature, cle, recherche,
         proposition_id, proposition_origine, categorie_source, format, empreinte)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const { r, empreinte, compteId, date } of aInserer) {
      const p = proposer(r);
      const id = ins.run(
        compteId, res.lotId, date, r.dateOp, r.montant, r.libelle, r.libelleSuggere, r.commentaire, r.nature, cleLibelle(r.libelle),
        recherche(r.libelle, r.libelleSuggere, null, r.commentaire), p?.categoryId ?? null, p?.origine ?? null, categorieLisible(r), imp.format, empreinte,
      ).lastInsertRowid;
      nouveaux.push(Number(id));
    }
    res.nouvelles = aInserer.length;

    // Solde donné par les lignes (fichier) : le plus récent de chaque compte.
    const solde = db.prepare('UPDATE main.compte SET solde = ?, solde_date = ?, solde_manuel = 0 WHERE id = ? AND (solde_date IS NULL OR solde_date <= ?)');
    const dernier = new Map<number, { date: string; montant: number }>();
    for (const r of imp.rows) {
      const c = comptes.get(r.numero);
      if (!c || !c.suivi || c.carte || r.solde == null) continue;
      const d = r.dateValeur ?? r.dateOp;
      const vu = dernier.get(c.id);
      if (!vu || vu.date <= d) dernier.set(c.id, { date: d, montant: r.solde });
    }
    for (const [id, s] of dernier) solde.run(s.montant, s.date, id, s.date);

    appliquerRegles(db, nouveaux);
    res.classees = db.prepare(`SELECT COUNT(*) FROM "transaction" WHERE import_lot_id = ? AND origine = 'regle'`).pluck().get(res.lotId) as number;
  })();
  return res;
}

/** Texte de recherche d'une opération : libellés et note, normalisés. */
export function recherche(...textes: (string | null | undefined)[]): string {
  return normalizeLabel(textes.filter(Boolean).join(' '));
}

/** Annule un import : ses opérations sont supprimées. */
export function annulerImport(db: DB, lotId: number): number {
  return db.transaction(() => {
    const n = db.prepare('DELETE FROM main."transaction" WHERE import_lot_id = ?').run(lotId).changes;
    db.prepare('DELETE FROM main.import_lot WHERE id = ?').run(lotId);
    return n;
  })();
}
