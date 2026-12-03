/**
 * Briques de l'écran Analyse : types de /api/stats, périodes, écarts et mini-barres.
 * Règle dataviz : une seule teinte (brand) pour les montants ; l'écart se lit en mots et en flèche,
 * jamais par la couleur seule (ton « warning » au-delà de +15 %).
 */
import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Flag, Minus } from 'lucide-react';
import type { Tx } from '../api';
import { formatDate } from '../format';
import { formatCents } from '../format';

export interface CategorySerie {
  id: number | null;
  nom: string;
  parent: string | null;
  couleur: string | null;
  total: number;
  mois: number[];
}
export interface Stats {
  du: string;
  au: string;
  pas: 'jour' | 'mois';
  /** Clés des périodes : AAAA-MM par mois, AAAA-MM-JJ par jour. */
  mois: string[];
  totaux: { mois: string; depenses: number; revenus: number; epargne: number }[];
  total: { depenses: number; revenus: number; epargne: number; fixes: number };
  depenses: CategorySerie[];
  revenus: CategorySerie[];
  /** Dépenses et revenus par personne (id null : opérations partagées). */
  personnes: PersonneSerie[];
}
export interface PersonneSerie {
  id: number | null;
  nom: string;
  depenses: { total: number; mois: number[] };
  revenus: { total: number; mois: number[] };
}
/** Qui alimente chaque compte partagé (plusieurs titulaires) : entrées par personne. */
export interface Alimentation {
  compte: { id: number; nom: string };
  titulaires: string[];
  entrees: { personne: number | null; nom: string; total: number; internes: number; externes: number; nb: number }[];
  total: number;
}
export type Sens = 'depenses' | 'revenus';
/** Base des écarts : moyenne des autres mois de la période, ou même période un an plus tôt. */
export type Reference = 'moy' | 'n1';

export function ym(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export function addMonths(m: string, n: number) {
  const [y, mm] = m.split('-').map(Number);
  return ym(new Date(y, mm - 1 + n, 1));
}
export function monthsBetween(from: string, to: string) {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}
export const lastDay = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return `${m}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`;
};
/** Premier jour d'une borne de période (AAAA-MM ou AAAA-MM-JJ). */
export const firstDay = (b: string) => (b.length === 7 ? `${b}-01` : b);
/** Dernier jour d'une borne de période (AAAA-MM ou AAAA-MM-JJ). */
export const endDay = (b: string) => (b.length === 7 ? lastDay(b) : b);
/** Même borne un an plus tôt (le 29 février devient le 28). */
export const minusYear = (b: string) => {
  const s = `${Number(b.slice(0, 4)) - 1}${b.slice(4)}`;
  return s.endsWith('-02-29') ? s.slice(0, -2) + '28' : s;
};
/** Bornes AAAA-MM-JJ d'une clé de période (mois ou jour). */
export const keyRange = (k: string): [string, string] => (k.length === 7 ? [`${k}-01`, lastDay(k)] : [k, k]);

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
/** « 2026-11 » → « nov. » (court) ou « Novembre 2026 » ; un jour → « 3 déc. » ou « 3 décembre 2026 ». */
export function keyLabel(k: string, long = false): string {
  const [y, m, d] = k.split('-');
  const i = Number(m) - 1;
  if (d) return long ? `${Number(d)} ${MOIS[i]} ${y}` : `${Number(d)} ${MOIS_COURTS[i]}`;
  return long ? `${MOIS[i][0].toUpperCase()}${MOIS[i].slice(1)} ${y}` : MOIS_COURTS[i];
}
/**
 * Graduations lisibles d'un axe de périodes : chaque mois jusqu'à 13, un mois par trimestre jusqu'à 2 ans
 * (l'année sous janvier), au-delà seulement l'année sous chaque janvier. Par jour, une graduation sur ~12.
 */
export function tickLabels(keys: string[]): string[] {
  const n = keys.length;
  if (!n) return [];
  if (keys[0].length === 10) {
    const step = Math.ceil(n / 12);
    return keys.map((k, i) => (n <= 13 || i % step === 0 ? keyLabel(k) : ''));
  }
  if (n <= 13) return keys.map((k) => keyLabel(k));
  if (n <= 24) return keys.map((k) => (k.endsWith('-01') ? `${keyLabel(k)} ${k.slice(0, 4)}` : ['04', '07', '10'].includes(k.slice(5, 7)) ? keyLabel(k) : ''));
  const yearStep = Math.ceil(n / 12 / 10);
  return keys.map((k) => (k.endsWith('-01') && Number(k.slice(0, 4)) % yearStep === 0 ? k.slice(0, 4) : ''));
}

export const monthShort = (m: string) => `${MOIS_COURTS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** Montant arrondi à l'euro, sans signe : une dépense n'est ni un débit rouge ni un crédit. */
export const euros = (cents: number) => `${Math.round(Math.abs(cents) / 100).toLocaleString('fr-FR')} €`;

export const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

/**
 * Retire les premières périodes sans aucune opération (relevés pas encore importés) : elles
 * fausseraient les moyennes. `start` sert à couper de la même façon la période de référence.
 */
export function trimLeading(data: Stats, start?: number): { data: Stats; start: number } {
  const first = start ?? data.totaux.findIndex((t) => t.depenses || t.revenus);
  const n = first < 0 ? 0 : first;
  if (!n) return { data, start: 0 };
  const cut = <T extends { mois: number[] }>(l: T[]) => l.map((c) => ({ ...c, mois: c.mois.slice(n) }));
  return {
    start: n,
    data: { ...data, mois: data.mois.slice(n), totaux: data.totaux.slice(n), depenses: cut(data.depenses), revenus: cut(data.revenus), personnes: data.personnes.map((p) => ({ ...p, depenses: { ...p.depenses, mois: p.depenses.mois.slice(n) }, revenus: { ...p.revenus, mois: p.revenus.mois.slice(n) } })),
    },
  };
}

/** Le mois en cours est partiel : il n'entre pas dans les moyennes et n'est pas le mois mis en avant. */
export const isPartial = (k: string) => k.slice(0, 7) === ym(new Date()) && k.length === 7;

/** Index du mois mis en avant : le dernier mois complet de la période. */
export function focusIndex(keys: string[]) {
  if (!keys.length) return -1;
  const last = keys.length - 1;
  return isPartial(keys[last]) && last > 0 ? last - 1 : last;
}

/**
 * Valeur de référence pour l'élément i d'une série : moyenne des autres périodes complètes,
 * ou valeur à la même place un an plus tôt. null quand il n'y a pas de base honnête.
 */
export function referenceAt(values: number[], keys: string[], i: number, mode: Reference, previous?: number[] | null): number | null {
  if (mode === 'n1') return previous ? (previous[i] ?? 0) : null;
  if (keys[i]?.length !== 7) return null;
  const others = values.filter((_, j) => j !== i && !isPartial(keys[j]));
  return others.length >= 2 ? avg(others) : null;
}

export function Delta({ value, base, suffix }: { value: number; base: number | null; suffix?: string }) {
  if (base === null) return null;
  if (base <= 0) return value > 0 ? <span className="an-delta an-delta-up">nouveau{suffix ? ` ${suffix}` : ''}</span> : null;
  const p = Math.round(((value - base) / base) * 100);
  const Icon = p > 3 ? ArrowUpRight : p < -3 ? ArrowDownRight : Minus;
  return (
    <span className={p > 15 ? 'an-delta an-delta-up' : 'an-delta'} title={`Référence : ${euros(base)}`}>
      <Icon size={14} strokeWidth={2} aria-hidden="true" />
      {p > 0 ? '+' : p < 0 ? '−' : ''}
      {Math.abs(p)} %{suffix ? ` ${suffix}` : ''}
    </span>
  );
}

/**
 * Petites colonnes d'une série : la colonne mise en avant (mois de référence) est foncée,
 * la colonne sélectionnée a un fond teinté, le pointillé marque la moyenne des périodes complètes.
 */
export function MiniBars({
  values,
  keys,
  focus,
  selected,
  height = 44,
  label,
  onBar,
}: {
  values: number[];
  keys: string[];
  focus?: number;
  selected?: number;
  height?: number;
  label: string;
  onBar?: (i: number) => void;
}) {
  const max = Math.max(1, ...values) * 1.05;
  const complete = values.filter((_, i) => !isPartial(keys[i]));
  const a = avg(complete.length ? complete : values);
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className="an-mb" style={{ height }} role="group" aria-label={label} onMouseLeave={() => setHover(null)}>
      {a > 0 ? <span className="an-mb-avg" style={{ bottom: `${(a / max) * 100}%` }} aria-hidden="true" /> : null}
      {hover !== null && keys[hover] ? (
        <span className={['an-mb-tip', hover < values.length / 4 ? 'is-start' : hover >= (values.length * 3) / 4 ? 'is-end' : ''].join(' ')} style={{ left: `${((hover + 0.5) / values.length) * 100}%` }} aria-hidden="true">
          <b>{euros(values[hover])}</b> {keyLabel(keys[hover], keys[hover].length === 7)}
        </span>
      ) : null}
      {values.map((v, i) => {
        const cls = ['an-mb-bar', i === focus ? 'is-focus' : '', i === selected ? 'is-sel' : '', isPartial(keys[i]) ? 'is-partial' : ''].join(' ');
        const title = `${keyLabel(keys[i], true)} : ${euros(v)}${isPartial(keys[i]) ? ' (en cours)' : ''}`;
        const bar = <span className={cls} style={{ height: `${Math.max(v > 0 ? 3 : 0, (v / max) * 100)}%` }} />;
        return onBar ? (
          <button
            key={keys[i]}
            type="button"
            className={i === selected ? 'an-mb-col is-sel' : 'an-mb-col'}
            aria-label={title}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onClick={(e) => {
              e.stopPropagation();
              onBar(i);
            }}
          >
            {bar}
          </button>
        ) : (
          <span key={keys[i]} className={i === selected ? 'an-mb-col is-sel' : 'an-mb-col'} onMouseEnter={() => setHover(i)}>
            {bar}
          </span>
        );
      })}
    </div>
  );
}

/** Barre horizontale d'un montant, avec un repère vertical pour sa référence. */
export function RefBar({ value, base, max }: { value: number; base: number | null; max: number }) {
  return (
    <span className="an-refbar" aria-hidden="true">
      <span className="an-refbar-fill" style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
      {base !== null && base > 0 ? <span className="an-refbar-tick" style={{ left: `${Math.min(100, (base / max) * 100)}%` }} /> : null}
    </span>
  );
}

export const txLabel = (t: Tx) => t.libelle_perso || t.libelle_suggere || t.libelle_brut;

/** Liste compacte d'opérations ; un clic ouvre la transaction pour la corriger. */
export function TxRows({ rows, showCategory, onOpen }: { rows: Tx[]; showCategory?: boolean; onOpen: (t: Tx) => void }) {
  return (
    <ul className="an-tx">
      {rows.map((t) => {
        const label = txLabel(t);
        return (
          <li key={t.id}>
            <button type="button" onClick={() => onOpen(t)} title="Ouvrir l’opération">
              <span className="an-tx-date">{formatDate(t.date_budget, true)}</span>
              <span className="an-tx-label">
                <span>
                  {label}
                  {t.a_verifier ? <Flag className="tx-flag-ico" size={12} strokeWidth={2.2} aria-label="À vérifier" /> : null}
                </span>
                {label !== t.libelle_brut ? <span className="bd-tx-raw">{t.libelle_brut}</span> : null}
              </span>
              {showCategory ? <span className="an-tx-cat">{t.categorie_nom ?? 'Sans catégorie'}</span> : null}
              <span className={t.montant > 0 ? 'bd-amount bd-amount-credit' : 'bd-amount'}>{formatCents(t.montant, { signed: true })}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
