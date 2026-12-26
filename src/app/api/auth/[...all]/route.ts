import { getAuth } from "@/lib/auth";

// Better Auth route handler. Email/password only; no email delivery is configured.
export async function GET(request: Request) {
  return getAuth().handler(request);
}

export async function POST(request: Request) {
  return getAuth().handler(request);
}
