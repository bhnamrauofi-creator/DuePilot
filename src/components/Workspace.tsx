"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Brand } from "@/components/Brand";
import { formatMinor } from "@/lib/money";

type User = { id: string; email: string; name: string };
type WorkspaceInfo = { id: string; name: string; ownerId: string };
type Customer = {
  id: string;
  name: string;
  email: string | null;
  company: string | null;
  phone: string | null;
  notes: string | null;
};
type Invoice = {
  id: string;
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  invoiceNumber: string;
  currency: string;
  totalMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  issueDate: string;
  dueDate: string;
  notes: string | null;
  status: "paid" | "overdue" | "open";
  daysOverdue: number;
};
type Payment = {
  id: string;
  kind: "receipt" | "reversal" | "reversal_correction";
  amountMinor: number;
  reversesPaymentId: string | null;
  note: string | null;
  createdAt: string;
};
type Task = {
  id: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  title: string;
  dueDate: string;
  status: "open" | "done";
};
type Activity = {
  id: string;
  invoiceId: string | null;
  customerId: string | null;
  type: string;
  message: string;
  createdAt: string;
};
type Template = {
  id: string;
  key: string;
  name: string;
  subject: string;
  body: string;
  mailto: string | null;
};
type DashboardData = {
  today: string;
  outstandingByCurrency: { currency: string; outstandingMinor: number; overdueOutstandingMinor: number }[];
  overdueByCurrency: { currency: string; overdueOutstandingMinor: number; overdueCount: number }[];
  customerCount: number;
  invoiceCount: number;
  openFollowUps: number;
  followUpsDueToday: number;
  recentActivities: Activity[];
};

type Tab = "dashboard" | "customers" | "invoices" | "tasks" | "activity" | "export";

class ApiFailure extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: { ...(options?.body ? { "Content-Type": "application/json" } : {}), ...(options?.headers ?? {}) },
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new ApiFailure(data.error ?? "The request failed.", response.status);
  }
  return data;
}

function parseMajorToMinor(value: string): number | null {
  const cleaned = value.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor <= 0) return null;
  return minor;
}

function majorFromMinor(minor: number): string {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function shortDate(value: string | Date): string {
  const text = typeof value === "string" ? value : value.toISOString();
  return text.slice(0, 10);
}

function statusBadge(invoice: Invoice) {
  if (invoice.status === "paid") return <span className="badge badge-paid">Paid</span>;
  if (invoice.status === "overdue") return <span className="badge badge-overdue">Overdue {invoice.daysOverdue}d</span>;
  return <span className="badge badge-open">Outstanding</span>;
}

function newKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function Workspace() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    const [me, dash, cust, inv, tsk, act] = await Promise.all([
      api<{ user: User; workspace: WorkspaceInfo }>("/api/me"),
      api<DashboardData>("/api/dashboard"),
      api<{ customers: Customer[] }>("/api/customers"),
      api<{ invoices: Invoice[] }>("/api/invoices"),
      api<{ tasks: Task[] }>("/api/tasks"),
      api<{ activities: Activity[] }>("/api/activities"),
    ]);
    setUser(me.user);
    setWorkspace(me.workspace);
    setDashboard(dash);
    setCustomers(cust.customers);
    setInvoices(inv.invoices);
    setTasks(tsk.tasks);
    setActivities(act.activities);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await refreshAll();
      } catch (err) {
        if (!cancelled) {
          if (err instanceof ApiFailure && err.status === 401) {
            router.replace("/login");
            return;
          }
          setError(err instanceof Error ? err.message : "Could not load the workspace.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshAll, router]);

  async function signOut() {
    await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    router.replace("/login");
    router.refresh();
  }

  if (loading) {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div className="topbar-inner">
            <Brand />
          </div>
        </header>
        <div className="spinner">Loading your workspace…</div>
      </div>
    );
  }

  if (!user || !workspace) {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div className="topbar-inner">
            <Brand />
          </div>
        </header>
        <main className="layout" style={{ gridTemplateColumns: "1fr" }}>
          <div className="card">
            <h1>Could not open the workspace</h1>
            <p className="muted">{error ?? "Please sign in again."}</p>
            <button className="btn" onClick={() => window.location.reload()}>
              Try again
            </button>
          </div>
        </main>
      </div>
    );
  }

  const navItems: { id: Tab; label: string; count?: number }[] = [
    { id: "dashboard", label: "Dashboard" },
    { id: "customers", label: "Customers", count: customers.length },
    { id: "invoices", label: "Invoices", count: invoices.length },
    { id: "tasks", label: "Follow-ups", count: tasks.filter((t) => t.status === "open").length },
    { id: "activity", label: "Activity" },
    { id: "export", label: "Export" },
  ];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Brand />
          <div className="topbar-meta">
            <span>{workspace.name}</span>
            <span aria-hidden="true">·</span>
            <span>{user.email}</span>
            <button className="btn btn-secondary btn-small" onClick={signOut}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      <div className="layout">
        <nav className="sidenav" aria-label="Workspace sections">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={tab === item.id ? "active" : ""}
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? "page" : undefined}
            >
              <span>{item.label}</span>
              {typeof item.count === "number" ? <span className="nav-count">{item.count}</span> : null}
            </button>
          ))}
        </nav>
        <main className="main">
          {error ? (
            <div className="error-box" role="alert">
              {error}
            </div>
          ) : null}
          {tab === "dashboard" && dashboard ? (
            <DashboardView
              dashboard={dashboard}
              invoices={invoices}
              onOpenInvoice={(id) => setSelectedInvoiceId(id)}
              onGo={(next) => setTab(next)}
            />
          ) : null}
          {tab === "customers" ? (
            <CustomersView
              customers={customers}
              onChanged={async () => {
                await refreshAll();
              }}
            />
          ) : null}
          {tab === "invoices" ? (
            <InvoicesView
              invoices={invoices}
              customers={customers}
              onChanged={async () => {
                await refreshAll();
              }}
              onOpen={setSelectedInvoiceId}
            />
          ) : null}
          {tab === "tasks" ? (
            <TasksView
              tasks={tasks}
              invoices={invoices}
              onChanged={async () => {
                await refreshAll();
              }}
              onOpenInvoice={setSelectedInvoiceId}
            />
          ) : null}
          {tab === "activity" ? (
            <ActivityView
              activities={activities}
              invoices={invoices}
              onChanged={async () => {
                await refreshAll();
              }}
            />
          ) : null}
          {tab === "export" ? <ExportView /> : null}
        </main>
      </div>
      {selectedInvoiceId ? (
        <InvoiceDetail
          invoiceId={selectedInvoiceId}
          customers={customers}
          onClose={() => setSelectedInvoiceId(null)}
          onChanged={async () => {
            await refreshAll();
          }}
        />
      ) : null}
    </div>
  );
}

function DashboardView({
  dashboard,
  invoices,
  onOpenInvoice,
  onGo,
}: {
  dashboard: DashboardData;
  invoices: Invoice[];
  onOpenInvoice: (id: string) => void;
  onGo: (tab: Tab) => void;
}) {
  const overdue = invoices.filter((inv) => inv.status === "overdue").sort((a, b) => b.daysOverdue - a.daysOverdue);
  const open = invoices.filter((inv) => inv.status !== "paid").sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return (
    <>
      <div className="card-head">
        <div>
          <h1>Dashboard</h1>
          <p className="muted" style={{ margin: 0 }}>
            Today is {dashboard.today}. Amounts are never added across different currencies.
          </p>
        </div>
      </div>
      <div className="grid-4">
        <div className="metric">
          <div className="metric-label">Outstanding by currency</div>
          {dashboard.outstandingByCurrency.length === 0 ? (
            <div className="muted">No open balances</div>
          ) : (
            dashboard.outstandingByCurrency.map((row) => (
              <div className="metric-line" key={row.currency}>
                <span>{row.currency}</span>
                <strong>{formatMinor(row.outstandingMinor, row.currency)}</strong>
              </div>
            ))
          )}
        </div>
        <div className="metric">
          <div className="metric-label">Overdue by currency</div>
          {dashboard.overdueByCurrency.length === 0 ? (
            <div className="muted">Nothing overdue</div>
          ) : (
            dashboard.overdueByCurrency.map((row) => (
              <div className="metric-line" key={row.currency}>
                <span>
                  {row.currency} · {row.overdueCount} invoice{row.overdueCount === 1 ? "" : "s"}
                </span>
                <strong>{formatMinor(row.overdueOutstandingMinor, row.currency)}</strong>
              </div>
            ))
          )}
        </div>
        <div className="metric">
          <div className="metric-label">Open follow-ups</div>
          <div className="metric-value">{dashboard.openFollowUps}</div>
          <div className="metric-note">{dashboard.followUpsDueToday} due today or earlier</div>
        </div>
        <div className="metric">
          <div className="metric-label">Workspace</div>
          <div className="metric-value">
            {dashboard.invoiceCount} invoice{dashboard.invoiceCount === 1 ? "" : "s"}
          </div>
          <div className="metric-note">
            {dashboard.customerCount} customer{dashboard.customerCount === 1 ? "" : "s"}
          </div>
        </div>
      </div>

      <div className="split">
        <section className="card">
          <div className="card-head">
            <h3>Needs attention</h3>
            <button className="btn btn-secondary btn-small" onClick={() => onGo("invoices")}>
              All invoices
            </button>
          </div>
          {overdue.length === 0 ? (
            <div className="empty">No overdue invoices. Good work.</div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th className="num">Outstanding</th>
                    <th className="num">Late</th>
                  </tr>
                </thead>
                <tbody>
                  {overdue.slice(0, 6).map((inv) => (
                    <tr key={inv.id} className="clickable" onClick={() => onOpenInvoice(inv.id)}>
                      <td>
                        <strong>{inv.invoiceNumber}</strong>
                      </td>
                      <td>{inv.customerName}</td>
                      <td className="num">{formatMinor(inv.outstandingMinor, inv.currency)}</td>
                      <td className="num">{inv.daysOverdue}d</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="card">
          <div className="card-head">
            <h3>Open invoices</h3>
            <button className="btn btn-secondary btn-small" onClick={() => onGo("tasks")}>
              Follow-ups
            </button>
          </div>
          {open.length === 0 ? (
            <div className="empty">No open invoices yet. Create a customer and an invoice to start.</div>
          ) : (
            <div className="stack">
              {open.slice(0, 5).map((inv) => (
                <button
                  key={inv.id}
                  className="btn btn-secondary"
                  style={{ justifyContent: "space-between", textAlign: "left" }}
                  onClick={() => onOpenInvoice(inv.id)}
                >
                  <span>
                    <strong>{inv.invoiceNumber}</strong> · {inv.customerName}
                    <br />
                    <span className="small muted">Due {inv.dueDate}</span>
                  </span>
                  <span>{formatMinor(inv.outstandingMinor, inv.currency)}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h3>Recent activity</h3>
          <button className="btn btn-secondary btn-small" onClick={() => onGo("activity")}>
            Full history
          </button>
        </div>
        {dashboard.recentActivities.length === 0 ? (
          <div className="empty">Activity will appear here as you work.</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
            {dashboard.recentActivities.map((item) => (
              <li key={item.id} style={{ marginBottom: "0.35rem" }}>
                {item.message} <span className="small muted">· {shortDate(item.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function CustomersView({ customers, onChanged }: { customers: Customer[]; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<Customer | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function remove(customer: Customer) {
    if (!window.confirm(`Remove customer "${customer.name}"? This only works when the customer has no invoices.`)) return;
    setError(null);
    setNotice(null);
    try {
      await api(`/api/customers/${customer.id}`, { method: "DELETE" });
      setNotice("Customer removed.");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the customer.");
    }
  }

  return (
    <>
      <div className="card-head">
        <div>
          <h1>Customers</h1>
          <p className="muted" style={{ margin: 0 }}>
            Contact details for the people and businesses that owe you money.
          </p>
        </div>
        <button
          className="btn"
          onClick={() => {
            setEditing(null);
            setShowForm(true);
            setError(null);
            setNotice(null);
          }}
        >
          Add customer
        </button>
      </div>
      {error ? <div className="error-box">{error}</div> : null}
      {notice ? <div className="notice-box">{notice}</div> : null}
      {showForm ? (
        <section className="card">
          <h3>{editing ? `Edit ${editing.name}` : "New customer"}</h3>
          <CustomerForm
            key={editing?.id ?? "new"}
            customer={editing}
            onCancel={() => {
              setShowForm(false);
              setEditing(null);
            }}
            onSaved={async () => {
              setShowForm(false);
              setEditing(null);
              setNotice("Customer saved.");
              await onChanged();
            }}
          />
        </section>
      ) : null}
      <section className="card">
        {customers.length === 0 ? (
          <div className="empty">No customers yet. Add your first customer to create an invoice.</div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Company</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {customers.map((customer) => (
                  <tr key={customer.id}>
                    <td>
                      <strong>{customer.name}</strong>
                      {customer.notes ? <div className="small muted">{customer.notes}</div> : null}
                    </td>
                    <td>{customer.company ?? "—"}</td>
                    <td>{customer.email ?? "—"}</td>
                    <td>{customer.phone ?? "—"}</td>
                    <td>
                      <div className="row-actions">
                        <button
                          className="btn btn-secondary btn-small"
                          onClick={() => {
                            setEditing(customer);
                            setShowForm(true);
                            setError(null);
                            setNotice(null);
                          }}
                        >
                          Edit
                        </button>
                        <button className="btn btn-danger btn-small" onClick={() => remove(customer)}>
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function CustomerForm({
  customer,
  onCancel,
  onSaved,
}: {
  customer: Customer | null;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(customer?.name ?? "");
  const [email, setEmail] = useState(customer?.email ?? "");
  const [company, setCompany] = useState(customer?.company ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [notes, setNotes] = useState(customer?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload = { name, email, company, phone, notes };
      await api(customer ? `/api/customers/${customer.id}` : "/api/customers", {
        method: customer ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the customer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      {error ? <div className="error-box">{error}</div> : null}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="cust-name">Name</label>
          <input id="cust-name" required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cust-company">Company (optional)</label>
          <input id="cust-company" value={company} onChange={(e) => setCompany(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cust-email">Email (optional, used for mailto drafts)</label>
          <input id="cust-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cust-phone">Phone (optional)</label>
          <input id="cust-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div className="field full">
          <label htmlFor="cust-notes">Notes (optional)</label>
          <textarea id="cust-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
      <div className="inline">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save customer"}
        </button>
        <button className="btn btn-secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function InvoicesView({
  invoices,
  customers,
  onChanged,
  onOpen,
}: {
  invoices: Invoice[];
  customers: Customer[];
  onChanged: () => Promise<void>;
  onOpen: (id: string) => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [filter, setFilter] = useState<"all" | "open" | "overdue" | "paid">("all");

  const filtered = useMemo(() => {
    if (filter === "all") return invoices;
    if (filter === "open") return invoices.filter((i) => i.status !== "paid");
    return invoices.filter((i) => i.status === filter);
  }, [invoices, filter]);

  return (
    <>
      <div className="card-head">
        <div>
          <h1>Invoices</h1>
          <p className="muted" style={{ margin: 0 }}>
            Manual invoices with due dates and currencies. Outstanding amounts come from the payment ledger.
          </p>
        </div>
        <button className="btn" onClick={() => setShowForm((v) => !v)} disabled={customers.length === 0}>
          New invoice
        </button>
      </div>
      {customers.length === 0 ? (
        <div className="notice-box">Add a customer first. Invoices need a customer.</div>
      ) : null}
      {showForm ? (
        <section className="card">
          <h3>New invoice</h3>
          <InvoiceForm
            customers={customers}
            onCancel={() => setShowForm(false)}
            onSaved={async () => {
              setShowForm(false);
              await onChanged();
            }}
          />
        </section>
      ) : null}
      <section className="card">
        <div className="tabs" role="tablist" aria-label="Filter invoices">
          {(["all", "open", "overdue", "paid"] as const).map((value) => (
            <button key={value} className={`tab ${filter === value ? "active" : ""}`} onClick={() => setFilter(value)}>
              {value === "all" ? "All" : value === "open" ? "Open" : value === "overdue" ? "Overdue" : "Paid"}
            </button>
          ))}
        </div>
        {filtered.length === 0 ? (
          <div className="empty">No invoices in this view.</div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th>Due date</th>
                  <th className="num">Total</th>
                  <th className="num">Paid</th>
                  <th className="num">Outstanding</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((inv) => (
                  <tr key={inv.id} className="clickable" onClick={() => onOpen(inv.id)}>
                    <td>
                      <strong>{inv.invoiceNumber}</strong>
                    </td>
                    <td>{inv.customerName}</td>
                    <td>{inv.dueDate}</td>
                    <td className="num">{formatMinor(inv.totalMinor, inv.currency)}</td>
                    <td className="num">{formatMinor(inv.paidMinor, inv.currency)}</td>
                    <td className="num">
                      <strong>{formatMinor(inv.outstandingMinor, inv.currency)}</strong>
                    </td>
                    <td>{statusBadge(inv)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function InvoiceForm({
  customers,
  initial,
  onCancel,
  onSaved,
}: {
  customers: Customer[];
  initial?: Invoice;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [customerId, setCustomerId] = useState(initial?.customerId ?? customers[0]?.id ?? "");
  const [invoiceNumber, setInvoiceNumber] = useState(initial?.invoiceNumber ?? "");
  const [currency, setCurrency] = useState(initial?.currency ?? "USD");
  const [amount, setAmount] = useState(initial ? majorFromMinor(initial.totalMinor) : "");
  const [issueDate, setIssueDate] = useState(initial?.issueDate ?? todayIso());
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? todayIso());
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const totalMinor = parseMajorToMinor(amount);
    if (totalMinor === null) {
      setError("Enter a positive amount with up to 2 decimal places, for example 1250.00.");
      return;
    }
    if (dueDate < issueDate) {
      setError("The due date cannot be before the issue date.");
      return;
    }
    setBusy(true);
    try {
      await api(initial ? `/api/invoices/${initial.id}` : "/api/invoices", {
        method: initial ? "PATCH" : "POST",
        body: JSON.stringify({
          customerId,
          invoiceNumber,
          currency: currency.toUpperCase(),
          totalMinor,
          issueDate,
          dueDate,
          notes,
        }),
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the invoice.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      {error ? <div className="error-box">{error}</div> : null}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="inv-customer">Customer</label>
          <select id="inv-customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="inv-number">Invoice number</label>
          <input id="inv-number" required value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="inv-currency">Currency (3-letter code)</label>
          <input
            id="inv-currency"
            required
            maxLength={3}
            value={currency}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            disabled={Boolean(initial && initial.paidMinor !== 0)}
          />
          {initial && initial.paidMinor !== 0 ? (
            <span className="small muted">Currency is locked after payments are recorded.</span>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor="inv-amount">Total amount</label>
          <input
            id="inv-amount"
            required
            inputMode="decimal"
            placeholder="1250.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="inv-issue">Issue date</label>
          <input id="inv-issue" type="date" required value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="inv-due">Due date</label>
          <input id="inv-due" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        <div className="field full">
          <label htmlFor="inv-notes">Notes (optional)</label>
          <textarea id="inv-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
      {initial && initial.paidMinor > 0 ? (
        <p className="small muted">
          The total cannot be lower than the amount already recorded as paid ({formatMinor(initial.paidMinor, initial.currency)}).
        </p>
      ) : null}
      <div className="inline">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? "Saving…" : initial ? "Save changes" : "Create invoice"}
        </button>
        <button className="btn btn-secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function InvoiceDetail({
  invoiceId,
  customers,
  onClose,
  onChanged,
}: {
  invoiceId: string;
  customers: Customer[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [history, setHistory] = useState<Activity[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const ledger = await api<{ invoice: Invoice; payments: Payment[] }>(`/api/invoices/${invoiceId}/payments`);
      setInvoice(ledger.invoice);
      setPayments(ledger.payments);
      const [tpl, act] = await Promise.all([
        api<{ templates: Template[] }>(`/api/templates?invoiceId=${invoiceId}`),
        api<{ activities: Activity[] }>(`/api/activities?invoiceId=${invoiceId}`),
      ]);
      setTemplates(tpl.templates);
      setHistory(act.activities);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the invoice.");
    } finally {
      setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (cancelled) return;
      await load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function refresh() {
    await load();
    await onChanged();
  }

  async function removeInvoice() {
    if (!invoice) return;
    if (!window.confirm(`Delete invoice ${invoice.invoiceNumber}? This only works when it has no payment history.`)) return;
    setError(null);
    try {
      await api(`/api/invoices/${invoice.id}`, { method: "DELETE" });
      await onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the invoice.");
    }
  }

  return (
    <div className="detail-overlay" role="dialog" aria-modal="true" aria-label="Invoice details">
      <div className="detail-panel">
        <div className="card-head">
          <div>
            <button className="btn btn-ghost btn-small" onClick={onClose}>
              ← Back to workspace
            </button>
            <h2>{invoice ? `Invoice ${invoice.invoiceNumber}` : "Invoice"}</h2>
            {invoice ? (
              <p className="muted" style={{ margin: "0.15rem 0 0" }}>
                {invoice.customerName} · due {invoice.dueDate}
              </p>
            ) : null}
          </div>
          <div className="inline">
            <button className="btn btn-secondary btn-small" onClick={() => setEditing((v) => !v)} disabled={!invoice}>
              {editing ? "Close edit" : "Edit invoice"}
            </button>
          </div>
        </div>
        {loading ? <div className="loading-bar" /> : null}
        {error ? (
          <div className="error-box" role="alert">
            {error}
          </div>
        ) : null}
        {notice ? <div className="notice-box">{notice}</div> : null}

        {invoice ? (
          <div className="stack">
            {editing ? (
              <section className="card">
                <h3>Edit invoice</h3>
                <InvoiceForm
                  customers={customers}
                  initial={invoice}
                  onCancel={() => setEditing(false)}
                  onSaved={async () => {
                    setEditing(false);
                    setNotice("Invoice saved.");
                    await refresh();
                  }}
                />
              </section>
            ) : null}

            <section className="card">
              <div className="grid-4">
                <div>
                  <div className="metric-label">Total</div>
                  <strong>{formatMinor(invoice.totalMinor, invoice.currency)}</strong>
                </div>
                <div>
                  <div className="metric-label">Paid</div>
                  <strong>{formatMinor(invoice.paidMinor, invoice.currency)}</strong>
                </div>
                <div>
                  <div className="metric-label">Outstanding</div>
                  <strong>{formatMinor(invoice.outstandingMinor, invoice.currency)}</strong>
                </div>
                <div>
                  <div className="metric-label">Status</div>
                  {statusBadge(invoice)}
                </div>
              </div>
              {invoice.notes ? <p className="small muted" style={{ marginTop: "0.75rem", marginBottom: 0 }}>{invoice.notes}</p> : null}
            </section>

            <section className="card">
              <div className="card-head">
                <h3>Payment ledger</h3>
                <span className="small muted">Append-only. No edits or deletes.</span>
              </div>
              {payments.length === 0 ? (
                <div className="empty">No payments recorded yet.</div>
              ) : (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>Date</th>
                        <th className="num">Amount</th>
                        <th>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.map((p) => {
                        const target = p.reversesPaymentId ? payments.find((x) => x.id === p.reversesPaymentId) : null;
                        return (
                          <tr key={p.id}>
                            <td>
                              <span className={`ledger-kind-${p.kind}`}>
                                {p.kind === "receipt" ? "Payment" : p.kind === "reversal" ? "Reversal" : "Reversal correction"}
                              </span>
                              {target ? (
                                <div className="small muted">
                                  links to {target.kind} {formatMinor(target.amountMinor, invoice.currency)}
                                </div>
                              ) : null}
                            </td>
                            <td>{shortDate(p.createdAt)}</td>
                            <td className="num">{formatMinor(p.amountMinor, invoice.currency)}</td>
                            <td>{p.note ?? "—"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {invoice.outstandingMinor > 0 ? (
                <PaymentForm
                  invoice={invoice}
                  payments={payments}
                  onRecorded={async (msg) => {
                    setNotice(msg);
                    await refresh();
                  }}
                />
              ) : (
                <p className="small muted" style={{ marginTop: "0.75rem", marginBottom: 0 }}>
                  This invoice is fully paid. Use a reversal if a payment was recorded by mistake.
                </p>
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <h3>Reminder templates</h3>
                <span className="small muted">DuePilot never sends email for you.</span>
              </div>
              <TemplatesPanel invoice={invoice} templates={templates} />
            </section>

            <section className="card">
              <h3>Follow-up history</h3>
              <ActivityNoteForm
                invoiceId={invoice.id}
                onSaved={async () => {
                  setNotice("Note added to the history.");
                  await refresh();
                }}
              />
              {history.length === 0 ? (
                <div className="empty">No follow-up history for this invoice yet.</div>
              ) : (
                <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.1rem" }}>
                  {history.map((item) => (
                    <li key={item.id} style={{ marginBottom: "0.35rem" }}>
                      {item.message} <span className="small muted">· {shortDate(item.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card">
              <div className="inline" style={{ justifyContent: "space-between" }}>
                <span className="small muted">Invoices with payment history cannot be deleted.</span>
                <button className="btn btn-danger btn-small" onClick={removeInvoice} disabled={payments.length > 0}>
                  Delete invoice
                </button>
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PaymentForm({
  invoice,
  payments,
  onRecorded,
}: {
  invoice: Invoice;
  payments: Payment[];
  onRecorded: (message: string) => Promise<void>;
}) {
  const [kind, setKind] = useState<"receipt" | "reversal" | "reversal_correction">("receipt");
  const [amount, setAmount] = useState("");
  const [targetId, setTargetId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const targets = useMemo(() => {
    if (kind === "reversal") return payments.filter((p) => p.kind === "receipt");
    if (kind === "reversal_correction") return payments.filter((p) => p.kind === "reversal");
    return [];
  }, [kind, payments]);

  const effectiveTarget = targets.some((t) => t.id === targetId) ? targetId : targets[0]?.id ?? "";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const amountMinor = parseMajorToMinor(amount);
    if (amountMinor === null) {
      setError("Enter a positive amount with up to 2 decimal places.");
      return;
    }
    if (kind !== "receipt" && !effectiveTarget) {
      setError("Choose the earlier payment to link this entry to.");
      return;
    }
    setBusy(true);
    // Reuse the same key if the user retries after an uncertain network error.
    const key = pendingKey ?? newKey();
    setPendingKey(key);
    try {
      const result = await api<{ replayed: boolean }>(`/api/invoices/${invoice.id}/payments`, {
        method: "POST",
        body: JSON.stringify({
          kind,
          amountMinor,
          idempotencyKey: key,
          reversesPaymentId: kind === "receipt" ? null : effectiveTarget,
          note,
        }),
      });
      setPendingKey(null);
      setAmount("");
      setNote("");
      await onRecorded(result.replayed ? "This payment was already recorded. No duplicate was added." : "Ledger entry recorded.");
    } catch (err) {
      if (err instanceof ApiFailure && err.status >= 400 && err.status < 500) setPendingKey(null);
      setError(err instanceof Error ? err.message : "Could not record the entry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ marginTop: "1rem", borderTop: "1px solid var(--line)", paddingTop: "1rem" }}>
      <h4>Record a ledger entry</h4>
      {error ? <div className="error-box">{error}</div> : null}
      <div className="tabs">
        {(["receipt", "reversal", "reversal_correction"] as const).map((value) => (
          <button
            type="button"
            key={value}
            className={`tab ${kind === value ? "active" : ""}`}
            onClick={() => {
              setKind(value);
              setTargetId("");
              setPendingKey(null);
              setError(null);
            }}
          >
            {value === "receipt" ? "Payment received" : value === "reversal" ? "Reverse a payment" : "Correct a reversal"}
          </button>
        ))}
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="pay-amount">
            Amount ({invoice.currency}){" "}
            {kind === "receipt" ? `up to ${formatMinor(invoice.outstandingMinor, invoice.currency)}` : ""}
          </label>
          <input
            id="pay-amount"
            required
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setPendingKey(null);
            }}
          />
        </div>
        {kind !== "receipt" ? (
          <div className="field">
            <label htmlFor="pay-target">{kind === "reversal" ? "Receipt to reverse" : "Reversal to correct"}</label>
            <select
              id="pay-target"
              value={effectiveTarget}
              onChange={(e) => {
                setTargetId(e.target.value);
                setPendingKey(null);
              }}
              required
            >
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {shortDate(t.createdAt)} · {formatMinor(t.amountMinor, invoice.currency)}
                  {t.note ? ` · ${t.note}` : ""}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="field full">
          <label htmlFor="pay-note">Note (optional)</label>
          <input
            id="pay-note"
            maxLength={500}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setPendingKey(null);
            }}
          />
        </div>
      </div>
      <p className="small muted">
        {kind === "receipt"
          ? "A receipt adds to the paid amount. Partial and full payments are allowed."
          : kind === "reversal"
            ? "A reversal subtracts from the receipt it links to. You can reverse part or all of it."
            : "A correction restores part or all of an earlier reversal."}
      </p>
      <button className="btn" type="submit" disabled={busy || (kind !== "receipt" && targets.length === 0)}>
        {busy ? "Recording…" : kind === "receipt" ? "Record payment" : kind === "reversal" ? "Record reversal" : "Record correction"}
      </button>
    </form>
  );
}

function TemplatesPanel({ invoice, templates }: { invoice: Invoice; templates: Template[] }) {
  const [selectedKey, setSelectedKey] = useState("friendly");
  const [copied, setCopied] = useState<string | null>(null);
  const selected = templates.find((t) => t.key === selectedKey) ?? templates[0];

  if (!selected) return <div className="empty">Templates are loading…</div>;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("Copied to clipboard.");
      window.setTimeout(() => setCopied(null), 2500);
    } catch {
      setCopied("Copy failed. Select the text and copy it manually.");
    }
  }

  const fullMessage = `Subject: ${selected.subject}\n\n${selected.body}`;

  return (
    <div>
      <div className="tabs">
        {templates.map((t) => (
          <button
            key={t.key}
            className={`tab ${t.key === selected.key ? "active" : ""}`}
            onClick={() => {
              setSelectedKey(t.key);
              setCopied(null);
            }}
          >
            {t.name}
          </button>
        ))}
      </div>
      <p className="small muted">
        Rendered for {invoice.customerName} · {invoice.invoiceNumber} · outstanding{" "}
        {formatMinor(invoice.outstandingMinor, invoice.currency)}
      </p>
      <div className="field">
        <label htmlFor="tpl-subject">Subject</label>
        <input id="tpl-subject" readOnly value={selected.subject} />
      </div>
      <div className="field">
        <label>Message</label>
        <div className="template-box">{selected.body}</div>
      </div>
      <div className="inline">
        <button className="btn btn-secondary btn-small" onClick={() => copy(fullMessage)}>
          Copy subject and message
        </button>
        <button className="btn btn-secondary btn-small" onClick={() => copy(selected.body)}>
          Copy message only
        </button>
        {selected.mailto ? (
          <a className="btn btn-small" href={selected.mailto}>
            Open email draft
          </a>
        ) : (
          <span className="small muted">Add a customer email address to open a mailto: draft.</span>
        )}
      </div>
      {copied ? <p className="small muted" style={{ marginTop: "0.5rem", marginBottom: 0 }}>{copied}</p> : null}
    </div>
  );
}

function ActivityNoteForm({ invoiceId, onSaved }: { invoiceId?: string; onSaved: () => Promise<void> }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/api/activities", {
        method: "POST",
        body: JSON.stringify({ message, invoiceId: invoiceId ?? null }),
      });
      setMessage("");
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the note.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ marginTop: "0.5rem" }}>
      {error ? <div className="error-box">{error}</div> : null}
      <div className="field">
        <label htmlFor={`note-${invoiceId ?? "general"}`}>Add a manual follow-up note</label>
        <textarea
          id={`note-${invoiceId ?? "general"}`}
          required
          maxLength={2000}
          placeholder="For example: Called customer. Promised payment on Friday."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>
      <button className="btn btn-secondary btn-small" type="submit" disabled={busy}>
        {busy ? "Saving…" : "Add note"}
      </button>
    </form>
  );
}

function TasksView({
  tasks,
  invoices,
  onChanged,
  onOpenInvoice,
}: {
  tasks: Task[];
  invoices: Invoice[];
  onChanged: () => Promise<void>;
  onOpenInvoice: (id: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState(todayIso());
  const [invoiceId, setInvoiceId] = useState("");
  const [filter, setFilter] = useState<"open" | "today" | "all">("open");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const visible = useMemo(() => {
    if (filter === "all") return tasks;
    if (filter === "today") return tasks.filter((t) => t.status === "open" && t.dueDate <= todayIso());
    return tasks.filter((t) => t.status === "open");
  }, [tasks, filter]);

  async function addTask(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/api/tasks", {
        method: "POST",
        body: JSON.stringify({ title, dueDate, invoiceId: invoiceId || null }),
      });
      setTitle("");
      setInvoiceId("");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the task.");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(task: Task) {
    setError(null);
    try {
      await api(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: task.status === "open" ? "done" : "open" }),
      });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the task.");
    }
  }

  async function remove(task: Task) {
    if (!window.confirm(`Remove task "${task.title}"?`)) return;
    setError(null);
    try {
      await api(`/api/tasks/${task.id}`, { method: "DELETE" });
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the task.");
    }
  }

  return (
    <>
      <div className="card-head">
        <div>
          <h1>Follow-up tasks</h1>
          <p className="muted" style={{ margin: 0 }}>
            A daily list of the customers you need to contact.
          </p>
        </div>
      </div>
      {error ? <div className="error-box">{error}</div> : null}
      <section className="card">
        <h3>Add a follow-up</h3>
        <form onSubmit={addTask}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="task-title">Task</label>
              <input
                id="task-title"
                required
                placeholder="Call about invoice INV-1042"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="task-due">Due date</label>
              <input id="task-due" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div className="field full">
              <label htmlFor="task-invoice">Related invoice (optional)</label>
              <select id="task-invoice" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}>
                <option value="">No invoice</option>
                {invoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} · {inv.customerName}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button className="btn" type="submit" disabled={busy}>
            {busy ? "Adding…" : "Add task"}
          </button>
        </form>
      </section>
      <section className="card">
        <div className="tabs">
          {(["open", "today", "all"] as const).map((value) => (
            <button key={value} className={`tab ${filter === value ? "active" : ""}`} onClick={() => setFilter(value)}>
              {value === "open" ? "Open" : value === "today" ? "Due today or earlier" : "All"}
            </button>
          ))}
        </div>
        {visible.length === 0 ? (
          <div className="empty">No tasks in this view.</div>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {visible.map((task) => (
              <li
                key={task.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "0.75rem",
                  padding: "0.65rem 0",
                  borderBottom: "1px solid #edf1ef",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <strong style={{ textDecoration: task.status === "done" ? "line-through" : "none" }}>{task.title}</strong>
                  <div className="small muted">
                    Due {task.dueDate}
                    {task.dueDate <= todayIso() && task.status === "open" ? " · due now" : ""}
                    {task.invoiceNumber ? ` · ${task.invoiceNumber}` : ""}
                  </div>
                </div>
                <div className="row-actions">
                  {task.invoiceId ? (
                    <button className="btn btn-secondary btn-small" onClick={() => onOpenInvoice(task.invoiceId ?? "")}>
                      Invoice
                    </button>
                  ) : null}
                  <button className="btn btn-secondary btn-small" onClick={() => toggle(task)}>
                    {task.status === "open" ? "Mark done" : "Reopen"}
                  </button>
                  <button className="btn btn-danger btn-small" onClick={() => remove(task)}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function ActivityView({
  activities,
  invoices,
  onChanged,
}: {
  activities: Activity[];
  invoices: Invoice[];
  onChanged: () => Promise<void>;
}) {
  const [invoiceId, setInvoiceId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/api/activities", { method: "POST", body: JSON.stringify({ message, invoiceId: invoiceId || null }) });
      setMessage("");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the note.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="card-head">
        <div>
          <h1>Activity history</h1>
          <p className="muted" style={{ margin: 0 }}>
            Payments, reversals, invoice changes, tasks, and your manual follow-up notes.
          </p>
        </div>
      </div>
      {error ? <div className="error-box">{error}</div> : null}
      <section className="card">
        <h3>Add a manual note</h3>
        <form onSubmit={submit}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="act-invoice">Related invoice (optional)</label>
              <select id="act-invoice" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}>
                <option value="">No invoice</option>
                {invoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} · {inv.customerName}
                  </option>
                ))}
              </select>
            </div>
            <div className="field full">
              <label htmlFor="act-message">Note</label>
              <textarea
                id="act-message"
                required
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>
          </div>
          <button className="btn btn-secondary btn-small" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Add note"}
          </button>
        </form>
      </section>
      <section className="card">
        {activities.length === 0 ? (
          <div className="empty">No activity yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Event</th>
                  <th>Type</th>
                </tr>
              </thead>
              <tbody>
                {activities.map((item) => (
                  <tr key={item.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{shortDate(item.createdAt)}</td>
                    <td>{item.message}</td>
                    <td>
                      <span className="small muted">{item.type.replaceAll("_", " ")}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function ExportView() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function download() {
    setError(null);
    setBusy(true);
    setDone(false);
    try {
      const response = await fetch("/api/export");
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "Export failed.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `duepilot-export-${todayIso()}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="card-head">
        <div>
          <h1>Export workspace data</h1>
          <p className="muted" style={{ margin: 0 }}>
            Download a JSON copy of this workspace only. It does not include sign-in sessions or password data.
          </p>
        </div>
      </div>
      {error ? <div className="error-box">{error}</div> : null}
      {done ? <div className="notice-box">The export file was downloaded by your browser.</div> : null}
      <section className="card">
        <h3>What is included</h3>
        <p className="muted">Workspace details, customers, invoices with balances, the full payment ledger, follow-up tasks, templates, and activity history.</p>
        <button className="btn" onClick={download} disabled={busy}>
          {busy ? "Preparing export…" : "Download JSON export"}
        </button>
      </section>
    </>
  );
}
