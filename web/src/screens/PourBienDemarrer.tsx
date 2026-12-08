import { useMemo, useState } from 'react';
import { api, type Meta } from '../api';
import { Alert, Button, Icon, formatCents } from '../ds';
import { useApi } from '../hooks';
import { Modal } from '../Modal';

/**
 * Liste « Pour bien démarrer » de l'accueil, calculée par le serveur sur l'état réel : chaque ligne se coche
 * d'elle-même quand il n'y a plus rien à demander. Rien n'y est bloquant.
 */

interface Ligne {
  id: string;
  groupe: 'justes' | 'loin';
  titre: string;
  detail: string;
  fait: boolean;
  action?: { label: string; href?: string; ouvrir?: 'a-qui' | 'charges' };
}
interface Etat {
  etape: string | null;
  liste: { masquee: boolean; lignes: Ligne[]; faites: number };
}

export function PourBienDemarrer({ meta, refreshMeta, onChanged }: { meta: Meta | null; refreshMeta: () => void; onChanged: () => void }) {
  const { data, reload } = useApi<Etat>('/api/demarrage');
  const [ouvert, setOuvert] = useState<'a-qui' | 'charges' | null>(null);
  const l = data?.liste;
  if (!l || l.masquee || l.faites === l.lignes.length) return null;
  // La première ligne à faire est mise en avant.
  const premiere = l.lignes.find((x) => !x.fait)?.id;
  const groupes = [
    { id: 'justes', titre: 'Pour des chiffres justes' },
    { id: 'loin', titre: 'Pour aller plus loin' },
  ] as const;
  const fermer = (change: boolean) => {
    setOuvert(null);
    if (change) {
      reload();
      refreshMeta();
      onChanged();
    }
  };
  const masquer = async () => {
    await api('/api/demarrage/liste', { method: 'PUT', body: { masquee: true } });
    reload();
  };
  let num = 0;
  return (
    <section className="pbd" aria-labelledby="pbd-titre">
      <div className="pbd-head">
        <div className="pbd-head-text">
          <h2 id="pbd-titre" className="bd-panel-title">Pour bien démarrer</h2>
          <p className="caption" style={{ margin: 0 }}>Rien n’est bloquant : vos chiffres s’affinent à chaque étape.</p>
        </div>
        <div className="pbd-progress caption">
          <span className="pbd-bar" role="progressbar" aria-valuemin={0} aria-valuemax={l.lignes.length} aria-valuenow={l.faites} aria-label="Étapes faites">
            <span style={{ width: `${(l.faites / l.lignes.length) * 100}%` }} />
          </span>
          {l.faites} sur {l.lignes.length}
        </div>
        <Button size="sm" variant="quiet" onClick={masquer}>Masquer</Button>
      </div>
      {groupes.map((g) => {
        const lignes = l.lignes.filter((x) => x.groupe === g.id);
        if (!lignes.length) return null;
        return (
          <div key={g.id} className="pbd-groupe">
            <div className="pbd-groupe-titre">{g.titre}</div>
            <ol className="pbd-lignes">
              {lignes.map((x) => {
                num++;
                const enAvant = x.id === premiere;
                return (
                  <li key={x.id + x.titre} className={x.fait ? 'pbd-fait' : enAvant ? 'pbd-avant' : undefined}>
                    <span className="pbd-dot" aria-hidden="true">{x.fait ? <Icon name="check" /> : num}</span>
                    <span className="pbd-text">
                      <span className="pbd-titre">{x.titre}{x.fait ? <span className="sr-only"> (fait)</span> : null}</span>
                      <span className="caption">{x.detail}</span>
                    </span>
                    {x.action && !x.fait ? (
                      x.action.href ? (
                        <a className={`bd-btn bd-btn-sm ${enAvant ? 'bd-btn-primary' : 'bd-btn-secondary'}`} href={x.action.href}>{x.action.label}</a>
                      ) : (
                        <Button size="sm" variant={enAvant ? 'primary' : 'secondary'} onClick={() => setOuvert(x.action!.ouvrir!)}>{x.action.label}</Button>
                      )
                    ) : <span />}
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
      {ouvert === 'a-qui' ? <AQuiDialog meta={meta} onClose={fermer} /> : null}
      {ouvert === 'charges' ? <ChargesRepereesDialog onClose={fermer} /> : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// À qui sont ces comptes ?

interface CompteAConfirmer {
  id: number;
  nom: string;
  institution: string | null;
  numero: string | null;
  titulaires: number[];
  solde: number | null;
  operations: number;
}

const COMMUN = 'commun';
const EXCLURE = 'exclure';

export function AQuiDialog({ meta, onClose }: { meta: Meta | null; onClose: (change: boolean) => void }) {
  const { data, error } = useApi<CompteAConfirmer[]>('/api/demarrage/comptes');
  const personnes = meta?.personnes ?? [];
  const separe = meta?.organisation === 'separe';
  const [choix, setChoix] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const valeur = (c: CompteAConfirmer) => choix[c.id] ?? (c.titulaires.length > 1 ? COMMUN : String(c.titulaires[0] ?? ''));
  const nom = (id: number) => personnes.find((p) => p.id === id)?.nom ?? '';
  const autres = (id: number) => personnes.filter((p) => p.id !== id).map((p) => p.nom).join(' et ');
  const seul = personnes.length <= 1;
  const exclus = data?.filter((c) => valeur(c) === EXCLURE).length ?? 0;
  const effet = (v: string) => {
    if (v === EXCLURE) return 'Ni ce compte ni ses opérations ne seront suivis : ils sont retirés, et aucun import ne les reprendra. Vous pourrez le suivre de nouveau depuis Importer.';
    if (seul) return 'Suivi : ses opérations comptent dans vos dépenses et votre budget.';
    if (v === COMMUN) return `Compte commun, vu en entier par ${personnes.map((p) => p.nom).join(' et ')}. Ses dépenses font le budget du foyer ; ce que chacun y vire compte comme « versé au commun ».`;
    const p = Number(v);
    return `Compte de ${nom(p)}. ${separe ? `${autres(p)} n’en ${personnes.length > 2 ? 'voient' : 'voit'} que les totaux` : `${autres(p)} le ${personnes.length > 2 ? 'voient' : 'voit'} en entier`} ; ses dépenses comptent dans la vue de ${nom(p)}.`;
  };
  const fin = (x: string | null) => (x ? `… ${x.replace(/\s/g, '').slice(-4)}` : '');
  const save = async () => {
    if (!data) return;
    setSaving(true);
    setErr(null);
    try {
      await api('/api/demarrage/comptes', {
        method: 'PUT',
        body: {
          comptes: data.map((c) => {
            const v = valeur(c);
            if (v === EXCLURE) return { id: c.id, exclure: true };
            return { id: c.id, titulaires: v === COMMUN ? personnes.map((p) => p.id) : [Number(v)] };
          }),
        },
      });
      onClose(true);
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  };
  return (
    <Modal
      title={seul ? 'Quels comptes suivre ?' : 'À qui sont ces comptes ?'}
      subtitle={seul ? 'Écartez les comptes que vous ne voulez pas voir dans Budgeto.' : 'Une question par compte. Le reste se règle tout seul, et reste modifiable dans Comptes.'}
      large onClose={() => onClose(false)}>
      <div className="stack">
        {error ? <Alert tone="danger" title="Comptes indisponibles">{error}</Alert> : null}
        {data && !data.length ? <p className="muted">Tous vos comptes sont réglés.</p> : null}
        <div className="aqui-liste">
          {data?.map((c) => {
            const v = valeur(c);
            return (
              <div key={c.id} className={`aqui-compte${v === EXCLURE ? ' aqui-compte-exclu' : ''}`}>
                <div className="aqui-head">
                  <span className="aqui-nom">
                    <b>{c.nom}</b> <span className="raw caption">{fin(c.numero)}</span>
                    <span className="caption">
                      {[c.institution, c.solde != null ? `solde ${formatCents(c.solde)}` : null, `${c.operations.toLocaleString('fr-FR')} opérations`].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="bd-seg" role="group" aria-label={seul ? `Suivre ${c.nom}` : `À qui est ${c.nom}`}>
                    {[
                      ...(seul
                        ? [{ value: String(personnes[0]?.id ?? c.titulaires[0] ?? ''), label: 'Suivre' }]
                        : [...personnes.map((p) => ({ value: String(p.id), label: p.nom })), { value: COMMUN, label: 'Commun' }]),
                      { value: EXCLURE, label: 'Ne pas suivre' },
                    ].map((o) => (
                      <button key={o.value} type="button" aria-pressed={v === o.value} onClick={() => setChoix({ ...choix, [c.id]: o.value })}>
                        {o.label}
                      </button>
                    ))}
                  </span>
                </div>
                {v ? <p className={`aqui-effet caption${v === EXCLURE ? ' aqui-exclu' : ''}`}>{effet(v)}</p> : null}
              </div>
            );
          })}
        </div>
        {err ? <Alert tone="danger" title="Non enregistré">{err}</Alert> : null}
        <div className="row row-end">
          <Button variant="quiet" onClick={() => onClose(false)}>Plus tard</Button>
          <Button variant="primary" onClick={save} disabled={saving || !data?.length || data.some((c) => !valeur(c))}>{saving ? 'Enregistrement…' : exclus ? `Enregistrer et retirer ${exclus > 1 ? `${exclus} comptes` : '1 compte'}` : 'Enregistrer'}</Button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Charges fixes repérées

interface Detected {
  cle: string;
  nom: string;
  compte: string;
  jour: number;
  montant: number;
  periodicite: string;
  nb: number;
}

const RYTHME: Record<string, string> = { mensuel: 'chaque mois', bimestriel: 'tous les 2 mois', trimestriel: 'chaque trimestre', semestriel: 'chaque semestre', annuel: 'chaque année' };

export function ChargesRepereesDialog({ onClose }: { onClose: (change: boolean) => void }) {
  const { data, error } = useApi<Detected[]>('/api/recurring/detect');
  const [exclues, setExclues] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cochees = useMemo(() => (data ?? []).filter((d) => !exclues.has(d.cle)), [data, exclues]);
  const parMois = cochees.reduce((s, d) => s + (d.periodicite === 'mensuel' ? d.montant : 0), 0);
  const toggle = (cle: string) => {
    const x = new Set(exclues);
    if (x.has(cle)) x.delete(cle);
    else x.add(cle);
    setExclues(x);
  };
  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      await api('/api/demarrage/charges', { body: { cles: cochees.map((d) => d.cle), ignorer: (data ?? []).filter((d) => !cochees.includes(d)).map((d) => d.cle) } });
      onClose(true);
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  };
  const nb = data?.length ?? 0;
  return (
    <Modal
      title={`${nb} charge${nb > 1 ? 's' : ''} fixe${nb > 1 ? 's' : ''} repérée${nb > 1 ? 's' : ''}`}
      subtitle="Ces prélèvements reviennent régulièrement depuis au moins 3 mois. Décochez ceux qui n’en sont pas."
      large
      onClose={() => onClose(false)}
    >
      <div className="stack">
        {error ? <Alert tone="danger" title="Détection indisponible">{error}</Alert> : null}
        <ul className="charges-reperees">
          {data?.map((d) => (
            <li key={d.cle}>
              <label>
                <input type="checkbox" checked={!exclues.has(d.cle)} onChange={() => toggle(d.cle)} />
                <span className="charges-reperees-nom">
                  <b>{d.nom}</b>
                  <span className="caption">{RYTHME[d.periodicite] ?? d.periodicite}, vers le {d.jour} · {d.compte}</span>
                </span>
                <span className="bd-amount">{formatCents(-d.montant)}</span>
              </label>
            </li>
          ))}
        </ul>
        {err ? <Alert tone="danger" title="Non enregistré">{err}</Alert> : null}
        <div className="row row-between">
          <span className="caption">
            {cochees.length ? `${cochees.length} cochée${cochees.length > 1 ? 's' : ''}${parMois ? `, ${formatCents(parMois)} par mois` : ''}. Elles iront dans Budget › Charges fixes${exclues.size ? ', les autres ne seront plus proposées' : ''}.` : 'Aucune cochée : elles ne seront plus proposées.'}
          </span>
          <span className="row">
            <Button variant="quiet" onClick={() => onClose(false)}>Plus tard</Button>
            <Button variant="primary" onClick={save} disabled={saving || !data?.length}>
              {saving ? 'Enregistrement…' : !cochees.length ? 'Ne plus les proposer' : `Suivre ${cochees.length > 1 ? `les ${cochees.length} charges` : 'cette charge'}`}
            </Button>
          </span>
        </div>
      </div>
    </Modal>
  );
}
