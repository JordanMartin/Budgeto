import { useState } from 'react';
import { useUrlState } from '../history';
import { api } from '../api';
import { vueMoi, type ScreenProps } from '../App';
import { AccountGroup, Alert, Amount, Badge, Button, Field, Panel, SelectField, type AccountItem, type RowMenuItem } from '../ds';
import { formatCents, formatDate, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';
import { AccountDialog, ComptesReglages, NEW_EXTERNAL, type Account } from './ComptesReglages';
import { ActifDialog, ActifsDialog, CoursDialog, LigneDialog, LiquiditesDialog, PositionsDialog, type InstrumentRow, type Ligne, type PlacementsOverview } from './Positions';

/** Fenêtre ouverte : une seule à la fois ; une ligne ou des liquidités modifiées ramènent aux positions du compte. */
type Vue =
  | { kind: 'positions'; id: number }
  | { kind: 'ligne'; id: number; edit?: Ligne }
  | { kind: 'cash'; id: number }
  | { kind: 'cours'; id?: number; fromActifs?: boolean }
  | { kind: 'actifs' }
  | { kind: 'actif'; edit?: InstrumentRow };

interface Overview {
  date: string;
  total: number;
  groupes: {
    groupe: 'courant' | 'epargne' | 'placement';
    total: number;
    comptes: {
      id: number; nom: string; nature: string; institution: string | null; titulaires: string[]; solde: number; date: string | null; manuel: boolean;
      ancien: boolean; enCours: number; positions: number | null; cartes: { id: number; nom: string; last4: string; enCours: number }[];
      /** Compte de passage : externe, sans solde ; fluxMois = ce que les comptes visibles lui ont versé ce mois-ci. */
      passage: boolean; fluxMois: number | null; motif: string | null;
    }[];
  }[];
}

const TITLES = { courant: 'Disponible', epargne: 'Épargne', placement: 'Placements' };

export function Comptes({ meta, refreshMeta, params, moi }: ScreenProps) {
  const { data, reload } = useApi<Overview>('/api/overview');
  const accounts = useApi<Account[]>('/api/accounts');
  // Compte en cours de modification (ou nouveau compte externe) : une seule fenêtre à la fois.
  const [editAccount, setEditAccount] = useState<Partial<Account> | null>(null);
  // Incrémentée après un ajout depuis l'en-tête : les tableaux de réglages se rechargent.
  const [version, setVersion] = useState(0);
  const changed = () => {
    reload();
    accounts.reload();
    placements.reload();
    refreshMeta();
  };
  const placements = useApi<PlacementsOverview>('/api/placements');
  const [releve, setReleve] = useState<number | 'choose' | null>(null);
  // Liens directs : Anomalies ouvre la mise à jour des cours, un lien peut ouvrir les positions d'un compte.
  const [vue, setVue] = useState<Vue | null>(() =>
    params.get('cours') === '1' ? { kind: 'cours' } : params.get('positions') ? { kind: 'positions', id: Number(params.get('positions')) } : null,
  );

  // Vue des positions ou des cours : dans l'URL, « Retour » la referme.
  useUrlState('comptes', { cours: vue?.kind === 'cours' ? '1' : undefined, positions: vue?.kind === 'positions' ? vue.id : undefined });

  if (!data) return <main className="main" />;
  const pl = placements.data;
  const suivi = (id: number) => pl?.comptes.find((c) => c.accountId === id);
  const detenus = pl?.instruments.filter((i) => i.quantite > 0) ?? [];
  const coursAnciens = detenus.filter((i) => i.ancien).length;
  const back = (id: number) => (suivi(id)?.suivi ? setVue({ kind: 'positions', id }) : setVue(null));
  const savedPositions = (next: Vue | null) => {
    setVue(next);
    reload();
    placements.reload();
    refreshMeta();
  };
  // Vue Moi : ses comptes (seul titulaire) dans le total, comme sur l'Accueil ; les comptes partagés à part, hors total.
  const prenom = vueMoi(moi) != null ? (moi?.personne ?? null) : null;
  type Compte = Overview['groupes'][number]['comptes'][number];
  const estMien = (c: Compte) => c.titulaires.length === 1 && c.titulaires[0] === prenom;
  const groups = prenom ? data.groupes.map((g) => ({ ...g, comptes: g.comptes.filter(estMien) })) : data.groupes;
  const partages = prenom ? data.groupes.flatMap((g) => g.comptes).filter((c) => c.titulaires.length > 1 && c.titulaires.includes(prenom)) : [];
  const groupTotal = (g: (typeof groups)[number]) => g.comptes.reduce((s, c) => s + c.solde, 0);
  const total = groups.reduce((s, g) => s + groupTotal(g), 0);
  const positive = groups.map((g) => Math.max(groupTotal(g), 0));
  const posSum = positive.reduce((a, b) => a + b, 0) || 1;
  // Les comptes suivis par positions se valorisent par quantités × cours, pas par relevé.
  const externals = groups.flatMap((g) => g.comptes).filter((c) => c.nature === 'external' && !c.passage && c.positions == null);
  const stale = externals.filter((c) => c.ancien);

  const edit = (id: number) => {
    const a = accounts.data?.find((x) => x.id === id);
    if (a) setEditAccount(a);
  };
  // Arrêter le suivi par positions : lignes et liquidités retirées, le compte revient au suivi par relevé.
  const stopTracking = async (id: number) => {
    const c = suivi(id);
    const n = c?.lignes.length ?? 0;
    if (!window.confirm(`Arrêter le suivi par positions de ${c?.nom ?? 'ce compte'} ? Ses ${n} ligne${n > 1 ? 's' : ''} et ses liquidités seront retirées ; il sera de nouveau valorisé par ses relevés. Les actifs et leurs cours sont gardés.`)) return;
    await api(`/api/placements/${id}/positions`, { method: 'DELETE' });
    savedPositions(null);
  };
  const modifier = (id: number): RowMenuItem => ({ label: 'Modifier le compte', icon: 'pencil', hint: 'Nom, type, propriétaire, rangement dans le patrimoine', onClick: () => edit(id) });
  const menuOf = (c: (typeof groups)[number]['comptes'][number]): RowMenuItem[] =>
    c.positions != null
      ? [
          { label: 'Voir les positions', icon: 'eye', lecture: true, onClick: () => setVue({ kind: 'positions', id: c.id }) },
          { label: 'Arrêter le suivi par positions', icon: 'undo', hint: 'Revenir au suivi par relevé', onClick: () => stopTracking(c.id) },
          modifier(c.id),
        ]
      : c.passage
      ? [modifier(c.id)]
      : c.nature === 'external'
      ? [
          { label: 'Saisir un relevé', icon: 'releve', onClick: () => setReleve(c.id) },
          ...(suivi(c.id)
            ? [{ label: 'Suivre par positions', icon: 'layers' as const, hint: 'Valoriser ce compte par quantités détenues × cours saisis, à la place des relevés', onClick: () => setVue({ kind: 'ligne', id: c.id }) }]
            : []),
          modifier(c.id),
        ]
      : [modifier(c.id)];
  const info = (id: number) => accounts.data?.find((x) => x.id === id);
  const multi = (meta?.personnes.length ?? 0) > 1;
  // Visibilité : « totaux seulement » pour le compte d'un autre membre ; ce que les autres voient de ses propres comptes.
  const visBadge = (id: number) => {
    const a = info(id);
    if (!multi || !a) return null;
    if (a.acces === 1) return <Badge tone="warning">Totaux seulement</Badge>;
    if (a.visibilite === 'totaux') return <Badge>Totaux partagés</Badge>;
    if (a.visibilite === 'prive') return <Badge>Privé</Badge>;
    return null;
  };
  const items = (g: { comptes: Compte[] }): AccountItem[] =>
    g.comptes.map((c) => ({
      id: c.id,
      name: c.nom,
      // Le propriétaire (une personne ou « Commun ») suit l'établissement et les cartes.
      institution: [
        c.passage
          ? ['Compte de passage', c.motif ? `reconnu par ${c.motif}` : null].filter(Boolean).join(' · ')
          : c.positions != null
          ? [c.institution, `${c.positions} ligne${c.positions > 1 ? 's' : ''}`].filter(Boolean).join(' · ')
          : c.nature === 'external'
          ? c.institution || 'Saisie manuelle'
          : [c.institution || null, c.cartes.length ? 'carte' + (c.cartes.length > 1 ? 's ' : ' ') + c.cartes.map((k) => '… ' + k.last4).join(' et ') : null]
              .filter(Boolean)
              .join(' · '),
        c.titulaires.join(' et '),
      ]
        .filter(Boolean)
        .join(' · '),
      cents: c.solde,
      asOf: c.date,
      manual: c.manuel,
      stale: c.ancien,
      staleLabel: c.positions != null ? (c.date ? 'Cours du ' + formatDate(c.date) : 'Cours à saisir') : undefined,
      pendingCents: c.enCours,
      passage: c.passage ? { fluxCents: c.fluxMois ?? 0 } : undefined,
      action: visBadge(c.id),
      // Compte d'un autre membre vu en totaux : ni modification ni saisie.
      menu: info(c.id)?.acces === 1 ? [] : menuOf(c),
    }));

  const empty = data.groupes.every((g) => g.comptes.length === 0);
  const [courant, epargne, placement] = groups;

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">{prenom ? `Comptes · ${prenom}` : 'Comptes'}</h1>
          <p className="page-sub">
            {prenom ? `Votre patrimoine au ${formatDate(data.date)} : vos comptes, les comptes partagés à part. La vue Foyer montre tous les comptes.` : `Patrimoine total au ${formatDate(data.date)}`}
          </p>
          <Amount cents={total} variant="balance" size="xl" />
        </div>
        <div className="page-actions">
          <Button data-ecriture icon="plus" onClick={() => setEditAccount(NEW_EXTERNAL)}>
            Ajouter un compte externe
          </Button>
        </div>
      </header>

      {empty ? (
        <Panel>
          <div className="empty">
            <p>Aucun compte pour l’instant. Importez un relevé ou ajoutez un compte externe.</p>
            <div className="row">
              <a className="bd-btn bd-btn-primary" href="#/import" style={{ textDecoration: 'none' }}>Importer des exports CSV</a>
              <Button data-ecriture onClick={() => setEditAccount(NEW_EXTERNAL)}>Ajouter un compte externe</Button>
            </div>
          </div>
        </Panel>
      ) : (
        <>
          <section aria-label="Répartition" className="stack" style={{ gap: 8 }}>
            <div className="split-bar">
              {groups.map((g, i) =>
                positive[i] > 0 ? <div key={g.groupe} style={{ flex: `0 0 ${(positive[i] / posSum) * 100}%`, background: `var(--group-${g.groupe})` }} /> : null,
              )}
            </div>
            <div className="legend">
              {groups.map((g, i) => (
                <span key={g.groupe}>
                  <span className="swatch" style={{ background: `var(--group-${g.groupe})` }} />
                  {TITLES[g.groupe]} {Math.round((positive[i] / posSum) * 100)} %
                </span>
              ))}
            </div>
          </section>
          <div className="cols-2">
            <div className="stack-lg" style={{ minWidth: 0 }}>
              <AccountGroup group="courant" title={TITLES.courant} accounts={items(courant)} />
              <AccountGroup group="epargne" title={TITLES.epargne} accounts={items(epargne)} />
              {partages.length ? <AccountGroup group="courant" title="Comptes partagés, hors total" accounts={items({ comptes: partages })} /> : null}
            </div>
            <div className="stack-lg" style={{ minWidth: 0 }}>
              <AccountGroup
                group="placement"
                title={TITLES.placement}
                accounts={items(placement)}
                menu={[
                  { label: 'Actifs', icon: 'coins', lecture: true, hint: 'Actions, ETF, fonds, crypto… : quantités, cours, valeur', onClick: () => setVue({ kind: 'actifs' }) },
                  ...(detenus.length ? [{ label: 'Mettre à jour les cours', icon: 'trending' as const, onClick: () => setVue({ kind: 'cours' }) }] : []),
                  ...(externals.length ? [{ label: 'Saisir un relevé', icon: 'releve' as const, onClick: () => setReleve('choose') }] : []),
                ]}
              />
              {coursAnciens ? (
                <Alert
                  tone="warning"
                  title={`${coursAnciens} actif${coursAnciens > 1 ? 's' : ''} sans cours récent`}
                  action={<Button data-ecriture size="sm" onClick={() => setVue({ kind: 'cours' })}>Mettre à jour les cours</Button>}
                >
                  Un cours de plus de 31 jours, ou absent, fausse le patrimoine. Un actif sans cours compte pour 0 €.
                </Alert>
              ) : null}
              {stale.filter((c) => c.positions == null).map((c) => (
                <Alert
                  key={c.id}
                  tone="warning"
                  title={`Relevé ${c.nom.match(/^[AEIOUÉ]/i) ? 'de l’' : 'du '}${c.nom} daté de plus de 3 mois`}
                  action={<Button data-ecriture size="sm" onClick={() => setReleve(c.id)}>Saisir un relevé</Button>}
                >
                  {c.date ? `Dernier relevé le ${formatDate(c.date)}. ` : 'Aucun relevé saisi. '}Saisissez le solde actuel pour garder le patrimoine juste.
                </Alert>
              ))}
            </div>
          </div>
        </>
      )}

      {pl && vue?.kind === 'positions' && suivi(vue.id)?.suivi ? (
        <PositionsDialog
          compte={suivi(vue.id)!}
          onClose={() => setVue(null)}
          onAdd={() => setVue({ kind: 'ligne', id: vue.id })}
          onEdit={(l) => setVue({ kind: 'ligne', id: vue.id, edit: l })}
          onCash={() => setVue({ kind: 'cash', id: vue.id })}
          onCours={() => setVue({ kind: 'cours', id: vue.id })}
          onStop={() => stopTracking(vue.id)}
        />
      ) : null}
      {pl && vue?.kind === 'ligne' && suivi(vue.id) ? (
        <LigneDialog
          comptes={pl.comptes}
          instruments={pl.instruments}
          accountId={vue.id}
          edit={vue.edit}
          onClose={() => back(vue.id)}
          onSaved={() => savedPositions({ kind: 'positions', id: vue.id })}
        />
      ) : null}
      {pl && vue?.kind === 'cash' && suivi(vue.id) ? (
        <LiquiditesDialog compte={suivi(vue.id)!} onClose={() => back(vue.id)} onSaved={() => savedPositions({ kind: 'positions', id: vue.id })} />
      ) : null}
      {pl && vue?.kind === 'cours' ? (
        <CoursDialog
          instruments={vue.id != null ? detenus.filter((i) => suivi(vue.id!)?.lignes.some((l) => l.instrument.id === i.id && l.quantite > 0)) : detenus}
          onClose={() => (vue.id != null ? back(vue.id) : setVue(vue.fromActifs ? { kind: 'actifs' } : null))}
          onSaved={() => savedPositions(vue.id != null ? { kind: 'positions', id: vue.id } : vue.fromActifs ? { kind: 'actifs' } : null)}
        />
      ) : null}
      {pl && vue?.kind === 'actifs' ? (
        <ActifsDialog
          instruments={pl.instruments}
          onClose={() => setVue(null)}
          onAdd={() => setVue({ kind: 'actif' })}
          onEdit={(i) => setVue({ kind: 'actif', edit: i })}
          onCours={() => setVue({ kind: 'cours', fromActifs: true })}
        />
      ) : null}
      {pl && vue?.kind === 'actif' ? (
        <ActifDialog key={vue.edit?.id ?? 'nouveau'} actif={vue.edit} onClose={() => setVue({ kind: 'actifs' })} onSaved={() => savedPositions({ kind: 'actifs' })} />
      ) : null}

      <ComptesReglages accounts={accounts.data ?? []} meta={meta} version={version} onEditAccount={setEditAccount} onChange={changed} />

      {editAccount ? (
        <AccountDialog
          key={editAccount.id ?? 'nouveau'}
          account={editAccount}
          meta={meta}
          moiPersonne={moi?.personne_id}
          gestion={!!moi?.gestion}
          onClose={() => setEditAccount(null)}
          onSaved={() => {
            setEditAccount(null);
            setVersion((v) => v + 1);
            changed();
          }}
        />
      ) : null}

      {releve !== null ? (
        <ReleveDialog
          accounts={externals.map((c) => ({ id: c.id, nom: c.nom }))}
          initial={releve === 'choose' ? externals[0]?.id : releve}
          onClose={() => setReleve(null)}
          onSaved={() => {
            setReleve(null);
            reload();
            refreshMeta();
          }}
        />
      ) : null}
    </main>
  );
}

export function ReleveDialog({ accounts, initial, onClose, onSaved }: { accounts: { id: number; nom: string }[]; initial?: number; onClose: () => void; onSaved: () => void }) {
  const [account, setAccount] = useState(String(initial ?? accounts[0]?.id ?? ''));
  const [date, setDate] = useState(todayIso());
  const [montant, setMontant] = useState('');
  const [error, setError] = useState<string | null>(null);
  const cents = parseCents(montant);
  const save = async () => {
    try {
      await api(`/api/accounts/${account}/balances`, { body: { date, montant: cents } });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <div className="dialog-scrim" onClick={onClose} />
      <div className="dialog" role="dialog" aria-label="Saisir un relevé">
        <Panel title="Saisir un relevé" subtitle="Solde d’un compte externe à une date donnée">
          <form className="stack" onSubmit={(e) => (e.preventDefault(), cents != null && save())}>
            <SelectField label="Compte" value={account} onChange={(e) => setAccount(e.target.value)} options={accounts.map((a) => ({ value: a.id, label: a.nom }))} />
            <div className="form-grid">
              <Field label="Date du relevé" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              <Field
                label="Solde"
                amount
                placeholder="0,00"
                value={montant}
                onChange={(e) => setMontant(e.target.value)}
                error={montant && cents == null ? 'Montant illisible.' : undefined}
                hint={cents != null ? formatCents(cents) : undefined}
              />
            </div>
            {error ? <Alert tone="danger" title="Relevé non enregistré">{error}</Alert> : null}
            <div className="row row-end">
              <Button variant="quiet" onClick={onClose}>Annuler</Button>
              <Button variant="primary" type="submit" disabled={cents == null || !date || !account}>Enregistrer le relevé</Button>
            </div>
          </form>
        </Panel>
      </div>
    </>
  );
}
