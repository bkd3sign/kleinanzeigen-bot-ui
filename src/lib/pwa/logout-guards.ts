/**
 * Questions a logout has to ask before anything is torn down; `false` = the user said no and stays signed in.
 * Other features append their check at module load (e.g. pending offline drafts); they run in order, one at a time.
 */
export type LogoutGuard = () => Promise<boolean>;

export const logoutGuards: LogoutGuard[] = [];

export async function runLogoutGuards(): Promise<boolean> {
  for (const guard of logoutGuards) {
    if (!(await guard())) return false;
  }
  return true;
}
