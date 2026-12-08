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

/** Utilisateur connecté : sa personne du foyer et sa vue (Moi : ses opérations, Foyer : tout le foyer). */
export interface Moi {
  id: number;
  /** 1 : administrateur de l'instance. */
  admin?: number;
  /** Espace ouvert (null : connexion rattachée à aucun espace). */
  espace: { id: number; nom: string } | null;
  personne_id: number | null;
  personne: string | null;
  gestion: number;
  /** 1 : invité en consultation (lecture seule) dans l'espace ouvert. */
  consultation: number;
  vue: 'moi' | 'foyer';
  /** Personnes sans connexion, quand l'utilisateur n'a pas encore choisi la sienne. */
  libres: { id: number; nom: string }[];
  /** Comptes dont la personne est seule titulaire : le périmètre de la vue Moi (vide : foyer « tout en commun »). */
  comptes?: number[];
  /** Étape du premier lancement à montrer (null : parcours fini ou passé). */
  demarrage?: 'foyer' | 'source' | null;
}

export interface Meta {
  accounts: {
    id: number; nom: string; nature: 'imported' | 'external'; type: string; groupe_360: string; actif: number; icone: string | null;
    /** Titulaires (identifiants de personnes) : plusieurs = compte joint. */
    titulaires: number[];
    /** Compte de passage : compte externe sans relevé (prêt, compte d'un proche), reconnu dans les libellés de virement. */
    passage: number;
    /** Ce que voient les membres non titulaires : tout, totaux ou prive. */
    visibilite: 'tout' | 'totaux' | 'prive';
    /** Accès de l'utilisateur connecté : 2 = tout, 1 = totaux seulement. */
    acces: number;
  }[];
  cards: { id: number; nom: string; last4: string; account_id: number; date_fin: string | null; porteur_id: number | null }[];
  categories: { id: number; parent_id: number | null; nom: string; couleur: string | null; icone: string | null }[];
  /** Personnes du foyer, dans l'ordre de la configuration. */
  personnes: { id: number; nom: string }[];
  anomalies: number;
  /** Opérations dont la catégorie est proposée ou absente, à valider dans la revue. */
  aValider?: number;
  /** Opérations marquées « à vérifier » à la main. */
  marquees: number;
  /** Charges fixes (V3), pour les rattachements. */
  charges: { id: number; nom: string; actif: number; sens?: 'debit' | 'credit' }[];
  /** Dernier import (« AAAA-MM-JJ HH:MM:SS », UTC), null avant le premier. */
  dernierImport: string | null;
  /** Organisation du foyer : « commun » (tout en commun) ou « separe » (chacun ses comptes). */
  organisation: 'commun' | 'separe';
}

export interface Tx {
  id: number;
  account_id: number;
  card_id: number | null;
  date_op: string;
  date_valeur: string | null;
  date_achat: string | null;
  date_budget: string;
  montant: number;
  libelle_brut: string;
  libelle_suggere: string | null;
  libelle_perso: string | null;
  category_id: number | null;
  categorie_nom: string | null;
  categorie_couleur: string | null;
  categorie_parent_nom: string | null;
  categorie_parent_couleur: string | null;
  /** Catégorie proposée par le fichier importé, traduite en catégorie de l'application. */
  categorie_import_id: number | null;
  /** Catégorie donnée par la banque (code brut) et sa source, traduites par les correspondances d'import. */
  categorie_code?: string | null;
  categorie_source?: string | null;
  type: 'normal' | 'transfert_interne' | 'reglement_carte';
  sous_type: string | null;
  /** Personne de l'opération (porteur de la carte, titulaire…), null = partagée. */
  personne_id: number | null;
  personne_nom: string | null;
  /** 1 si la personne a été choisie à la main. */
  personne_manuelle: number;
  type_manuel: number;
  /** Validée : manual, marchand (carnet), compte (compte de passage). Proposée : import (banque), annuaire, mot. */
  category_source: 'manual' | 'marchand' | 'compte' | 'import' | 'annuaire' | 'mot' | null;
  /** Marchand du carnet reconnu dans le libellé, et le nom sous lequel il y entrerait sinon. */
  marchand_id: number | null;
  marchand_nom: string | null;
  marchand_propose?: string;
  nb_parts: number;
  note: string | null;
  /** 1 si l'opération est marquée « à vérifier ». */
  a_verifier: number;
  /** 1 quand l'opération compte comme dépense ou revenu (un transfert qui sort du périmètre compte), 0 si neutre. */
  comptee?: number;
  compte_nom: string;
  carte_nom: string | null;
  carte_last4: string | null;
  settlement_id: number | null;
  recurring_id: number | null;
  recurring_manuel: number;
  charge_nom: string | null;
  /** Autre compte de l'opération (l'autre côté d'un virement, un compte externe), null si aucun ou masqué. */
  contrepartie_id: number | null;
  contrepartie_nom: string | null;
  contrepartie_nature: 'imported' | 'external' | null;
  contrepartie_passage: number | null;
  contrepartie_groupe: string | null;
  /** 1 quand l'autre compte est un compte que l'utilisateur ne voit pas (compte privé d'un autre membre). */
  contrepartie_masquee: number;
  /** Autre compte choisi à la main : null = automatique, 0 = aucun, -1 = compte non visible. */
  contrepartie_manuelle: number | null;
}

/** Origines d'une catégorie proposée (pas encore validée) et leur libellé court. */
export const PROPOSEES: Record<string, string> = { import: 'Banque', annuaire: 'Annuaire', mot: 'Mot du libellé' };
export const estProposee = (source: string | null | undefined) => !!source && source in PROPOSEES;
