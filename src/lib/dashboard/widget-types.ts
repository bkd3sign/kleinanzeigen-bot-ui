// Server-safe part of the dashboard widget contract (no React imports): the layout route uses it too.

export type WidgetSize = 's' | 'm' | 'l';
export type DataSource = 'ads' | 'stats' | 'jobs' | 'quota' | 'messages' | 'schedules';
export type WidgetCategory = 'overview' | 'performance' | 'price' | 'time' | 'account';

export interface WidgetMeta {
  /** kebab-case and stable: stored in .dashboard-layout.json */
  id: string;
  /** Ids the widget had before a rename: a stored arrangement keeps it at its place */
  formerIds?: string[];
  /** The topic the widget belongs to: the id of the family's first widget. The library shows one card per family */
  family: string;
  /** kebab-case id of the look within its family; `default` for a family of one */
  look: string;
  /** Name of the look in the V-switch, the preview and the library */
  lookLabel: string;
  /** Shared by every look of a family */
  title: string;
  category: WidgetCategory;
  /** What the card shows (preview modal) */
  description: string;
  /** What the card helps with (preview modal) */
  helps: string;
  /** Allowed sizes, non-empty */
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
  /** One sentence per allowed size: what the card shows at that size */
  sizeNotes: Partial<Record<WidgetSize, string>>;
  /** Every source the card reads (props and its own hooks) */
  needs: DataSource[];
}

export interface LayoutItem {
  id: string;
  size: WidgetSize;
  /** Sits under the widget before it and shares its cell; stored only as true */
  stacked?: boolean;
}

export type Layout = LayoutItem[];
