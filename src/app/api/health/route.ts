import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { json } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getDb().execute(sql`select 1`);
    return json({ status: "ok", database: "up" });
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    const message = error instanceof Error ? error.message.slice(0, 200) : "";
    console.error(`Health check failed: ${name} ${message}`);
    return json({ status: "error", database: "down" }, 503);
  }
}

