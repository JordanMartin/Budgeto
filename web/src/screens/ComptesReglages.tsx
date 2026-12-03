import { useState } from 'react';
import { api } from '../api';
import { Alert, Button, Field, Panel, SelectField } from '../ds';
import { formatDate, todayIso } from '../format';
import { useApi } from '../hooks';
import { Modal } from '../Modal';
import { ownerOptions } from '../personnes';
import { SimpleTable, useSave } from './Tables';

/**
 * Réglages des comptes et des cartes, sur l'écran Comptes : comptes importés, cartes (mode de débit
 * historisé, date de fin) et comptes externes.
 */

export interface Account {
  id: number; nature: 'imported' | 'external'; type: string; nom: string; institution: string | null; numero: string | null; iban: string | null;
  motif_libelle: string | null; proprietaire: string | null; groupe_360: string; actif: number;
}
interface Card { id: number; nom: string; last4: string; numero_masque: string; account_id: number; compte_nom: string; motif_reglement: string | null; date_fin: string | null; derniere_operation: string | null; modes: { id: number; mode: string; date_effet: string }[] }

const TYPES = [
  { value: 'courant', label: 'Compte courant' }, { value: 'livret', label: 'Livret' }, { value: 'pea', label: 'PEA' },
  { value: 'assurance_vie', label: 'Assurance-vie' }, { value: 'cto', label: 'Compte-titres' }, { value: 'per', label: 'PER' },
  { value: 'crypto', label: 'Crypto' }, { value: 'autre', label: 'Autre' },
];
const GROUPS = [{ value: 'courant', label: 'Disponible' }, { value: 'epargne', label: 'Épargne réglementée' }, { value: 'placement', label: 'Placements' }];
const typeLabel = (t: string) => TYPES.find((x) => x.value === t)?.label ?? t;
const groupLabel = (g: string) => GROUPS.find((x) => x.value === g)?.label ?? g;
const modeLabel = (m: string) => (m === 'deferred' ? 'Différé' : 'Immédiat');

/** Nouveau compte externe : propriétaire laissé vide, à choisir. */
export const NEW_EXTERNAL: Partial<Account> = { nature: 'external', type: 'pea', groupe_360: 'placement', proprietaire: null };

export function ComptesReglages({ personnes, onAddExternal, onChange, version }: { personnes: string[]; onAddExternal: () => void; onChange: () => void; version: number }) {
  const accounts = useApi<Account[]>(`/api/accounts?v=${version}`);
  const cards = useApi<Card[]>(`/api/cards?v=${version}`);
  const [editAccount, setEditAccount] = useState<Partial<Account> | null>(null);
  const [editCard, setEditCard] = useState<Card | null>(null);
  const refresh = () => {
    accounts.reload();
    cards.reload();
    onChange();
  };
  const imported = accounts.data?.filter((a) => a.nature === 'imported') ?? [];
  const externals = accounts.data?.filter((a) => a.nature === 'external') ?? [];

  return (
    <section className="stack-lg" aria-labelledby="reglages-comptes">
      <h2 id="reglages-comptes" className="section-title">Comptes et cartes</h2>
      <Panel title="Comptes importés" subtitle="Créés à l’import d’un export bancaire. Le propriétaire sert aux contributions et à la répartition des charges." flush>
        <SimpleTable
          head={['Compte', 'Type', 'Propriétaire', 'Vue 360', '']}
          empty="Aucun compte : importez un export CSV pour les créer."
          rows={imported.map((a) => [
            <><b>{a.nom}</b><span className="bd-tx-sub raw">{a.numero}</span></>,
            typeLabel(a.type),
            a.proprietaire ?? <span className="muted">Non renseigné</span>,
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
            <>
              <b>{c.nom}</b>
              <span className="bd-tx-sub raw">{c.numero_masque}</span>
              <span className="caption" style={{ display: 'block' }}>
                {c.date_fin ? `Expirée ou remplacée le ${formatDate(c.date_fin)}` : c.derniere_operation ? `Dernière opération le ${formatDate(c.derniere_operation)}` : 'Aucune opération'}
              </span>
            </>,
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
        subtitle="PEA, assurance-vie, CTO… sans transactions : leur solde vient des relevés saisis ou des positions"
        actions={<Button size="sm" icon="plus" onClick={onAddExternal}>Ajouter un compte externe</Button>}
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

      {editAccount ? <AccountDialog account={editAccount} personnes={personnes} onClose={() => setEditAccount(null)} onSaved={() => (setEditAccount(null), refresh())} /> : null}
      {editCard ? <CardDialog card={editCard} accounts={imported} onClose={() => setEditCard(null)} onSaved={() => (setEditCard(null), refresh())} /> : null}
    </section>
  );
}

export function AccountDialog({ account, personnes, onClose, onSaved }: { account: Partial<Account>; personnes: string[]; onClose: () => void; onSaved: () => void }) {
  const [a, setA] = useState(account);
  const { error, run } = useSave(onSaved);
  const set = (k: keyof Account, v: unknown) => setA((x) => ({ ...x, [k]: v }));
  const isNew = !a.id;
  const external = a.nature === 'external';
  const save = () =>
    run(() => {
      const body = {
        nom: a.nom, type: a.type, institution: a.institution, iban: a.iban, motif_libelle: a.motif_libelle, proprietaire: a.proprietaire || null,
        groupe_360: a.groupe_360, actif: a.actif ?? 1,
      };
      return isNew ? api('/api/accounts', { body: { ...body, nature: 'external' } }) : api(`/api/accounts/${a.id}`, { method: 'PATCH', body });
    });
  return (
    <Modal title={isNew ? 'Ajouter un compte externe' : `Modifier ${a.nom}`} subtitle={a.numero ? <span className="raw">{a.numero}</span> : undefined} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        <div className="form-grid">
          <Field label="Nom" value={a.nom ?? ''} onChange={(e) => set('nom', e.target.value)} className="span-2" />
          <SelectField label="Type" value={a.type ?? 'courant'} onChange={(e) => set('type', e.target.value)} options={external ? TYPES.filter((t) => t.value !== 'courant') : TYPES.slice(0, 2)} />
          <SelectField label="Groupe de la vue 360" value={a.groupe_360 ?? 'courant'} onChange={(e) => set('groupe_360', e.target.value)} options={GROUPS} />
          {external ? <Field label="Établissement" value={a.institution ?? ''} onChange={(e) => set('institution', e.target.value)} /> : null}
          <SelectField
            label="Propriétaire"
            value={a.proprietaire ?? ''}
            onChange={(e) => set('proprietaire', e.target.value)}
            options={ownerOptions(personnes, a.proprietaire)}
            hint={personnes.length ? '« Commun » pour un compte partagé' : 'Ajoutez les personnes du foyer dans Configuration'}
          />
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
    </Modal>
  );
}

function CardDialog({ card, accounts, onClose, onSaved }: { card: Card; accounts: Account[]; onClose: () => void; onSaved: () => void }) {
  const [nom, setNom] = useState(card.nom);
  const [accountId, setAccountId] = useState(String(card.account_id));
  const [motif, setMotif] = useState(card.motif_reglement ?? '');
  const [dateFin, setDateFin] = useState(card.date_fin ?? '');
  const [mode, setMode] = useState(card.modes[card.modes.length - 1]?.mode === 'deferred' ? 'immediate' : 'deferred');
  const [dateEffet, setDateEffet] = useState(todayIso());
  const { error, run } = useSave(onSaved);
  return (
    <Modal title={`Modifier ${card.nom}`} subtitle={<span className="raw">{card.numero_masque}</span>} onClose={onClose}>
      <div className="stack-lg">
        <form className="stack" onSubmit={(e) => (e.preventDefault(), run(() => api(`/api/cards/${card.id}`, { method: 'PATCH', body: { nom, account_id: Number(accountId), motif_reglement: motif || null, date_fin: dateFin || null } })))}>
          <div className="form-grid">
            <Field label="Nom" value={nom} onChange={(e) => setNom(e.target.value)} />
            <SelectField label="Compte de rattachement" value={accountId} onChange={(e) => setAccountId(e.target.value)} options={accounts.map((a) => ({ value: a.id, label: a.nom }))} />
            <Field
              label="Expirée ou remplacée le"
              type="date"
              value={dateFin}
              onChange={(e) => setDateFin(e.target.value)}
              hint={card.derniere_operation ? `Dernière opération le ${formatDate(card.derniere_operation)}. Vide : carte en service.` : 'Vide : carte en service.'}
            />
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
    </Modal>
  );
}
