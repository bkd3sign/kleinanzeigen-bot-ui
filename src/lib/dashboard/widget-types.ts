// Server-safe part of the dashboard widget contract (no React imports): the layout route uses it too.

export type WidgetSize = 's' | 'm' | 'l';
/** What the preview names as a card's source; every `DataRef` belongs to one. */
export type DataSource = 'ads' | 'stats' | 'jobs' | 'quota' | 'messages' | 'schedules';
/** Live hooks a widget calls besides stored views: they ask the server on every look. */
export type LiveData = 'jobs' | 'schedules' | 'responder' | 'buyer-activity' | 'ka-profile' | 'ad-history';
/**
 * One input of a widget: `ads` (the ad list the board passes in), `live:<hook>`, or `<dataset>/<view>` of
 * `GET /api/data/<dataset>/<view>`.
 */
export type DataRef = 'ads' | `live:${LiveData}` | `${string}/${string}`;
export type WidgetCategory = 'overview' | 'performance' | 'price' | 'time' | 'account';

export interface WidgetMeta {
  /** kebab-case and stable: stored in the `dashboard.layout` setting */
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
  /** Every input the card reads, through props and its own hooks; the registry test checks it against the code */
  data: DataRef[];
}

export interface LayoutItem {
  id: string;
  size: WidgetSize;
  /** Sits under the widget before it and shares its cell; stored only as true */
  stacked?: boolean;
}

export type Layout = LayoutItem[];
