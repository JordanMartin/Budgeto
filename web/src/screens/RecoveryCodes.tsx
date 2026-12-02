import { Button } from '../ds';

export function RecoveryCodes({ codes }: { codes: string[] }) {
  return (
    <div className="stack">
      <div className="codes">
        {codes.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </div>
      <Button size="sm" variant="quiet" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>
        Copier les codes
      </Button>
    </div>
  );
}
