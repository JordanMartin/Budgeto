/**
 * Composants du design system Budgeto V1, portés en TypeScript depuis project/components/bundle.js.
 * Mêmes noms, mêmes classes CSS (components.css). Seule différence : les icônes viennent de Lucide.
 */
import { useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import {
  ArrowDownUp, ArrowDownLeft, ArrowUpRight, Scale, CircleDashed, Inbox, ListTodo, Landmark, History, ChartPie, ListFilter, ArrowLeftRight, CandlestickChart, ShieldCheck, Users, BanknoteArrowDown, CreditCard, HandCoins, CalendarClock, ChartColumn, Check, ChevronDown, ChevronLeft, ChevronRight, Coins, Download, Ellipsis, Eye, FilePen, House, Layers, Pencil, Info, List, LogOut, Moon, PiggyBank, Plus, SlidersHorizontal, Sparkles,
  Split, Sun, Tags, TrendingUp, TriangleAlert, Undo2, Upload, Wallet, X, type LucideIcon,
} from 'lucide-react';
import { formatCents, formatDate } from '../format';
import { CategoryIcon } from '../categoryIcons';

export { formatCents, formatDate };

export type TxType = 'normal' | 'transfert_interne' | 'reglement_carte' | 'contribution';

const ICONS = {
  upload: Upload, x: X, alert: TriangleAlert, info: Info, check: Check, list: List, wallet: Wallet,
  settings: SlidersHorizontal, plus: Plus, download: Download, sort: ArrowDownUp, prev: ChevronLeft, next: ChevronRight, expand: ChevronDown,
  logout: LogOut, sun: Sun, moon: Moon, chart: ChartColumn, budget: PiggyBank, tags: Tags, sparkles: Sparkles, split: Split, undo: Undo2, recurring: CalendarClock, income: BanknoteArrowDown, home: House, trending: TrendingUp, more: Ellipsis, coins: Coins, eye: Eye, pencil: Pencil, layers: Layers, releve: FilePen,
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
  contribution: ['Contribution', 'brand'],
};
export function TypeBadge({ type, contributor }: { type: TxType; contributor?: string | null }) {
  const t = TYPES[type];
  if (!t) return null;
  return <Badge tone={t[1]}>{t[0] + (type === 'contribution' && contributor ? ' · ' + contributor : '')}</Badge>;
}

export interface CategoryTagProps {
  name?: string | null;
  parent?: string | null;
  color?: string | null;
}
export function CategoryTag({ name, parent, color }: CategoryTagProps) {
  if (!name) return <span className="bd-cat bd-cat-none"><CategoryIcon size="xs" />Sans catégorie</span>;
  return (
    <span className="bd-cat">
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
  /** Catégorie suggérée par le LLM, à vérifier (V2). */
  suggested?: boolean;
  account: string;
  card?: string | null;
  cents: number;
  type: TxType;
  contributor?: string | null;
}
const TYPE_AVATAR: Partial<Record<TxType, LucideIcon>> = { transfert_interne: ArrowLeftRight, reglement_carte: CreditCard, contribution: HandCoins };
function TxAvatar({ row }: { row: TransactionRow }) {
  const T = TYPE_AVATAR[row.type];
  if (T) return <span className="cat-ico cat-ico-md cat-ico-none" aria-hidden="true"><T size={16} strokeWidth={1.9} /></span>;
  return <CategoryIcon size="md" name={row.category?.name} parent={row.category?.parent} color={row.category?.color} />;
}
const NEUTRAL_TYPES: Partial<Record<TxType, 1>> = { transfert_interne: 1, reglement_carte: 1 };

export type TxColumn = 'date' | 'libelle' | 'brut' | 'categorie' | 'compte' | 'carte' | 'montant';
export const TX_COLUMNS: { key: TxColumn; label: string; required?: boolean; sortable?: boolean }[] = [
  { key: 'date', label: 'Date', sortable: true },
  { key: 'libelle', label: 'Libellé', required: true, sortable: true },
  { key: 'brut', label: 'Libellé brut (sous le libellé)' },
  { key: 'categorie', label: 'Catégorie', sortable: true },
  { key: 'compte', label: 'Compte', sortable: true },
  { key: 'carte', label: 'Carte' },
  { key: 'montant', label: 'Montant', required: true, sortable: true },
];
export const DEFAULT_TX_COLUMNS: TxColumn[] = ['date', 'libelle', 'brut', 'categorie', 'compte', 'montant'];
export type TxSortKey = 'date' | 'libelle' | 'categorie' | 'compte' | 'montant';

export interface TransactionTableProps {
  rows: TransactionRow[];
  onRowClick?: (row: TransactionRow) => void;
  selectedId?: number | null;
  /** Colonnes affichées ; « brut » est une ligne sous le libellé, pas une colonne. */
  columns?: TxColumn[];
  sort?: { key: TxSortKey; dir: 'asc' | 'desc' };
  onSort?: (key: TxSortKey) => void;
}
export function TransactionTable({ rows, onRowClick, selectedId, columns = DEFAULT_TX_COLUMNS, sort, onSort }: TransactionTableProps) {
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
          <tr>{visible.map(head)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const neutral = !!NEUTRAL_TYPES[r.type];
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
                    <TypeBadge type={r.type} contributor={r.contributor} />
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
                      {r.suggested ? <span className="bd-tx-sub">Suggérée, à vérifier</span> : null}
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
                className={cx(neutral && 'bd-tx-muted', onRowClick && 'bd-tx-clickable', selectedId === r.id && 'bd-tx-selected')}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick ? (e) => e.key === 'Enter' && onRowClick(r) : undefined}
              >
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
  action?: ReactNode;
  /** Actions du compte, regroupées dans un menu « … » en bout de ligne. */
  menu?: RowMenuItem[];
}

export interface RowMenuItem {
  label: string;
  icon: IconName;
  hint?: string;
  onClick: () => void;
}
/** Petit menu d'actions d'une ligne : un bouton « … » qui ouvre la liste. */
export function RowMenu({ items, label }: { items: RowMenuItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bd-rowmenu">
      <button type="button" className="bd-rowmenu-btn" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more" />
      </button>
      {open ? (
        <>
          <div className="bd-rowmenu-backdrop" onClick={() => setOpen(false)} />
          <div className="bd-rowmenu-list" role="menu" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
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
          </div>
        </>
      ) : null}
    </div>
  );
}
/** Prototype : icône de compte, déduite du groupe et du nom (modifiable dans « Modifier le compte »). */
export function accountIconFor(group: string, name = ''): LucideIcon {
  if (/joint|commun/i.test(name)) return Users;
  if (/assurance/i.test(name)) return ShieldCheck;
  if (/pea|cto|titre|bourse/i.test(name)) return CandlestickChart;
  if (/livret|ldd|pel|cel/i.test(name)) return PiggyBank;
  return group === 'epargne' ? PiggyBank : group === 'placement' ? TrendingUp : Wallet;
}
export function AccIcon({ group, name, big }: { group: string; name?: string; big?: boolean }) {
  const C = big ? (group === 'epargne' ? PiggyBank : group === 'placement' ? TrendingUp : Wallet) : accountIconFor(group, name);
  return (
    <span className={big ? 'cat-ico cat-ico-sm' : 'cat-ico cat-ico-md'} style={{ ['--c' as string]: `var(--group-${group})` }} aria-hidden="true">
      <C size={big ? 14 : 16} strokeWidth={1.9} />
    </span>
  );
}

export function AccountGroup({ group, title, accounts, menu }: { group: keyof typeof GROUPS; title: string; accounts: AccountItem[]; menu?: RowMenuItem[] }) {
  const total = accounts.reduce((a, x) => a + (x.cents || 0), 0);
  return (
    <section className="bd-acc">
      <header className="bd-acc-head">
        <h3 className="bd-acc-title">
          <AccIcon group={group} big />
          {title}
        </h3>
        <span className="bd-acc-head-right">
          <Amount cents={total} variant="balance" size="lg" />
          {menu?.length ? <RowMenu items={menu} label={`Actions : ${title}`} /> : null}
        </span>
      </header>
      {accounts.length === 0 ? <div className="bd-acc-row bd-acc-empty">Aucun compte dans ce groupe</div> : null}
      {accounts.map((a) => (
        <div className={a.menu?.length ? 'bd-acc-row has-menu' : 'bd-acc-row'} key={a.id ?? a.name}>
          <div className="tx-lead">
            <AccIcon group={group} name={a.name} />
            <div>
            <div className="bd-acc-name">{a.name}</div>
            <div className="bd-acc-meta">
              <span>{a.institution}</span>
              {a.pendingCents ? <span>en-cours cartes {formatCents(a.pendingCents)}</span> : null}
              {a.action}
            </div>
            </div>
          </div>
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
}
/** Prototype : icônes d'indicateurs et de panneaux, choisies par libellé. */
const STAT_ICONS: [RegExp, LucideIcon][] = [
  [/^Dépensé|^Dépenses/, ArrowUpRight], [/^Revenus/, ArrowDownLeft], [/^Solde/, Scale], [/^Épargne/, PiggyBank], [/^En-cours/, CreditCard],
  [/^Prévu/, CalendarClock], [/^Reste/, Wallet], [/^Hors budget/, CircleDashed],
];
const PANEL_ICONS: [RegExp, LucideIcon][] = [
  [/^Revenus fixes/, BanknoteArrowDown], [/^Charges fixes/, CalendarClock], [/^Enveloppes/, Inbox], [/^Balance/, Scale], [/^À traiter/, ListTodo], [/^Patrimoine/, Landmark],
  [/^Dernières opérations/, History], [/^Budget de/, PiggyBank], [/^Où part/, ChartPie], [/^Cartes/, CreditCard], [/^Personnes/, Users], [/^Règles de contribution/, HandCoins],
  [/^Catégories/, Tags], [/^Règles de catégorisation/, ListFilter], [/^Ce que chacun|^Revenus de chacun/, Users],
];
const iconFor = (list: [RegExp, LucideIcon][], label: unknown) => (typeof label === 'string' ? list.find(([re]) => re.test(label))?.[1] : undefined);

export function Stat({ label, value, cents, variant = 'balance', hint }: StatProps) {
  const SI = iconFor(STAT_ICONS, label);
  return (
    <div className="bd-stat">
      <span className="bd-stat-label">{SI ? <SI className="bd-stat-ico" size={14} strokeWidth={2} aria-hidden="true" /> : null}{label}</span>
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
}
export function Panel({ title, subtitle, actions, flush, className, children }: PanelProps) {
  return (
    <section className={cx('bd-panel', className)}>
      {title || actions ? (
        <header className="bd-panel-head">
          <div>
            {title ? <h2 className="bd-panel-title">{(() => { const PI = iconFor(PANEL_ICONS, title); return PI ? <span className="bd-panel-ico" aria-hidden="true"><PI size={16} strokeWidth={1.9} /></span> : null; })()}{title}</h2> : null}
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

export interface AppNavItem {
  id: string;
  label: string;
  count?: number;
  icon: IconName;
  /** Prototype : titre de groupe affiché avant l'entrée. */
  section?: string;
  /** Prototype : raccourcis sous l'entrée active. */
  subs?: { label: string; href: string }[];
}
export function AppNav({ items, active, onSelect, footer, home = items[0]?.id, top }: { items: AppNavItem[]; active: string; onSelect: (id: string) => void; footer?: ReactNode; home?: string; top?: ReactNode }) {
  const [more, setMore] = useState(() => new URLSearchParams(window.location.search).has('plus'));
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
        <div key={it.id} className={items.indexOf(it) >= 4 ? 'bd-nav-entry bd-nav-extra' : 'bd-nav-entry'}>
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
      <button type="button" className="bd-nav-item bd-nav-more" aria-expanded={more} onClick={() => setMore((m) => !m)}>
        <Ellipsis size={16} strokeWidth={1.75} />
        <span className="bd-nav-label">Plus</span>
        {items.slice(4).some((i) => i.count) ? <span className="bd-nav-count">{items.slice(4).reduce((a, i) => a + (i.count ?? 0), 0)}</span> : null}
      </button>
      {more ? (
        <div className="bd-nav-sheet" onClick={() => setMore(false)}>
          <div className="bd-nav-sheet-card" onClick={(e) => e.stopPropagation()}>
            {top}
            {items.slice(4).map((it) => (
              <a key={it.id} href={'#/' + it.id} className="bd-nav-sheet-item" onClick={() => setMore(false)}>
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
