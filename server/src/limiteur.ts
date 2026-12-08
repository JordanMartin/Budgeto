import type { FastifyRequest } from 'fastify';

/**
 * Limite les échecs d'authentification (passkey refusée, code de récupération ou d'installation faux,
 * invitation inconnue) : par adresse IP, et au total pour toutes les adresses. La limite globale tient
 * même si l'adresse vue par l'API est fausse ou partagée (proxy) : deviner un code reste impossible.
 * En mémoire : une seule instance de l'API (SQLite), remise à zéro au redémarrage.
 */
export class Limiteur {
  private echecs = new Map<string, number[]>();
  private tous: number[] = [];

  constructor(
    private parCle = 10,
    private global = 100,
    private fenetreMs = 15 * 60_000,
    private now = () => Date.now(),
  ) {}

  private recents(liste: number[]) {
    const limite = this.now() - this.fenetreMs;
    while (liste.length && liste[0] <= limite) liste.shift();
    return liste;
  }

  /** Vrai si la clé (ou l'ensemble) a épuisé ses essais. */
  bloque(cle: string): boolean {
    for (const [k, l] of this.echecs) if (!this.recents(l).length) this.echecs.delete(k);
    return this.recents(this.tous).length >= this.global || (this.echecs.get(cle)?.length ?? 0) >= this.parCle;
  }

  echec(cle: string) {
    const t = this.now();
    this.tous.push(t);
    const l = this.echecs.get(cle) ?? [];
    l.push(t);
    this.echecs.set(cle, l);
  }
}

/** Adresse du client : la première de X-Forwarded-For (posée par le proxy), sinon celle de la connexion. */
export function ipClient(req: FastifyRequest): string {
  const xff = req.headers['x-forwarded-for'];
  const premiere = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return premiere || req.ip;
}
