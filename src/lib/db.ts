import { Pool, type PoolClient } from "pg";
import { env } from "./env";

// Next.js reloads modules in development; keep one pool per process.
const globalForDb = globalThis as unknown as { prowiderPool?: Pool };

export function getPool(): Pool {
  if (!globalForDb.prowiderPool) {
    const pool = new Pool({
      connectionString: env.databaseUrl,
      max: 20,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
    });
    // Without a listener, a dropped idle connection would crash the process.
    pool.on("error", (error) => console.error("Idle database connection failed:", error.message));
    globalForDb.prowiderPool = pool;
  }
  return globalForDb.prowiderPool;
}

const RETRYABLE = new Set(["40001", "40P01"]); // serialization failure, deadlock
const MAX_ATTEMPTS = 3;

/** Runs `work` in one transaction: everything commits, or nothing does. */
export async function withTransaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const tx = await getPool().connect();
    let broken: Error | undefined;
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL lock_timeout = '15s'");
      const result = await work(tx);
      await tx.query("COMMIT");
      return result;
    } catch (error) {
      await tx.query("ROLLBACK").catch((rollbackError: Error) => { broken = rollbackError; });
      const code = (error as { code?: string }).code ?? "";
      if (attempt >= MAX_ATTEMPTS || !RETRYABLE.has(code)) throw error;
    } finally {
      tx.release(broken);
    }
  }
}
