// Local development PostgreSQL 17.10 server (no Docker needed).
// Usage: node scripts/local-postgres.mjs
// Data lives in .local/pgdata (ignored by git). Stop with Ctrl+C.
// This is for local development and tests only. It is not used in production.
import EmbeddedPostgres from "embedded-postgres";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const port = Number(process.env.LOCAL_PG_PORT ?? 55432);
const user = process.env.LOCAL_PG_USER ?? "duepilot";
const password = process.env.LOCAL_PG_PASSWORD ?? "duepilot_local_only";
const database = process.env.LOCAL_PG_DATABASE ?? "duepilot";
const databaseDir = resolve(process.env.LOCAL_PG_DIR ?? ".local/pgdata");
mkdirSync(databaseDir, { recursive: true });

const pg = new EmbeddedPostgres({
  databaseDir,
  port,
  user,
  password,
  persistent: true,
  onLog: () => {},
  onError: (error) => console.error(error instanceof Error ? error.message : String(error)),
});

try {
  await pg.initialise();
} catch {
  // Already initialised from an earlier run.
}
await pg.start();
try {
  await pg.createDatabase(database);
} catch {
  // Database already exists.
}
console.log(`PostgreSQL 17.10 is ready on port ${port}.`);
console.log(`DATABASE_URL=postgresql://${user}:${password}@127.0.0.1:${port}/${database}`);

const shutdown = async () => {
  try {
    await pg.stop();
  } finally {
    process.exit(0);
  }
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// Keep the process alive while the embedded server runs.
setInterval(() => {}, 60_000);
