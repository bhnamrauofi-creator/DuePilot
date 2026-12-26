import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { json } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getDb().execute(sql`select 1`);
    return json({ status: "ok", database: "up" });
  } catch (error) {
    console.error("Health check failed:", error);
    return json({ status: "error", database: "down" }, 503);
  }
}

