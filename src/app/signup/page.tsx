import Link from "next/link";
import { Brand } from "@/components/Brand";
import { AuthForm } from "@/components/AuthForm";

export default function SignupPage() {
  return (
    <div className="public-shell">
      <nav className="public-nav">
        <Brand />
        <div className="nav-actions">
          <Link className="btn btn-secondary btn-small" href="/login">
            Sign in
          </Link>
        </div>
      </nav>
      <main className="auth-wrap">
        <div className="auth-card">
          <h1>Create your workspace</h1>
          <p className="muted">One workspace for your invoices, payments, and follow-ups.</p>
          <AuthForm mode="sign-up" />
        </div>
      </main>
    </div>
  );
}
