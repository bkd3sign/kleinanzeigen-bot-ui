import type { WidgetMeta } from './widget-types';

export type { WidgetMeta };

type FirstLook = Omit<WidgetMeta, 'family' | 'look' | 'lookLabel'> & Partial<Pick<WidgetMeta, 'look' | 'lookLabel'>>;
type OtherLook = Pick<WidgetMeta, 'look' | 'lookLabel' | 'sizeNotes'> & Partial<Pick<WidgetMeta, 'sizes' | 'defaultSize' | 'formerIds' | 'description' | 'helps'>>;

/** The first widget of a family: the family carries its id; a family of one has the look `default`. */
export const firstLook = (fields: FirstLook): WidgetMeta => ({ look: 'default', lookLabel: 'Standard', ...fields, family: fields.id });

/** Another look of `base`'s family, id `<family>-<look>`: the family's texts and data; `description` and `helps` when the look answers a different question. */
export function anotherLook({ formerIds: _ownedByBase, ...base }: WidgetMeta, fields: OtherLook): WidgetMeta {
  return { ...base, ...fields, id: `${base.family}-${fields.look}` };
}
