import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

type DbGlobal = typeof globalThis & {
  __duepilotPool?: Pool;
  __duepilotDb?: Database;
  __duepilotTestDb?: Database;
};

const g = globalThis as DbGlobal;

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. Add it to the environment before using the database.");
  }
  return url;
}

/** Test-only injection so route handlers can run against an in-process database. */
export function configureDbForTests(db: Database | undefined): void {
  g.__duepilotTestDb = db;
}

/** Lazily creates one pool per process. No connection is opened at import time. */
export function getDb(): Database {
  if (g.__duepilotTestDb) return g.__duepilotTestDb;
  if (!g.__duepilotDb) {
    const pool = new Pool({
      connectionString: requireDatabaseUrl(),
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
      ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    });
    pool.on("error", (error) => {
      // Idle client errors must not crash the process. Never log the connection string.
      console.error(`Database pool error: ${error.name} ${error.message.slice(0, 200)}`);
    });
    g.__duepilotPool = pool;
    g.__duepilotDb = drizzle(pool, { schema });
  }
  return g.__duepilotDb;
}

export async function closeDb(): Promise<void> {
  if (g.__duepilotPool) {
    await g.__duepilotPool.end();
    g.__duepilotPool = undefined;
    g.__duepilotDb = undefined;
  }
}

export { schema };
