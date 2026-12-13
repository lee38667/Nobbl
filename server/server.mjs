// Nobbl: serves the public site, the owners' login and the CRM, and the JSON API behind them.
// Zero dependencies: node:http, node:sqlite, node:crypto. Run with `npm start`.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { one, all, run, tx, log } from "./db.mjs";
import {
  verifyPassword, burnTime, hashPassword, passwordProblem, createSession, sessionUser,
  endSession, endAllSessions, limited, clearLimit, SESSION_HOURS
} from "./auth.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = +process.env.PORT || 5173;
const HOST = process.env.HOST || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const PROD = process.env.NODE_ENV === "production";
const TRUST_PROXY = process.env.TRUST_PROXY === "1" || PROD;

// ---------- static files: only these are ever served ----------
const PUBLIC = [/^\/index\.html$/, /^\/login\.html$/, /^\/crm\/(index\.html|crm\.css|crm\.js|login\.js)$/,
  /^\/css\/[\w.-]+\.css$/, /^\/js\/[\w.-]+\.js$/, /^\/assets\/[\w./-]+\.(jpg|png|svg|webp)$/];
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp" };

// the one inline script in index.html, allowed by its hash
const INLINE = `document.documentElement.classList.add("js")`;
const INLINE_HASH = "sha256-" + crypto.createHash("sha256").update(INLINE).digest("base64");
const CSP = [
  "default-src 'self'", `script-src 'self' '${INLINE_HASH}'`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com",
  "img-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'",
  "form-action 'self' mailto:", "object-src 'none'"
].join("; ");

function headers(res, extra = {}) {
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (PROD) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
}

function sendFile(req, res, rel) {
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep)) return notFound(res);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(res);
    const etag = `"${st.size.toString(36)}-${st.mtimeMs.toString(36)}"`;
    const isPage = rel.endsWith(".html");
    headers(res, {
      "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
      "Cache-Control": isPage || rel.startsWith("/crm/") ? "no-cache" : "public, max-age=86400",
      ETag: etag
    });
    if (req.headers["if-none-match"] === etag) { res.statusCode = 304; return res.end(); }
    res.setHeader("Content-Length", st.size);
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
}
function notFound(res) { headers(res, { "Content-Type": "text/plain; charset=utf-8" }); res.statusCode = 404; res.end("Not found"); }
function redirect(res, to) { headers(res, { Location: to, "Cache-Control": "no-store" }); res.statusCode = 303; res.end(); }

// ---------- request helpers ----------
const COOKIE = PROD ? "__Host-nobbl" : "nobbl_sid";
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("="); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setSessionCookie(res, token, expires) {
  const attrs = [`${COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${SESSION_HOURS * 3600}`];
  if (PROD) attrs.push("Secure");
  res.setHeader("Set-Cookie", attrs.join("; "));
}
const clearCookie = res => res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${PROD ? "; Secure" : ""}`);
const ipOf = req => (TRUST_PROXY && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "";

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = m => new HttpError(400, m);

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return reject(new HttpError(415, "Send JSON."));
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(new HttpError(413, "That is too large.")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(bad("That was not valid JSON.")); } });
    req.on("error", reject);
  });
}
function json(res, status, body) {
  headers(res, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.statusCode = status; res.end(JSON.stringify(body));
}

// ---------- validation ----------
const str = (v, max = 200, { required = false, field = "This field" } = {}) => {
  const s = v == null ? "" : String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  if (required && !s) throw bad(`${field} is required.`);
  if (s.length > max) throw bad(`${field} is too long (${max} characters at most).`);
  return s;
};
const cents = (v, field = "Amount") => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) throw bad(`${field} must be a positive amount.`);
  return Math.round(n * 100);
};
const date = (v, field = "Date") => {
  const s = str(v, 10, { field });
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw bad(`${field} must look like 2026-12-31.`);
  return s;
};
const oneOf = (v, list, field) => { if (!list.includes(v)) throw bad(`${field} must be one of: ${list.join(", ")}.`); return v; };
const ownerId = v => {
  if (v === null || v === "" || v === undefined || +v === -1) return null;
  if (!one("SELECT id FROM users WHERE id = ?", +v)) throw bad("That partner does not exist.");
  return +v;
};
const emailOk = e => !e || /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e);

const LEAD_STATES = ["new", "contacted", "quoted", "won", "lost"];
const PROJECT_STATES = ["Quoted", "In progress", "Delivered", "Closed"];
const PACKAGES = ["", "Starter", "Business", "Premium", "Custom"];
const PKG_PRICE = { Starter: 4000, Business: 8000, Premium: 12000 };
const ANNUAL = 1200;

// ---------- shapes sent to the CRM ----------
const money = c => Math.round(c) / 100;
function projectRow(p) {
  return {
    id: p.id, clientId: p.client_id, client: p.client_name, name: p.name, kind: p.kind, package: p.package,
    status: p.status, ownerId: p.owner_id, total: money(p.total_cents), costs: money(p.costs_cents),
    received: money(p.received_cents || 0), renewsOn: p.renews_on, nextStep: p.next_step,
    tasksDone: p.tasks_done || 0, tasksTotal: p.tasks_total || 0, updatedAt: p.updated_at, createdAt: p.created_at
  };
}
const PROJECT_LIST_SQL = `
  SELECT p.*, c.name AS client_name,
    (SELECT COALESCE(SUM(amount_cents),0) FROM payments WHERE project_id = p.id AND received_at IS NOT NULL) AS received_cents,
    (SELECT COUNT(*) FROM tasks WHERE project_id = p.id AND done = 1) AS tasks_done,
    (SELECT COUNT(*) FROM tasks WHERE project_id = p.id) AS tasks_total
  FROM projects p JOIN clients c ON c.id = p.client_id`;
const leadRow = l => ({
  id: l.id, createdAt: l.created_at, name: l.name, email: l.email, phone: l.phone, business: l.business,
  package: l.package, features: JSON.parse(l.features || "[]"), message: l.message, status: l.status,
  ownerId: l.owner_id, notes: l.notes, projectId: l.project_id, updatedAt: l.updated_at
});
const paymentRow = x => ({ id: x.id, projectId: x.project_id, label: x.label, amount: money(x.amount_cents), due: x.due, receivedAt: x.received_at });
const taskRow = t => ({ id: t.id, projectId: t.project_id, title: t.title, done: !!t.done, ownerId: t.owner_id, due: t.due });

function projectDetail(id) {
  const p = one(PROJECT_LIST_SQL + " WHERE p.id = ?", id);
  if (!p) throw new HttpError(404, "That project no longer exists.");
  return {
    ...projectRow(p), description: p.description, notes: p.notes,
    payments: all(`SELECT x.*, (SELECT i.number || '|' || i.id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
                    WHERE l.payment_id = x.id AND i.status != 'void' LIMIT 1) AS inv
                   FROM payments x WHERE x.project_id = ? ORDER BY x.position, x.id`, id)
      .map(x => ({ ...paymentRow(x), invoice: x.inv ? { number: x.inv.split("|")[0], id: +x.inv.split("|")[1] } : null })),
    tasks: all("SELECT * FROM tasks WHERE project_id = ? ORDER BY position, id", id).map(taskRow),
    invoices: all("SELECT id, number, status, due_on AS dueOn FROM invoices WHERE project_id = ? ORDER BY id DESC", id),
    lead: one("SELECT id, created_at FROM leads WHERE project_id = ?", id) || null
  };
}
const touch = id => run("UPDATE projects SET updated_at = datetime('now') WHERE id = ?", id);

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler, { auth = true } = {}) => {
  const keys = []; const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "(\\d+)")) + "$");
  routes.push({ method, re, keys, handler, auth });
};

// public: the site's quote form
route("POST", "/api/leads", async (req, res) => {
  const ip = ipOf(req);
  const wait = limited("lead:" + ip, 5, 3600e3);
  if (wait) throw new HttpError(429, "Too many requests from here. Please email or WhatsApp us instead.");
  const b = await readJson(req, 10 * 1024);
  if (b.website) return json(res, 201, { ok: true }); // honeypot: bots fill every field
  const name = str(b.name, 120, { required: true, field: "Your name" });
  const email = str(b.email, 200, { field: "Email" }).toLowerCase();
  const phone = str(b.phone, 40, { field: "Phone" });
  if (!email && !phone) throw bad("Leave an email address or a phone number so we can reply.");
  if (!emailOk(email)) throw bad("That email address doesn't look right.");
  if (phone && !/^[+\d][\d\s()-]{5,}$/.test(phone)) throw bad("That phone number doesn't look right.");
  const pkg = PACKAGES.includes(b.package) ? b.package : "";
  const features = (Array.isArray(b.features) ? b.features : []).slice(0, 12).map(f => str(f, 120)).filter(Boolean);
  const r = run(`INSERT INTO leads (name, email, phone, business, package, features, message) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    name, email, phone, str(b.business, 160, { field: "Business" }), pkg, JSON.stringify(features), str(b.message, 3000, { field: "Message" }));
  log(null, `New quote request from ${name}${pkg ? ` (${pkg})` : ""}`, `#/leads/${r.lastInsertRowid}`);
  json(res, 201, { ok: true });
}, { auth: false });

route("GET", "/api/setup", (req, res) => json(res, 200, { hasOwners: !!one("SELECT 1 AS x FROM users LIMIT 1") }), { auth: false });

route("POST", "/api/login", async (req, res) => {
  const b = await readJson(req, 4096);
  const email = str(b.email, 200).toLowerCase(), password = typeof b.password === "string" ? b.password : "";
  const ip = ipOf(req);
  const wait = limited("login-ip:" + ip, 20, 15 * 60e3) || limited("login:" + email, 6, 15 * 60e3);
  if (wait) throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil(wait / 60)} minute${wait > 60 ? "s" : ""}.`);
  const u = email && one("SELECT * FROM users WHERE email = ?", email);
  const ok = u ? verifyPassword(password, u.pass) : burnTime(password);
  if (!u || !ok) throw new HttpError(401, "That email and password don't match an owner account.");
  clearLimit("login:" + email);
  const s = createSession(u.id, ip, req.headers["user-agent"]);
  run("UPDATE users SET last_login_at = datetime('now') WHERE id = ?", u.id);
  setSessionCookie(res, s.token, s.expires);
  json(res, 200, { user: { id: u.id, name: u.name, email: u.email } });
}, { auth: false });

route("POST", "/api/logout", (req, res) => {
  endSession(cookies(req)[COOKIE]); clearCookie(res); json(res, 200, { ok: true });
}, { auth: false });

route("GET", "/api/me", (req, res, u) => json(res, 200, {
  user: u, partners: all("SELECT id, name, email, last_login_at AS lastLogin FROM users ORDER BY id")
}));

route("POST", "/api/password", async (req, res, u) => {
  const b = await readJson(req, 4096);
  const row = one("SELECT pass FROM users WHERE id = ?", u.id);
  const wait = limited("pw:" + u.id, 5, 15 * 60e3);
  if (wait) throw new HttpError(429, "Too many attempts. Wait a few minutes.");
  if (!verifyPassword(String(b.current || ""), row.pass)) throw bad("Your current password is not right.");
  const problem = passwordProblem(b.next, u);
  if (problem) throw bad(problem);
  run("UPDATE users SET pass = ? WHERE id = ?", hashPassword(b.next), u.id);
  endAllSessions(u.id, cookies(req)[COOKIE]);
  log(u.id, `${u.name} changed their password`);
  json(res, 200, { ok: true });
});

route("POST", "/api/sessions/end-others", (req, res, u) => {
  endAllSessions(u.id, cookies(req)[COOKIE]); json(res, 200, { ok: true });
});

// leads
route("GET", "/api/leads", (req, res) => json(res, 200, { leads: all("SELECT * FROM leads ORDER BY created_at DESC, id DESC").map(leadRow) }));
route("PATCH", "/api/leads/:id", async (req, res, u, { id }) => {
  const l = one("SELECT * FROM leads WHERE id = ?", id); if (!l) throw new HttpError(404, "That request no longer exists.");
  const b = await readJson(req);
  const status = b.status !== undefined ? oneOf(b.status, LEAD_STATES, "Status") : l.status;
  const owner = b.ownerId !== undefined ? ownerId(b.ownerId) : l.owner_id;
  const notes = b.notes !== undefined ? str(b.notes, 5000, { field: "Notes" }) : l.notes;
  run("UPDATE leads SET status = ?, owner_id = ?, notes = ?, updated_at = datetime('now') WHERE id = ?", status, owner, notes, id);
  if (status !== l.status) log(u.id, `${u.name} marked ${l.name}'s request as ${status}`, `#/leads/${id}`);
  json(res, 200, { lead: leadRow(one("SELECT * FROM leads WHERE id = ?", id)) });
});
route("DELETE", "/api/leads/:id", (req, res, u, { id }) => {
  const l = one("SELECT name FROM leads WHERE id = ?", id); if (!l) throw new HttpError(404, "That request no longer exists.");
  run("DELETE FROM leads WHERE id = ?", id); log(u.id, `${u.name} deleted ${l.name}'s request`);
  json(res, 200, { ok: true });
});
route("POST", "/api/leads/:id/convert", async (req, res, u, { id }) => {
  const l = one("SELECT * FROM leads WHERE id = ?", id); if (!l) throw new HttpError(404, "That request no longer exists.");
  if (l.project_id) throw new HttpError(409, "This request already has a project.");
  const b = await readJson(req);
  const projectId = tx(() => {
    let clientId = b.clientId ? +b.clientId : 0;
    if (clientId && !one("SELECT id FROM clients WHERE id = ?", clientId)) throw bad("That client does not exist.");
    if (!clientId) clientId = Number(run("INSERT INTO clients (name, contact, phone, email) VALUES (?, ?, ?, ?)",
      l.business || l.name, l.name, l.phone || "", l.email || "").lastInsertRowid);
    const price = PKG_PRICE[l.package] || 0;
    const pid = Number(run(`INSERT INTO projects (client_id, name, kind, package, status, owner_id, total_cents, description, next_step)
      VALUES (?, ?, 'Website', ?, 'Quoted', ?, ?, ?, ?)`,
      clientId, `${l.business || l.name} website`, l.package || "", l.owner_id ?? u.id, (price + (price ? ANNUAL : 0)) * 100,
      [l.message, JSON.parse(l.features).map(f => "• " + f).join("\n")].filter(Boolean).join("\n\n"),
      "Send the written quote.").lastInsertRowid);
    if (price) {
      const add = (label, amt, pos) => run("INSERT INTO payments (project_id, label, amount_cents, due, position) VALUES (?, ?, ?, '', ?)", pid, label, amt * 100, pos);
      add("50% deposit to start", price / 2, 0);
      add("First year domain and hosting", ANNUAL, 1);
      add("50% balance on sign-off", price / 2, 2);
    }
    run("UPDATE leads SET project_id = ?, status = 'won', updated_at = datetime('now') WHERE id = ?", pid, id);
    return pid;
  });
  log(u.id, `${u.name} turned ${l.name}'s request into a project`, `#/projects/${projectId}`);
  json(res, 201, { projectId });
});

// clients
route("GET", "/api/clients", (req, res) => json(res, 200, { clients: all(`
  SELECT c.*, COUNT(p.id) AS projects, COALESCE(SUM(p.total_cents),0) AS value_cents
  FROM clients c LEFT JOIN projects p ON p.client_id = c.id GROUP BY c.id ORDER BY c.name COLLATE NOCASE`)
  .map(c => ({ id: c.id, name: c.name, contact: c.contact, phone: c.phone, email: c.email, town: c.town, notes: c.notes,
    projects: c.projects, value: money(c.value_cents), createdAt: c.created_at })) }));
function clientFields(b, old = {}) {
  const pick = (k, max, opt) => b[k] !== undefined ? str(b[k], max, opt) : (old[k] ?? "");
  const out = { name: pick("name", 160, { required: true, field: "Client name" }), contact: pick("contact", 120), phone: pick("phone", 40),
    email: pick("email", 200).toLowerCase(), town: pick("town", 80), notes: pick("notes", 5000) };
  if (!emailOk(out.email)) throw bad("That email address doesn't look right.");
  return out;
}
route("POST", "/api/clients", async (req, res, u) => {
  const c = clientFields(await readJson(req));
  const r = run("INSERT INTO clients (name, contact, phone, email, town, notes) VALUES (?, ?, ?, ?, ?, ?)", c.name, c.contact, c.phone, c.email, c.town, c.notes);
  log(u.id, `${u.name} added the client ${c.name}`, `#/clients/${r.lastInsertRowid}`);
  json(res, 201, { id: Number(r.lastInsertRowid) });
});
route("GET", "/api/clients/:id", (req, res, u, { id }) => {
  const c = one("SELECT * FROM clients WHERE id = ?", id); if (!c) throw new HttpError(404, "That client no longer exists.");
  json(res, 200, { client: c, projects: all(PROJECT_LIST_SQL + " WHERE p.client_id = ? ORDER BY p.created_at DESC", id).map(projectRow) });
});
route("PATCH", "/api/clients/:id", async (req, res, u, { id }) => {
  const old = one("SELECT * FROM clients WHERE id = ?", id); if (!old) throw new HttpError(404, "That client no longer exists.");
  const c = clientFields(await readJson(req), old);
  run("UPDATE clients SET name=?, contact=?, phone=?, email=?, town=?, notes=? WHERE id = ?", c.name, c.contact, c.phone, c.email, c.town, c.notes, id);
  json(res, 200, { ok: true });
});
route("DELETE", "/api/clients/:id", (req, res, u, { id }) => {
  const c = one("SELECT name FROM clients WHERE id = ?", id); if (!c) throw new HttpError(404, "That client no longer exists.");
  if (one("SELECT 1 AS x FROM projects WHERE client_id = ?", id)) throw new HttpError(409, "Remove this client's projects first.");
  run("DELETE FROM clients WHERE id = ?", id); log(u.id, `${u.name} removed the client ${c.name}`);
  json(res, 200, { ok: true });
});

// projects
route("GET", "/api/projects", (req, res) => json(res, 200, { projects: all(PROJECT_LIST_SQL + " ORDER BY p.updated_at DESC").map(projectRow) }));
route("POST", "/api/projects", async (req, res, u) => {
  const b = await readJson(req);
  const name = str(b.name, 160, { required: true, field: "Project name" });
  let clientId = +b.clientId || 0;
  const id = tx(() => {
    if (!clientId) clientId = Number(run("INSERT INTO clients (name) VALUES (?)", str(b.clientName, 160, { required: true, field: "Client name" })).lastInsertRowid);
    else if (!one("SELECT id FROM clients WHERE id = ?", clientId)) throw bad("That client does not exist.");
    const pkg = PACKAGES.includes(b.package) ? b.package : "";
    const total = b.total !== undefined && b.total !== "" ? cents(b.total, "Total") : (PKG_PRICE[pkg] ? (PKG_PRICE[pkg] + ANNUAL) * 100 : 0);
    return Number(run("INSERT INTO projects (client_id, name, kind, package, status, owner_id, total_cents) VALUES (?, ?, ?, ?, 'Quoted', ?, ?)",
      clientId, name, str(b.kind, 60) || "Website", pkg, ownerId(b.ownerId ?? u.id), total).lastInsertRowid);
  });
  log(u.id, `${u.name} started the project ${name}`, `#/projects/${id}`);
  json(res, 201, { id });
});
route("GET", "/api/projects/:id", (req, res, u, { id }) => json(res, 200, { project: projectDetail(id) }));
route("PATCH", "/api/projects/:id", async (req, res, u, { id }) => {
  const p = one("SELECT * FROM projects WHERE id = ?", id); if (!p) throw new HttpError(404, "That project no longer exists.");
  const b = await readJson(req);
  const v = {
    name: b.name !== undefined ? str(b.name, 160, { required: true, field: "Project name" }) : p.name,
    kind: b.kind !== undefined ? str(b.kind, 60) : p.kind,
    package: b.package !== undefined ? oneOf(b.package, PACKAGES, "Package") : p.package,
    status: b.status !== undefined ? oneOf(b.status, PROJECT_STATES, "Status") : p.status,
    owner_id: b.ownerId !== undefined ? ownerId(b.ownerId) : p.owner_id,
    total_cents: b.total !== undefined ? cents(b.total, "Total") : p.total_cents,
    costs_cents: b.costs !== undefined ? cents(b.costs, "Costs") : p.costs_cents,
    renews_on: b.renewsOn !== undefined ? date(b.renewsOn, "Renewal date") : p.renews_on,
    description: b.description !== undefined ? str(b.description, 5000) : p.description,
    next_step: b.nextStep !== undefined ? str(b.nextStep, 500) : p.next_step,
    notes: b.notes !== undefined ? str(b.notes, 10000) : p.notes
  };
  run(`UPDATE projects SET name=?, kind=?, package=?, status=?, owner_id=?, total_cents=?, costs_cents=?, renews_on=?,
       description=?, next_step=?, notes=?, updated_at=datetime('now') WHERE id = ?`,
    v.name, v.kind, v.package, v.status, v.owner_id, v.total_cents, v.costs_cents, v.renews_on, v.description, v.next_step, v.notes, id);
  if (v.status !== p.status) log(u.id, `${u.name} moved ${v.name} to ${v.status}`, `#/projects/${id}`);
  json(res, 200, { project: projectDetail(id) });
});
route("DELETE", "/api/projects/:id", (req, res, u, { id }) => {
  const p = one("SELECT name FROM projects WHERE id = ?", id); if (!p) throw new HttpError(404, "That project no longer exists.");
  run("DELETE FROM projects WHERE id = ?", id); log(u.id, `${u.name} deleted the project ${p.name}`);
  json(res, 200, { ok: true });
});

// payments and deliverables
const projectOf = id => { if (!one("SELECT id FROM projects WHERE id = ?", id)) throw new HttpError(404, "That project no longer exists."); };
route("POST", "/api/projects/:id/payments", async (req, res, u, { id }) => {
  projectOf(id); const b = await readJson(req);
  const pos = one("SELECT COALESCE(MAX(position),0)+1 AS n FROM payments WHERE project_id = ?", id).n;
  run("INSERT INTO payments (project_id, label, amount_cents, due, position) VALUES (?, ?, ?, ?, ?)",
    id, str(b.label, 160) || "New payment", cents(b.amount ?? 0), str(b.due, 60), pos);
  touch(id); json(res, 201, { project: projectDetail(id) });
});
route("PATCH", "/api/payments/:id", async (req, res, u, { id }) => {
  const x = one("SELECT * FROM payments WHERE id = ?", id); if (!x) throw new HttpError(404, "That payment no longer exists.");
  const b = await readJson(req);
  const received = b.received === undefined ? x.received_at : (b.received ? (x.received_at || new Date().toISOString()) : null);
  run("UPDATE payments SET label = ?, amount_cents = ?, due = ?, received_at = ? WHERE id = ?",
    b.label !== undefined ? str(b.label, 160) : x.label, b.amount !== undefined ? cents(b.amount) : x.amount_cents,
    b.due !== undefined ? str(b.due, 60) : x.due, received, id);
  if (b.received !== undefined && !!b.received !== !!x.received_at) {
    const p = one("SELECT name FROM projects WHERE id = ?", x.project_id);
    log(u.id, `${u.name} marked N$${money(b.amount !== undefined ? cents(b.amount) : x.amount_cents).toLocaleString("en-US")} ${b.received ? "received" : "not received"} on ${p.name}`, `#/projects/${x.project_id}`);
  }
  touch(x.project_id); json(res, 200, { project: projectDetail(x.project_id) });
});
route("DELETE", "/api/payments/:id", (req, res, u, { id }) => {
  const x = one("SELECT project_id FROM payments WHERE id = ?", id); if (!x) throw new HttpError(404, "That payment no longer exists.");
  run("DELETE FROM payments WHERE id = ?", id); touch(x.project_id); json(res, 200, { project: projectDetail(x.project_id) });
});
route("POST", "/api/projects/:id/tasks", async (req, res, u, { id }) => {
  projectOf(id); const b = await readJson(req);
  const pos = one("SELECT COALESCE(MAX(position),0)+1 AS n FROM tasks WHERE project_id = ?", id).n;
  run("INSERT INTO tasks (project_id, title, owner_id, due, position) VALUES (?, ?, ?, ?, ?)",
    id, str(b.title, 200) || "New deliverable", ownerId(b.ownerId), date(b.due ?? ""), pos);
  touch(id); json(res, 201, { project: projectDetail(id) });
});
route("PATCH", "/api/tasks/:id", async (req, res, u, { id }) => {
  const t = one("SELECT * FROM tasks WHERE id = ?", id); if (!t) throw new HttpError(404, "That deliverable no longer exists.");
  const b = await readJson(req);
  run("UPDATE tasks SET title = ?, done = ?, owner_id = ?, due = ? WHERE id = ?",
    b.title !== undefined ? (str(b.title, 200) || t.title) : t.title, b.done !== undefined ? (b.done ? 1 : 0) : t.done,
    b.ownerId !== undefined ? ownerId(b.ownerId) : t.owner_id, b.due !== undefined ? date(b.due) : t.due, id);
  touch(t.project_id); json(res, 200, { project: projectDetail(t.project_id) });
});
route("DELETE", "/api/tasks/:id", (req, res, u, { id }) => {
  const t = one("SELECT project_id FROM tasks WHERE id = ?", id); if (!t) throw new HttpError(404, "That deliverable no longer exists.");
  run("DELETE FROM tasks WHERE id = ?", id); touch(t.project_id); json(res, 200, { project: projectDetail(t.project_id) });
});

// overview: every figure computed here from the rows, once
route("GET", "/api/overview", (req, res) => {
  const projects = all(PROJECT_LIST_SQL + " ORDER BY p.updated_at DESC").map(projectRow);
  const open = projects.filter(p => p.status !== "Closed");
  const due = all(`SELECT x.*, p.name AS project, c.name AS client FROM payments x JOIN projects p ON p.id = x.project_id
                   JOIN clients c ON c.id = p.client_id WHERE x.received_at IS NULL AND p.status != 'Closed' ORDER BY p.updated_at DESC, x.position`)
    .map(x => ({ ...paymentRow(x), project: x.project, client: x.client }));
  const leads = all("SELECT * FROM leads ORDER BY created_at DESC LIMIT 50").map(leadRow);
  const renewals = all(`SELECT p.id, p.name, p.renews_on AS renewsOn, c.name AS client FROM projects p JOIN clients c ON c.id = p.client_id
                        WHERE p.renews_on != '' AND p.renews_on <= date('now', '+60 days') AND p.status != 'Closed' ORDER BY p.renews_on`);
  const invoicesOpen = all("SELECT * FROM invoices WHERE status = 'sent' ORDER BY due_on").map(i => invoiceOut(i, false));
  const activity = all(`SELECT a.at, a.text, a.link, u.name AS who FROM activity a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 8`);
  const cs = v => Math.round(v * 100);
  const contracted = open.reduce((s, p) => s + cs(p.total), 0), received = open.reduce((s, p) => s + cs(p.received), 0);
  json(res, 200, {
    projects: open, due, leads, renewals, activity, invoicesOpen,
    totals: { contracted: contracted / 100, received: received / 100, outstanding: (contracted - received) / 100,
      newLeads: leads.filter(l => l.status === "new").length, active: open.filter(p => p.status === "In progress").length }
  });
});

// ---------- business and banking settings ----------
const BUSINESS_FIELDS = {
  businessName: [120, "Nobbl"], address: [300, "Windhoek, Namibia"], phone: [40, "+264 81 317 3577"],
  email: [200, "lee38667@gmail.com"], website: [200, ""], regNumber: [60, ""],
  bankName: [80, ""], accountHolder: [120, ""], accountNumber: [30, ""], branchCode: [12, ""],
  accountType: [40, ""], swift: [11, ""], paymentTerms: [3, "7"],
  footerNote: [400, "Nobbl is not VAT-registered, so no VAT is charged."]
};
const BANK_REQUIRED = ["bankName", "accountHolder", "accountNumber", "branchCode"];
function business() {
  const rows = all("SELECT key, value FROM settings WHERE key LIKE 'biz.%'");
  const out = {};
  for (const [k, [, def]] of Object.entries(BUSINESS_FIELDS)) out[k] = rows.find(r => r.key === "biz." + k)?.value ?? def;
  return out;
}
const bankComplete = b => BANK_REQUIRED.every(k => String(b[k] || "").trim());

route("GET", "/api/settings/business", (req, res) => {
  const last = one(`SELECT s.updated_at AS at, u.name AS who FROM settings s LEFT JOIN users u ON u.id = s.updated_by
                    WHERE s.key IN (${BANK_REQUIRED.map(() => "?").join(",")}, 'biz.swift', 'biz.accountType') ORDER BY s.updated_at DESC LIMIT 1`,
    ...BANK_REQUIRED.map(k => "biz." + k));
  json(res, 200, { business: business(), bankComplete: bankComplete(business()), bankChanged: last || null });
});
route("PUT", "/api/settings/business", async (req, res, u) => {
  const b = await readJson(req, 16 * 1024), cur = business(), next = {};
  for (const [k, [max]] of Object.entries(BUSINESS_FIELDS)) next[k] = b[k] !== undefined ? str(b[k], max, { field: k }) : cur[k];
  next.accountNumber = next.accountNumber.replace(/\s+/g, " ");
  if (next.accountNumber && !/^[\d -]{4,30}$/.test(next.accountNumber)) throw bad("The account number should be digits only.");
  if (next.branchCode && !/^\d{3,10}$/.test(next.branchCode)) throw bad("The branch code should be 3 to 10 digits.");
  next.swift = next.swift.toUpperCase();
  if (next.swift && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(next.swift)) throw bad("A SWIFT code is 8 or 11 letters and digits.");
  if (!/^\d{1,3}$/.test(next.paymentTerms) || +next.paymentTerms > 120) throw bad("Payment terms must be 0 to 120 days.");
  if (!emailOk(next.email)) throw bad("That email address doesn't look right.");
  const changed = Object.keys(next).filter(k => next[k] !== cur[k]);
  tx(() => {
    for (const k of changed) run(`INSERT INTO settings (key, value, updated_by) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now'), updated_by = excluded.updated_by`, "biz." + k, next[k], u.id);
  });
  // a change of bank account is the classic invoice fraud: always leave a trace of who did it
  const bankKeys = changed.filter(k => [...BANK_REQUIRED, "swift", "accountType"].includes(k));
  if (bankKeys.length) log(u.id, `${u.name} changed the banking details on invoices`, "#/settings");
  else if (changed.length) log(u.id, `${u.name} updated the business details on invoices`, "#/settings");
  json(res, 200, { business: business(), bankComplete: bankComplete(business()) });
});

// ---------- invoices ----------
const INVOICE_STATES = ["draft", "sent", "paid", "void"];
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function clientCard(clientId) {
  const c = clientId && one("SELECT name, contact, email, phone, town FROM clients WHERE id = ?", clientId);
  return c ? { name: c.name, contact: c.contact, email: c.email, phone: c.phone, town: c.town } : { name: "", contact: "", email: "", phone: "", town: "" };
}
function invoiceOut(inv, withLines = true) {
  const lines = all("SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY position, id", inv.id);
  const totalCents = lines.reduce((s, l) => s + Math.round(l.qty * l.unit_cents), 0);
  const frozen = inv.status !== "draft";
  const p = inv.project_id && one("SELECT name FROM projects WHERE id = ?", inv.project_id);
  const issuer = frozen && inv.issuer ? JSON.parse(inv.issuer) : business();
  return {
    id: inv.id, number: inv.number, status: inv.status,
    overdue: inv.status === "sent" && inv.due_on && inv.due_on < today(),
    projectId: inv.project_id, project: p ? p.name : "", clientId: inv.client_id,
    billTo: frozen ? JSON.parse(inv.bill_to || "{}") : clientCard(inv.client_id),
    issuedOn: inv.issued_on, dueOn: inv.due_on, notes: inv.notes, total: money(totalCents),
    sentAt: inv.sent_at, paidAt: inv.paid_at, createdAt: inv.created_at, updatedAt: inv.updated_at,
    ...(withLines ? {
      lines: lines.map(l => ({ id: l.id, description: l.description, qty: l.qty, unit: money(l.unit_cents), amount: money(Math.round(l.qty * l.unit_cents)), paymentId: l.payment_id })),
      issuer, bankComplete: bankComplete(issuer)
    } : {})
  };
}
const getInvoice = id => { const i = one("SELECT * FROM invoices WHERE id = ?", id); if (!i) throw new HttpError(404, "That invoice no longer exists."); return i; };
// payments already on an invoice that is not void cannot be billed twice
const billedPayment = (paymentId, exceptInvoice = 0) => one(`SELECT i.number FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
  WHERE l.payment_id = ? AND i.status != 'void' AND i.id != ?`, paymentId, exceptInvoice);

function nextNumber() {
  const prefix = `NBL-INV-${today().slice(0, 4)}-`;
  const last = one("SELECT number FROM invoices WHERE number LIKE ? ORDER BY number DESC LIMIT 1", prefix + "%");
  return prefix + String((last ? +last.number.slice(prefix.length) : 0) + 1).padStart(3, "0");
}

route("GET", "/api/invoices", (req, res) => json(res, 200, {
  invoices: all("SELECT * FROM invoices ORDER BY created_at DESC, id DESC").map(i => invoiceOut(i, false))
    .map(i => ({ ...i, client: i.billTo.name }))
}));
route("GET", "/api/invoices/:id", (req, res, u, { id }) => json(res, 200, { invoice: invoiceOut(getInvoice(id)) }));

route("POST", "/api/invoices", async (req, res, u) => {
  const b = await readJson(req);
  const p = one("SELECT * FROM projects WHERE id = ?", +b.projectId);
  if (!p) throw bad("Choose the project this invoice is for.");
  const ids = (Array.isArray(b.paymentIds) ? b.paymentIds : []).map(Number).slice(0, 50);
  const pays = ids.map(pid => {
    const x = one("SELECT * FROM payments WHERE id = ? AND project_id = ?", pid, p.id);
    if (!x) throw bad("One of those payments isn't on this project.");
    if (x.received_at) throw bad(`"${x.label}" is already marked as received.`);
    const dup = billedPayment(pid); if (dup) throw new HttpError(409, `"${x.label}" is already on invoice ${dup.number}.`);
    return x;
  });
  const terms = +business().paymentTerms || 0;
  const id = tx(() => {
    const iid = Number(run(`INSERT INTO invoices (number, project_id, client_id, issued_on, due_on, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
      nextNumber(), p.id, p.client_id, today(), addDays(today(), terms), u.id).lastInsertRowid);
    if (pays.length) pays.forEach((x, i) => run("INSERT INTO invoice_lines (invoice_id, description, qty, unit_cents, payment_id, position) VALUES (?, ?, 1, ?, ?, ?)",
      iid, `${p.name}: ${x.label}`, x.amount_cents, x.id, i));
    else run("INSERT INTO invoice_lines (invoice_id, description, qty, unit_cents, position) VALUES (?, ?, 1, 0, 0)", iid, p.name);
    return iid;
  });
  log(u.id, `${u.name} drafted invoice ${getInvoice(id).number} for ${p.name}`, `#/invoices/${id}`);
  json(res, 201, { id });
});

route("PATCH", "/api/invoices/:id", async (req, res, u, { id }) => {
  const inv = getInvoice(id); const b = await readJson(req);
  if (inv.status !== "draft") {
    if (Object.keys(b).some(k => k !== "notes")) throw new HttpError(409, "A sent invoice can't be changed. Void it and draft a new one.");
  }
  const issued = b.issuedOn !== undefined ? date(b.issuedOn, "Invoice date") : inv.issued_on;
  const due = b.dueOn !== undefined ? date(b.dueOn, "Due date") : inv.due_on;
  if (issued && due && due < issued) throw bad("The due date is before the invoice date.");
  tx(() => {
    run("UPDATE invoices SET issued_on = ?, due_on = ?, notes = ?, updated_at = datetime('now') WHERE id = ?",
      issued, due, b.notes !== undefined ? str(b.notes, 2000, { field: "Notes" }) : inv.notes, id);
    if (Array.isArray(b.lines)) {
      if (b.lines.length > 50) throw bad("An invoice holds 50 lines at most.");
      run("DELETE FROM invoice_lines WHERE invoice_id = ?", id);
      b.lines.forEach((l, i) => {
        const qty = Number(l.qty ?? 1);
        if (!Number.isFinite(qty) || qty <= 0 || qty > 10000) throw bad("Quantity must be more than 0.");
        let pid = l.paymentId ? +l.paymentId : null;
        if (pid && (!one("SELECT id FROM payments WHERE id = ? AND project_id = ?", pid, inv.project_id) || billedPayment(pid, id))) pid = null;
        run("INSERT INTO invoice_lines (invoice_id, description, qty, unit_cents, payment_id, position) VALUES (?, ?, ?, ?, ?, ?)",
          id, str(l.description, 300, { required: true, field: "Each line's description" }), qty, cents(l.unit ?? 0, "Each line's price"), pid, i);
      });
    }
  });
  json(res, 200, { invoice: invoiceOut(getInvoice(id)) });
});

route("POST", "/api/invoices/:id/status", async (req, res, u, { id }) => {
  const inv = getInvoice(id); const b = await readJson(req);
  const to = oneOf(b.status, INVOICE_STATES, "Status"), from = inv.status;
  const ok = { draft: ["sent", "void"], sent: ["paid", "void"], paid: ["sent"], void: [] }[from];
  if (!ok.includes(to)) throw new HttpError(409, `An invoice that is ${from} can't be marked ${to}.`);
  tx(() => {
    if (to === "sent" && from === "draft") {
      const cur = invoiceOut(inv);
      if (!cur.lines.length || cur.total <= 0) throw bad("Add at least one line with an amount before sending.");
      if (!bankComplete(business())) throw bad("Add the bank name, account holder, account number and branch code in Business and banking first.");
      if (!cur.billTo.name) throw bad("This invoice has no client to bill.");
      const issued = inv.issued_on || today();
      run(`UPDATE invoices SET status = 'sent', issued_on = ?, due_on = ?, bill_to = ?, issuer = ?, sent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
        issued, inv.due_on || addDays(issued, +business().paymentTerms || 0), JSON.stringify(cur.billTo), JSON.stringify(business()), id);
    } else if (to === "paid") {
      run("UPDATE invoices SET status = 'paid', paid_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", id);
      run(`UPDATE payments SET received_at = COALESCE(received_at, datetime('now'))
           WHERE id IN (SELECT payment_id FROM invoice_lines WHERE invoice_id = ? AND payment_id IS NOT NULL)`, id);
    } else if (to === "sent" && from === "paid") {
      run("UPDATE invoices SET status = 'sent', paid_at = NULL, updated_at = datetime('now') WHERE id = ?", id);
      run("UPDATE payments SET received_at = NULL WHERE id IN (SELECT payment_id FROM invoice_lines WHERE invoice_id = ? AND payment_id IS NOT NULL)", id);
    } else if (to === "void") {
      run("UPDATE invoices SET status = 'void', updated_at = datetime('now') WHERE id = ?", id);
    }
    if (inv.project_id) touch(inv.project_id);
  });
  const words = { sent: from === "paid" ? "marked as not paid" : "sent", paid: "marked as paid", void: "voided" }[to];
  log(u.id, `${u.name} ${words} invoice ${inv.number}`, `#/invoices/${id}`);
  json(res, 200, { invoice: invoiceOut(getInvoice(id)) });
});

route("DELETE", "/api/invoices/:id", (req, res, u, { id }) => {
  const inv = getInvoice(id);
  if (inv.status !== "draft") throw new HttpError(409, "Only drafts can be deleted. Void a sent invoice instead, so the number stays accounted for.");
  run("DELETE FROM invoices WHERE id = ?", id); log(u.id, `${u.name} deleted the draft invoice ${inv.number}`);
  json(res, 200, { ok: true });
});

// ---------- the server ----------
const server = http.createServer(async (req, res) => {
  let p = "";
  try {
    try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { return notFound(res); }
    if (p.startsWith("/api/")) {
      const r = routes.find(r => r.method === req.method && r.re.test(p));
      if (!r) throw new HttpError(routes.some(r => r.re.test(p)) ? 405 : 404, "No such endpoint.");
      // CSRF: state-changing calls must carry our header (a cross-site form or image cannot set it)
      if (req.method !== "GET" && req.headers["x-nobbl"] !== "1") throw new HttpError(403, "Missing request header.");
      const origin = req.headers.origin;
      if (origin && req.method !== "GET" && new URL(origin).host !== req.headers.host) throw new HttpError(403, "Cross-site request refused.");
      let user = null;
      if (r.auth) { user = sessionUser(cookies(req)[COOKIE]); if (!user) throw new HttpError(401, "Please sign in again."); }
      const m = p.match(r.re); const params = {}; r.keys.forEach((k, i) => params[k] = +m[i + 1]);
      return await r.handler(req, res, user, params);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return notFound(res);
    if (p === "/") p = "/index.html";
    if (p === "/login" ) p = "/login.html";
    if (p === "/crm" || p === "/crm/") p = "/crm/index.html";
    // the CRM shell itself is only sent to someone signed in
    if (p === "/crm/index.html" && !sessionUser(cookies(req)[COOKIE])) return redirect(res, "/login");
    if (p === "/login.html" && sessionUser(cookies(req)[COOKIE])) return redirect(res, "/crm/");
    if (!PUBLIC.some(re => re.test(p)) || p.includes("..")) return notFound(res);
    sendFile(req, res, p);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(new Date().toISOString(), req.method, p, e);
    if (status === 401 && p !== "/api/login") clearCookie(res);
    json(res, status, { error: status === 500 ? "Something went wrong on our side." : e.message });
  }
});
server.requestTimeout = 15e3;
server.headersTimeout = 10e3;
server.listen(PORT, HOST, () => console.log(`Nobbl running at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}  (CRM at /crm/)`));
