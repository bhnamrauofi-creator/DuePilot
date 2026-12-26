import Link from "next/link";
import { Brand } from "@/components/Brand";

export default function HomePage() {
  return (
    <div className="public-shell">
      <nav className="public-nav">
        <Brand />
        <div className="nav-actions">
          <Link className="btn btn-secondary btn-small" href="/login">
            Sign in
          </Link>
          <Link className="btn btn-small" href="/signup">
            Start free
          </Link>
        </div>
      </nav>
      <main>
        <section className="landing-hero">
          <div>
            <span className="eyebrow">Receivables follow-up workspace</span>
            <h1>Know who owes you money. And who to follow up with next.</h1>
            <p className="lead">
              DuePilot helps freelancers and small service businesses track unpaid invoices, record full and partial
              payments, and prepare reminder emails — without a full accounting system.
            </p>
            <div className="inline">
              <Link className="btn" href="/signup">
                Create your workspace
              </Link>
              <Link className="btn btn-secondary" href="/login">
                Sign in
              </Link>
            </div>
            <p className="small muted" style={{ marginTop: "1rem" }}>
              English only. Manual invoices and payments. No bank connection, no automatic email sending, no AI.
            </p>
          </div>
          <div className="hero-panel" aria-label="Example DuePilot summary">
            <div className="hero-row">
              <div>
                <strong>INV-1042 · Acme Studio</strong>
                <div className="small muted">Due 12 Dec · 6 days overdue</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <strong>USD 1,250.00</strong>
                <div>
                  <span className="badge badge-overdue">Overdue</span>
                </div>
              </div>
            </div>
            <div className="hero-row">
              <div>
                <strong>INV-1041 · Northwind Co.</strong>
                <div className="small muted">Partial payment received</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <strong>EUR 400.00</strong>
                <div>
                  <span className="badge badge-open">Outstanding</span>
                </div>
              </div>
            </div>
            <div className="hero-row">
              <div>
                <strong>INV-1039 · Bright Lane</strong>
                <div className="small muted">Paid in full</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <strong>USD 890.00</strong>
                <div>
                  <span className="badge badge-paid">Paid</span>
                </div>
              </div>
            </div>
          </div>
        </section>
        <section className="features" aria-label="Key features">
          <article className="feature">
            <h3>One clear view of unpaid work</h3>
            <p className="muted">
              Create invoices manually, set due dates and currencies, and see the real outstanding balance from recorded
              payments.
            </p>
          </article>
          <article className="feature">
            <h3>Payments with a safe history</h3>
            <p className="muted">
              Record full or partial payments. Mistakes stay in an append-only ledger as reversals or corrections. Nothing
              is silently edited.
            </p>
          </article>
          <article className="feature">
            <h3>Follow-ups you control</h3>
            <p className="muted">
              Keep a daily task list, use ready reminder templates, copy the message, or open it in your own email app.
              You send every email.
            </p>
          </article>
        </section>
      </main>
    </div>
  );
}
