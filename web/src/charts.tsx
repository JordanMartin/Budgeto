/** Jauge de budget partagée (enveloppes). Les graphiques de l'Analyse vivent dans screens/AnalyseParts.tsx. */
/** Jauge de budget : la piste est un ton plus clair de la même rampe, l'état se lit aussi en mots. */
export function Meter({ value, max, tone }: { value: number; max: number; tone: 'brand' | 'warning' | 'danger' }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 100;
  return (
    <span className={`meter meter-${tone}`} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <span className="meter-fill" style={{ width: `${Math.max(value > 0 ? 1 : 0, pct)}%` }} />
    </span>
  );
}
