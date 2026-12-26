import { getDb } from "@/db";
import { handleError, json, requireWorkspace } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { user, workspace } = await requireWorkspace(getDb(), request);
    return json({ user, workspace });
  } catch (error) {
    return handleError(error);
  }
}
