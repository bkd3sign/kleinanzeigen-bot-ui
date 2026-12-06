// Category for `fields --category=`: a catalog id like 210/217/zubehoer or a category name of the user's config. One argv token, so no
// whitespace (the runner splits the command on spaces) and no `..`. Dependency-free: the form schema uses it in the browser too.
const CATEGORY_ARG_PATTERN = /^[\p{L}\p{N}_/.-]{1,120}$/u;

/** Whether a `--category=` value is safe to pass to the bot. */
export function isValidCategoryArg(value: string): boolean {
  return CATEGORY_ARG_PATTERN.test(value) && !value.includes('..');
}
