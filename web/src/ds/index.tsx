/**
 * Composants du design system Budgeto V1, portés en TypeScript depuis project/components/bundle.js.
 * Mêmes noms, mêmes classes CSS (components.css). Seule différence : les icônes viennent de Lucide.
 */
import { useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import {
  ArrowDownUp, Search, ArrowDownLeft, ArrowUpRight, Scale, CircleDashed, Inbox, ListTodo, Landmark, History, RefreshCw, ChartPie, ListFilter, ArrowLeftRight, Users, BanknoteArrowDown, CreditCard, HandCoins, CalendarClock, ChartColumn, Check, ChevronDown, ChevronLeft, ChevronRight, Coins, Download, Ellipsis, Eye, FilePen, Flag, House, Layers, Pencil, Info, List, LogOut, Moon, PiggyBank, Plus, SlidersHorizontal, Sparkles,
  Split, Sun, Tags, TrendingUp, TriangleAlert, Undo2, Upload, Wallet, X, Send, Copy, Trash2, Merge, Plug, KeyRound, ExternalLink, FileSpreadsheet, Clock, User, ArrowRight, ShieldCheck, Server, Link, type LucideIcon,
} from 'lucide-react';
import { formatCents, formatDate } from '../format';
import { Floating } from './Floating';
import { AccountIcon, CategoryIcon, IconBadge, groupIconKey } from '../icons';

export { formatCents, formatDate };
export { Floating, type FloatingProps } from './Floating';

export type TxType = 'normal' | 'transfert_interne' | 'reglement_carte';

const ICONS = {
  upload: Upload, x: X, alert: TriangleAlert, info: Info, check: Check, list: List, wallet: Wallet,
  settings: SlidersHorizontal, plus: Plus, download: Download, sort: ArrowDownUp, prev: ChevronLeft, next: ChevronRight, expand: ChevronDown,
  spend: ArrowUpRight, receive: ArrowDownLeft, scale: Scale, card: CreditCard, dashed: CircleDashed, inbox: Inbox, todo: ListTodo, landmark: Landmark,
  history: History, refresh: RefreshCw, pie: ChartPie, filter: ListFilter, users: Users, handCoins: HandCoins, search: Search, transfer: ArrowLeftRight,
  logout: LogOut, sun: Sun, moon: Moon, chart: ChartColumn, budget: PiggyBank, tags: Tags, sparkles: Sparkles, split: Split, undo: Undo2, recurring: CalendarClock, income: BanknoteArrowDown, home: House, trending: TrendingUp, more: Ellipsis, coins: Coins, eye: Eye, pencil: Pencil, layers: Layers, releve: FilePen, flag: Flag, send: Send, copy: Copy, trash: Trash2, merge: Merge,
  shield: ShieldCheck, server: Server, link: Link,
  plug: Plug, key: KeyRound, external: ExternalLink, sheet: FileSpreadsheet, clock: Clock, user: User, arrowRight: ArrowRight,
} satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Icon({ name, className }: { name: IconName; className?: string }) {
  const C = ICONS[name];
  return <C className={cx('bd-icon', className)} size={16} strokeWidth={1.75} aria-hidden="true" />;
}

// ---------------------------------------------------------------- Actions

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  size?: 'sm' | 'md';
  icon?: IconName;
}
export function Button({ variant = 'secondary', size, icon, children, className, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} className={cx('bd-btn', 'bd-btn-' + variant, size === 'sm' && 'bd-btn-sm', className)}>
      {icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

export interface SegmentedProps<T extends string> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
}
export function Segmented<T extends string>({ options, value, onChange, label }: SegmentedProps<T>) {
  return (
    <div className="bd-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface FilterChipProps {
  label: string;
  value?: string;
  active?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
}
export function FilterChip({ label, value, active, onClick, onRemove }: FilterChipProps) {
  return (
    <span
      className={cx('bd-chip', active && 'bd-chip-active')}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick?.();
        }
      }}
    >
      <span>
        {label}
        {value ? ' : ' : null}
      </span>
      {value ? <b>{value}</b> : null}
      {onRemove ? (
        <span
          className="bd-chip-x"
          role="button"
          tabIndex={0}
          aria-label={'Retirer le filtre ' + label}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              onRemove();
            }
          }}
        >
          <Icon name="x" />
        </span>
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------- Saisie

let fieldSeq = 0;
function useFieldId(id?: string) {
  const ref = useRef<string>();
  if (!ref.current) ref.current = id ?? `f-${++fieldSeq}`;
  return ref.current;
}

interface FieldBase {
  label: string;
  hint?: string;
  error?: string;
  className?: string;
}
export type FieldProps = FieldBase & InputHTMLAttributes<HTMLInputElement> & { amount?: boolean };
export function Field({ label, hint, error, amount, id, className, ...input }: FieldProps) {
  const fid = useFieldId(id);
  return (
    <div className={cx('bd-field', error && 'bd-field-error', className)}>
      <label className="bd-field-label" htmlFor={fid}>{label}</label>
      <input id={fid} className={cx('bd-input', amount && 'bd-input-amount')} inputMode={amount ? 'decimal' : undefined} {...input} />
      {error || hint ? <span className="bd-field-hint">{error || hint}</span> : null}
    </div>
  );
}

export type SelectFieldProps = FieldBase &
  SelectHTMLAttributes<HTMLSelectElement> & { options: (string | { value: string | number; label: string })[] };
export function SelectField({ label, hint, error, options, id, className, ...select }: SelectFieldProps) {
  const fid = useFieldId(id);
  return (
    <div className={cx('bd-field', error && 'bd-field-error', className)}>
      <label className="bd-field-label" htmlFor={fid}>{label}</label>
      <select id={fid} className="bd-input" {...select}>
        {options.map((o) =>
          typeof o === 'string' ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>,
        )}
      </select>
      {error || hint ? <span className="bd-field-hint">{error || hint}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------- Données

export interface AmountProps {
  cents: number;
  variant?: 'transaction' | 'balance' | 'neutral';
  size?: 'md' | 'lg' | 'xl';
  className?: string;
}
export function Amount({ cents, variant = 'transaction', size = 'md', className }: AmountProps) {
  const tone = variant === 'neutral' ? 'neutral' : variant === 'balance' ? (cents < 0 ? 'negative' : '') : cents > 0 ? 'credit' : '';
  return (
    <span className={cx('bd-amount', 'bd-amount-' + size, tone && 'bd-amount-' + tone, className)}>
      {formatCents(cents, { signed: variant !== 'balance' })}
    </span>
  );
}

export function Badge({ tone, children }: { tone?: 'neutral' | 'brand' | 'credit' | 'warning' | 'danger'; children?: ReactNode }) {
  return <span className={cx('bd-badge', tone && tone !== 'neutral' && 'bd-badge-' + tone)}>{children}</span>;
}

const TYPES: Partial<Record<TxType, [string, 'neutral' | 'brand']>> = {
  transfert_interne: ['Interne', 'neutral'],
  reglement_carte: ['Règlement carte', 'neutral'],
};
/**
 * Type d'une opération neutre. Un transfert dont l'autre compte est hors de la sélection (ou invisible) compte comme
 * revenu ou dépense : il est marqué « Apport » ou « Versement » plutôt qu'« Interne ».
 */
export function TypeBadge({ type, counted, cents }: { type: TxType; counted?: boolean; cents?: number }) {
  if (counted && type === 'transfert_interne') {
    const apport = (cents ?? 0) > 0;
    return (
      <span title={`Transfert ${apport ? 'depuis' : 'vers'} un compte hors de la sélection : compté comme ${apport ? 'revenu' : 'dépense'}`}>
        <Badge tone="brand">{apport ? 'Apport' : 'Versement'}</Badge>
      </span>
    );
  }
  const t = TYPES[type];
  if (!t) return null;
  return <Badge tone={t[1]}>{t[0]}</Badge>;
}

/**
 * Personne d'une opération : pastille à l'initiale (teinte stable par personne) et nom ;
 * sans personne, « Partagée ». `index` = rang de la personne dans le foyer (teinte).
 */
export function PersonTag({ name, index, label }: { name?: string | null; index?: number; label?: string }) {
  if (!name)
    return (
      <span className="person-tag person-none">
        <span className="person-dot" aria-hidden="true"><Users size={12} strokeWidth={2} /></span>
        {label ?? 'Partagée'}
      </span>
    );
  return (
    <span className="person-tag">
      <span className="person-dot" data-p={(index ?? name.charCodeAt(0)) % 4} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
      {label ?? name}
    </span>
  );
}

export interface CategoryTagProps {
  name?: string | null;
  parent?: string | null;
  color?: string | null;
  /** Catégorie proposée, pas encore validée : son origine (« Annuaire », « Banque »…). Affichée en pointillé. */
  proposed?: string | null;
}
export function CategoryTag({ name, parent, color, proposed }: CategoryTagProps) {
  if (!name) return <span className="bd-cat bd-cat-none"><CategoryIcon size="xs" />Sans catégorie</span>;
  return (
    <span className={proposed ? 'bd-cat bd-cat-proposed' : 'bd-cat'} title={proposed ? `Proposée (${proposed}), à valider` : undefined}>
      <CategoryIcon size="xs" name={name} parent={parent} color={color} />
      {parent ? <span className="bd-cat-parent">{parent + ' › '}</span> : null}
      <span>{name}</span>
    </span>
  );
}

export interface TransactionRow {
  id: number;
  date: string;
  purchaseDate?: string | null;
  label: string;
  raw?: string;
  category?: CategoryTagProps | null;
  /** Nombre de parts quand la transaction est découpée (V2). */
  parts?: number;
  account: string;
  card?: string | null;
  cents: number;
  type: TxType;
  /** Personne de l'opération (colonne « Personne ») ; null = partagée. */
  person?: string | null;
  /** Rang de la personne dans le foyer, pour la teinte de sa pastille. */
  personIndex?: number;
  /** Opération marquée « à vérifier ». */
  flagged?: boolean;
  /** Transfert compté comme revenu ou dépense : son autre côté sort du périmètre regardé (affiché comme une opération). */
  counted?: boolean;
  /** Autre compte (colonne « Autre compte ») : nom, ou masqué (compte non partagé) ; absent = opération avec l'extérieur. */
  other?: { name: string | null; hidden?: boolean } | null;
}
const TYPE_AVATAR: Partial<Record<TxType, LucideIcon>> = { transfert_interne: ArrowLeftRight, reglement_carte: CreditCard };
function TxAvatar({ row }: { row: TransactionRow }) {
  const T = TYPE_AVATAR[row.type];
  if (T) return <span className="cat-ico cat-ico-md cat-ico-none" aria-hidden="true"><T size={16} strokeWidth={1.9} /></span>;
  return <CategoryIcon size="md" name={row.category?.name} parent={row.category?.parent} color={row.category?.color} />;
}
const NEUTRAL_TYPES: Partial<Record<TxType, 1>> = { transfert_interne: 1, reglement_carte: 1 };

export type TxColumn = 'date' | 'libelle' | 'brut' | 'categorie' | 'personne' | 'compte' | 'autre' | 'carte' | 'montant';
export const TX_COLUMNS: { key: TxColumn; label: string; required?: boolean; sortable?: boolean }[] = [
  { key: 'date', label: 'Date', sortable: true },
  { key: 'libelle', label: 'Libellé', required: true, sortable: true },
  { key: 'brut', label: 'Libellé brut (sous le libellé)' },
  { key: 'categorie', label: 'Catégorie', sortable: true },
  { key: 'personne', label: 'Personne' },
  { key: 'compte', label: 'Compte', sortable: true },
  { key: 'autre', label: 'Autre compte' },
  { key: 'carte', label: 'Carte' },
  { key: 'montant', label: 'Montant', required: true, sortable: true },
];
export const DEFAULT_TX_COLUMNS: TxColumn[] = ['date', 'libelle', 'brut', 'categorie', 'personne', 'compte', 'autre', 'montant'];
export type TxSortKey = 'date' | 'libelle' | 'categorie' | 'compte' | 'montant';

export interface TransactionTableProps {
  rows: TransactionRow[];
  onRowClick?: (row: TransactionRow) => void;
  selectedId?: number | null;
  /** Colonnes affichées ; « brut » est une ligne sous le libellé, pas une colonne. */
  columns?: TxColumn[];
  sort?: { key: TxSortKey; dir: 'asc' | 'desc' };
  onSort?: (key: TxSortKey) => void;
  /** Cases à cocher (catégorie en masse) : opérations cochées, et bascule d'une ligne ou de toute la page. */
  checked?: Set<number>;
  onCheck?: (id: number) => void;
  onCheckAll?: (ids: number[], on: boolean) => void;
}
export function TransactionTable({ rows, onRowClick, selectedId, columns = DEFAULT_TX_COLUMNS, sort, onSort, checked, onCheck, onCheckAll }: TransactionTableProps) {
  const allChecked = !!checked && rows.length > 0 && rows.every((r) => checked.has(r.id));
  const show = (k: TxColumn) => columns.includes(k) || k === 'libelle' || k === 'montant';
  const visible = TX_COLUMNS.filter((c) => c.key !== 'brut' && show(c.key));
  // Sans colonne Compte ni Carte, la carte reste visible sous le libellé.
  const cardInLabel = !show('compte') && !show('carte');
  const head = (c: (typeof TX_COLUMNS)[number]) => {
    const label = c.key === 'libelle' ? 'Libellé' : c.label;
    const active = sort?.key === c.key;
    const cls = c.key === 'montant' ? 'bd-num' : undefined;
    if (!c.sortable || !onSort) return <th key={c.key} className={cls}>{label}</th>;
    return (
      <th key={c.key} className={cls} aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className={cx('bd-th-sort', active && 'bd-th-sort-on')} onClick={() => onSort(c.key as TxSortKey)}>
          {label}
          <span className="bd-th-arrow" aria-hidden="true">{active ? (sort!.dir === 'asc' ? '↑' : '↓') : '↕'}</span>
        </button>
      </th>
    );
  };
  return (
    <div className="bd-table-wrap">
      <table className="bd-table">
        <thead>
          <tr>
            {onCheck ? (
              <th className="bd-tx-check">
                <input type="checkbox" aria-label="Cocher toute la page" checked={allChecked} onChange={() => onCheckAll?.(rows.map((r) => r.id), !allChecked)} />
              </th>
            ) : null}
            {visible.map(head)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const neutral = !!NEUTRAL_TYPES[r.type] && !r.counted;
            const budgetDate = r.purchaseDate || r.date;
            const cell: Record<string, ReactNode> = {
              date: (
                <td key="date" className="bd-tx-date">
                  {formatDate(budgetDate)}
                  {r.purchaseDate && r.purchaseDate !== r.date ? <span className="bd-tx-sub">compté le {formatDate(r.date, true)}</span> : null}
                </td>
              ),
              libelle: (
                <td key="libelle">
                  <div className="tx-lead">
                    <TxAvatar row={r} />
                    <div className="tx-lead-text">
                  <span className="bd-tx-label">
                    {r.label}
                    {r.flagged ? (
                      <span className="tx-flag" title="À vérifier">
                        <Flag size={12} strokeWidth={2.2} aria-hidden="true" />
                        À vérifier
                      </span>
                    ) : null}
                    <TypeBadge type={r.type} counted={r.counted} cents={r.cents} />
                  </span>
                  {r.raw && show('brut') ? <span className="bd-tx-raw" title={r.raw}>{r.raw}</span> : null}
                  {cardInLabel && r.card ? <span className="bd-tx-sub">{r.card}</span> : null}
                    </div>
                  </div>
                </td>
              ),
              categorie: (
                <td key="categorie" className="tx-cat-cell">
                  {neutral ? (
                    <span className="bd-tx-sub">—</span>
                  ) : r.parts ? (
                    <span className="bd-cat">
                      <Icon name="split" />
                      Découpée en {r.parts} parts
                    </span>
                  ) : (
                    <>
                      <CategoryTag {...(r.category || {})} />
                    </>
                  )}
                </td>
              ),
              compte: (
                <td key="compte">
                  {r.account}
                  {r.card && !show('carte') ? <span className="bd-tx-sub">{r.card}</span> : null}
                </td>
              ),
              personne: <td key="personne"><PersonTag name={r.person} index={r.personIndex} /></td>,
              autre: (
                <td key="autre" className="tx-other">
                  {r.other?.name ? (
                    <span className="tx-other-name" title={r.cents < 0 ? `Vers ${r.other.name}` : `Depuis ${r.other.name}`}>
                      <span className="tx-other-dir" aria-hidden="true">{r.cents < 0 ? '→' : '←'}</span>
                      <span className="bd-sr">{r.cents < 0 ? 'Vers ' : 'Depuis '}</span>
                      {r.other.name}
                    </span>
                  ) : r.other?.hidden ? (
                    <span className="bd-tx-sub">Compte non partagé</span>
                  ) : (
                    <span className="bd-tx-sub">—</span>
                  )}
                </td>
              ),
              carte: <td key="carte">{r.card ? r.card.replace(/^Carte (?=…)/, '') : <span className="bd-tx-sub">—</span>}</td>,
              montant: (
                <td key="montant" className="bd-num">
                  <Amount cents={r.cents} variant={neutral ? 'neutral' : 'transaction'} />
                </td>
              ),
            };
            return (
              <tr
                key={r.id}
                className={cx(neutral && 'bd-tx-muted', r.flagged && 'bd-tx-flagged', onRowClick && 'bd-tx-clickable', selectedId === r.id && 'bd-tx-selected', checked?.has(r.id) && 'bd-tx-checked')}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick ? (e) => e.key === 'Enter' && onRowClick(r) : undefined}
              >
                {onCheck ? (
                  <td className="bd-tx-check" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={`Cocher ${r.label}`} checked={!!checked?.has(r.id)} onChange={() => onCheck(r.id)} />
                  </td>
                ) : null}
                {visible.map((c) => cell[c.key])}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const GROUPS = { courant: 'var(--group-courant)', epargne: 'var(--group-epargne)', placement: 'var(--group-placement)' };
export interface AccountItem {
  id?: number;
  name: string;
  institution: string;
  cents: number;
  asOf?: string | null;
  manual?: boolean;
  stale?: boolean;
  /** Libellé du badge d'alerte quand stale (par défaut « Relevé du … »). */
  staleLabel?: string;
  pendingCents?: number;
  /**
   * Compte de passage (externe, sans solde) : aucun montant au solde, seulement ce que les comptes visibles
   * lui ont versé dans le mois (négatif : ce qu'il leur a versé).
   */
  passage?: { fluxCents: number };
  action?: ReactNode;
  /** Actions du compte, regroupées dans un menu « … » en bout de ligne. */
  menu?: RowMenuItem[];
}

export interface RowMenuItem {
  label: string;
  icon: IconName;
  hint?: string;
  onClick: () => void;
  /** Action qui ne modifie rien (voir, ouvrir) : gardée en consultation. Les autres portent `data-ecriture`. */
  lecture?: boolean;
}
/** Petit menu d'actions d'une ligne : un bouton « … » qui ouvre la liste. */
export function RowMenu({ items, label }: { items: RowMenuItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <div className="bd-rowmenu" data-ecriture={items.some((it) => it.lecture) ? undefined : ''}>
      <button ref={btn} type="button" className="bd-rowmenu-btn" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more" />
      </button>
      <Floating anchor={btn} open={open} onClose={() => setOpen(false)} align="end" className="bd-rowmenu-list" role="menu" aria-label={label} focusFirst>
        <MenuKeys>
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              data-ecriture={it.lecture ? undefined : ''}
              title={it.hint}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
            >
              <Icon name={it.icon} />
              {it.label}
            </button>
          ))}
        </MenuKeys>
      </Floating>
    </div>
  );
}
/** Flèches haut/bas entre les entrées d'un menu. */
export function MenuKeys({ children }: { children: ReactNode }) {
  return (
    <div
      className="bd-menu-items"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
        const list = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')];
        if (!list.length) return;
        e.preventDefault();
        const i = list.indexOf(document.activeElement as HTMLElement);
        const n = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
        list[n].focus();
      }}
    >
      {children}
    </div>
  );
}
export function AccountGroup({ group, title, accounts, menu }: { group: keyof typeof GROUPS; title: string; accounts: AccountItem[]; menu?: RowMenuItem[] }) {
  const total = accounts.reduce((a, x) => a + (x.cents || 0), 0);
  return (
    <section className="bd-acc">
      <header className="bd-acc-head">
        <h3 className="bd-acc-title">
          <IconBadge icon={groupIconKey(group)} color={`var(--group-${group})`} size="sm" />
          {title}
        </h3>
        <span className="bd-acc-head-right">
          <Amount cents={total} variant="balance" size="lg" />
          {menu?.length ? <RowMenu items={menu} label={`Actions : ${title}`} /> : null}
        </span>
      </header>
      {accounts.length === 0 ? <div className="bd-acc-row bd-acc-empty">Aucun compte dans ce groupe</div> : null}
      {accounts.map((a) => (
        <div className={['bd-acc-row', a.menu?.length ? 'has-menu' : '', a.passage ? 'is-passage' : ''].filter(Boolean).join(' ')} key={a.id ?? a.name}>
          <div className="tx-lead">
            <AccountIcon id={a.id} name={a.name} group={group} />
            <div>
            <div className="bd-acc-name">{a.name}</div>
            <div className="bd-acc-meta">
              <span>{a.institution}</span>
              {a.pendingCents ? <span>en-cours cartes {formatCents(a.pendingCents)}</span> : null}
              {a.action}
            </div>
            </div>
          </div>
          {a.passage ? (
            <div className="bd-acc-right">
              <span className="bd-acc-nosolde">Sans solde</span>
              <div className="bd-acc-meta" style={{ justifyContent: 'flex-end' }}>
                <span>
                  {a.passage.fluxCents
                    ? `${formatCents(Math.abs(a.passage.fluxCents))} ${a.passage.fluxCents > 0 ? 'reçus' : 'versés'} ce mois`
                    : 'rien ce mois-ci'}
                </span>
              </div>
            </div>
          ) : (
          <div className="bd-acc-right">
            <Amount cents={a.cents} variant="balance" />
            <div className="bd-acc-meta" style={{ justifyContent: 'flex-end' }}>
              {a.stale ? (
                <Badge tone="warning">{a.staleLabel ?? (a.asOf ? 'Relevé du ' + formatDate(a.asOf) : 'Aucun relevé')}</Badge>
              ) : a.asOf ? (
                <span>{(a.manual ? 'relevé du ' : a.staleLabel !== undefined ? 'cours au ' : 'au ') + formatDate(a.asOf)}</span>
              ) : null}
            </div>
          </div>
          )}
          {a.menu?.length ? <RowMenu items={a.menu} label={`Actions sur ${a.name}`} /> : null}
        </div>
      ))}
    </section>
  );
}

export interface StatProps {
  label: string;
  value?: ReactNode;
  cents?: number;
  variant?: AmountProps['variant'];
  hint?: string;
  icon?: IconName;
}
export function Stat({ label, value, cents, variant = 'balance', hint, icon }: StatProps) {
  return (
    <div className="bd-stat">
      <span className="bd-stat-label">{icon ? <Icon name={icon} className="bd-stat-ico" /> : null}{label}</span>
      <span className="bd-stat-value">{cents != null ? <Amount cents={cents} variant={variant} size="lg" /> : value}</span>
      {hint ? <span className="bd-stat-hint">{hint}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------- Structure

export interface PanelProps {
  title?: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  className?: string;
  children?: ReactNode;
  /** Icône de section, dans une pastille avant le titre. */
  icon?: IconName;
  /** Ancre de la section (lien `#/…?voir=…`). */
  id?: string;
}
export function Panel({ title, subtitle, actions, flush, className, children, icon, id }: PanelProps) {
  return (
    <section id={id} className={cx('bd-panel', className)}>
      {title || actions ? (
        <header className="bd-panel-head">
          <div>
            {title ? (
              <h2 className="bd-panel-title">
                {icon ? (
                  <span className="bd-panel-ico" aria-hidden="true">
                    <Icon name={icon} />
                  </span>
                ) : null}
                {title}
              </h2>
            ) : null}
            {subtitle ? <p className="bd-panel-sub">{subtitle}</p> : null}
          </div>
          {actions ? <div className="bd-panel-actions">{actions}</div> : null}
        </header>
      ) : null}
      <div className={flush ? 'bd-panel-flush' : 'bd-panel-body'}>{children}</div>
    </section>
  );
}

/** Logo complet (B frappé + nom), version claire ou sombre selon le thème. */
export function Logo({ height = 28 }: { height?: number }) {
  const width = Math.round((height * 250) / 64);
  return (
    <span className="bd-logo" role="img" aria-label="Budgeto">
      <img className="bd-logo-light" src="/brand/budgeto-logo.svg" alt="" width={width} height={height} />
      <img className="bd-logo-dark" src="/brand/budgeto-logo-sombre.svg" alt="" width={width} height={height} />
    </span>
  );
}

/** Écrans gardés dans la barre du bas sur mobile ; les suivants passent dans « Plus ». */
const MOBILE_ITEMS = 4;

export interface AppNavItem {
  id: string;
  label: string;
  count?: number;
  icon: IconName;
  /** Titre de groupe affiché avant l'entrée (barre latérale). */
  section?: string;
  /** Raccourcis vers les parties de l'écran, affichés sous l'entrée active. */
  subs?: { label: string; href: string }[];
}
export function AppNav({ items, active, onSelect, footer, home = items[0]?.id, top }: { items: AppNavItem[]; active: string; onSelect: (id: string) => void; footer?: ReactNode; home?: string; top?: ReactNode }) {
  const [more, setMore] = useState(false);
  const extras = items.slice(MOBILE_ITEMS);
  const extraCount = extras.reduce((a, i) => a + (i.count ?? 0), 0);
  return (
    <nav className="bd-nav" aria-label="Navigation principale">
      {home ? (
        <a
          href={'#/' + home}
          className="bd-nav-brand"
          title="Retour à l'accueil"
          onClick={(e) => {
            e.preventDefault();
            onSelect(home);
          }}
        >
          <Logo />
        </a>
      ) : (
        <div className="bd-nav-brand">
          <Logo />
        </div>
      )}
      {top}
      {items.map((it) => (
        <div key={it.id} className={items.indexOf(it) >= MOBILE_ITEMS ? 'bd-nav-entry bd-nav-extra' : 'bd-nav-entry'}>
        {it.section ? <div className="bd-nav-section">{it.section}</div> : null}
        <a
          href={'#/' + it.id}
          className="bd-nav-item"
          aria-current={it.id === active ? 'page' : undefined}
          onClick={(e) => {
            e.preventDefault();
            onSelect(it.id);
          }}
        >
          <Icon name={it.icon} />
          <span className="bd-nav-label">{it.label}</span>
          {it.count ? <span className="bd-nav-count" aria-label={it.count + ' à traiter'}>{it.count}</span> : null}
        </a>
        {it.subs && it.id === active ? (
          <div className="bd-nav-subs">
            {it.subs.map((sub) => (
              <a key={sub.href} href={sub.href} className="bd-nav-sub">{sub.label}</a>
            ))}
          </div>
        ) : null}
        </div>
      ))}
      {/* Mobile : les premiers écrans dans la barre du bas, le reste dans le volet « Plus ». */}
      <button
        type="button"
        className="bd-nav-item bd-nav-more"
        aria-expanded={more}
        aria-current={extras.some((i) => i.id === active) ? 'page' : undefined}
        onClick={() => setMore((m) => !m)}
      >
        <Icon name="more" />
        <span className="bd-nav-label">Plus</span>
        {extraCount ? <span className="bd-nav-count" aria-label={extraCount + ' à traiter'}>{extraCount}</span> : null}
      </button>
      {more ? (
        <div className="bd-nav-sheet" onClick={() => setMore(false)}>
          <div className="bd-nav-sheet-card" role="dialog" aria-label="Autres écrans" onClick={(e) => { e.stopPropagation(); if ((e.target as HTMLElement).closest('button, a')) setMore(false); }}>
            {top}
            {extras.map((it) => (
              <a key={it.id} href={'#/' + it.id} className="bd-nav-sheet-item" aria-current={it.id === active ? 'page' : undefined} onClick={() => setMore(false)}>
                <Icon name={it.icon} />
                <span>{it.label}</span>
                {it.count ? <span className="bd-nav-count">{it.count}</span> : null}
              </a>
            ))}
            {footer ? <div className="bd-nav-sheet-foot">{footer}</div> : null}
          </div>
        </div>
      ) : null}
      {footer ? <div className="bd-nav-footer">{footer}</div> : null}
    </nav>
  );
}

// ---------------------------------------------------------------- Retours

const ALERT_ICONS: Record<string, IconName> = { warning: 'alert', danger: 'alert', success: 'check', info: 'info' };
export function Alert({ tone = 'info', title, action, children }: { tone?: 'info' | 'success' | 'warning' | 'danger'; title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className={cx('bd-alert', tone !== 'info' && 'bd-alert-' + tone)} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon name={ALERT_ICONS[tone]} />
      <div>
        <p className="bd-alert-title">{title}</p>
        {children ? <div className="bd-alert-text">{children}</div> : null}
      </div>
      {action || null}
    </div>
  );
}

export function Dropzone({ onFiles, title, hint }: { onFiles: (files: File[]) => void; title?: string; hint?: string }) {
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div
      className={cx('bd-drop', over && 'bd-drop-over')}
      role="button"
      tabIndex={0}
      onClick={() => ref.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          ref.current?.click();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <Icon name="upload" />
      <p className="bd-drop-title">{over ? 'Déposez pour analyser' : title || 'Glissez vos exports CSV Boursorama'}</p>
      <p className="bd-drop-hint">{hint || 'ou cliquez pour choisir · plusieurs fichiers acceptés · aperçu avant import'}</p>
      <input
        ref={ref}
        type="file"
        accept=".csv,text/csv"
        multiple
        hidden
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </div>
  );
}
