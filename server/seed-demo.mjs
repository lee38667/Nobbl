// Fills an EMPTY database with made-up sample businesses so the CRM can be tried locally.
// Every business and person below is invented. Never run this against the live database.
//   NOBBL_DB=data/demo.db npm run seed:demo
import { one, run, tx, log } from "./db.mjs";

if (one("SELECT 1 AS x FROM clients LIMIT 1")) { console.error("This database already has clients. Seed refused."); process.exit(1); }

// Demo owners for a local trial only, created when the database has no owners yet.
// Sign in with any of these emails and the password below. Never use these on the live server.
const DEMO_PASSWORD = "trial-owner-pass-2026";
const DEMO_OWNERS = [["owner1@example.com", "Indileni Hamwele"], ["owner2@example.com", "Benjamin Ndala"], ["owner3@example.com", "Lineekela Shinavene"]];
if (!one("SELECT 1 AS x FROM users LIMIT 1")) {
  const { hashPassword } = await import("./auth.mjs");
  for (const [email, name] of DEMO_OWNERS) run("INSERT INTO users (email, name, pass) VALUES (?, ?, ?)", email, name, hashPassword(DEMO_PASSWORD));
  console.log(`Demo owners created: ${DEMO_OWNERS.map(o => o[0]).join(", ")} (password in server/seed-demo.mjs).`);
}
const owners = [1, 2, 3].map(i => one("SELECT id FROM users WHERE id = ?", i)?.id ?? null);
const day = d => new Date(Date.now() - d * 864e5).toISOString().slice(0, 19).replace("T", " ");
const iso = d => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);

tx(() => {
  const client = (name, contact, phone, email, town) =>
    Number(run("INSERT INTO clients (name, contact, phone, email, town, created_at) VALUES (?, ?, ?, ?, ?, ?)", name, contact, phone, email, town, day(60)).lastInsertRowid);
  const project = (c, o) => {
    const id = Number(run(`INSERT INTO projects (client_id, name, kind, package, status, owner_id, total_cents, costs_cents, renews_on, description, next_step, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, c, o.name, o.kind || "Website", o.pkg, o.status, o.owner, o.total * 100, (o.costs || 0) * 100,
      o.renews || "", o.desc || "", o.next || "", day(o.age), day(o.touched)).lastInsertRowid);
    (o.pays || []).forEach(([label, amt, due, got], i) =>
      run("INSERT INTO payments (project_id, label, amount_cents, due, received_at, position) VALUES (?, ?, ?, ?, ?, ?)", id, label, amt * 100, due, got ? day(got) : null, i));
    (o.tasks || []).forEach(([t, done, who], i) => run("INSERT INTO tasks (project_id, title, done, owner_id, position) VALUES (?, ?, ?, ?, ?)", id, t, done ? 1 : 0, who ?? null, i));
    return id;
  };

  const a = client("Kalahari Kraft Coffee", "Selma Iipinge", "081 555 0141", "selma@example.com", "Windhoek");
  project(a, { name: "Kalahari Kraft online shop", pkg: "Business", status: "In progress", owner: owners[0], total: 9200, age: 40, touched: 1,
    desc: "Shop for roasted beans and brewing kit, with delivery in Windhoek.", next: "Load the last 12 products and test the payment gateway.",
    pays: [["50% deposit to start", 4000, "On acceptance", 38], ["First year domain and hosting", 1200, "With deposit", 38], ["50% balance on sign-off", 4000, "Before go-live"]],
    tasks: [["Design preview approved", 1, owners[2]], ["Home, About, Contact", 1, owners[2]], ["Product catalogue and search", 1, owners[1]],
      ["Cart and payment gateway", 0, owners[1]], ["Order emails to Selma", 0, owners[1]], ["Training session", 0, owners[0]]] });

  const b = client("Erongo Plumbing CC", "Johannes Shikongo", "081 555 0177", "", "Swakopmund");
  project(b, { name: "Erongo Plumbing website", pkg: "Starter", status: "Delivered", owner: owners[1], total: 5200, age: 120, touched: 20, renews: iso(34),
    desc: "Five-page site with a WhatsApp button and service area map.", next: "Hosting renews next month: send the renewal invoice.",
    pays: [["50% deposit to start", 2000, "", 115], ["First year domain and hosting", 1200, "", 115], ["50% balance on sign-off", 2000, "", 22]],
    tasks: [["Design preview approved", 1], ["Five pages built", 1], ["Google Maps and WhatsApp", 1], ["Go live with SSL", 1]] });

  const c = client("Okahandja Wood Market", "Maria Nghipondoka", "081 555 0102", "maria@example.com", "Okahandja");
  project(c, { name: "Wood Market catalogue", pkg: "Premium", status: "Quoted", owner: owners[2], total: 13200, age: 6, touched: 6,
    desc: "Catalogue of carvers and their work, with order tracking for tourists.", next: "Maria is reviewing quote NBL-Q-2026-019.",
    pays: [["50% deposit to start", 6000, "On acceptance"], ["First year domain and hosting", 1200, "With deposit"], ["50% balance on sign-off", 6000, "Before go-live"]] });

  const d = client("Rehoboth Youth Football Club", "Petrus Beukes", "081 555 0190", "", "Rehoboth");
  project(d, { name: "Club fixtures and sign-up", kind: "System", pkg: "Custom", status: "In progress", owner: owners[0], total: 7000, costs: 450, age: 25, touched: 3,
    desc: "Fixtures, results and player registration for the under-13 to under-17 teams.", next: "Agree the date for the second payment.",
    pays: [["First payment", 3500, "", 24], ["Second payment", 3500, "To be agreed"]],
    tasks: [["Fixtures and results pages", 1, owners[1]], ["Player registration form", 1, owners[1]], ["Coach logins", 0, owners[2]], ["Handover", 0, owners[0]]] });

  const lead = (o) => run(`INSERT INTO leads (name, email, phone, business, package, features, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    o.name, o.email || "", o.phone || "", o.business, o.pkg, JSON.stringify(o.f), o.msg, o.status, day(o.age), day(o.age));
  lead({ name: "Ndapewa Amutenya", email: "ndapewa@example.com", phone: "081 555 0123", business: "Oshana Guesthouse", pkg: "Business", status: "new", age: 0.2,
    f: ["Customers message you on WhatsApp.", "People find you on Google and Maps.", "You sell online, with a cart and payments."], msg: "We have 9 rooms and want guests to book and pay a deposit online." });
  lead({ name: "Willem de Klerk", phone: "081 555 0156", business: "Klein Windhoek Auto Glass", pkg: "Starter", status: "new", age: 1.4,
    f: ["Customers message you on WhatsApp.", "People find you on Google and Maps."], msg: "" });
  lead({ name: "Taimi Haufiku", email: "taimi@example.com", business: "Taimi Bakes", pkg: "Business", status: "contacted", age: 4,
    f: ["You sell online, with a cart and payments."], msg: "Cake orders for collection on Saturdays." });
  lead({ name: "Gerson Kandjii", email: "gerson@example.com", business: "Kandjii Tours", pkg: "Premium", status: "lost", age: 21,
    f: ["Customers track their own orders.", "The site is backed up every day."], msg: "Went with an agency in Cape Town." });
  log(null, "Sample data loaded for a local trial");
});
console.log("Sample data loaded. Every business and person in it is invented.");
