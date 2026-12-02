import { useState, type ReactNode } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api } from '../api';
import type { ScreenProps } from '../App';
import { Alert, Badge, Button, CategoryTag, Field, Panel, SelectField } from '../ds';
import { formatCents, formatDate, parseCents, todayIso } from '../format';
import { useApi } from '../hooks';
import { RecoveryCodes } from './RecoveryCodes';

/**
 * Configuration : comptes, cartes (mode historisé), comptes externes, catégories, règles de
 * contribution, quote-parts et sécurité. Pas encore de maquette : composants du design system seuls.
 */

interface Account {
  id: number; nature: 'imported' | 'external'; type: string; nom: string; institution: string | null; numero: string | null; iban: string | null;
  motif_libelle: string | null; proprietaire: string | null; groupe_360: string; actif: number;
}
interface Card { id: number; nom: string; last4: string; numero_masque: string; account_id: number; compte_nom: string; motif_reglement: string | null; modes: { id: number; mode: string; date_effet: string }[] }
interface Rule { id: number; account_id: number | null; compte_nom: string | null; motif: string; montant: number | null; contributeur: string }
interface Category { id: number; parent_id: number | null; nom: string; couleur: string | null; quote_part: number | null }

const TYPES = [
  { value: 'courant', label: 'Compte courant' }, { value: 'livret', label: 'Livret' }, { value: 'pea', label: 'PEA' },
  { value: 'assurance_vie', label: 'Assurance-vie' }, { value: 'cto', label: 'Compte-titres' }, { value: 'per', label: 'PER' },
  { value: 'crypto', label: 'Crypto' }, { value: 'autre', label: 'Autre' },
];
const OWNERS = [{ value: 'Jordan', label: 'Jordan' }, { value: 'Conjointe', label: 'Conjointe' }, { value: 'Commun', label: 'Commun (partagé)' }];
const GROUPS = [{ value: 'courant', label: 'Disponible' }, { value: 'epargne', label: 'Épargne réglementée' }, { value: 'placement', label: 'Placements' }];
const COLORS = Array.from({ length: 8 }, (_, i) => ({ value: `var(--chart-${i + 1})`, label: `Couleur ${i + 1}` }));
const typeLabel = (t: string) => TYPES.find((x) => x.value === t)?.label ?? t;
const groupLabel = (g: string) => GROUPS.find((x) => x.value === g)?.label ?? g;
const modeLabel = (m: string) => (m === 'deferred' ? 'Différé' : 'Immédiat');

export function Configuration({ refreshMeta }: ScreenProps) {
  const accounts = useApi<Account[]>('/api/accounts');
  const cards = useApi<Card[]>('/api/cards');
  const rules = useApi<Rule[]>('/api/contribution-rules');
  const categories = useApi<Category[]>('/api/categories');
  const [editAccount, setEditAccount] = useState<Partial<Account> | null>(null);
  const [editCard, setEditCard] = useState<Card | null>(null);
  const [editCategory, setEditCategory] = useState<Partial<Category> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => {
    accounts.reload();
    cards.reload();
    rules.reload();
    categories.reload();
    refreshMeta();
  };
  const imported = accounts.data?.filter((a) => a.nature === 'imported') ?? [];
  const externals = accounts.data?.filter((a) => a.nature === 'external') ?? [];
  const cats = categories.data ?? [];

  return (
    <main className="main">
      <header className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Configuration</h1>
          <p className="page-sub">Comptes, cartes, catégories et règles. Chaque changement relance les rapprochements.</p>
        </div>
      </header>
      {error ? <Alert tone="danger" title="Action impossible">{error}</Alert> : null}

      <Panel title="Comptes importés" subtitle="Créés à l’import d’un export Bourso" flush>
        <SimpleTable
          head={['Compte', 'Type', 'Propriétaire', 'Vue 360', '']}
          empty="Aucun compte : importez un export CSV pour les créer."
          rows={imported.map((a) => [
            <><b>{a.nom}</b><span className="bd-tx-sub raw">{a.numero}</span></>,
            typeLabel(a.type),
            a.proprietaire ?? '—',
            groupLabel(a.groupe_360),
            <Button size="sm" variant="quiet" onClick={() => setEditAccount(a)}>Modifier</Button>,
          ])}
        />
      </Panel>

      <Panel title="Cartes" subtitle="Le mode de débit est historisé : un passage en immédiat s’applique à partir de sa date d’effet" flush>
        <SimpleTable
          head={['Carte', 'Compte', 'Mode de débit', '']}
          empty="Aucune carte : elles sont proposées à la configuration lors de l’import."
          rows={(cards.data ?? []).map((c) => [
            <><b>{c.nom}</b><span className="bd-tx-sub raw">{c.numero_masque}</span></>,
            c.compte_nom,
            <div className="stack" style={{ gap: 2 }}>
              {c.modes.map((m) => (
                <span key={m.id}>{modeLabel(m.mode)} <span className="caption">{m.date_effet <= '1900-12-31' ? 'depuis toujours' : `depuis le ${formatDate(m.date_effet)}`}</span></span>
              ))}
            </div>,
            <Button size="sm" variant="quiet" onClick={() => setEditCard(c)}>Modifier</Button>,
          ])}
        />
      </Panel>

      <Panel
        title="Comptes externes"
        subtitle="PEA, assurance-vie, CTO… sans transactions : leur solde vient des relevés saisis"
        actions={<Button size="sm" icon="plus" onClick={() => setEditAccount({ nature: 'external', type: 'pea', groupe_360: 'placement', proprietaire: 'Jordan' })}>Ajouter un compte externe</Button>}
        flush
      >
        <SimpleTable
          head={['Compte', 'Type', 'Reconnaissance des virements', 'Vue 360', '']}
          empty="Aucun compte externe."
          rows={externals.map((a) => [
            <><b>{a.nom}</b><span className="bd-tx-sub">{a.institution ?? 'Établissement inconnu'}{a.proprietaire ? ` · ${a.proprietaire}` : ''}</span></>,
            typeLabel(a.type),
            a.iban || a.motif_libelle ? <span className="raw">{[a.iban, a.motif_libelle].filter(Boolean).join(' · ')}</span> : <span className="muted">Inconnue</span>,
            groupLabel(a.groupe_360),
            <Button size="sm" variant="quiet" onClick={() => setEditAccount(a)}>Modifier</Button>,
          ])}
        />
      </Panel>

      <CommonShare onSaved={refresh} />

      <ContributionRules rules={rules.data ?? []} accounts={imported} onChange={refresh} onError={setError} />

      <Panel
        title="Catégories"
        subtitle="Deux niveaux, créées depuis les catégories Bourso rencontrées à l’import. Une quote-part de catégorie remplace la part commune sur les comptes communs."
        actions={<Button size="sm" icon="plus" onClick={() => setEditCategory({ parent_id: null })}>Ajouter une catégorie</Button>}
        flush
      >
        <SimpleTable
          head={['Catégorie', 'Ta part sur les comptes communs', '']}
          empty="Aucune catégorie : elles apparaîtront au premier import."
          rows={cats
            .filter((c) => c.parent_id === null)
            .flatMap((p) => [p, ...cats.filter((c) => c.parent_id === p.id)])
            .map((c) => {
              const parent = cats.find((p) => p.id === c.parent_id);
              return [
                <span style={{ paddingLeft: parent ? 24 : 0, display: 'inline-flex' }}>
                  <CategoryTag name={c.nom} color={c.couleur ?? parent?.couleur} />
                </span>,
                c.quote_part != null ? `${c.quote_part} %` : <span className="muted">{parent?.quote_part != null ? `${parent.quote_part} % (parente)` : 'Part commune'}</span>,
                <Button size="sm" variant="quiet" onClick={() => setEditCategory(c)}>Modifier</Button>,
              ];
            })}
        />
      </Panel>

      <Security />

      {editAccount ? <AccountDialog account={editAccount} onClose={() => setEditAccount(null)} onSaved={() => (setEditAccount(null), refresh())} /> : null}
      {editCard ? <CardDialog card={editCard} accounts={imported} onClose={() => setEditCard(null)} onSaved={() => (setEditCard(null), refresh())} /> : null}
      {editCategory ? <CategoryDialog category={editCategory} parents={cats.filter((c) => c.parent_id === null && c.id !== editCategory.id)} onClose={() => setEditCategory(null)} onSaved={() => (setEditCategory(null), refresh())} /> : null}
    </main>
  );
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <div className="empty"><p>{empty}</p></div>;
  return (
    <div className="bd-table-wrap">
      <table className="bd-table simple-table">
        <thead>
          <tr>{head.map((h, i) => <th key={i} className={i === head.length - 1 && !h ? 'bd-num' : undefined}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={j === r.length - 1 && !head[j] ? 'bd-num' : undefined}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Dialog({ title, subtitle, children, onClose }: { title: string; subtitle?: ReactNode; children: ReactNode; onClose: () => void }) {
  return (
    <>
      <div className="dialog-scrim" onClick={onClose} />
      <div className="dialog" role="dialog" aria-label={title}>
        <Panel title={title} subtitle={subtitle}>{children}</Panel>
      </div>
    </>
  );
}

function useSave(onSaved: () => void) {
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { error, run };
}

function AccountDialog({ account, onClose, onSaved }: { account: Partial<Account>; onClose: () => void; onSaved: () => void }) {
  const [a, setA] = useState(account);
  const { error, run } = useSave(onSaved);
  const set = (k: keyof Account, v: unknown) => setA((x) => ({ ...x, [k]: v }));
  const isNew = !a.id;
  const external = a.nature === 'external';
  const save = () =>
    run(() => {
      const body = {
        nom: a.nom, type: a.type, institution: a.institution, iban: a.iban, motif_libelle: a.motif_libelle, proprietaire: a.proprietaire,
        groupe_360: a.groupe_360, actif: a.actif ?? 1,
      };
      return isNew ? api('/api/accounts', { body: { ...body, nature: 'external' } }) : api(`/api/accounts/${a.id}`, { method: 'PATCH', body });
    });
  return (
    <Dialog title={isNew ? 'Ajouter un compte externe' : `Modifier ${a.nom}`} subtitle={a.numero ? <span className="raw">{a.numero}</span> : undefined} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        <div className="form-grid">
          <Field label="Nom" value={a.nom ?? ''} onChange={(e) => set('nom', e.target.value)} className="span-2" />
          <SelectField label="Type" value={a.type ?? 'courant'} onChange={(e) => set('type', e.target.value)} options={external ? TYPES.filter((t) => t.value !== 'courant') : TYPES.slice(0, 2)} />
          <SelectField label="Groupe de la vue 360" value={a.groupe_360 ?? 'courant'} onChange={(e) => set('groupe_360', e.target.value)} options={GROUPS} />
          {external ? <Field label="Établissement" value={a.institution ?? ''} onChange={(e) => set('institution', e.target.value)} /> : null}
          <SelectField label="Propriétaire" value={a.proprietaire ?? 'Jordan'} onChange={(e) => set('proprietaire', e.target.value)} options={OWNERS} />
          {external ? (
            <>
              <Field label="IBAN" value={a.iban ?? ''} onChange={(e) => set('iban', e.target.value)} hint="Facultatif" />
              <Field label="Motif de libellé" value={a.motif_libelle ?? ''} onChange={(e) => set('motif_libelle', e.target.value)} hint="Texte présent dans le libellé des virements" />
            </>
          ) : null}
        </div>
        {!isNew ? (
          <label className="row">
            <input type="checkbox" checked={(a.actif ?? 1) === 1} onChange={(e) => set('actif', e.target.checked ? 1 : 0)} />
            Afficher dans la vue 360
          </label>
        ) : null}
        {error ? <Alert tone="danger" title="Compte non enregistré">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={!a.nom?.trim()}>{isNew ? 'Ajouter le compte' : 'Enregistrer le compte'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function CardDialog({ card, accounts, onClose, onSaved }: { card: Card; accounts: Account[]; onClose: () => void; onSaved: () => void }) {
  const [nom, setNom] = useState(card.nom);
  const [accountId, setAccountId] = useState(String(card.account_id));
  const [motif, setMotif] = useState(card.motif_reglement ?? '');
  const [mode, setMode] = useState(card.modes[card.modes.length - 1]?.mode === 'deferred' ? 'immediate' : 'deferred');
  const [dateEffet, setDateEffet] = useState(todayIso());
  const { error, run } = useSave(onSaved);
  return (
    <Dialog title={`Modifier ${card.nom}`} subtitle={<span className="raw">{card.numero_masque}</span>} onClose={onClose}>
      <div className="stack-lg">
        <form className="stack" onSubmit={(e) => (e.preventDefault(), run(() => api(`/api/cards/${card.id}`, { method: 'PATCH', body: { nom, account_id: Number(accountId), motif_reglement: motif || null } })))}>
          <div className="form-grid">
            <Field label="Nom" value={nom} onChange={(e) => setNom(e.target.value)} />
            <SelectField label="Compte de rattachement" value={accountId} onChange={(e) => setAccountId(e.target.value)} options={accounts.map((a) => ({ value: a.id, label: a.nom }))} />
            <Field label="Motif du libellé de règlement" value={motif} onChange={(e) => setMotif(e.target.value)} className="span-2" hint="Vide : « Relevé différé Carte …» et « Crédit Carte … » suivis des 4 derniers chiffres" />
          </div>
          <div className="row row-end"><Button type="submit">Enregistrer la carte</Button></div>
        </form>
        <div className="stack">
          <h3 className="section-title">Mode de débit</h3>
          {card.modes.map((m) => (
            <div key={m.id} className="row" style={{ justifyContent: 'space-between' }}>
              <span>{modeLabel(m.mode)} <span className="caption">{m.date_effet <= '1900-12-31' ? 'depuis toujours' : `à partir du ${formatDate(m.date_effet)}`}</span></span>
              {card.modes.length > 1 ? <Button size="sm" variant="quiet" onClick={() => run(() => api(`/api/cards/${card.id}/modes/${m.id}`, { method: 'DELETE' }))}>Retirer</Button> : null}
            </div>
          ))}
          <form className="form-grid" onSubmit={(e) => (e.preventDefault(), run(() => api(`/api/cards/${card.id}/modes`, { body: { mode, date_effet: dateEffet } })))}>
            <SelectField label="Nouveau mode" value={mode} onChange={(e) => setMode(e.target.value)} options={[{ value: 'deferred', label: 'Différé' }, { value: 'immediate', label: 'Immédiat' }]} />
            <Field label="À partir du" type="date" value={dateEffet} onChange={(e) => setDateEffet(e.target.value)} />
            <div className="row row-end span-2"><Button type="submit" icon="plus">Ajouter ce changement de mode</Button></div>
          </form>
        </div>
        {error ? <Alert tone="danger" title="Carte non enregistrée">{error}</Alert> : null}
        <div className="row row-end"><Button variant="quiet" onClick={onClose}>Fermer</Button></div>
      </div>
    </Dialog>
  );
}

function CategoryDialog({ category, parents, onClose, onSaved }: { category: Partial<Category>; parents: Category[]; onClose: () => void; onSaved: () => void }) {
  const [c, setC] = useState(category);
  const { error, run } = useSave(onSaved);
  const isNew = !c.id;
  const qp = c.quote_part as unknown as string | number | null | undefined;
  const save = () =>
    run(() => {
      const body = { nom: c.nom, parent_id: c.parent_id || null, couleur: c.couleur || null, quote_part: qp === '' || qp == null ? null : Number(qp) };
      return isNew ? api('/api/categories', { body }) : api(`/api/categories/${c.id}`, { method: 'PATCH', body });
    });
  return (
    <Dialog title={isNew ? 'Ajouter une catégorie' : `Modifier ${c.nom}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        <div className="form-grid">
          <Field label="Nom" value={c.nom ?? ''} onChange={(e) => setC({ ...c, nom: e.target.value })} />
          <SelectField label="Catégorie parente" value={c.parent_id ?? ''} onChange={(e) => setC({ ...c, parent_id: e.target.value ? Number(e.target.value) : null })} options={[{ value: '', label: 'Aucune (niveau 1)' }, ...parents.map((p) => ({ value: p.id, label: p.nom }))]} />
          <SelectField label="Couleur" value={c.couleur ?? ''} onChange={(e) => setC({ ...c, couleur: e.target.value })} options={[{ value: '', label: c.parent_id ? 'Celle de la parente' : 'Gris' }, ...COLORS]} />
          <Field label="Quote-part de Jordan (%)" amount value={qp ?? ''} onChange={(e) => setC({ ...c, quote_part: e.target.value as unknown as number })} hint="Sur les comptes communs. Vide : part commune" />
        </div>
        {error ? <Alert tone="danger" title="Catégorie non enregistrée">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={!c.nom?.trim()}>{isNew ? 'Ajouter la catégorie' : 'Enregistrer la catégorie'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

function CommonShare({ onSaved }: { onSaved: () => void }) {
  const { data, reload } = useApi<{ quote_part_commun: number }>('/api/settings');
  const [value, setValue] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = value ?? (data ? String(data.quote_part_commun) : '');
  const bad = v !== '' && !(/^\d+$/.test(v) && Number(v) <= 100);
  const save = async () => {
    setError(null);
    try {
      await api('/api/settings', { method: 'PUT', body: { quote_part_commun: Number(v) } });
      setValue(null);
      setSaved(true);
      reload();
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Panel title="Répartition des comptes communs" subtitle="Pour la lecture « Mes finances » : la part des dépenses et revenus des comptes communs (propriétaire « Commun ») qui te revient">
      <form className="form-grid" onSubmit={(e) => (e.preventDefault(), !bad && v !== '' && save())}>
        <Field
          label="Ta part (%)"
          amount
          value={v}
          onChange={(e) => (setValue(e.target.value), setSaved(false))}
          error={bad ? 'Un nombre entier entre 0 et 100.' : error ?? undefined}
          hint={!bad && v !== '' ? `Conjointe : ${100 - Number(v)} %. Exceptions possibles par catégorie et par transaction.` : undefined}
        />
        <div className="row" style={{ alignSelf: 'start', marginTop: 22 }}>
          <Button type="submit" disabled={bad || v === '' || value === null}>Enregistrer la répartition</Button>
          {saved ? <span className="caption">Enregistrée</span> : null}
        </div>
      </form>
    </Panel>
  );
}

function ContributionRules({ rules, accounts, onChange, onError }: { rules: Rule[]; accounts: Account[]; onChange: () => void; onError: (e: string | null) => void }) {
  const joint = accounts.find((a) => a.proprietaire && /commun/i.test(a.proprietaire)) ?? accounts[0];
  const [motif, setMotif] = useState('');
  const [contributeur, setContributeur] = useState('Conjointe');
  const [accountId, setAccountId] = useState(String(joint?.id ?? ''));
  const [montant, setMontant] = useState('');
  const bad = montant !== '' && parseCents(montant) == null;
  const add = async () => {
    onError(null);
    try {
      await api('/api/contribution-rules', { body: { motif, contributeur, account_id: accountId ? Number(accountId) : null, montant: montant || null } });
      setMotif('');
      setMontant('');
      onChange();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <Panel title="Règles de contribution" subtitle="Virements reçus d’un compte non suivi (ex. la conjointe vers le joint), reconnus par début de libellé">
      <div className="stack-lg">
        {rules.length ? (
          <div className="stack">
            {rules.map((r) => (
              <div key={r.id} className="row" style={{ justifyContent: 'space-between', borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
                <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <span className="raw" style={{ color: 'var(--ink)' }}>{r.motif}…</span>
                  <span className="caption">
                    {r.compte_nom ?? 'Tous les comptes'}{r.montant != null ? ` · montant ${formatCents(r.montant)}` : ''}
                  </span>
                </div>
                <div className="row">
                  <Badge tone="brand">Contribution · {r.contributeur}</Badge>
                  <Button size="sm" variant="quiet" onClick={async () => (await api(`/api/contribution-rules/${r.id}`, { method: 'DELETE' }), onChange())}>Supprimer</Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Aucune règle. Les virements entre comptes suivis (perso → joint) sont reconnus sans règle.</p>
        )}
        <form className="form-grid" onSubmit={(e) => (e.preventDefault(), add())}>
          <Field label="Le libellé brut commence par" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="VIR Virement depuis CCP BOURSORAMA P" className="span-2" />
          <Field label="Contributeur" value={contributeur} onChange={(e) => setContributeur(e.target.value)} />
          <SelectField label="Sur le compte" value={accountId} onChange={(e) => setAccountId(e.target.value)} options={[{ value: '', label: 'Tous les comptes' }, ...accounts.map((a) => ({ value: a.id, label: a.nom }))]} />
          <Field label="Montant exact" amount value={montant} onChange={(e) => setMontant(e.target.value)} hint="Facultatif" error={bad ? 'Montant illisible.' : undefined} />
          <div className="row" style={{ alignSelf: 'end' }}>
            <Button type="submit" icon="plus" disabled={!motif.trim() || !contributeur.trim() || bad}>Ajouter la règle</Button>
          </div>
        </form>
      </div>
    </Panel>
  );
}

function Security() {
  const { data, reload } = useApi<{ credentials: { id: string; nom: string; created_at: string }[]; recoveryCodesLeft: number }>('/api/auth/credentials');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const addPasskey = async () => {
    setError(null);
    try {
      const optionsJSON = await api('/api/auth/register/options', { method: 'POST' });
      const response = await startRegistration({ optionsJSON });
      await api('/api/auth/register/verify', { body: { response, nom: `Passkey du ${formatDate(todayIso())}` } });
      reload();
    } catch (e) {
      const err = e as Error;
      setError(err.name === 'NotAllowedError' ? 'Opération annulée.' : err.message);
    }
  };
  return (
    <Panel title="Sécurité" subtitle="Passkeys autorisées et codes de récupération" actions={<Button size="sm" icon="plus" onClick={addPasskey}>Ajouter une passkey</Button>}>
      <div className="stack">
        {data?.credentials.map((c) => (
          <div key={c.id} className="row" style={{ justifyContent: 'space-between' }}>
            <span>{c.nom} <span className="caption">ajoutée le {formatDate(c.created_at.slice(0, 10))}</span></span>
            {data.credentials.length > 1 ? (
              <Button size="sm" variant="quiet" onClick={async () => (await api(`/api/auth/credentials/${encodeURIComponent(c.id)}`, { method: 'DELETE' }), reload())}>Retirer</Button>
            ) : null}
          </div>
        ))}
        <div className="row" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <span>{data ? `${data.recoveryCodesLeft} code${data.recoveryCodesLeft > 1 ? 's' : ''} de récupération inutilisé${data.recoveryCodesLeft > 1 ? 's' : ''}` : ''}</span>
          <Button size="sm" onClick={async () => (setCodes((await api<{ recoveryCodes: string[] }>('/api/auth/recovery-codes', { method: 'POST' })).recoveryCodes), reload())}>
            Générer de nouveaux codes
          </Button>
        </div>
        {codes ? (
          <Alert tone="warning" title="Nouveaux codes de récupération" action={<Button size="sm" variant="quiet" onClick={() => setCodes(null)}>Masquer</Button>}>
            Les anciens codes ne fonctionnent plus. Notez ceux-ci hors ligne.
            <div style={{ marginTop: 8 }}><RecoveryCodes codes={codes} /></div>
          </Alert>
        ) : null}
        {error ? <Alert tone="danger" title="Passkey non ajoutée">{error}</Alert> : null}
      </div>
    </Panel>
  );
}
