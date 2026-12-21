/**
 * Next.js instrumentation hook — runs once when the server process starts. Node-only work (crash guards, bot update
 * after an app update) lives in instrumentation-node.ts and is imported only inside the NEXT_RUNTIME check.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerNode } = await import('./instrumentation-node');
    await registerNode();
  }
}
