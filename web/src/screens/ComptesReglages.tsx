import { useState } from 'react';
import { api } from '../api';
import { Alert, Button, Field, Panel, SelectField } from '../ds';
import { formatDate, todayIso } from '../format';
import { useApi } from '../hooks';
import { Modal } from '../Modal';
import { ownerOptions } from '../personnes';
import { SimpleTable, useSave } from './Tables';
import { ACCOUNT_ICON_CHOICES, ICON_SET, IconGrid, accountIconKey, type IconKey } from '../icons';


export interface Account {
  id: number; nature: 'imported' | 'external'; type: string; nom: string; institution: string | null; numero: string | null; iban: string | null;
  motif_libelle: string | null; proprietaire: string | null; groupe_360: string; actif: number; icone?: string | null;
}
interface Card { id: number; nom: string; last4: string; numero_masque: string; account_id: number; compte_nom: string; motif_reglement: string | null; date_fin: string | null; derniere_operation: string | null; modes: { id: number; mode: string; date_effet: string }[] }

const TYPES = [
  { value: 'courant', label: 'Compte courant' }, { value: 'livret', label: 'Livret' }, { value: 'pea', label: 'PEA' },
  { value: 'assurance_vie', label: 'Assurance-vie' }, { value: 'cto', label: 'Compte-titres' }, { value: 'per', label: 'PER' },
  { value: 'crypto', label: 'Crypto' }, { value: 'autre', label: 'Autre' },
];
const GROUPS = [{ value: 'courant', label: 'Disponible' }, { value: 'epargne', label: 'Épargne réglementée' }, { value: 'placement', label: 'Placements' }];
const typeLabel = (t: string) => TYPES.find((x) => x.value === t)?.label ?? t;
const modeLabel = (m: string) => (m === 'deferred' ? 'Différé' : 'Immédiat');

/** Nouveau compte externe : propriétaire laissé vide, à choisir. */
export const NEW_EXTERNAL: Partial<Account> = { nature: 'external', type: 'pea', groupe_360: 'placement', proprietaire: null };

/**
 * Bas de l'écran Comptes : les cartes (mode de débit historisé, date de fin) et les comptes masqués
 * de la vue 360. Les comptes eux-mêmes se modifient depuis leur ligne, en haut de l'écran.
 */
export function ComptesReglages({ accounts, onEditAccount, onChange, version }: { accounts: Account[]; onEditAccount: (a: Account) => void; onChange: () => void; version: number }) {
  const cards = useApi<Card[]>(`/api/cards?v=${version}`);
  const [editCard, setEditCard] = useState<Card | null>(null);
  const imported = accounts.filter((a) => a.nature === 'imported');
  const hidden = accounts.filter((a) => a.actif !== 1);

  return (
    <>
      <Panel icon="card" title="Cartes" subtitle="Le mode de débit est historisé : un passage en immédiat s’applique à partir de sa date d’effet" flush>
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

      {hidden.length ? (
        <Panel title="Comptes masqués" subtitle="Absents de la vue 360. Les transactions des comptes importés restent comptées." flush>
          <SimpleTable
            head={['Compte', 'Type', 'Propriétaire', '']}
            empty=""
            rows={hidden.map((a) => [
              <><b>{a.nom}</b><span className="bd-tx-sub">{a.institution ?? (a.numero ? <span className="raw">{a.numero}</span> : '')}</span></>,
              typeLabel(a.type),
              a.proprietaire ?? <span className="muted">Non renseigné</span>,
              <Button size="sm" variant="quiet" onClick={() => onEditAccount(a)}>Modifier</Button>,
            ])}
          />
        </Panel>
      ) : null}

      {editCard ? <CardDialog card={editCard} accounts={imported} onClose={() => setEditCard(null)} onSaved={() => (setEditCard(null), cards.reload(), onChange())} /> : null}
    </>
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
        groupe_360: a.groupe_360, actif: a.actif ?? 1, icone: a.icone || null,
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
        <AccountIconField account={a} onChange={(v) => set('icone', v)} />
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

/** Choix de l'icône du compte ; sans choix, elle suit le nom, le type et le groupe. */
function AccountIconField({ account: a, onChange }: { account: Partial<Account>; onChange: (v: IconKey | null) => void }) {
  const group = a.groupe_360 ?? 'courant';
  const auto = accountIconKey({ name: a.nom, group, type: a.type, proprietaire: a.proprietaire, icone: null });
  const chosen = a.icone && a.icone in ICON_SET ? (a.icone as IconKey) : null;
  const shown = chosen ?? auto;
  return (
    <div className="icp">
      <div className="icp-label-row">
        <span className="icp-label">Icône</span>
        {chosen ? <Button size="sm" variant="quiet" onClick={() => onChange(null)}>Revenir à l’icône proposée</Button> : <span className="caption">Proposée d’après le nom, le type et le groupe</span>}
      </div>
      <IconGrid value={shown} color={`var(--group-${group})`} groups={[{ label: 'Icônes de compte', icons: ACCOUNT_ICON_CHOICES }]} onChange={(k) => onChange(k === auto && !chosen ? null : k)} />
    </div>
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
