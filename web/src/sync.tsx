/** Synchronisation des sources connectées (banques, Qonto), lancée depuis l'Accueil ou les Comptes. */
import { useState } from 'react';
import { api } from './api';
import { Alert } from './ds';
import { nOps } from './parts';

interface Synchro {
  sources: { nom: string; resultat?: { nouvelles: number; classees: number }; avertissement?: string | null; erreur?: string }[];
  nouvelles: number;
}

/** « il y a 5 min », « hier », « le 12/10 » ; la date de la base est en UTC. */
export function ilYA(utc: string | null | undefined): string {
  if (!utc) return 'jamais';
  const d = new Date(utc.replace(' ', 'T') + (utc.endsWith('Z') ? '' : 'Z'));
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 2) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  if (min < 24 * 60) return `il y a ${Math.round(min / 60)} h`;
  const jours = Math.round(min / (24 * 60));
  if (jours === 1) return 'hier';
  if (jours < 31) return `il y a ${jours} j`;
  return `le ${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
}

export function useSynchro(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Synchro | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const lancer = async () => {
    setBusy(true);
    setErreur(null);
    setRes(null);
    try {
      setRes(await api<Synchro>('/api/synchroniser', { method: 'POST' }));
      onDone();
    } catch (e) {
      setErreur((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const echecs = res?.sources.filter((s) => s.erreur || s.avertissement) ?? [];
  const classees = res?.sources.reduce((n, s) => n + (s.resultat?.classees ?? 0), 0) ?? 0;
  const compteRendu = erreur ? (
    <Alert tone="danger" title="Synchronisation impossible">{erreur}</Alert>
  ) : res ? (
    <>
      {res.sources.length === 0 ? (
        <Alert title="Rien à synchroniser">Aucune source connectée n’a de compte suivi. Les fichiers CSV s’importent depuis l’écran Comptes.</Alert>
      ) : res.sources.some((s) => s.resultat) ? (
        <Alert tone="success" title={res.nouvelles ? `${nOps(res.nouvelles)} ${res.nouvelles > 1 ? 'nouvelles' : 'nouvelle'}` : 'Tout est à jour'}>
          {res.nouvelles ? (classees ? `${classees} classée${classees > 1 ? 's' : ''} par vos règles.` : 'Aucune règle ne les a classées.') : 'Aucune nouvelle opération depuis la dernière synchronisation.'}
          {res.nouvelles > classees ? (
            <>
              {' '}
              <a href="#/a-classer">Classer les autres</a>
            </>
          ) : null}
        </Alert>
      ) : null}
      {echecs.map((s) => (
        <Alert key={s.nom} tone={s.erreur ? 'danger' : 'warning'} title={s.erreur ? `${s.nom} : synchronisation impossible` : `${s.nom} : synchronisation partielle`}>
          {s.erreur ?? s.avertissement}
        </Alert>
      ))}
    </>
  ) : null;
  return { busy, lancer, compteRendu };
}
