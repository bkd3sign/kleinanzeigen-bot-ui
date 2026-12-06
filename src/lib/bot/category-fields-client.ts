import type { CategoryField } from '@/types/category-fields';

/** A field the form can set: it has options and every option carries the API value the bot needs. */
export function isEditableField(field: CategoryField): boolean {
  return field.options.length > 0 && field.options.every((option) => option.value !== '');
}
