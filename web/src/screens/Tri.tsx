import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { CategoryPicker } from '../CategoryPicker';
import { Amount, Button } from '../ds';
import { formatCents, formatDate, parseCents } from '../format';
import { useApi } from '../hooks';

/**
 * Tri des opérations sans catégorie : une ligne par motif (libellé nettoyé de la date, de la référence et
 * du numéro de carte), à catégoriser en masse. Choisir une catégorie crée une règle « libellé contient le
 * motif » qui vaut aussi pour l'historique. Les commerçants courants sont déjà classés par les règles de base.
 */

export interface GroupeTri {
  motif: string;
  nb: number;
  total: number;
  enjeu: number;
  min: number;
  max: number;
  derniere: string;
  exemples: string[];
  variantes: number;
  comptes: number[];
  sens: 'debit' | 'credit' | 'mixte';
}
export interface Tri {
  groupes: GroupeTri[];
  progression: { total: number; restantes: number; ignorees: number; montantTotal: number; montantRestant: number };
  filtre: { nb: number; montant: number };
  ignores: string[];
}

const PAGE = 60;

/** Périodes proposées (date budgétaire) : de la plus récente à toute la période. */
function periodes(): { value: string; label: string; from?: string; to?: string }[] {
  const d = new Date();
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const moins = (mois: number) => {
    const x = new Date(d);
    x.setMonth(x.getMonth() - mois);
    return iso(x);
  };
  const an = d.getFullYear();
  return [
    { value: '', label: 'Toute la période' },
    { value: '3m', label: '3 derniers mois', from: moins(3) },
    { value: '12m', label: '12 derniers mois', from: moins(12) },
    { value: String(an), label: `Année ${an}`, from: `${an}-01-01`, to: `${an}-12-31` },
    { value: String(an - 1), label: `Année ${an - 1}`, from: `${an - 1}-01-01`, to: `${an - 1}-12-31` },
    { value: String(an - 2), label: `Année ${an - 2}`, from: `${an - 2}-01-01`, to: `${an - 2}-12-31` },
    { value: 'avant', label: `Avant ${an - 2}`, to: `${an - 3}-12-31` },
  ];
}

export function TriPanel({ meta, onChanged }: { meta: ScreenProps['meta']; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [qDiffere, setQDiffere] = useState('');
  const [sens, setSens] = useState<'' | 'debit' | 'credit'>('');
  const [compte, setCompte] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [periode, setPeriode] = useState('');
  const [ordre, setOrdre] = useState<'montant' | 'nombre'>('montant');
  const [reste, setReste] = useState<string | null>(null);
  const [restreindre, setRestreindre] = useState(true);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [choix, setChoix] = useState<Map<string, string>>(new Map());
  const [motifs, setMotifs] = useState<Map<string, string>>(new Map());
  const [limite, setLimite] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [voirIgnores, setVoirIgnores] = useState(false);
  const focusApres = useRef<number | null>(null);
  const table = useRef<HTMLTableSectionElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setQDiffere(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  const minC = min.trim() ? parseCents(min) : null;
  const maxC = max.trim() ? parseCents(max) : null;
  const params = new URLSearchParams();
  if (qDiffere.trim()) params.set('q', qDiffere.trim());
  if (sens) params.set('sens', sens);
  if (compte) params.set('compte', compte);
  if (minC != null && !Number.isNaN(minC)) params.set('min', String(Math.abs(minC)));
  if (maxC != null && !Number.isNaN(maxC)) params.set('max', String(Math.abs(maxC)));
  const PERIODES = useMemo(periodes, []);
  const per = PERIODES.find((x) => x.value === periode);
  if (per?.from) params.set('from', per.from);
  if (per?.to) params.set('to', per.to);
  if (ordre === 'nombre') params.set('ordre', 'nombre');
  const tri = useApi<Tri>(`/api/categorisation/tri?${params}`);
  const groupes = tri.data?.groupes ?? [];
  const visibles = groupes.slice(0, limite);

  // Les filtres qui peuvent restreindre une règle (le texte cherché, lui, sert seulement à trouver).
  const conditions = useMemo(() => {
    const c: Record<string, unknown> = {};
    if (sens) c.sens = sens;
    if (compte) c.accountId = Number(compte);
    if (params.has('min')) c.montantMin = Number(params.get('min'));
    if (params.has('max')) c.montantMax = Number(params.get('max'));
    return c;
  }, [sens, compte, params.get('min'), params.get('max')]);
  const filtresRegle = Object.keys(conditions).length > 0;
  const filtresActifs = filtresRegle || !!q.trim() || !!periode;

  // Après une affectation, le curseur passe à la ligne qui prend la place de celle traitée.
  useEffect(() => {
    if (focusApres.current == null || !tri.data) return;
    const i = Math.min(focusApres.current, visibles.length - 1);
    focusApres.current = null;
    if (i >= 0) table.current?.querySelectorAll<HTMLButtonElement>('.catpick-trigger')[i]?.focus();
  }, [tri.data]);

  const motifDe = (g: GroupeTri) => (motifs.get(g.motif) ?? g.motif).trim();
  const valeurDe = (g: GroupeTri) => choix.get(g.motif) ?? '';
  const nomCategorie = (id: string | number) => {
    const c = meta?.categories.find((x) => String(x.id) === String(id));
    const p = c?.parent_id ? meta?.categories.find((x) => x.id === c.parent_id) : null;
    return c ? (p ? `${p.nom} › ${c.nom}` : c.nom) : '';
  };

  const affecter = async (items: { g: GroupeTri; categoryId: string }[], index?: number) => {
    const valides = items.filter((i) => i.categoryId && motifDe(i.g));
    if (!valides.length) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/categorisation/tri', {
        body: { items: valides.map((i) => ({ motif: motifDe(i.g), categoryId: Number(i.categoryId) })), conditions: restreindre ? conditions : {} },
      });
      const nb = valides.reduce((s, i) => s + i.g.nb, 0);
      setInfo(
        valides.length === 1
          ? `« ${motifDe(valides[0].g)} » → ${nomCategorie(valides[0].categoryId)} : ${nb} opération${nb > 1 ? 's' : ''}, et les suivantes.`
          : `${valides.length} règles créées, ${nb} opérations catégorisées.`,
      );
      const faits = new Set(valides.map((i) => i.g.motif));
      setSelection((s) => new Set([...s].filter((m) => !faits.has(m))));
      if (index != null) focusApres.current = index;
      await tri.reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ignorer = async (liste: string[], oui = true) => {
    if (!liste.length) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/categorisation/tri/ignorer', { body: { motifs: liste, ignorer: oui } });
      setSelection((s) => new Set([...s].filter((m) => !liste.includes(m))));
      setInfo(oui ? `${liste.length > 1 ? `${liste.length} libellés ignorés` : `« ${liste[0]} » ignoré`} : ils ne reviendront plus dans cette liste.` : 'Libellé réaffiché.');
      await tri.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const choisis = groupes.filter((g) => selection.has(g.motif));
  const opsChoisies = choisis.reduce((s, g) => s + g.nb, 0);
  const toutCoche = visibles.length > 0 && visibles.every((g) => selection.has(g.motif));
  const p = tri.data?.progression;
  const faites = p ? p.total - p.restantes - p.ignorees : 0;
  const pct = p && p.total ? Math.round((100 * (faites + p.ignorees)) / p.total) : 0;
  const pctMontant = p && p.montantTotal ? Math.round((100 * (p.montantTotal - p.montantRestant)) / p.montantTotal) : 0;
  // Couverture : part du montant du filtre que représentent les 20 premières lignes.
  const f = tri.data?.filtre;
  const couverture20 = f && f.montant ? Math.round((100 * groupes.slice(0, 20).reduce((x, g) => x + g.enjeu, 0)) / f.montant) : 0;
  const comptes = (meta?.accounts ?? []).filter((a) => a.acces === 2 && a.nature === 'imported');
  const nomCompte = (id: number) => meta?.accounts.find((a) => a.id === id)?.nom ?? '';

  const effacer = () => {
    setQ('');
    setSens('');
    setCompte('');
    setMin('');
    setMax('');
    setPeriode('');
  };

  // Tout ce qui reste dans le filtre : catégorie choisie à la main, sans règle (réversible depuis Transactions).
  const classerReste = async (categoryId: string) => {
    setBusy(true);
    setError(null);
    try {
      const p = new URLSearchParams(params);
      p.delete('ordre');
      const r = await api<{ classees: number }>(`/api/categorisation/tri/reste?${p}`, { body: { categoryId: Number(categoryId) } });
      setInfo(`${r.classees} opération${r.classees > 1 ? 's' : ''} classée${r.classees > 1 ? 's' : ''} en ${nomCategorie(categoryId)}, sans créer de règle. Pour revenir en arrière : Transactions, cocher, « Catégorie automatique ».`);
      setReste(null);
      setSelection(new Set());
      await tri.reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tri">
      {p ? (
        <div className="tri-progress" aria-label="Progression">
          <div className="tri-progress-bar">
            <span style={{ width: `${pct}%` }} />
          </div>
          <span className="caption">
            {pct} % des opérations et {pctMontant} % des montants triés · <strong>{p.restantes}</strong> sans catégorie
            {p.ignorees ? ` · ${p.ignorees} ignorées` : ''}
          </span>
        </div>
      ) : null}

      <div className="tri-filtres">
        <input className="bd-input tri-q" type="search" placeholder="Chercher dans les libellés" aria-label="Chercher dans les libellés" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="bd-input" aria-label="Sens" value={sens} onChange={(e) => setSens(e.target.value as typeof sens)}>
          <option value="">Dépenses et revenus</option>
          <option value="debit">Dépenses</option>
          <option value="credit">Revenus</option>
        </select>
        <select className="bd-input" aria-label="Compte" value={compte} onChange={(e) => setCompte(e.target.value)}>
          <option value="">Tous les comptes</option>
          {comptes.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nom}
            </option>
          ))}
        </select>
        <select className="bd-input" aria-label="Période" value={periode} onChange={(e) => setPeriode(e.target.value)}>
          {PERIODES.map((x) => (
            <option key={x.value} value={x.value}>
              {x.label}
            </option>
          ))}
        </select>
        <select className="bd-input" aria-label="Ordre" value={ordre} onChange={(e) => setOrdre(e.target.value as typeof ordre)}>
          <option value="montant">Par montant</option>
          <option value="nombre">Par nombre d’opérations</option>
        </select>
        <span className="tri-montant">
          <input className="bd-input bd-input-amount" inputMode="decimal" placeholder="Montant min" aria-label="Montant minimum (€)" value={min} onChange={(e) => setMin(e.target.value)} />
          <span className="muted">à</span>
          <input className="bd-input bd-input-amount" inputMode="decimal" placeholder="max" aria-label="Montant maximum (€)" value={max} onChange={(e) => setMax(e.target.value)} />
          <span className="muted">€</span>
        </span>
        {filtresActifs ? (
          <Button size="sm" variant="quiet" icon="x" onClick={effacer}>
            Effacer
          </Button>
        ) : null}
      </div>
      {filtresRegle ? (
        <label className="tri-restreindre">
          <input type="checkbox" checked={restreindre} onChange={(e) => setRestreindre(e.target.checked)} />
          <span>
            Les règles créées gardent ces filtres ({[sens === 'debit' ? 'dépenses' : sens === 'credit' ? 'revenus' : '', compte ? nomCompte(Number(compte)) : '', conditions.montantMin != null || conditions.montantMax != null ? `${conditions.montantMin != null ? `dès ${formatCents(Number(conditions.montantMin))}` : ''}${conditions.montantMax != null ? ` jusqu’à ${formatCents(Number(conditions.montantMax))}` : ''}`.trim() : ''].filter(Boolean).join(', ')}).
            <span className="muted"> Décoché : elles valent pour tout le libellé.</span>
          </span>
        </label>
      ) : null}

      <div className="tri-actions" role="toolbar" aria-label="Actions sur la sélection">
        {choisis.length ? (
          <>
            <span className="tri-sel">
              <strong>{choisis.length}</strong> libellé{choisis.length > 1 ? 's' : ''} · {opsChoisies} opération{opsChoisies > 1 ? 's' : ''}
            </span>
            <span className="tri-affecter">
              <CategoryPicker meta={meta} aria-label="Affecter la sélection à une catégorie" emptyLabel={null} placeholder="Affecter à…" value="" onChange={(v) => affecter(choisis.map((g) => ({ g, categoryId: v })))} />
            </span>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => ignorer(choisis.map((g) => g.motif))}>
              Ignorer
            </Button>
            <Button size="sm" variant="quiet" onClick={() => setSelection(new Set())}>
              Désélectionner
            </Button>
          </>
        ) : f ? (
          <span className="caption">
            {groupes.length} libellé{groupes.length > 1 ? 's' : ''} · {f.nb} opération{f.nb > 1 ? 's' : ''} · {formatCents(f.montant)}
            {groupes.length > 20 ? ` · les 20 premiers font ${couverture20} % du montant` : ''}
          </span>
        ) : null}
        <span className="tri-spacer" />
        {groupes.length && !choisis.length ? (
          reste ? (
            <span className="tri-reste-confirm">
              <span>
                Classer les {f?.nb} opérations{filtresActifs ? ' de ce filtre' : ''} en <strong>{nomCategorie(reste)}</strong>, sans règle ?
              </span>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => classerReste(reste)}>
                Classer
              </Button>
              <Button size="sm" variant="quiet" onClick={() => setReste(null)}>
                Annuler
              </Button>
            </span>
          ) : (
            <span className="tri-affecter" title="Pour la longue traîne : chaque opération restante (selon les filtres) reçoit la catégorie, sans créer de règle.">
              <CategoryPicker meta={meta} aria-label="Classer tout le reste" emptyLabel={null} placeholder="Classer tout le reste en…" value="" onChange={setReste} />
            </span>
          )
        ) : null}
      </div>

      {error ? <p className="error-text">{error}</p> : null}
      {info ? (
        <p className="tri-info caption" role="status">
          {info}
        </p>
      ) : null}

      {groupes.length ? (
        <div className="bd-table-wrap">
          <table className="bd-table simple-table tri-table">
            <thead>
              <tr>
                <th className="tri-check">
                  <input
                    type="checkbox"
                    aria-label="Tout cocher"
                    checked={toutCoche}
                    onChange={() => setSelection((s) => (toutCoche ? new Set([...s].filter((m) => !visibles.some((g) => g.motif === m))) : new Set([...s, ...visibles.map((g) => g.motif)])))}
                  />
                </th>
                <th>Libellé</th>
                <th className="bd-num">Opérations</th>
                <th className="bd-num">Montants</th>
                <th>Catégorie</th>
                <th />
              </tr>
            </thead>
            <tbody ref={table}>
              {visibles.map((g, i) => (
                <LigneTri
                  key={g.motif}
                  g={g}
                  meta={meta}
                  coche={selection.has(g.motif)}
                  onCocher={() =>
                    setSelection((s) => {
                      const n = new Set(s);
                      if (n.has(g.motif)) n.delete(g.motif);
                      else n.add(g.motif);
                      return n;
                    })
                  }
                  motif={motifs.get(g.motif) ?? g.motif}
                  onMotif={(m) => setMotifs((x) => new Map(x).set(g.motif, m))}
                  valeur={valeurDe(g)}
                  onChoisir={(v) => {
                    setChoix((x) => new Map(x).set(g.motif, v));
                    affecter([{ g, categoryId: v }], i);
                  }}
                  onValider={() => affecter([{ g, categoryId: valeurDe(g) }], i)}
                  onIgnorer={() => ignorer([g.motif])}
                  nomCompte={nomCompte}
                  busy={busy}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : tri.data ? (
        <div className="empty">
          <p>{filtresActifs ? 'Aucun libellé sans catégorie pour ces filtres.' : 'Toutes les opérations ont une catégorie.'}</p>
        </div>
      ) : null}
      {groupes.length > limite ? (
        <Button size="sm" variant="quiet" onClick={() => setLimite((l) => l + PAGE)}>
          Afficher {Math.min(PAGE, groupes.length - limite)} libellés de plus ({groupes.length - limite} restants)
        </Button>
      ) : null}

      <p className="caption tri-aide">
        Au clavier : tapez quelques lettres d’une catégorie puis Entrée pour l’affecter et passer à la ligne suivante.
      </p>

      {tri.data?.ignores.length ? (
        <div className="tri-ignores">
          <Button size="sm" variant="quiet" icon="eye" onClick={() => setVoirIgnores((v) => !v)}>
            {voirIgnores ? 'Masquer' : 'Voir'} les {tri.data.ignores.length} libellé{tri.data.ignores.length > 1 ? 's' : ''} ignoré{tri.data.ignores.length > 1 ? 's' : ''}
          </Button>
          {voirIgnores ? (
            <ul className="tri-ignores-list">
              {tri.data.ignores.map((m) => (
                <li key={m}>
                  <span className="raw">{m}</span>
                  <Button size="sm" variant="quiet" icon="undo" disabled={busy} onClick={() => ignorer([m], false)}>
                    Réafficher
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function LigneTri({
  g, meta, coche, onCocher, motif, onMotif, valeur, onChoisir, onValider, onIgnorer, nomCompte, busy,
}: {
  g: GroupeTri;
  meta: ScreenProps['meta'];
  coche: boolean;
  onCocher: () => void;
  motif: string;
  onMotif: (m: string) => void;
  valeur: string;
  onChoisir: (v: string) => void;
  onValider: () => void;
  onIgnorer: () => void;
  nomCompte: (id: number) => string;
  busy: boolean;
}) {
  const [edition, setEdition] = useState(false);
  // Entrée sur le sélecteur fermé d'une ligne déjà remplie : valide au lieu d'ouvrir le menu.
  const onKey = (e: KeyboardEvent<HTMLTableRowElement>) => {
    const t = e.target as HTMLElement;
    if (e.key === 'Enter' && valeur && t.classList.contains('catpick-trigger') && t.getAttribute('aria-expanded') !== 'true') {
      e.preventDefault();
      e.stopPropagation();
      onValider();
    }
  };
  const autres = g.variantes - 1;
  return (
    <tr className={coche ? 'is-selected' : undefined} onKeyDownCapture={onKey}>
      <td className="tri-check">
        <input type="checkbox" aria-label={`Cocher ${g.motif}`} checked={coche} onChange={onCocher} />
      </td>
      <td>
        <span className="stack" style={{ gap: 2 }}>
          {edition ? (
            <input
              className="bd-input raw-input"
              aria-label="Motif de la règle"
              autoFocus
              value={motif}
              onChange={(e) => onMotif(e.target.value)}
              onBlur={() => setEdition(false)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setEdition(false)}
            />
          ) : (
            <span className="tri-motif">
              <strong className="raw">{motif}</strong>
              <button type="button" className="tri-edit" aria-label="Modifier le motif de la règle" title="Modifier le motif de la règle" onClick={() => setEdition(true)}>
                ✎
              </button>
            </span>
          )}
          <span className="caption tri-ex" title={g.exemples.join('\n')}>
            {g.exemples[0]}
            {autres > 0 ? ` · +${autres} variante${autres > 1 ? 's' : ''}` : ''}
          </span>
          <span className="caption">
            {g.comptes.map(nomCompte).filter(Boolean).join(', ')} · dernière le {formatDate(g.derniere)}
          </span>
        </span>
      </td>
      <td className="bd-num">
        <span className="stack" style={{ gap: 2, alignItems: 'flex-end' }}>
          <span>{g.nb}</span>
          <Amount cents={g.total} />
        </span>
      </td>
      <td className="bd-num caption tri-minmax">{g.min === g.max ? formatCents(g.min) : `${formatCents(g.min)} à ${formatCents(g.max)}`}</td>
      <td>
        <span className="stack" style={{ gap: 2 }}>
          <CategoryPicker meta={meta} aria-label={`Catégorie de ${g.motif}`} emptyLabel={null} placeholder="Choisir…" value={valeur} onChange={onChoisir} />
        </span>
      </td>
      <td className="bd-num tri-boutons">
        <Button size="sm" variant="secondary" icon="check" disabled={busy || !valeur || !motif.trim()} onClick={onValider} aria-label={`Valider pour ${g.motif}`}>
          Valider
        </Button>
        <Button size="sm" variant="quiet" icon="x" disabled={busy} onClick={onIgnorer} aria-label={`Ignorer ${g.motif}`} title="Ignorer ce libellé (virement entre proches, opération ponctuelle…)" />
      </td>
    </tr>
  );
}
