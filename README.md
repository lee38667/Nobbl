# Nobbl

The Nobbl website, the owners' sign-in, and the CRM behind it.

- `index.html`, `css/`, `js/`, `assets/` — the public one-page site.
- `login.html` — the owners' sign-in screen, at `/login`.
- `crm/` — the CRM at `/crm/`: overview, quote requests, projects, clients, account.
- `server/` — a small Node server with no dependencies. It serves the site and the CRM and stores everything in SQLite.

The "Request this quote" form on the site sends requests straight into the CRM's quote request inbox. If the site is hosted without the server (as static files), the form falls back to opening an email to Nobbl.

## Run it on your computer

You need Node 22.13 or newer.

```bash
npm run seed:demo   # optional: invented sample clients, projects and demo owner accounts
npm start           # http://localhost:5173 and http://localhost:5173/login
```

To try it with sample data without touching your real database, point it at a separate file:

```bash
NOBBL_DB=data/demo.db npm run seed:demo
NOBBL_DB=data/demo.db npm start
```

The demo owner emails and password are at the top of `server/seed-demo.mjs`. They exist only in the demo database.

## Invoices

1. Fill in **Business and banking** in the CRM once: business details, bank, account holder, account number, branch code, SWIFT (optional) and days to pay. Invoices can't be sent until the banking details are in.
2. On a project, **Create invoice** and tick the unpaid payments to bill. You get a draft numbered `NBL-INV-YYYY-NNN`.
3. Edit the dates, lines and note while it's a draft. The preview beside it is the invoice as the client will see it, with a **How to pay** block holding your bank details and the invoice number as the payment reference.
4. **Print or save PDF** (one A4 page), attach it to **Email client**, then **Mark as sent**. Sending locks the invoice with the client and banking details of that moment, so a later bank change never alters an invoice already sent.
5. **Mark as paid** when the money arrives: the payments it billed are marked received on the project. A sent invoice can be voided but not deleted, so every number stays accounted for.

Every change to the banking details is written to the activity log with the owner who made it.

## Owner accounts

There is no sign-up page. Owners are added, and passwords reset, on the server:

```bash
npm run create-user -- someone@nobbl.com "Full Name"
```

It asks for the password twice, hidden. Without a terminal (some hosts' shells), pass it once in `NOBBL_PASSWORD`. Resetting a password signs that owner out everywhere.

## Security

- Passwords are hashed with scrypt and a per-owner salt. They are never stored or logged in plain text.
- Sessions are random 256-bit tokens in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production). The database keeps only a SHA-256 of each token. Sessions end after 12 hours, and changing a password ends every other session.
- Sign-in is rate-limited: 6 tries per email and 20 per IP address every 15 minutes. Wrong email and wrong password give the same answer.
- Every change needs the `X-Nobbl` header and a same-origin request, so another site can't make changes on an owner's behalf.
- The public quote form is limited to 5 requests an hour per IP, checks every field, and has a hidden field that catches bots.
- Strict security headers on every response: a Content Security Policy, no framing, `nosniff`, and HSTS in production.
- Only the files the site needs are served. `server/`, `data/`, `.git` and `package.json` are never sent.
- Everything shown in the CRM is escaped, so a quote request can't inject code into an owner's browser.

## Deploying

The site and the CRM need a host that runs Node and keeps a disk (the SQLite file). Netlify, Vercel or GitHub Pages alone can't run the CRM. Render works, as do Railway, Fly.io or any small VPS.

On Render:

1. New **Web Service** from this repo. Build command: none. Start command: `npm start`.
2. Environment: `NODE_ENV=production`, `NOBBL_DB=/var/data/nobbl.db`.
3. Add a **Disk** mounted at `/var/data` so the data survives restarts and deploys.
4. Open the service's **Shell** and create each owner: `NOBBL_PASSWORD='…' npm run create-user -- someone@nobbl.com "Full Name"`.
5. Point your domain at it. Render provides HTTPS, which the production cookie requires.

Back up the database by copying `nobbl.db` from the disk regularly.
