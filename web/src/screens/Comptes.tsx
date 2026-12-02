import { useState } from 'react';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { AccountGroup, Alert, Amount, Button, Field, Panel, Segmented, SelectField, type AccountItem } from '../ds';
import { formatCents, formatDate, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';

interface Overview {
  date: string;
  total: number;
  groupes: {
    groupe: 'courant' | 'epargne' | 'placement';
    total: number;
    comptes: {
      id: number; nom: string; nature: string; institution: string | null; solde: number; date: string | null; manuel: boolean;
      ancien: boolean; enCours: number; quotePart: number; cartes: { id: number; nom: string; last4: string; enCours: number }[];
    }[];
  }[];
}

const TITLES = { courant: 'Disponible', epargne: 'Épargne réglementée', placement: 'Placements' };

export function Comptes({ refreshMeta }: ScreenProps) {
  const { data, reload } = useApi<Overview>('/api/overview');
  const [lecture, setLecture] = useState<'foyer' | 'moi'>('foyer');
  const [releve, setReleve] = useState<number | 'choose' | null>(null);

  if (!data) return <main className="main" />;
  const share = (cents: number, qp: number) => (lecture === 'moi' ? Math.round((cents * qp) / 100) : cents);
  const groups = data.groupes.map((g) => ({
    ...g,
    comptes: g.comptes.map((c) => ({ ...c, solde: share(c.solde, c.quotePart), enCours: share(c.enCours, c.quotePart) })),
  }));
  const groupTotal = (g: (typeof groups)[number]) => g.comptes.reduce((s, c) => s + c.solde, 0);
  const total = groups.reduce((s, g) => s + groupTotal(g), 0);
  const positive = groups.map((g) => Math.max(groupTotal(g), 0));
  const posSum = positive.reduce((a, b) => a + b, 0) || 1;
  const externals = groups.flatMap((g) => g.comptes).filter((c) => c.nature === 'external');
  const stale = externals.filter((c) => c.ancien);

  const items = (g: (typeof groups)[number]): AccountItem[] =>
    g.comptes.map((c) => ({
      id: c.id,
      name: c.nom,
      institution:
        c.nature === 'external'
          ? c.institution || 'Saisie manuelle'
          : [c.institution || 'BoursoBank', c.cartes.length ? 'carte' + (c.cartes.length > 1 ? 's ' : ' ') + c.cartes.map((k) => '… ' + k.last4).join(' et ') : null]
              .filter(Boolean)
              .join(' · '),
      cents: c.solde,
      asOf: c.date,
      manual: c.manuel,
      stale: c.ancien,
      pendingCents: c.enCours,
      action:
        c.nature === 'external' ? (
          <a href="#/comptes" onClick={(e) => (e.preventDefault(), setReleve(c.id))}>
            Saisir un relevé
          </a>
        ) : null,
    }));

  const empty = groups.every((g) => g.comptes.length === 0);
  const [courant, epargne, placement] = groups;

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Comptes</h1>
          <p className="page-sub">Patrimoine total au {formatDate(data.date)}{lecture === 'moi' ? ' · quote-part appliquée' : ''}</p>
          <Amount cents={total} variant="balance" size="xl" />
        </div>
        <div className="page-actions">
          <Segmented label="Lecture" value={lecture} onChange={setLecture} options={[{ value: 'foyer', label: 'Foyer' }, { value: 'moi', label: 'Mes finances' }]} />
          <Button icon="plus" onClick={() => setReleve('choose')} disabled={externals.length === 0}>
            Saisir un relevé
          </Button>
        </div>
      </header>

      {empty ? (
        <Panel>
          <div className="empty">
            <p>Aucun compte pour l’instant. Importez un export Bourso ou ajoutez un compte externe.</p>
            <div className="row">
              <a className="bd-btn bd-btn-primary" href="#/import" style={{ textDecoration: 'none' }}>Importer des exports CSV</a>
              <a className="bd-btn bd-btn-secondary" href="#/configuration" style={{ textDecoration: 'none' }}>Ajouter un compte externe</a>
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
            </div>
            <div className="stack-lg" style={{ minWidth: 0 }}>
              <AccountGroup group="placement" title={TITLES.placement} accounts={items(placement)} />
              {stale.map((c) => (
                <Alert
                  key={c.id}
                  tone="warning"
                  title={`Relevé ${c.nom.match(/^[AEIOUÉ]/i) ? 'de l’' : 'du '}${c.nom} daté de plus de 3 mois`}
                  action={<Button size="sm" onClick={() => setReleve(c.id)}>Saisir un relevé</Button>}
                >
                  {c.date ? `Dernier relevé le ${formatDate(c.date)}. ` : 'Aucun relevé saisi. '}Saisissez le solde actuel pour garder la vue 360 juste.
                </Alert>
              ))}
            </div>
          </div>
        </>
      )}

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
