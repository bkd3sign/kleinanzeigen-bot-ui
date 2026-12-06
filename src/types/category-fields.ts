/** One selectable value of a category field; `value` is empty when the bot could not read the API value. */
export interface CategoryFieldOption {
  value: string;
  label: string;
}

/** One field of a category's ad form, as the bot's `fields` command reports it. */
export interface CategoryField {
  /** Form key, e.g. `fahrraeder.type`. */
  key: string;
  /** `special_attributes` key, e.g. `type_s`. */
  attribute: string;
  label: string;
  required: boolean;
  preset: string;
  options: CategoryFieldOption[];
}

/** Last `fields` result for a category in one workspace. */
export interface CategoryFieldsEntry {
  fetched_at: string;
  fields: CategoryField[];
}
