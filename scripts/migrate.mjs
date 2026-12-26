// Applies versioned SQL migrations from ./drizzle before the app starts.
// Uses DATABASE_URL. Safe to run again: already applied migrations are skipped.
// Never writes to the append-only invoice_payments table.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const { Pool } = pg;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set. Set it in the environment before deployment or migration.");
    process.exit(1);
  }
  const pool = new Pool({
    connectionString: url,
    max: 1,
    ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
  });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: process.env.MIGRATIONS_FOLDER ?? "./drizzle" });
    console.log("Database migrations are up to date.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Migration failed:", error);
  process.exit(1);
});
