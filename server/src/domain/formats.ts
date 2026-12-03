/**
 * Formats de relevés reconnus à l'import. Le format est détecté sur le contenu (jamais sur le
 * nom du fichier) ; chaque parseur rend des CsvRow ordinaires, sans trace de la banque.
 */
import { parseBoursoCsv, type ParseResult } from './csv.js';
import { looksLikeQonto, parseQontoCsv } from './qonto.js';

export interface StatementFormat {
  /** Identifiant court, gardé dans l'historique des imports. */
  id: 'boursorama' | 'qonto';
  /** Nom affiché, et institution proposée pour un nouveau compte. */
  banque: string;
  /**
   * Le fichier dit-il à quel compte appartient chaque ligne ? Sinon l'utilisateur choisit
   * le compte du fichier dans l'aperçu.
   */
  compteDansFichier: (r: ParseResult) => boolean;
  parse: (content: string) => ParseResult;
}

const QONTO: StatementFormat = {
  id: 'qonto',
  banque: 'Qonto',
  compteDansFichier: (r) => r.rows.length > 0 && r.rows.every((x) => x.numero !== ''),
  parse: parseQontoCsv,
};

const BOURSORAMA: StatementFormat = {
  id: 'boursorama',
  banque: 'BoursoBank',
  compteDansFichier: () => true,
  parse: parseBoursoCsv,
};

export function detectFormat(content: string): StatementFormat {
  if (looksLikeQonto(content)) return QONTO;
  return BOURSORAMA;
}
