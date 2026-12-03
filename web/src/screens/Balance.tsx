import { Amount, Button } from '../ds';
import { formatCents } from '../format';

/** Réponse de /api/budget/balance (et champ `balance` de l'accueil). */
export interface MonthBalance {
  mois: string;
  revenus: { attendu: number; recu: number; aVenir: number; nombre: number; alertes: number };
  depenses: { charges: number; enveloppes: number; total: number };
  marge: number;
  reel: { revenus: number; depenses: number; solde: number; autresRevenus: number };
}

const pct = (v: number, max: number) => `${max > 0 ? Math.max(v > 0 ? 0.5 : 0, (Math.max(0, v) / max) * 100) : 0}%`;

/**
 * Balance du mois : revenus fixes face aux dépenses prévues (charges fixes + enveloppes), sur une même
 * échelle, puis la marge prévue et le réel à ce jour. Chaque barre a sa légende chiffrée : la couleur
 * n'est jamais la seule information.
 */
export function BalanceView({ data, onAddRevenu, compact }: { data: MonthBalance; onAddRevenu?: () => void; compact?: boolean }) {
  const { revenus: r, depenses: d } = data;
  const max = Math.max(r.attendu, d.total, 1);
  const recuVisible = Math.min(r.recu, r.attendu);
  const sansRevenus = r.nombre === 0;
  return (
    <div className={'balance' + (compact ? ' is-compact' : '')}>
      <div className="balance-row">
        <span className="balance-label">Revenus fixes</span>
        <span
          className="balance-track"
          role="img"
          aria-label={`Revenus fixes : ${formatCents(r.recu)} reçus sur ${formatCents(r.attendu)} attendus`}
        >
          <span className="balance-seg is-recu" style={{ width: pct(recuVisible, max) }} />
          <span className="balance-seg is-attendu" style={{ width: pct(r.attendu - recuVisible, max) }} />
        </span>
        <span className="bd-amount balance-value">{formatCents(r.attendu)}</span>
      </div>
      <div className="balance-row">
        <span className="balance-label">Dépenses prévues</span>
        <span
          className="balance-track"
          role="img"
          aria-label={`Dépenses prévues : ${formatCents(d.charges)} de charges fixes et ${formatCents(d.enveloppes)} d’enveloppes`}
        >
          <span className="balance-seg is-charges" style={{ width: pct(d.charges, max) }} />
          <span className="balance-seg is-enveloppes" style={{ width: pct(d.enveloppes, max) }} />
          {r.attendu > 0 && d.total > r.attendu ? <span className="balance-limit" style={{ left: pct(r.attendu, max) }} title="Niveau des revenus fixes" /> : null}
        </span>
        <span className="bd-amount balance-value">{formatCents(d.total)}</span>
      </div>
      <div className="legend balance-legend">
        <span>
          <i className="balance-swatch is-recu" aria-hidden="true" /> reçus {formatCents(r.recu)}
        </span>
        {r.attendu - recuVisible > 0 ? (
          <span>
            <i className="balance-swatch is-attendu" aria-hidden="true" /> attendus {formatCents(r.attendu - recuVisible)}
          </span>
        ) : null}
        <span>
          <i className="balance-swatch is-charges" aria-hidden="true" /> charges fixes {formatCents(d.charges)}
        </span>
        <span>
          <i className="balance-swatch is-enveloppes" aria-hidden="true" /> enveloppes {formatCents(d.enveloppes)}
        </span>
      </div>
      {sansRevenus ? (
        <div className="balance-result">
          <span className="caption">Aucun revenu fixe ce mois-ci : ajoutez vos salaires et autres revenus réguliers pour voir ce qu’il reste une fois le budget couvert.</span>
          {onAddRevenu ? (
            <Button size="sm" icon="plus" onClick={onAddRevenu}>
              Ajouter un revenu fixe
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="balance-result">
          <span className="balance-result-label">{data.marge >= 0 ? 'Marge prévue' : 'Budget non couvert'}</span>
          <Amount cents={data.marge} variant="transaction" size="lg" className={data.marge < 0 ? 'bd-amount-warning' : undefined} />
          <span className="caption">
            {data.marge >= 0
              ? `${Math.round((d.total / Math.max(1, r.attendu)) * 100)} % des revenus fixes engagés par le budget`
              : `Les dépenses prévues dépassent les revenus fixes de ${formatCents(-data.marge)}`}
          </span>
        </div>
      )}
      <p className="caption balance-reel">
        Réel à ce jour : {formatCents(data.reel.revenus)} de revenus
        {data.reel.autresRevenus > 0 && !sansRevenus ? ` (dont ${formatCents(data.reel.autresRevenus)} hors revenus fixes)` : ''}, {formatCents(data.reel.depenses)} de dépenses, solde{' '}
        <b className={data.reel.solde < 0 ? 'balance-neg' : undefined}>{formatCents(data.reel.solde, { signed: true })}</b>.
      </p>
    </div>
  );
}
