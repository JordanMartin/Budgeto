import { useEffect, type ReactNode } from 'react';
import { Button, Panel } from './ds';

/**
 * Fenêtre modale commune : voile cliquable, bouton Fermer et touche Échap,
 * sauf quand un sélecteur ouvert dans la fenêtre (catégorie) a déjà consommé Échap.
 */
export function Modal({ title, label, subtitle, large, onClose, children }: { title: string; label?: string; subtitle?: ReactNode; large?: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.bd-floating, .dialog [aria-expanded="true"]')) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div className="dialog-scrim" onClick={onClose} />
      <div className={large ? 'dialog dialog-lg' : 'dialog'} role="dialog" aria-modal="true" aria-label={label ?? title}>
        <Panel title={title} subtitle={subtitle} actions={<Button variant="quiet" size="sm" icon="x" aria-label="Fermer" onClick={onClose} />}>
          {children}
        </Panel>
      </div>
    </>
  );
}
