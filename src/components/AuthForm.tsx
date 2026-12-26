"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const isSignUp = mode === "sign-up";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Keep the native form from submitting before React hydration.
  // An earlier build sent the password in the URL query string if the user clicked very fast.
  // Server snapshot is false; after hydration the client snapshot is true.
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError("Use at least 8 characters for your password.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/auth/${isSignUp ? "sign-up" : "sign-in"}/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSignUp ? { name, email, password } : { email, password }),
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!response.ok) {
        setError(data.message ?? data.error ?? "Could not sign in. Check your details and try again.");
        return;
      }
      router.push("/app");
      router.refresh();
    } catch {
      setError("The server did not answer. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} method="post" noValidate>
      {error ? <div className="error-box" role="alert">{error}</div> : null}
      {isSignUp ? (
        <div className="field">
          <label htmlFor="name">Your name</label>
          <input id="name" name="name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="email">Email address</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete={isSignUp ? "new-password" : "current-password"}
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <button className="btn" type="submit" disabled={busy || !hydrated} style={{ width: "100%" }}>
        {busy ? "Please wait…" : !hydrated ? "Loading…" : isSignUp ? "Create account" : "Sign in"}
      </button>
      <noscript>
        <p className="small muted" style={{ marginTop: "0.75rem" }}>
          JavaScript is required to sign in to DuePilot.
        </p>
      </noscript>
      <p className="small muted" style={{ marginTop: "0.9rem", textAlign: "center" }}>
        {isSignUp ? (
          <>
            Already have an account? <Link href="/login">Sign in</Link>
          </>
        ) : (
          <>
            New to DuePilot? <Link href="/signup">Create an account</Link>
          </>
        )}
      </p>
    </form>
  );
}
