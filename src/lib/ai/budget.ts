// One time budget per user request that makes several AI calls (generate, resolve-category), so the
// whole request ends before the reverse proxy's read timeout (nginx 300 s) cuts it off. Every aiChat
// call of the request gets the same budget; browser-safe, no server imports.

export const AI_REQUEST_BUDGET_MS = 240_000;

export interface AiBudget {
  /** Epoch ms after which no AI call is started. */
  readonly deadline: number;
}

export function createAiBudget(totalMs: number = AI_REQUEST_BUDGET_MS): AiBudget {
  return { deadline: Date.now() + totalMs };
}

/** Time left in ms (Infinity without a budget), never negative. */
export function budgetRemainingMs(budget?: AiBudget): number {
  return budget ? Math.max(0, budget.deadline - Date.now()) : Infinity;
}

export function budgetSpent(budget?: AiBudget): boolean {
  return budgetRemainingMs(budget) <= 0;
}
