import { describe, expect, it } from 'vitest';
import { commitImport } from '../src/domain/importer.js';
import { detectRecurring } from '../src/domain/recurring.js';
import { createAccount, createCard, csvBrut, memoryDb, type Line } from './helpers.js';

const NUM = '00040000001';
const CARTE = '4810********1111';

describe('détection des charges fixes : paiements carte', () => {
  it('ne propose pas les achats du quotidien, même vers le même jour ; garde un abonnement carte à montant fixe', () => {
    const db = memoryDb();
    const acc = createAccount(db, { numero: NUM, nom: 'Courant' });
    createCard(db, acc, CARTE, 'immediate');
    const lines: Line[] = [];
    const montants = [-1337, -420, -1890, -655, -1210, -980, -1520, -760];
    ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].forEach((m, i) => {
      // Boulangerie : une fois par mois vers le 12, plus deux passages en plus sur la période, montants variables.
      lines.push({ op: `${m}-12`, lib: `CARTE ${m.slice(8)}12/${m.slice(5, 7)}/26 BOULANGERIE ANGE`, amount: montants[i], num: CARTE, compte: 'Banque' });
      if (i === 2 || i === 4) lines.push({ op: `${m}-25`, lib: `CARTE 25/${m.slice(5, 7)}/26 BOULANGERIE ANGE`, amount: montants[i + 2], num: CARTE, compte: 'Banque' });
      // Abonnement payé par carte : même montant chaque mois.
      lines.push({ op: `${m}-03`, lib: `CARTE 03/${m.slice(5, 7)}/26 SPOTIFY`, amount: -1199, num: CARTE, compte: 'Banque' });
      // Prélèvement d'énergie : montant variable mais jour fixe, reste proposé.
      lines.push({ op: `${m}-08`, lib: 'PRLV SEPA ENERGIE PLUS', amount: -(9000 + i * 700), num: NUM, compte: 'Banque', solde: 0 });
    });
    commitImport(db, [{ name: 'f.csv', content: csvBrut(lines) }]);
    const motifs = detectRecurring(db).map((d) => d.motif);
    expect(motifs.some((m) => m.includes('BOULANGERIE'))).toBe(false);
    expect(motifs.some((m) => m.includes('SPOTIFY'))).toBe(true);
    expect(motifs.some((m) => m.includes('ENERGIE'))).toBe(true);
  });
});
