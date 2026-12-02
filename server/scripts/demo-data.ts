/**
 * Génère des exports CSV Bourso fictifs (perso, joint, livrets) pour le développement :
 *   npx tsx scripts/demo-data.ts [dossier]
 * Débit différé avec cycles réalistes, virements entre comptes, contributions, soldes cohérents.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { csvBrut, csvLivret, type Line } from '../test/helpers.js';

const out = process.argv[2] ?? 'demo';
mkdirSync(out, { recursive: true });

let seed = 42;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const add = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const ddmmyy = (d: Date) => iso(d).slice(2).split('-').reverse().join('/');

const PERSO = '00040111111';
const JOINT = '00040222222';
const LIVA = '00040333333';
const LDDS = '00040444444';
const SHOPS: [string, string, string, number, number][] = [
  ['CARREFOUR MARKET', 'Courses', 'Alimentation', 1500, 12000],
  ['MONOPRIX', 'Courses', 'Alimentation', 800, 6000],
  ['BOULANGERIE ANGE', 'Courses', 'Alimentation', 250, 1800],
  ['SNCF CONNECT', 'Train', 'Transports', 2000, 9000],
  ['TOTAL ENERGIES', 'Carburant', 'Transports', 4000, 8000],
  ['FNAC', 'Multimédia', 'Shopping', 1500, 25000],
  ['PHARMACIE DU CENTRE', 'Pharmacie', 'Santé', 500, 3500],
  ['LE PETIT BISTROT', 'Restaurants', 'Loisirs', 2500, 9000],
];

const perso: (Line & { val: string })[] = [];
const joint: (Line & { val: string })[] = [];
const livA: (Line & { val: string })[] = [];
const ldds: (Line & { val: string })[] = [];
const push = (arr: typeof perso, num: string, compte: string, d: Date, lib: string, amount: number, extra: Partial<Line> = {}, valDelta = 0) =>
  arr.push({ op: iso(d), val: iso(add(d, valDelta)), lib, amount, num, compte, ...extra });

const start = day(2026, 5, 1);
const end = day(2026, 11, 2);
const cards = [
  { num: '4810********9211', arr: perso, acc: PERSO, compte: 'BoursoBank', lib: 'ULTIM' },
  { num: '4810********6565', arr: joint, acc: JOINT, compte: 'BoursoBank (joint)', lib: 'ULTIM' },
  { num: '4810********6465', arr: joint, acc: JOINT, compte: 'BoursoBank (joint)', lib: 'ULTIM' },
];
const pending = new Map<string, { d: Date; amount: number }[]>(cards.map((c) => [c.num, []]));

for (let d = start; d <= end; d = add(d, 1)) {
  const dom = d.getUTCDate();
  const m = d.getUTCMonth();
  // Règlements différés le 1er : opérations comptées jusqu'au 26 du mois précédent.
  if (dom === 1) {
    for (const c of cards) {
      const cutoff = iso(add(d, -5));
      const lot = pending.get(c.num)!.filter((o) => iso(o.d) <= cutoff);
      pending.set(c.num, pending.get(c.num)!.filter((o) => iso(o.d) > cutoff));
      const deb = lot.filter((o) => o.amount < 0).reduce((s, o) => s + o.amount, 0);
      const cre = lot.filter((o) => o.amount > 0).reduce((s, o) => s + o.amount, 0);
      if (deb) push(c.arr, c.acc, c.compte, d, `Relevé différé Carte ${c.num}`, deb, { cat: 'Prélèvements cartes débit différé', parent: 'Non catégorisé' });
      if (cre) push(c.arr, c.acc, c.compte, d, `Crédit Carte ${c.num}`, cre, { cat: 'Crédit Carte', parent: 'Non catégorisé' });
    }
  }
  if (dom === 28) push(perso, PERSO, 'BoursoBank', d, 'VIR SEPA ACME SAS SALAIRE', 342000, { sugg: 'Acme', cat: 'Salaires', parent: 'Revenus' }, -1);
  if (dom === 2) {
    push(perso, PERSO, 'BoursoBank', d, 'VIR Vers compte joint', -120000);
    push(joint, JOINT, 'BoursoBank (joint)', d, 'VIR Regularisation du compte BoursoB', 120000, { cat: 'Virements reçus', parent: 'Virements' });
    push(joint, JOINT, 'BoursoBank (joint)', add(d, 1), 'VIR Virement depuis CCP BOURSORAMA P', 90000, { cat: 'Virements reçus', parent: 'Virements' }, -1);
  }
  if (dom === 5) push(joint, JOINT, 'BoursoBank (joint)', d, 'PRLV SEPA FONCIA GESTION', -96000, { sugg: 'Foncia', cat: 'Loyer', parent: 'Logement' });
  if (dom === 8) push(joint, JOINT, 'BoursoBank (joint)', d, 'PRLV SEPA EDF CLIENTS PARTICULIERS', -11240, { sugg: 'EDF', cat: 'Électricité', parent: 'Logement' });
  if (dom === 20) push(perso, PERSO, 'BoursoBank', d, 'PRLV SEPA FREE MOBILE', -1999, { sugg: 'Free Mobile', cat: 'Téléphone', parent: 'Abonnements' });
  if (dom === 10) {
    push(perso, PERSO, 'BoursoBank', d, 'VIR Livret A', -20000);
    push(livA, LIVA, 'LIVRET A', d, 'VIR Regularisation du compte BoursoB', 20000);
  }
  if (dom === 15 && m % 2 === 0) push(perso, PERSO, 'BoursoBank', d, 'VIR PEA BOURSORAMA 0123', -50000);
  if (dom === 31 && m === 11) push(livA, LIVA, 'LIVRET A', d, '*INTER.BRUTS 2026', 31250);
  // 2 × −4 000 € le même jour (doublons légitimes)
  if (iso(d) === '2026-07-06') {
    push(perso, PERSO, 'BoursoBank', d, 'VIR SEPA ME DUPONT NOTAIRE', -400000);
    push(perso, PERSO, 'BoursoBank', d, 'VIR SEPA ME DUPONT NOTAIRE', -400000);
  }
  // Achats carte : 0 à 2 par jour et par carte.
  for (const c of cards) {
    const n = rnd() < 0.45 ? 1 : rnd() < 0.15 ? 2 : 0;
    for (let i = 0; i < n; i++) {
      const [shop, cat, parent, min, max] = pick(SHOPS);
      const achat = add(d, rnd() < 0.5 ? -1 : 0);
      const amount = -Math.round(min + rnd() * (max - min));
      push(c.arr, c.num, c.lib, d, `CARTE ${ddmmyy(achat)} ${shop} CB*${c.num.slice(-4)}`, amount, { sugg: shop.split(' ').map((w) => w[0] + w.slice(1).toLowerCase()).join(' '), cat, parent });
      pending.get(c.num)!.push({ d, amount });
    }
    if (rnd() < 0.02) {
      const achat = add(d, -1);
      push(c.arr, c.num, c.lib, d, `AVOIR ${ddmmyy(achat)} VINTED CB*${c.num.slice(-4)}`, 1198, { sugg: 'Vinted', cat: 'Vêtements', parent: 'Shopping' });
      pending.get(c.num)!.push({ d, amount: 1198 });
    }
  }
}

/** Comme Bourso : solde à la date de valeur de la ligne, opérations cumulées par date d'opération. */
function withBalances(lines: (Line & { val: string })[], opening: number): Line[] {
  const own = lines.filter((l) => !/\*{4}/.test(l.num));
  return lines
    .map((l) => ({ ...l, solde: /\*{4}/.test(l.num) ? 0 : opening + own.filter((o) => o.op <= l.val).reduce((s, o) => s + o.amount, 0) }))
    .sort((a, b) => b.op.localeCompare(a.op));
}

writeFileSync(join(out, 'export-perso.csv'), csvBrut(withBalances(perso, 850000)));
writeFileSync(join(out, 'export-joint.csv'), csvBrut(withBalances(joint, 650000)));
writeFileSync(join(out, 'export-livrets.csv'), csvLivret([...withBalances(livA, 1180000), ...withBalances(ldds, 612500)]));
console.log(`Exports fictifs écrits dans ${out}/ : ${perso.length + joint.length + livA.length} lignes.`);
