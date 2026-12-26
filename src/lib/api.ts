import { and, eq } from "drizzle-orm";
import { getAuth } from "@/lib/auth";
import type { Database } from "@/db";
import { reminderTemplates, workspaces } from "@/db/schema";
import { DEFAULT_TEMPLATES } from "@/lib/templates";
import { todayUtc } from "@/lib/money";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "error",
  ) {
    super(message);
  }
}

export type SessionUser = { id: string; email: string; name: string };

export async function getSessionUser(request: Request): Promise<SessionUser> {
  const result = await getAuth().api.getSession({ headers: request.headers });
  if (!result?.user) throw new ApiError(401, "You must sign in first.", "unauthorized");
  return { id: result.user.id, email: result.user.email, name: result.user.name };
}

/** Returns the single workspace for this owner, creating it and seed templates on first use. */
export async function ensureWorkspace(db: Database, user: SessionUser) {
  await db
    .insert(workspaces)
    .values({ ownerId: user.id, name: "My workspace" })
    .onConflictDoNothing({ target: workspaces.ownerId });
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.ownerId, user.id)).limit(1);
  if (!workspace) throw new ApiError(500, "Could not load the workspace.");
  const existingTemplates = await db
    .select({ id: reminderTemplates.id })
    .from(reminderTemplates)
    .where(eq(reminderTemplates.workspaceId, workspace.id))
    .limit(1);
  if (existingTemplates.length === 0) {
    await db
      .insert(reminderTemplates)
      .values(DEFAULT_TEMPLATES.map((t) => ({ ...t, workspaceId: workspace.id })))
      .onConflictDoNothing();
  }
  return workspace;
}

export async function requireWorkspace(db: Database, request: Request) {
  const user = await getSessionUser(request);
  const workspace = await ensureWorkspace(db, user);
  return { user, workspace };
}

const MAX_JSON_BYTES = 64 * 1024;

export async function readJson(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) {
    throw new ApiError(413, "The request body is too large.", "payload_too_large");
  }
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > MAX_JSON_BYTES) {
      throw new ApiError(413, "The request body is too large.", "payload_too_large");
    }
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "The request body must be valid JSON.");
  }
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function handleError(error: unknown): Response {
  if (error instanceof ApiError) {
    return Response.json({ error: error.message, code: error.code }, { status: error.status, headers: { "Cache-Control": "no-store" } });
  }
  const pgError = error as { code?: string; constraint?: string };
  if (pgError?.code === "23505") {
    return Response.json({ error: "That record already exists.", code: "conflict" }, { status: 409 });
  }
  if (pgError?.code === "23503") {
    return Response.json({ error: "This record is still in use and cannot be removed.", code: "in_use" }, { status: 409 });
  }
  if (pgError?.code === "23514" || pgError?.code === "22P02") {
    return Response.json({ error: "Some values are not valid.", code: "invalid_input" }, { status: 400 });
  }
  // Log only the error type, code, and message. Do not log request bodies, cookies or connection strings.
  const name = error instanceof Error ? error.name : "UnknownError";
  const message = error instanceof Error ? error.message.slice(0, 300) : "";
  console.error(`Unhandled API error: ${name}${pgError?.code ? ` [${pgError.code}]` : ""} ${message}`);
  return Response.json({ error: "Something went wrong on the server.", code: "server_error" }, { status: 500 });
}

export function today(): string {
  return todayUtc();
}

export { and, eq };
