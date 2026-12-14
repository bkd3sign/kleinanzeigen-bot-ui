import { attributeFormErrors } from '@/lib/ads/attribute-checks';
import { categoryRuleErrors, checkedFormValues, getCategoryRules } from '@/lib/ads/category-rules';
import { formErrorMessages } from '@/lib/ads/form-errors';
import { adCreateSchema, type AdFormValues } from '@/validation/schemas';
import type { Catalog } from '@/types/catalog';

/**
 * What Kleinanzeigen still needs before the ad of this form can be published (the same checks as the ad form's save, one
 * line per field). The offline form only shows them as a hint: a draft saves with any of it missing.
 * Without the catalog the category rules and attributes are unknown, so only the schema counts.
 */
export function publishGaps(values: Partial<AdFormValues>, catalog: Catalog | null): string[] {
  const rules = catalog ? getCategoryRules(catalog, values.category ?? '') : null;
  // An untouched form holds undefined and NaN (empty number inputs): the schema would answer with its type errors in English
  // and skip its cross-field checks, so blanks become empty values first.
  const apr = values.auto_price_reduction;
  const filled: Partial<AdFormValues> = {
    ...values,
    title: values.title ?? '',
    description: values.description ?? '',
    category: values.category ?? '',
    price: Number.isNaN(values.price) ? undefined : values.price,
    republication_interval: Number.isNaN(values.republication_interval) ? undefined : values.republication_interval,
    ...(apr ? { auto_price_reduction: { ...apr, amount: Number.isNaN(apr.amount) ? null : apr.amount, min_price: Number.isNaN(apr.min_price) ? null : apr.min_price } } : {}),
  };
  const checked = checkedFormValues(filled, rules);
  const errors: Record<string, { message: string }> = {};
  const parsed = adCreateSchema.safeParse(checked);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) errors[issue.path.map(String).join('.')] ??= { message: issue.message };
  }
  for (const { field, message } of categoryRuleErrors(rules, checked)) errors[field] = { message };
  const attributes = catalog ? attributeFormErrors(checked, catalog, true) : {};
  if (attributes.special_attributes) errors.special_attributes = { message: attributes.special_attributes };
  if (attributes.shipping_type) errors.shipping_type = { message: attributes.shipping_type };
  return formErrorMessages(errors);
}
