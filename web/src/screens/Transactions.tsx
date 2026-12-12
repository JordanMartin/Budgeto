/** Transactions : toutes les opérations des comptes suivis, filtrables, modifiables une à une ou par sélection. */
import { useRef, useState } from 'react';
import { api, qs, type Tx } from '../api';
import type { ScreenProps } from '../App';
import { txRow } from '../categories';
import { Alert, Button, FilterChip, Segmented, TransactionTable, type TxSortKey } from '../ds';
import { formatCents } from '../format';
import { useApi } from '../hooks';
import { useUrlState } from '../history';
import { useLectureSeule } from '../lecture';
import { ComptesFilter, nOps, PageHead, SelectionBar, useDebounced } from '../parts';
import { CategoryFilter } from './AnalyseToolbar';
import { TransactionDrawer } from './TransactionDrawer';

interface Page {
  lignes: Tx[];
  page: number;
  parPage: number;
  nb: number;
  entrees: number;
  sorties: number;
  ignorees: number;
}
type Etat = '' | 'a_classer' | 'classees' | 'ignorees';
type Sens = '' | 'debit' | 'credit';
const TRIS = ['date', 'date_asc', 'montant', 'montant_desc', 'libelle'] as const;
type Tri = (typeof TRIS)[number];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ids = (s: string | null) => (s ?? '').split(',').filter(Boolean).map(Number).filter(Number.isInteger);
const parmi = <T extends string>(v: string | null, valeurs: readonly T[], defaut: T): T => (valeurs.includes(v as T) ? (v as T) : defaut);

export function Transactions({ meta, refreshMeta, params }: ScreenProps) {
  const lecture = useLectureSeule();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [comptes, setComptes] = useState(() => ids(params.get('comptes')));
  const [categories, setCategories] = useState(() => ids(params.get('categories')));
  const [du, setDu] = useState(() => (DATE.test(params.get('du') ?? '') ? params.get('du')! : ''));
  const [au, setAu] = useState(() => (DATE.test(params.get('au') ?? '') ? params.get('au')! : ''));
  const [etat, setEtat] = useState<Etat>(() => parmi(params.get('etat'), ['', 'a_classer', 'classees', 'ignorees'] as const, ''));
  const [sens, setSens] = useState<Sens>(() => parmi(params.get('sens'), ['', 'debit', 'credit'] as const, ''));
  const [tri, setTri] = useState<Tri>(() => parmi(params.get('tri'), TRIS, 'date'));
  const [page, setPage] = useState(() => Math.max(1, Number(params.get('page')) || 1));
  // Filtres venus d'un lien (règle, import, libellé, famille, catégorie seule) : affichés en pastilles, retirables.
  const [lien, setLien] = useState(() => ({
    regle: params.get('regle') ?? '',
    lot: params.get('lot') ?? '',
    cle: params.get('cle') ?? '',
    famille: parmi(params.get('famille'), ['', 'depense', 'revenu', 'epargne'] as const, ''),
    exact: params.get('exact') === '1' ? '1' : '',
    comptees: params.get('etat') === 'comptees' ? '1' : '',
  }));
  const [coches, setCoches] = useState<Set<number>>(new Set());
  const [ouverte, setOuverte] = useState<Tx | null>(null);
  const [version, setVersion] = useState(0);
  const [erreur, setErreur] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dernier = useRef<number | null>(null);

  const recherche = useDebounced(q.trim());
  const filtres = {
    q: recherche, comptes, categories, du, au, sens, tri: tri === 'date' ? undefined : tri,
    etat: etat || (lien.comptees ? 'comptees' : ''), regle: lien.regle, lot: lien.lot, cle: lien.cle || undefined, famille: lien.famille, exact: lien.exact,
  };
  useUrlState('transactions', { ...filtres, q: q.trim(), comptes: comptes.join(','), categories: categories.join(','), page: page > 1 ? page : undefined }, ['q']);
  const requete = qs(filtres);
  const { data, error, loading } = useApi<Page>(`/api/transactions?${requete}&page=${page}&_v=${version}`);

  const changer = (f: () => void) => (f(), setPage(1), setCoches(new Set()), (dernier.current = null));
  const recharger = () => (setVersion((v) => v + 1), refreshMeta());
  const modifier = async (m: Record<string, unknown>) => {
    setBusy(true);
    setErreur(null);
    try {
      await api('/api/transactions/modifier', { body: { ids: [...coches], ...m } });
      setCoches(new Set());
      recharger();
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const lignes = data?.lignes ?? [];
  const cocher = (id: number, shift: boolean) => {
    const next = new Set(coches);
    const i = lignes.findIndex((t) => t.id === id);
    const on = !next.has(id);
    const [a, b] = shift && dernier.current !== null ? [Math.min(dernier.current, i), Math.max(dernier.current, i)] : [i, i];
    for (let k = a; k <= b; k++) (on ? next.add(lignes[k].id) : next.delete(lignes[k].id));
    dernier.current = i;
    setCoches(next);
  };
  const trier = (key: TxSortKey) =>
    changer(() => setTri(key === 'date' ? (tri === 'date' ? 'date_asc' : 'date') : key === 'montant' ? (tri === 'montant' ? 'montant_desc' : 'montant') : 'libelle'));
  const pages = data ? Math.max(1, Math.ceil(data.nb / data.parPage)) : 1;
  const filtre = !!(recherche || comptes.length || categories.length || du || au || etat || sens || Object.values(lien).some(Boolean));
  const cochees = lignes.filter((t) => coches.has(t.id));

  return (
    <main className="main">
      <PageHead
        title="Transactions"
        sub={
          data ? (
            <>
              {nOps(data.nb)}
              {data.entrees ? ` · entrées ${formatCents(data.entrees, { signed: true })}` : ''}
              {data.sorties ? ` · sorties ${formatCents(data.sorties)}` : ''}
              {data.ignorees ? ` · ${data.ignorees} ignorée${data.ignorees > 1 ? 's' : ''}, non comptée${data.ignorees > 1 ? 's' : ''}` : ''}
            </>
          ) : undefined
        }
        actions={
          <a className="bd-btn bd-btn-secondary" href={`/api/transactions/export.csv?${requete}`} download>
            Exporter en CSV
          </a>
        }
      />

      <div className="filters">
        <input type="search" className="bd-input" placeholder="Chercher un libellé ou une note" aria-label="Chercher une opération" value={q} onChange={(e) => changer(() => setQ(e.target.value))} />
        <label className="tx-date">
          <span className="caption">Du</span>
          <input type="date" className="bd-input" value={du} max={au || undefined} onChange={(e) => changer(() => setDu(e.target.value))} />
        </label>
        <label className="tx-date">
          <span className="caption">au</span>
          <input type="date" className="bd-input" value={au} min={du || undefined} onChange={(e) => changer(() => setAu(e.target.value))} />
        </label>
        <ComptesFilter meta={meta} value={comptes} onChange={(c) => changer(() => setComptes(c))} />
        <CategoryFilter meta={meta} value={categories} onChange={(c) => changer(() => setCategories(c))} />
      </div>
      <div className="filters">
        <Segmented
          label="État"
          options={[
            { value: '', label: 'Toutes' },
            { value: 'a_classer', label: 'À classer' },
            { value: 'classees', label: 'Classées' },
            { value: 'ignorees', label: 'Ignorées' },
          ]}
          value={etat}
          onChange={(e) => changer(() => setEtat(e))}
        />
        <Segmented
          label="Sens"
          options={[
            { value: '', label: 'Tout' },
            { value: 'debit', label: 'Sorties' },
            { value: 'credit', label: 'Entrées' },
          ]}
          value={sens}
          onChange={(s) => changer(() => setSens(s))}
        />
        {lien.regle ? <FilterChip active label="Classées par une règle" onRemove={() => changer(() => setLien({ ...lien, regle: '' }))} /> : null}
        {lien.lot ? <FilterChip active label="D’un même import" onRemove={() => changer(() => setLien({ ...lien, lot: '' }))} /> : null}
        {lien.cle ? <FilterChip active label="Libellé" value={lien.cle} onRemove={() => changer(() => setLien({ ...lien, cle: '' }))} /> : null}
        {lien.famille ? (
          <FilterChip active label="Comptées en" value={lien.famille === 'depense' ? 'dépenses' : lien.famille === 'revenu' ? 'revenus' : 'épargne'} onRemove={() => changer(() => setLien({ ...lien, famille: '', comptees: '' }))} />
        ) : null}
        {filtre ? (
          <button
            type="button"
            className="link-btn"
            onClick={() => changer(() => (setQ(''), setComptes([]), setCategories([]), setDu(''), setAu(''), setEtat(''), setSens(''), setLien({ regle: '', lot: '', cle: '', famille: '', exact: '', comptees: '' })))}
          >
            Effacer les filtres
          </button>
        ) : null}
      </div>

      {error || erreur ? <Alert tone="danger" title={error ? 'Opérations indisponibles' : 'Modification impossible'}>{error || erreur}</Alert> : null}

      <section className={loading ? 'bd-panel refetching' : 'bd-panel'}>
        {coches.size && !lecture ? (
          <SelectionBar
            meta={meta}
            busy={busy}
            resume={
              <>
                <b>{nOps(coches.size)}</b>
                <span className="muted"> · {formatCents(cochees.reduce((s, t) => s + t.montant, 0), { signed: true })}</span>
              </>
            }
            onCategorie={(id) => modifier({ category_id: id })}
            onIgnorer={() => modifier({ ignoree: true })}
            onClear={() => setCoches(new Set())}
          >
            {cochees.some((t) => t.ignoree) ? (
              <Button size="sm" disabled={busy} onClick={() => modifier({ ignoree: false })}>
                Ne plus ignorer
              </Button>
            ) : null}
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => modifier({ auto: true })} title="Oublie le choix fait à la main : les règles s’appliquent de nouveau">
              Classement automatique
            </Button>
          </SelectionBar>
        ) : null}
        {!data ? null : !lignes.length ? (
          <div className="empty">
            <p>{filtre ? 'Aucune opération ne correspond à ces filtres.' : 'Aucune opération pour l’instant.'}</p>
            {filtre ? null : <a href="#/comptes">Connecter une banque ou importer un fichier</a>}
          </div>
        ) : (
          <>
            <TransactionTable
              rows={lignes.map((t) => txRow(meta, t))}
              onRowClick={(r) => setOuverte(lignes.find((t) => t.id === r.id) ?? null)}
              selectedId={ouverte?.id}
              sort={{ key: tri.startsWith('montant') ? 'montant' : tri === 'libelle' ? 'libelle' : 'date', dir: tri === 'date_asc' || tri === 'montant' || tri === 'libelle' ? 'asc' : 'desc' }}
              onSort={trier}
              checked={lecture ? undefined : coches}
              onCheck={lecture ? undefined : cocher}
              onCheckAll={(all, on) => setCoches(on ? new Set(all) : new Set())}
            />
            <div className="pager">
              <span>
                Page {data.page} sur {pages}
              </span>
              <span className="row">
                <Button size="sm" variant="quiet" icon="prev" disabled={page <= 1} onClick={() => (setPage(page - 1), setCoches(new Set()))}>
                  Précédente
                </Button>
                <Button size="sm" variant="quiet" disabled={page >= pages} onClick={() => (setPage(page + 1), setCoches(new Set()))}>
                  Suivante
                </Button>
              </span>
            </div>
          </>
        )}
      </section>

      {ouverte ? <TransactionDrawer key={ouverte.id} tx={ouverte} meta={meta} onClose={() => setOuverte(null)} onChanged={recharger} /> : null}
    </main>
  );
}
