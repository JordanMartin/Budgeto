import { useState, type ReactNode } from 'react';

/** Tableau simple des écrans de réglages (dernière colonne sans titre = actions, alignée à droite). */
export function SimpleTable({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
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

/** Enregistrement d'un formulaire : l'erreur du serveur reste affichée, le succès ferme. */
export function useSave(onSaved: () => void) {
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
