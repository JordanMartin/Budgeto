import { useState } from 'react';
import { api, type Meta } from '../api';
import { Alert, Button, Field, Panel, PersonTag, SelectField } from '../ds';
import { formatDate, todayIso } from '../format';
import { useApi } from '../hooks';
import { Modal } from '../Modal';
import { foyerOf, titulairesLabel, type PersonneRef } from '../personnes';
import { SimpleTable, useSave } from './Tables';
import { CategoryPicker } from '../CategoryPicker';
import { ACCOUNT_ICON_CHOICES, ICON_SET, IconGrid, accountIconKey, type IconKey } from '../icons';


export interface Account {
  id: number; nature: 'imported' | 'external'; type: string; nom: string; institution: string | null; numero: string | null; iban: string | null;
  motif_libelle: string | null; groupe_360: string; actif: number; icone?: string | null;
  /** Titulaires (identifiants de personnes) : plusieurs = compte joint. */
  titulaires: number[];
  /** Compte de passage : externe, sans solde, reconnu dans les libellés ; ce qu'on y verse est une dépense. */
  passage: number;
  /** Compte de passage : catégorie donnée à ses opérations (après les règles). */
  categorie_id?: number | null;
  /** Ce que voient les membres du foyer qui n'en sont pas titulaires. */
  visibilite?: 'tout' | 'totaux' | 'prive';
  /** Accès de l'utilisateur connecté : 2 = tout, 1 = totaux seulement. */
  acces?: number;
}

export const VISIBILITES = [
  { value: 'tout', label: 'Tout', hint: 'Solde, totaux et chaque opération' },
  { value: 'totaux', label: 'Totaux seulement', hint: 'Solde et montants par catégorie, sans le détail des opérations' },
  { value: 'prive', label: 'Privé', hint: 'Absent de la vue Foyer des autres membres' },
] as const;
interface Card { id: number; nom: string; last4: string; porteur_id: number | null; numero_masque: string; account_id: number; compte_nom: string; motif_reglement: string | null; date_fin: string | null; derniere_operation: string | null; modes: { id: number; mode: string; date_effet: string }[] }

const TYPES = [
  { value: 'courant', label: 'Compte courant' }, { value: 'livret', label: 'Livret' }, { value: 'pea', label: 'PEA' },
  { value: 'assurance_vie', label: 'Assurance-vie' }, { value: 'cto', label: 'Compte-titres' }, { value: 'per', label: 'PER' },
  { value: 'crypto', label: 'Crypto' }, { value: 'autre', label: 'Autre' },
];
const GROUPS = [{ value: 'courant', label: 'Disponible' }, { value: 'epargne', label: 'Épargne' }, { value: 'placement', label: 'Placements' }];
const typeLabel = (t: string) => TYPES.find((x) => x.value === t)?.label ?? t;
const modeLabel = (m: string) => (m === 'deferred' ? 'Différé' : 'Immédiat');

/** Nouveau compte externe : un placement (solde saisi) par défaut, ou un compte de passage. */
export const NEW_EXTERNAL: Partial<Account> = { nature: 'external', type: 'pea', groupe_360: 'placement', titulaires: [], passage: 0 };

/**
 * Bas de l'écran Comptes : les cartes (porteur, mode de débit historisé, date de fin) et les comptes masqués
 * du patrimoine. Les comptes eux-mêmes se modifient depuis leur ligne, en haut de l'écran.
 */
export function ComptesReglages({ accounts, meta, onEditAccount, onChange, version }: { accounts: Account[]; meta: Meta | null; onEditAccount: (a: Partial<Account>) => void; onChange: () => void; version: number }) {
  const cards = useApi<Card[]>(`/api/cards?v=${version}`);
  const [editCard, setEditCard] = useState<Card | null>(null);
  const imported = accounts.filter((a) => a.nature === 'imported');
  const hidden = accounts.filter((a) => a.actif !== 1);
  const foyer = foyerOf(meta);
  const multi = foyer.length > 1;
  const person = (id: number | null) => {
    const i = foyer.findIndex((p) => p.id === id);
    return i < 0 ? <span className="muted">Non renseigné</span> : <PersonTag name={foyer[i].nom} index={i} />;
  };

  return (
    <>
      <Panel icon="card" title="Cartes" subtitle="Le mode de débit est historisé : un passage en immédiat s’applique à partir de sa date d’effet" flush>
        <SimpleTable
          head={multi ? ['Carte', 'Compte', 'Porteur', 'Mode de débit', ''] : ['Carte', 'Compte', 'Mode de débit', '']}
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
            ...(multi ? [person(c.porteur_id)] : []),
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
        <Panel title="Comptes masqués" subtitle="Absents du patrimoine. Les transactions des comptes importés restent comptées." flush>
          <SimpleTable
            head={['Compte', 'Type', 'Titulaires', '']}
            empty=""
            rows={hidden.map((a) => [
              <><b>{a.nom}</b><span className="bd-tx-sub">{a.institution ?? (a.numero ? <span className="raw">{a.numero}</span> : '')}</span></>,
              typeLabel(a.type),
              titulairesLabel(meta, a.titulaires) ?? <span className="muted">Non renseigné</span>,
              <Button size="sm" variant="quiet" onClick={() => onEditAccount(a)}>Modifier</Button>,
            ])}
          />
        </Panel>
      ) : null}

      {editCard ? <CardDialog card={editCard} accounts={imported} foyer={foyer} onClose={() => setEditCard(null)} onSaved={() => (setEditCard(null), cards.reload(), onChange())} /> : null}
    </>
  );
}

export function AccountDialog({
  account, meta, onClose, onSaved, moiPersonne, gestion = false,
}: { account: Partial<Account>; meta: Meta | null; onClose: () => void; onSaved: () => void; moiPersonne?: number | null; gestion?: boolean }) {
  const [a, setA] = useState(account);
  const { error, run } = useSave(onSaved);
  const set = (k: keyof Account, v: unknown) => setA((x) => ({ ...x, [k]: v }));
  const isNew = !a.id;
  const external = a.nature === 'external';
  const passage = !!a.passage;
  const foyer = foyerOf(meta);
  const titulaires = a.titulaires ?? [];
  // Titulaires et visibilité : réglés par les titulaires actuels ou par un membre qui gère le foyer (le serveur le vérifie aussi).
  // Un titulaire peut ajouter quelqu'un ou se retirer, pas retirer un autre titulaire.
  const initiaux = account.titulaires ?? [];
  const titulaire = moiPersonne != null && initiaux.includes(moiPersonne);
  const peutRegler = isNew || gestion || titulaire;
  const titulaireVerrouille = (id: number) => !peutRegler || (!isNew && !gestion && id !== moiPersonne && initiaux.includes(id));
  const defautVisibilite = meta?.organisation === 'separe' ? 'totaux' : 'tout';
  const visibilite = a.visibilite ?? (isNew ? defautVisibilite : 'tout');
  // Porteurs des cartes de ce compte (compte importé) : modifiables ici.
  const cards = (meta?.cards ?? []).filter((c) => c.account_id === a.id && !c.date_fin);
  const [porteurs, setPorteurs] = useState<Record<number, string>>(() => Object.fromEntries(cards.map((c) => [c.id, c.porteur_id != null ? String(c.porteur_id) : ''])));
  const save = () =>
    run(async () => {
      // Compte de passage : pas de solde, toujours dans le groupe Disponible ; ce qu'on y verse prend sa catégorie.
      const body = passage
        ? {
            nom: a.nom, iban: a.iban, motif_libelle: a.motif_libelle, institution: a.institution, titulaires, passage: 1, type: 'autre',
            groupe_360: 'courant', actif: 1, icone: a.icone || null, categorie_id: a.categorie_id ?? null,
          }
        : {
            nom: a.nom, type: a.type, institution: a.institution, iban: a.iban, motif_libelle: a.motif_libelle, titulaires,
            groupe_360: a.groupe_360, actif: a.actif ?? 1, icone: a.icone || null, ...(external ? { passage: 0 } : {}),
          };
      const withVis = !passage && foyer.length > 1 && peutRegler ? { ...body, visibilite } : body;
      if (isNew) await api('/api/accounts', { body: { ...withVis, nature: 'external' } });
      else await api(`/api/accounts/${a.id}`, { method: 'PATCH', body: withVis });
      for (const c of cards) {
        const v = porteurs[c.id] ?? '';
        if (v !== (c.porteur_id != null ? String(c.porteur_id) : '')) await api(`/api/cards/${c.id}`, { method: 'PATCH', body: { porteur_id: v ? Number(v) : null } });
      }
    });
  const [suppression, setSuppression] = useState(false);
  if (suppression && account.id)
    return <SuppressionCompte id={account.id} nom={account.nom ?? ''} onCancel={() => setSuppression(false)} onClose={onClose} onDeleted={onSaved} />;
  const title = isNew ? 'Ajouter un compte externe' : `Modifier ${a.nom}`;
  const subtitle = a.numero ? <span className="raw">{a.numero}</span> : isNew ? 'Un compte dont les opérations ne sont pas importées' : undefined;
  // Placement ↔ passage : le type et le groupe suivent.
  const choisirPassage = (p: boolean) =>
    setA((x) => ({ ...x, passage: p ? 1 : 0, ...(p ? {} : { type: x.type === 'autre' || x.type === 'courant' ? 'pea' : x.type, groupe_360: x.groupe_360 === 'courant' ? 'placement' : x.groupe_360 }) }));
  return (
    <Modal title={title} subtitle={subtitle} onClose={onClose}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), save())}>
        {external ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="bd-field-label">Ce qu’on y verse, c’est…</span>
            <div className="vis-pick" role="radiogroup" aria-label="Sorte de compte externe">
              {[
                { p: false, label: 'De l’épargne · placement', hint: 'PEA, assurance-vie… Vous saisissez son solde de temps en temps ; il compte dans le patrimoine.' },
                { p: true, label: 'Une dépense · compte de passage', hint: 'Un compte qui sert à payer (un prêt, des assurances…). Pas de solde ; ce qu’on y verse est une dépense, ce qui en vient un revenu de son titulaire.' },
              ].map((o) => (
                <label key={o.label} className={'vis-opt' + (passage === o.p ? ' is-on' : '')}>
                  <input type="radio" name="sorte" checked={passage === o.p} onChange={() => choisirPassage(o.p)} />
                  <span>
                    <b>{o.label}</b>
                    <span className="caption">{o.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        ) : null}
        <div className="form-grid">
          <Field label="Nom" value={a.nom ?? ''} onChange={(e) => set('nom', e.target.value)} className="span-2" placeholder={passage ? 'Compte de …' : undefined} />
          {passage ? null : (
            <>
              <SelectField label="Type" value={a.type ?? 'courant'} onChange={(e) => set('type', e.target.value)} options={external ? TYPES.filter((t) => t.value !== 'courant') : TYPES.slice(0, 2)} />
              <SelectField label="Rangement dans le patrimoine" hint="Disponible, épargne ou placements : regroupe les soldes sur l’écran Comptes et dans le patrimoine." value={a.groupe_360 ?? 'courant'} onChange={(e) => set('groupe_360', e.target.value)} options={GROUPS} />
            </>
          )}
          {external ? <Field label="Établissement" value={a.institution ?? ''} onChange={(e) => set('institution', e.target.value)} hint={passage ? 'Facultatif' : undefined} /> : null}
          {external ? (
            <>
              <Field label="IBAN" value={a.iban ?? ''} onChange={(e) => set('iban', e.target.value)} hint="Facultatif" />
              <Field
                label="Motif de libellé"
                value={a.motif_libelle ?? ''}
                onChange={(e) => set('motif_libelle', e.target.value)}
                className={passage ? 'span-2' : undefined}
                hint={passage ? 'Texte présent dans le libellé des virements, ex. « VIR CERA PRET »' : 'Texte présent dans le libellé des virements'}
              />
            </>
          ) : null}
          {passage ? (
            <div className="bd-field span-2">
              <span className="bd-field-label">Catégorie de ce qu’on y verse</span>
              <CategoryPicker
                meta={meta}
                aria-label="Catégorie par défaut"
                emptyLabel="Aucune (règles et catégorie d’import)"
                value={a.categorie_id != null ? String(a.categorie_id) : ''}
                onChange={(v) => set('categorie_id', v ? Number(v) : null)}
              />
              <span className="bd-field-hint">Donnée à ses virements quand aucune règle ne s’applique, par exemple « Prêt immobilier ».</span>
            </div>
          ) : null}
        </div>
        <TitulairesField
          foyer={foyer}
          value={titulaires}
          onChange={(v) => set('titulaires', v)}
          passage={passage}
          verrouille={titulaireVerrouille}
          note={
            !peutRegler
              ? 'Seuls les titulaires du compte, ou un membre qui gère le foyer, changent ses titulaires.'
              : !isNew && !gestion && initiaux.length > 1
                ? 'Vous pouvez ajouter un titulaire ou vous retirer ; retirer un autre titulaire revient à un membre qui gère le foyer.'
                : undefined
          }
        />
        {!passage && foyer.length > 1 ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="bd-field-label">Ce que voient les autres membres du foyer</span>
            <div className="vis-pick" role="radiogroup" aria-label="Visibilité du compte">
              {VISIBILITES.map((v) => (
                <label key={v.value} className={'vis-opt' + (visibilite === v.value ? ' is-on' : '')} aria-disabled={!peutRegler}>
                  <input type="radio" name="visibilite" value={v.value} checked={visibilite === v.value} disabled={!peutRegler} onChange={() => set('visibilite', v.value)} />
                  <span>
                    <b>{v.label}</b>
                    <span className="caption">{v.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <span className="caption">
              {peutRegler
                ? titulaires.length > 1
                  ? 'Les titulaires voient toujours tout ; ce réglage vaut pour les autres membres.'
                  : 'Les titulaires du compte le voient toujours en entier.'
                : 'Seuls les titulaires du compte, ou un membre qui gère le foyer, règlent sa visibilité.'}
            </span>
          </div>
        ) : null}
        {cards.length && foyer.length ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="bd-field-label">Cartes de ce compte</span>
            {cards.map((c) => (
              <div key={c.id} className="row config-line" style={{ justifyContent: 'space-between' }}>
                <span>{c.nom} <span className="caption">… {c.last4}</span></span>
                <label className="row" style={{ gap: 8 }}>
                  <span className="caption">Porteur</span>
                  <select
                    className="bd-input"
                    style={{ width: 'auto', minWidth: 160 }}
                    value={porteurs[c.id] ?? ''}
                    onChange={(e) => setPorteurs({ ...porteurs, [c.id]: e.target.value })}
                  >
                    <option value="">Non renseigné</option>
                    {foyer.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
                  </select>
                </label>
              </div>
            ))}
            <span className="caption">Chaque opération carte est rattachée à son porteur.</span>
          </div>
        ) : null}
        <AccountIconField account={a} onChange={(v) => set('icone', v)} />
        {!isNew && !passage ? (
          <label className="row">
            <input type="checkbox" checked={(a.actif ?? 1) === 1} onChange={(e) => set('actif', e.target.checked ? 1 : 0)} />
            Compter dans le patrimoine
          </label>
        ) : null}
        {error ? <Alert tone="danger" title="Compte non enregistré">{error}</Alert> : null}
        <div className="row dialog-foot">
          {isNew ? null : <Button variant="quiet" icon="trash" className="danger-text" onClick={() => setSuppression(true)}>Supprimer le compte</Button>}
          <span style={{ flex: 1 }} />
          <Button variant="quiet" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" disabled={!a.nom?.trim() || (passage && !a.motif_libelle?.trim() && !a.iban?.trim())}>
            {isNew ? 'Ajouter le compte' : 'Enregistrer le compte'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface Impact {
  operations: number; releves: number; positions: number; cartes: number; reglesSupprimees: number; reglesElargies: number;
  chargesFixes: number; virementsLies: number; imports: number; qonto: string | null; autorise: boolean;
}
const nb = (n: number, un: string, plusieurs: string) => `${n.toLocaleString('fr-FR')} ${n > 1 ? plusieurs : un}`;

/** Confirmation de suppression : ce qui part avec le compte, ce qui reste, et la synchronisation Qonto. */
function SuppressionCompte({ id, nom, onCancel, onClose, onDeleted }: { id: number; nom: string; onCancel: () => void; onClose: () => void; onDeleted: () => void }) {
  const impact = useApi<Impact>(`/api/accounts/${id}/suppression`);
  const [ignorerQonto, setIgnorerQonto] = useState(true);
  const { error, run } = useSave(onDeleted);
  const i = impact.data;
  const supprimes = i
    ? [
        nb(i.operations, 'opération', 'opérations'),
        i.releves ? nb(i.releves, 'relevé de solde', 'relevés de solde') : null,
        i.positions ? nb(i.positions, 'position de placement', 'positions de placement') : null,
        i.cartes ? nb(i.cartes, 'carte', 'cartes') : null,
        i.reglesSupprimees ? nb(i.reglesSupprimees, 'règle de catégorisation qui ne porte que sur ce compte', 'règles de catégorisation qui ne portent que sur ce compte') : null,
        i.imports ? nb(i.imports, 'import qui ne contient que ce compte (historique des imports)', 'imports qui ne contiennent que ce compte (historique des imports)') : null,
      ].filter(Boolean)
    : [];
  const conserves = i
    ? [
        i.chargesFixes ? `${nb(i.chargesFixes, 'charge ou revenu fixe', 'charges ou revenus fixes')} payé${i.chargesFixes > 1 ? 's' : ''} depuis ce compte : gardé${i.chargesFixes > 1 ? 's' : ''}, sans compte` : null,
        i.reglesElargies ? `${nb(i.reglesElargies, 'règle', 'règles')} sur un libellé et ce compte : gardée${i.reglesElargies > 1 ? 's' : ''}, elle${i.reglesElargies > 1 ? 's' : ''} vaudr${i.reglesElargies > 1 ? 'ont' : 'a'} pour tous les comptes` : null,
        i.virementsLies ? `${nb(i.virementsLies, 'virement', 'virements')} d’autres comptes vers celui-ci : gardé${i.virementsLies > 1 ? 's' : ''}, ils redeviennent des opérations ordinaires` : null,
      ].filter(Boolean)
    : [];
  const supprimer = () => run(() => api(`/api/accounts/${id}${i?.qonto && ignorerQonto ? '?ignorer_qonto=1' : ''}`, { method: 'DELETE' }));
  return (
    <Modal title={`Supprimer ${nom} ?`} onClose={onClose}>
      <div className="stack">
        {impact.error ? <Alert tone="danger" title="Impossible de préparer la suppression">{impact.error}</Alert> : null}
        {!i ? (impact.error ? null : <p className="muted">Calcul de ce qui sera supprimé…</p>) : (
          <>
            <div className="stack" style={{ gap: 6 }}>
              <span className="bd-field-label">Supprimé définitivement avec le compte</span>
              <ul className="impact-list">{supprimes.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
            {conserves.length ? (
              <div className="stack" style={{ gap: 6 }}>
                <span className="bd-field-label">Conservé</span>
                <ul className="impact-list">{conserves.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            ) : null}
            {i.qonto ? (
              <label className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                <input type="checkbox" checked={ignorerQonto} onChange={(e) => setIgnorerQonto(e.target.checked)} style={{ marginTop: 3, flex: 'none' }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  Ne plus synchroniser ce compte depuis Qonto
                  <span className="caption" style={{ display: 'block' }}>
                    {ignorerQonto
                      ? 'Les synchronisations suivantes l’ignoreront. Vous pourrez le reprendre depuis Import › Qonto.'
                      : 'À la prochaine synchronisation, Qonto le présentera comme un nouveau compte à configurer, et la synchronisation attendra qu’il le soit.'}
                  </span>
                </span>
              </label>
            ) : null}
            {i.autorise ? null : (
              <Alert tone="warning" title="Suppression non autorisée">Seuls les membres qui gèrent le foyer, ou les titulaires du compte, peuvent le supprimer.</Alert>
            )}
          </>
        )}
        {error ? <Alert tone="danger" title="Compte non supprimé">{error}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={onCancel}>Retour</Button>
          <Button variant="danger" icon="trash" disabled={!i?.autorise} onClick={supprimer}>Supprimer définitivement</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Titulaires d'un compte : pastilles cochables. Plusieurs titulaires = compte joint. */
export function TitulairesField({
  foyer, value, onChange, passage, verrouille, note,
}: { foyer: PersonneRef[]; value: number[]; onChange: (v: number[]) => void; passage?: boolean; verrouille?: (id: number) => boolean; note?: string }) {
  if (!foyer.length)
    return <span className="caption">Ajoutez les personnes du foyer dans Configuration pour indiquer les titulaires de ce compte.</span>;
  const hint = passage
    ? 'Ce qui en vient est rattaché à son titulaire (un seul) ; à plusieurs, ses virements restent partagés.'
    : value.length > 1
      ? 'Compte joint : ses dépenses sans carte restent partagées, et ce qui l’alimente est suivi par personne.'
      : value.length === 1
        ? 'Les opérations de ce compte sont rattachées à son titulaire (sauf carte d’un autre porteur).'
        : 'Sans titulaire, les opérations sans carte de ce compte restent partagées.';
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="bd-field-label">Titulaires</span>
      <div className="person-pick" role="group" aria-label="Titulaires">
        {foyer.map((p, i) => (
          <label key={p.id} className={value.includes(p.id) ? 'on' : undefined} aria-disabled={verrouille?.(p.id) || undefined}>
            <input
              type="checkbox"
              checked={value.includes(p.id)}
              disabled={verrouille?.(p.id)}
              onChange={() => onChange(value.includes(p.id) ? value.filter((x) => x !== p.id) : [...value, p.id])}
            />
            <PersonTag name={p.nom} index={i} />
          </label>
        ))}
      </div>
      <span className="caption">{hint}</span>
      {note ? <span className="caption">{note}</span> : null}
    </div>
  );
}

/** Porteur d'une carte : les mêmes badges que les titulaires, un seul choix (ou personne en particulier). */
export function PorteurField({ foyer, value, onChange }: { foyer: PersonneRef[]; value: number | null; onChange: (v: number | null) => void }) {
  if (!foyer.length) return null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="bd-field-label">Porteur</span>
      <div className="person-pick" role="radiogroup" aria-label="Porteur">
        {foyer.map((p, i) => (
          <label key={p.id} className={value === p.id ? 'on' : undefined}>
            <input type="checkbox" role="radio" aria-checked={value === p.id} checked={value === p.id} onChange={() => onChange(value === p.id ? null : p.id)} />
            <PersonTag name={p.nom} index={i} />
          </label>
        ))}
      </div>
      <span className="caption">
        {value == null ? 'Sans porteur, ses achats suivent les titulaires du compte débité.' : 'Ses achats sont rattachés à son porteur.'}
      </span>
    </div>
  );
}

/** Choix de l'icône du compte ; sans choix, elle suit le nom, le type et le groupe. */
function AccountIconField({ account: a, onChange }: { account: Partial<Account>; onChange: (v: IconKey | null) => void }) {
  const group = a.groupe_360 ?? 'courant';
  const auto = accountIconKey({ name: a.nom, group, type: a.type, titulaires: a.titulaires, icone: null });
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

function CardDialog({ card, accounts, foyer, onClose, onSaved }: { card: Card; accounts: Account[]; foyer: PersonneRef[]; onClose: () => void; onSaved: () => void }) {
  const [nom, setNom] = useState(card.nom);
  const [porteur, setPorteur] = useState(card.porteur_id != null ? String(card.porteur_id) : '');
  const [accountId, setAccountId] = useState(String(card.account_id));
  const [motif, setMotif] = useState(card.motif_reglement ?? '');
  const [dateFin, setDateFin] = useState(card.date_fin ?? '');
  const [mode, setMode] = useState(card.modes[card.modes.length - 1]?.mode === 'deferred' ? 'immediate' : 'deferred');
  const [dateEffet, setDateEffet] = useState(todayIso());
  const { error, run } = useSave(onSaved);
  return (
    <Modal title={`Modifier ${card.nom}`} subtitle={<span className="raw">{card.numero_masque}</span>} onClose={onClose}>
      <div className="stack-lg">
        <form className="stack" onSubmit={(e) => (e.preventDefault(), run(() => api(`/api/cards/${card.id}`, { method: 'PATCH', body: { nom, account_id: Number(accountId), motif_reglement: motif || null, date_fin: dateFin || null, porteur_id: porteur ? Number(porteur) : null } })))}>
          <div className="form-grid">
            <Field label="Nom" value={nom} onChange={(e) => setNom(e.target.value)} />
            <SelectField label="Compte de rattachement" value={accountId} onChange={(e) => setAccountId(e.target.value)} options={accounts.map((a) => ({ value: a.id, label: a.nom }))} />
            {foyer.length ? (
              <SelectField
                label="Porteur"
                value={porteur}
                onChange={(e) => setPorteur(e.target.value)}
                options={[{ value: '', label: 'Non renseigné' }, ...foyer.map((p) => ({ value: p.id, label: p.nom }))]}
                hint="Ses opérations carte lui sont rattachées."
              />
            ) : null}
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
