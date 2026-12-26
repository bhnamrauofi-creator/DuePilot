import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getDb, type Database } from "@/db";
import * as schema from "@/db/schema";

function buildAuth(db: Database) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("BETTER_AUTH_SECRET is required in production.");
  }
  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      // Email verification delivery is a separate launch requirement.
      // No email provider is connected yet, so accounts can sign in without it.
      requireEmailVerification: false,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    user: { modelName: "user" },
    secret: secret ?? "development-only-secret-change-me-please-32",
    baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
    advanced: {
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      },
    },
  });
}

type Auth = ReturnType<typeof buildAuth>;
let authInstance: Auth | null = null;

/** Test-only injection so integration tests can use an in-process database. */
export function configureAuthForTests(db: Database): void {
  authInstance = buildAuth(db);
}

export function getAuth(): Auth {
  if (!authInstance) authInstance = buildAuth(getDb());
  return authInstance;
}

export function resetAuthForTests(): void {
  authInstance = null;
}
