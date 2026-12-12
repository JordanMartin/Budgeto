export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized?.();
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, (data as any)?.error ?? `Erreur ${res.status}`);
  return data as T;
}

export const qs = (params: Record<string, unknown>) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)]),
  ).toString();

// ---------------------------------------------------------------- Types partagés

export type Role = 'edition' | 'consultation';
export type Famille = 'depense' | 'revenu' | 'epargne';

/** Utilisateur connecté et espace ouvert. */
export interface Moi {
  id: number;
  nom: string | null;
  /** 1 : administrateur de l'instance. */
  admin: number;
  /** Espace ouvert (null : connexion rattachée à aucun espace). */
  espace: { id: number; nom: string; jeu: 'personnel' | 'pro' } | null;
  /** Rôle dans l'espace ouvert : édition (tout faire) ou consultation (lecture seule). */
  role: Role;
  /** Espace sans aucun compte : l'assistant de premier lancement s'ouvre. */
  premierLancement: boolean;
}

export interface Categorie {
  id: number;
  parent_id: number | null;
  nom: string;
  /** Portée par le niveau 1 ; les sous-catégories la suivent. */
  famille: Famille;
  couleur: string | null;
  icone: string | null;
  ordre: number;
}

/** Données de référence de l'espace. */
export interface Meta {
  /** Comptes suivis. */
  comptes: { id: number; nom: string; carte: number; institution: string | null }[];
  categories: Categorie[];
  /** Opérations sans catégorie, non ignorées. */
  aClasser: number;
  /** Premier et dernier mois qui ont des opérations. */
  premier: string | null;
  dernier: string | null;
}

export interface Tx {
  id: number;
  compte_id: number;
  compte_nom: string;
  compte_carte: number;
  /** Date comptée (celle de l'achat pour une carte) et date de l'opération à la banque. */
  date: string;
  date_op: string;
  montant: number;
  libelle_brut: string;
  libelle_suggere: string | null;
  libelle_perso: string | null;
  note: string | null;
  nature: string | null;
  /** Libellé épuré : regroupe les opérations d'un même tiers. */
  cle: string;
  category_id: number | null;
  categorie_nom: string | null;
  categorie_couleur: string | null;
  categorie_icone: string | null;
  categorie_parent_nom: string | null;
  famille: Famille;
  ignoree: number;
  /** manuel : choisi à la main (jamais écrasé) ; regle : posé par une règle ; null : rien. */
  origine: 'manuel' | 'regle' | null;
  regle_id: number | null;
  proposition_id: number | null;
  proposition_origine: 'banque' | 'annuaire' | null;
  /** Catégorie telle que la banque la donne. */
  categorie_source: string | null;
  import_lot_id: number | null;
}

export type OpRegle = 'contient' | 'egal' | 'commence' | 'ne_contient_pas';
export interface Condition {
  op: OpRegle;
  valeur: string;
}
export interface Regle {
  id: number;
  /** L'un des groupes suffit (« ou ») ; dans un groupe, toutes les conditions valent (« et »). */
  conditions: Condition[][];
  sens: 'tous' | 'debit' | 'credit';
  compte_id: number | null;
  action: 'categorie' | 'ignorer';
  category_id: number | null;
  created_at: string;
  /** Opérations classées par la règle, et leur somme. */
  nb: number;
  total: number;
}

export const OPS_REGLE: { value: OpRegle; label: string }[] = [
  { value: 'contient', label: 'contient' },
  { value: 'egal', label: 'est exactement' },
  { value: 'commence', label: 'commence par' },
  { value: 'ne_contient_pas', label: 'ne contient pas' },
];

export const FAMILLES: { value: Famille; label: string; pluriel: string }[] = [
  { value: 'depense', label: 'Dépense', pluriel: 'Dépenses' },
  { value: 'revenu', label: 'Revenu', pluriel: 'Revenus' },
  { value: 'epargne', label: 'Épargne', pluriel: 'Épargne' },
];
