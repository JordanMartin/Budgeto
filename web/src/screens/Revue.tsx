import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api, PROPOSEES, type Meta } from '../api';
import { navigate } from '../App';
import { categoryLabel } from '../categories';
import { CategoryPicker, fold } from '../CategoryPicker';
import { Alert, Amount, Button, CategoryTag, Icon, type IconName } from '../ds';
import { formatCents, formatDate } from '../format';
import { useApi } from '../hooks';
import { CategoryIcon } from '../icons';
import { useLectureSeule } from '../lecture';

/**
 * Revue des catégories : une ligne par marchand dont la catégorie n'est pas validée, les plus gros
 * montants d'abord. Valider classe toutes ses opérations, passées et à venir (le marchand entre au
 * carnet). Au clavier : ↑ ↓ pour se déplacer, Entrée pour accepter la proposition, quelques lettres
 * pour chercher une autre catégorie, Ctrl+Z (ou Cmd+Z) pour annuler la dernière validation.
 */

export interface GroupeRevue {
  id: string;
  type: 'marchand' | 'operation';
  nom: string;
  enseigne: string | null;
  cles: string[];
  nb: number;
  total: number;
  enjeu: number;
  derniere: string;
  proposition: { category_id: number; origine: string } | null;
  raccourcis: number[];
  operations: { id: number; date: string; libelle: string; montant: number }[];
}
export interface Revue {
  groupes: GroupeRevue[];
  progression: { total: number; restantes: number; proposees: number; montantTotal: number; montantRestant: number };
  filtre: { nb: number; montant: number };
}

const PAGE = 60;
const ORIGINE_ICONE: Record<string, IconName> = { import: 'landmark', annuaire: 'list', mot: 'tags' };
const A_CHAQUE_FOIS = 'chaque-fois';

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
    { value: 'avant', label: `Avant ${an - 1}`, to: `${an - 2}-12-31` },
  ];
}

interface Choix {
  value: string;
  nom: string;
  parent: string | null;
  couleur: string | null;
}

/** Catégories qui répondent à quelques lettres : le début du nom d'abord, puis un mot, puis la catégorie parente. */
function chercher(meta: Meta | null, q: string, groupe: GroupeRevue): Choix[] {
  const cats = meta?.categories ?? [];
  const choix = (id: number): Choix | null => {
    const c = cats.find((x) => x.id === id);
    if (!c) return null;
    const p = c.parent_id ? cats.find((x) => x.id === c.parent_id) : undefined;
    return { value: String(c.id), nom: c.nom, parent: p?.nom ?? null, couleur: c.couleur ?? p?.couleur ?? null };
  };
  const chaqueFois: Choix = { value: A_CHAQUE_FOIS, nom: 'Demander à chaque fois', parent: 'Marchand généraliste', couleur: null };
  const k = fold(q);
  if (!k) {
    // Sans saisie : la proposition, les catégories habituelles du marchand, puis les grandes catégories.
    const ids = [...(groupe.proposition ? [groupe.proposition.category_id] : []), ...groupe.raccourcis, ...cats.filter((c) => c.parent_id === null).map((c) => c.id)];
    const out = [...new Set(ids)].map(choix).filter((x): x is Choix => !!x).slice(0, 7);
    return groupe.type === 'marchand' ? [...out, chaqueFois] : out;
  }
  const mots = k.split(/\s+/);
  const notes: [number, Choix][] = [];
  for (const c of cats) {
    const ch = choix(c.id)!;
    const nom = fold(c.nom);
    const tout = `${fold(ch.parent ?? '')} ${nom}`;
    if (!mots.every((m) => tout.includes(m))) continue;
    const rang = nom.startsWith(k) ? 0 : nom.split(/[\s'’(),-]+/).some((w) => w.startsWith(mots[0])) ? 1 : fold(ch.parent ?? '').startsWith(mots[0]) ? 2 : 3;
    notes.push([rang + (c.parent_id === null ? 0.5 : 0), ch]);
  }
  const out = notes.sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, 8);
  if (groupe.type === 'marchand' && mots.every((m) => 'demander a chaque fois ca depend'.includes(m))) out.push(chaqueFois);
  return out;
}

export function RevueSummary({ revue }: { revue: Revue | null }) {
  if (!revue) return null;
  const p = revue.progression;
  if (!p.restantes) return <p className="fold-line">Toutes les catégories sont validées.</p>;
  const top = revue.groupes.slice(0, 4).map((g) => g.nom);
  return (
    <p className="fold-line">
      <strong>{revue.groupes.length}</strong> marchand{revue.groupes.length > 1 ? 's' : ''} à revoir pour {p.restantes} opération{p.restantes > 1 ? 's' : ''} ({formatCents(p.montantRestant)}), dont {p.proposees} avec une proposition
      {top.length ? ` : ${top.join(', ')}${revue.groupes.length > top.length ? '…' : ''}` : ''}
    </p>
  );
}

/** Consultation : la revue valide des catégories pour tout l'espace, c'est le rôle de qui le gère. */
export function RevuePanel(props: { meta: Meta | null; onChanged: () => void }) {
  if (useLectureSeule()) return <Alert tone="info" title="Vous consultez cet espace">La validation des catégories revient aux personnes qui le gèrent.</Alert>;
  return <RevueContenu {...props} />;
}

function RevueContenu({ meta, onChanged }: { meta: Meta | null; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [qDiffere, setQDiffere] = useState('');
  const [periode, setPeriode] = useState('');
  // Compte ou carte d'origine : « a:12 » (compte, cartes comprises) ou « k:3 » (carte).
  const [origine, setOrigine] = useState('');
  const [sel, setSel] = useState(0);
  const [pick, setPick] = useState<{ q: string; k: number } | null>(null);
  const [noms, setNoms] = useState<Map<string, string>>(new Map());
  const [limite, setLimite] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [annulables, setAnnulables] = useState<{ marchands: number[]; operations: number[]; texte: string }[]>([]);
  const [reste, setReste] = useState<string | null>(null);
  const [toutConfirme, setToutConfirme] = useState(false);
  const cadre = useRef<HTMLDivElement>(null);
  const saisie = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setQDiffere(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const PERIODES = useMemo(periodes, []);
  const params = new URLSearchParams();
  if (qDiffere.trim()) params.set('q', qDiffere.trim());
  const per = PERIODES.find((x) => x.value === periode);
  if (per?.from) params.set('from', per.from);
  if (per?.to) params.set('to', per.to);
  if (origine) params.set(origine.startsWith('k:') ? 'card' : 'account', origine.slice(2));
  const revue = useApi<Revue>(`/api/revue?${params}`);
  const tous = revue.data?.groupes ?? [];
  const groupes = tous.slice(0, limite);
  const p = revue.data?.progression;
  const f = revue.data?.filtre;
  const filtres = !!(qDiffere.trim() || periode || origine);
  // « Tout accepter » : les marchands du filtre qui ont une proposition. Les opérations d'un marchand
  // « à chaque fois » et les marchands sans proposition restent à traiter un par un.
  const acceptables = useMemo(() => tous.filter((g) => g.type === 'marchand' && g.proposition), [tous]);
  const courant: GroupeRevue | undefined = groupes[Math.min(sel, groupes.length - 1)];
  const choix = useMemo(() => (pick && courant ? chercher(meta, pick.q, courant) : []), [pick, courant, meta]);

  useEffect(() => {
    if (sel > groupes.length - 1) setSel(Math.max(0, groupes.length - 1));
  }, [groupes.length, sel]);
  useEffect(() => {
    if (pick) saisie.current?.focus({ preventScroll: true });
  }, [pick]);
  useEffect(() => {
    cadre.current?.querySelector('.revue-row.is-sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const nomDe = (g: GroupeRevue) => noms.get(g.id)?.trim() || g.nom;
  const texteCategorie = (value: string) => {
    if (value === A_CHAQUE_FOIS) return 'demandé à chaque fois';
    const c = categoryLabel(meta, Number(value));
    return `classé en ${c.parent ? `${c.parent} › ` : ''}${c.name ?? ''}`;
  };

  const valider = async (g: GroupeRevue, value: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setPick(null);
    try {
      const decision = value === A_CHAQUE_FOIS ? { id: g.id, aChaqueFois: true, nom: nomDe(g) } : { id: g.id, categoryId: Number(value), nom: nomDe(g) };
      const r = await api<{ annulation: { marchands: number[]; operations: number[] } }>('/api/revue', { body: { decisions: [decision] } });
      const texte = `${nomDe(g)} ${texteCategorie(value)}${g.type === 'marchand' && value !== A_CHAQUE_FOIS ? ` : ${g.nb} opération${g.nb > 1 ? 's' : ''}, et les suivantes` : ''}.`;
      setAnnulables((a) => [...a, { ...r.annulation, texte }]);
      setInfo(texte);
      await revue.reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      cadre.current?.focus({ preventScroll: true });
    }
  };

  const annuler = async () => {
    const dernier = annulables[annulables.length - 1];
    if (!dernier || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/revue/annuler', { body: { marchands: dernier.marchands, operations: dernier.operations } });
      setAnnulables((a) => a.slice(0, -1));
      setInfo(`Annulé : ${dernier.texte}`);
      await revue.reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toutAccepter = async () => {
    if (busy || !acceptables.length) return;
    setBusy(true);
    setError(null);
    setPick(null);
    try {
      const decisions = acceptables.map((g) => ({ id: g.id, categoryId: g.proposition!.category_id, nom: nomDe(g) }));
      const r = await api<{ annulation: { marchands: number[]; operations: number[] } }>('/api/revue', { body: { decisions } });
      const n = decisions.length;
      const texte = `${n} marchand${n > 1 ? 's' : ''} validé${n > 1 ? 's' : ''} avec ${n > 1 ? 'leur' : 'sa'} catégorie proposée.`;
      setAnnulables((a) => [...a, { ...r.annulation, texte }]);
      setInfo(texte);
      setToutConfirme(false);
      setSel(0);
      await revue.reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      cadre.current?.focus({ preventScroll: true });
    }
  };

  const classerReste = async (categoryId: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ classees: number }>(`/api/revue/reste?${params}`, { body: { categoryId: Number(categoryId) } });
      setInfo(`${r.classees} opération${r.classees > 1 ? 's' : ''} sans catégorie ${texteCategorie(categoryId).replace('classé', r.classees > 1 ? 'classées' : 'classée')}, sans marchand au carnet.`);
      setReste(null);
      await revue.reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const cible = e.target as HTMLElement;
    if (e.altKey) return;
    if (e.metaKey || e.ctrlKey) {
      // Ctrl+Z / Cmd+Z annule la dernière validation, sauf dans un champ de saisie (qui garde le sien).
      if (e.key.toLowerCase() === 'z' && !e.shiftKey && !pick && annulables.length && !cible.closest('input, select, textarea')) {
        e.preventDefault();
        annuler();
      }
      return;
    }
    if (!courant) return;
    if (pick) {
      if (e.key === 'ArrowDown') setPick({ ...pick, k: Math.min(pick.k + 1, choix.length - 1) });
      else if (e.key === 'ArrowUp') setPick({ ...pick, k: Math.max(pick.k - 1, 0) });
      else if (e.key === 'Enter') {
        const c = choix[pick.k];
        if (c) valider(courant, c.value);
      } else if (e.key === 'Escape' || (e.key === 'Backspace' && !pick.q)) {
        setPick(null);
        cadre.current?.focus({ preventScroll: true });
      } else return;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Les champs et boutons du cadre gardent leur clavier.
    if (cible !== cadre.current && cible.closest('input, select, button, textarea, a, [role="listbox"]')) return;
    if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, groupes.length - 1));
    else if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0));
    else if (e.key === 'Enter') {
      if (courant.proposition) valider(courant, String(courant.proposition.category_id));
      else setPick({ q: '', k: 0 });
    } else if (e.key.length === 1 && /\p{L}/u.test(e.key)) setPick({ q: e.key, k: 0 });
    else return;
    e.preventDefault();
  };

  const pctMontant = p && p.montantTotal ? Math.round((100 * (p.montantTotal - p.montantRestant)) / p.montantTotal) : 100;
  const pctOps = p && p.total ? Math.round((100 * (p.total - p.restantes)) / p.total) : 100;

  return (
    <div className="revue" ref={cadre} tabIndex={0} onKeyDown={onKey} aria-label="Revue des catégories par marchand">
      {p ? (
        <div className="tri-progress" aria-label="Progression">
          <div className="tri-progress-bar">
            <span style={{ width: `${pctMontant}%` }} />
          </div>
          <span className="caption">
            <strong>{pctMontant} %</strong> des montants et {pctOps} % des opérations ont une catégorie validée · {tous.length} marchand{tous.length > 1 ? 's' : ''} à revoir{filtres ? ' dans ce filtre' : ''}
          </span>
        </div>
      ) : null}

      <div className="tri-filtres">
        <input className="bd-input tri-q" type="search" placeholder="Chercher un marchand ou un libellé" aria-label="Chercher un marchand ou un libellé" value={q} onChange={(e) => (setQ(e.target.value), setSel(0))} />
        <select className="bd-input" aria-label="Période" value={periode} onChange={(e) => (setPeriode(e.target.value), setSel(0))}>
          {PERIODES.map((x) => (
            <option key={x.value} value={x.value}>
              {x.label}
            </option>
          ))}
        </select>
        <select className="bd-input" aria-label="Compte ou carte d'origine" value={origine} onChange={(e) => (setOrigine(e.target.value), setSel(0), setToutConfirme(false))}>
          <option value="">Tous les comptes et cartes</option>
          <optgroup label="Comptes">
            {(meta?.accounts ?? [])
              .filter((a) => a.nature === 'imported' && a.acces === 2)
              .map((a) => (
                <option key={a.id} value={`a:${a.id}`}>
                  {a.nom}
                </option>
              ))}
          </optgroup>
          {meta?.cards.length ? (
            <optgroup label="Cartes">
              {meta.cards.map((c) => (
                <option key={c.id} value={`k:${c.id}`}>
                  {c.nom} · … {c.last4}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
        <span className="tri-spacer" />
        {acceptables.length ? (
          toutConfirme ? (
            <span className="tri-reste-confirm">
              <span>
                Valider la catégorie proposée de <strong>{acceptables.length} marchand{acceptables.length > 1 ? 's' : ''}</strong>
                {filtres ? ' de ce filtre' : ''} ?
              </span>
              <Button size="sm" variant="primary" disabled={busy} onClick={toutAccepter}>
                Tout accepter
              </Button>
              <Button size="sm" variant="quiet" onClick={() => setToutConfirme(false)}>
                Annuler
              </Button>
            </span>
          ) : (
            <Button size="sm" variant="secondary" icon="check" disabled={busy} title="Valide d'un coup la catégorie proposée de chaque marchand affiché (selon les filtres). Annulable juste après." onClick={() => (setToutConfirme(true), setReste(null))}>
              Tout accepter ({acceptables.length})
            </Button>
          )
        ) : null}
        {tous.length && !toutConfirme ? (
          reste ? (
            <span className="tri-reste-confirm">
              <span>
                Classer les opérations sans aucune catégorie{filtres ? ' de ce filtre' : ''} en <strong>{categoryLabel(meta, Number(reste)).name}</strong>, sans les apprendre ?
              </span>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => classerReste(reste)}>
                Classer
              </Button>
              <Button size="sm" variant="quiet" onClick={() => setReste(null)}>
                Annuler
              </Button>
            </span>
          ) : (
            <span className="tri-affecter" title="Pour la longue traîne : chaque opération sans catégorie (selon les filtres) reçoit celle-ci, sans créer de marchand.">
              <CategoryPicker meta={meta} aria-label="Classer tout le reste" emptyLabel={null} placeholder="Classer tout le reste en…" value="" onChange={setReste} />
            </span>
          )
        ) : null}
      </div>

      {error ? <p className="error-text">{error}</p> : null}
      {info ? (
        <p className="revue-info caption" role="status">
          <Icon name="check" /> {info}
          {annulables.length && !info.startsWith('Annulé') ? (
            <button type="button" className="link-btn" onClick={annuler}>
              Annuler
            </button>
          ) : null}
        </p>
      ) : null}

      {groupes.length && courant ? (
        <div className="revue-body">
          <ul className="revue-rows" role="listbox" aria-label="Marchands à revoir">
            {groupes.map((g, i) => {
              const prop = g.proposition ? categoryLabel(meta, g.proposition.category_id) : null;
              const actif = g === courant;
              return (
                <li key={g.id} role="option" aria-selected={actif} className={actif ? 'revue-row is-sel' : 'revue-row'} onClick={() => (setSel(i), setPick(null))}>
                  <div className="revue-nom">
                    <strong>{nomDe(g)}</strong>
                    <span className="raw">{g.operations[0]?.libelle}</span>
                  </div>
                  <div className="revue-montant">
                    <Amount cents={g.total} />
                    <span className="caption">{g.type === 'operation' ? formatDate(g.derniere) : `${g.nb} opération${g.nb > 1 ? 's' : ''}`}</span>
                  </div>
                  <div className="revue-cat">
                    {prop?.name && g.proposition ? (
                      <>
                        <CategoryTag name={prop.name} parent={prop.parent} color={prop.color} proposed={PROPOSEES[g.proposition.origine]} />
                        <span className="revue-origine">
                          <Icon name={ORIGINE_ICONE[g.proposition.origine] ?? 'info'} /> {PROPOSEES[g.proposition.origine]}
                        </span>
                      </>
                    ) : (
                      <span className="revue-a-classer">{g.type === 'operation' ? 'À classer, à chaque fois' : 'À classer'}</span>
                    )}
                  </div>
                  <div className="revue-actions">
                    {g.type === 'operation' && !g.proposition
                      ? g.raccourcis.slice(0, 2).map((id) => (
                          <button key={id} type="button" className="chip" tabIndex={-1} disabled={busy} onClick={(e) => (e.stopPropagation(), valider(g, String(id)))}>
                            {categoryLabel(meta, id).name}
                          </button>
                        ))
                      : null}
                    {g.proposition ? (
                      <Button size="sm" variant="primary" icon="check" tabIndex={-1} disabled={busy} onClick={(e) => (e.stopPropagation(), valider(g, String(g.proposition!.category_id)))}>
                        Valider
                      </Button>
                    ) : null}
                    <Button size="sm" icon={g.proposition ? undefined : 'search'} tabIndex={-1} onClick={(e) => (e.stopPropagation(), setSel(i), setPick({ q: '', k: 0 }))}>
                      {g.proposition ? 'Changer' : 'Choisir'}
                    </Button>
                  </div>
                  {actif && pick ? (
                    <div className="revue-pick" onClick={(e) => e.stopPropagation()}>
                      <input
                        ref={saisie}
                        className="bd-input"
                        type="text"
                        autoComplete="off"
                        placeholder="Chercher une catégorie…"
                        aria-label="Chercher une catégorie"
                        value={pick.q}
                        onChange={(e) => setPick({ q: e.target.value, k: 0 })}
                      />
                      <ul>
                        {choix.length ? (
                          choix.map((c, j) => (
                            <li key={c.value} className={j === pick.k ? 'is-on' : undefined} onMouseEnter={() => setPick({ ...pick, k: j })} onClick={() => valider(g, c.value)}>
                              {c.value === A_CHAQUE_FOIS ? <span className="revue-ask"><Icon name="dashed" /></span> : <CategoryIcon size="sm" name={c.nom} parent={c.parent} color={c.couleur} />}
                              <span>{c.nom}</span>
                              <small>{c.parent}</small>
                            </li>
                          ))
                        ) : (
                          <li className="muted">Aucune catégorie ne correspond.</li>
                        )}
                      </ul>
                      <p className="revue-pick-aide caption">
                        <kbd>↑</kbd> <kbd>↓</kbd> choisir · <kbd>Entrée</kbd> appliquer · <kbd>Échap</kbd> fermer
                      </p>
                    </div>
                  ) : null}
                </li>
              );
            })}
            {tous.length > groupes.length ? (
              <li className="revue-plus">
                <Button size="sm" variant="quiet" onClick={() => setLimite((l) => l + PAGE)}>
                  Voir les {Math.min(PAGE, tous.length - groupes.length)} suivants ({tous.length - groupes.length} restants)
                </Button>
              </li>
            ) : null}
          </ul>

          <aside className="revue-side" aria-label="Détail du marchand">
            <div>
              <label className="revue-lab" htmlFor="revue-nom">
                {courant.type === 'operation' ? 'Marchand (à chaque fois)' : 'Marchand'}
              </label>
              {courant.type === 'operation' ? (
                <h3 className="revue-titre">{courant.nom}</h3>
              ) : (
                <input id="revue-nom" className="bd-input revue-titre-input" value={noms.get(courant.id) ?? courant.nom} onChange={(e) => setNoms((m) => new Map(m).set(courant.id, e.target.value))} />
              )}
            </div>
            <div>
              <div className="revue-lab">{courant.cles.length > 1 ? 'Libellés regroupés' : 'Libellé reconnu'}</div>
              <div className="revue-alias">
                {courant.cles.map((c) => (
                  <span key={c} className="raw">
                    {c}
                  </span>
                ))}
              </div>
            </div>
            <p className="revue-pourquoi">{pourquoi(courant)}</p>
            <div>
              <div className="revue-lab">Opérations</div>
              <ul className="revue-ops">
                {courant.operations.map((o) => (
                  <li key={o.id}>
                    <span className="muted">{formatDate(o.date)}</span>
                    <span className="raw" title={o.libelle}>
                      {o.libelle}
                    </span>
                    <Amount cents={o.montant} />
                  </li>
                ))}
              </ul>
              {courant.nb > courant.operations.length ? (
                <button type="button" className="link-btn revue-voir" onClick={() => navigate('transactions', { q: courant.cles[0] })}>
                  et {courant.nb - courant.operations.length} autre{courant.nb - courant.operations.length > 1 ? 's' : ''} : voir dans Transactions
                </button>
              ) : null}
            </div>
          </aside>
        </div>
      ) : revue.data ? (
        <div className="empty">
          <p>{filtres ? 'Aucun marchand à revoir pour ce filtre.' : 'Tout est classé : chaque opération a une catégorie validée.'}</p>
        </div>
      ) : null}

      <p className="revue-aide caption">
        <span><kbd>↑</kbd> <kbd>↓</kbd> se déplacer</span>
        <span><kbd>Entrée</kbd> valider la proposition</span>
        <span><kbd>a</kbd>…<kbd>z</kbd> chercher une catégorie</span>
        <span><kbd>Ctrl</kbd> <kbd>Z</kbd> annuler</span>
        {f && groupes.length ? <span className="revue-aide-fin">{f.nb} opération{f.nb > 1 ? 's' : ''} · {formatCents(f.montant)}</span> : null}
      </p>
    </div>
  );
}

function pourquoi(g: GroupeRevue): string {
  if (g.type === 'operation') return g.raccourcis.length ? 'Ce marchand demande une catégorie à chaque opération. Ses catégories habituelles sont proposées en premier.' : 'Ce marchand demande une catégorie à chaque opération.';
  switch (g.proposition?.origine) {
    case 'annuaire':
      return 'Enseigne présente dans l’annuaire livré avec l’application. Valider l’ajoute à votre carnet.';
    case 'mot':
      return 'Proposition tirée d’un mot du libellé. Valider classe ce marchand, pas tous ceux qui portent ce mot.';
    case 'import':
      return 'Catégorie donnée par la banque, traduite par les correspondances d’import.';
    default:
      return 'Aucune piste : ni banque, ni annuaire, ni mot reconnu. Tapez quelques lettres pour choisir une catégorie.';
  }
}
