# BlockForge

A Minecraft-themed marketplace for selling server scripts and plugins — storefront, community forum,
custom-work intake, manual payment flow and a hidden admin dashboard.

Everything is pixel-rendered: 24 procedurally generated 16×16 block textures, Minecraft GUI panels,
bevelled buttons, inventory slots, item rarity colours, heart ratings and a hotbar for navigation.

**New to this machine? Read [SETUP.md](SETUP.md)** — it covers installing Node, running the app,
configuring email and WhatsApp, and a suggested demo route.

---

## Run it

```bash
npm install
npm run seed
npm start
```

Or double-click `start.bat` (Windows) / run `./start.sh` (macOS, Linux), which does all three.

| | |
|---|---|
| Shop | http://localhost:3000 |
| Admin dashboard | http://localhost:3000/vault-7f3a91 |

Node 22.5+ required. The [Vercel deployment guide](VERCEL.md) covers Supabase, admin setup, and
the Stripe test webhook.

### Demo accounts

| Role | Sign in | Credentials |
|---|---|---|
| Primary admin | `/vault-7f3a91` only | `Notch_Admin` / `ForgeMaster#2024` |
| Staff admin | `/vault-7f3a91` only | `IronStaff` / `StaffKey#2024` |
| Customer | `/account.html` | `CobbleCrafter` / `demo1234` |

Any seeded customer works with `demo1234` — `EnderQueenX`, `RedstoneRae`, `DiamondDug`, and so on.

```bash
npm run reset   # wipe and re-seed for a clean demo
npm run smoke   # 40 end-to-end checks against a running server
```

### Stripe Test checkout

Set `STRIPE_TEST_MODE=1`, `STRIPE_SECRET_KEY` to a Stripe test secret key, and
`STRIPE_RETURN_ORIGIN` to the storefront origin. Leave `SAFEPAY_SANDBOX` off.
For a local test on port 3000, use `http://localhost:3000` and forward Stripe events with the
[Stripe CLI](https://docs.stripe.com/stripe-cli):

```bash
stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired --forward-to localhost:3000/api/payments/stripe/webhook
```

Set `STRIPE_WEBHOOK_SECRET` to the signing secret printed by the CLI, then start the app. To
create demo accounts and products in local Stripe mode, run `npm run seed` with
`STRIPE_TEST_MODE=1`. Stripe's local test data is stored under `data/stripe-test/`.

### Safepay Sandbox checkout

Create a sandbox merchant account and set `SAFEPAY_API_KEY`, `SAFEPAY_MERCHANT_SECRET`,
`SAFEPAY_WEBHOOK_SECRET`, and `SAFEPAY_RETURN_ORIGIN` in your local `.env` or deployment
environment. Use the storefront's HTTPS origin for returns. Register
`https://your-store.example/api/payments/safepay/webhook` in Safepay's sandbox dashboard.
The webhook must be reachable by Safepay and verifies the signature with your webhook secret.
[Safepay Sandbox API settings](https://sandbox.api.getsafepay.com/dashboard/developers/api)

```bash
npm ci
SAFEPAY_SANDBOX=1 npm run seed
SAFEPAY_SANDBOX=1 npm run dev
```

Sign in as a customer, add a script to the cart, then choose **Continue to Safepay** and
**Pay with Safepay**. Complete the provider's sandbox checkout with a Safepay test card.
The signed payment confirmation unlocks the ZIP on the order page and in the customer's Library.
Sandbox orders use PKR and store their data and files under `data/safepay-sandbox/`.
The app uses Safepay's sandbox host for this integration.

---

## Pages

| Page | What it does |
|---|---|
| `/` | Hero, live stats, rolling ticker of recent buyers, featured scripts, sale row, review wall |
| `/scripts.html` | Full catalogue with search, category filters and sorting |
| `/script.html?s=slug` | Detail page: description, feature grid, install notes, verified-buyer reviews, buy box |
| `/sales.html` | Only what is discounted right now, driven by the same record the shop reads |
| `/community.html` | Discord-style forum: channels, #hashtags, likes, threaded replies, member list |
| `/custom.html` | Custom-script brief that fans out to every admin, plus your own request tracker |
| `/cart.html` | Chest-GUI cart and payment-method picker |
| `/order.html?ref=` | Generated payment instructions, "I have paid", progress timeline |
| `/account.html` | Library, orders, alerts, profile. Customers see nothing else |
| `/faq.html` | How the manual payment flow works |

---

## How selling works

1. **Cart** — a customer adds scripts. The cart lives server-side, so it follows them between devices.
2. **Pay** — checkout snapshots today's prices into an order and issues a reference like `BF-F29S-FQGM`,
   then shows your bank / Easypaisa / PayPal / USDT details. No card form exists anywhere on the site.
3. **Report** — the customer presses **I have paid** and can attach a transaction ID and a receipt image.
   They immediately see: *payment received, your scripts will be available within 24 hours; if it takes
   longer, post in #script-help with your reference.*
4. **Alert** — that press fans out to **every admin account** at once: email, WhatsApp and an in-app
   notification. Extra addresses and numbers can be added in Settings.
5. **Unlock** — an admin verifies from the dashboard. Entitlements are created, the customer is emailed
   and notified, and the download unlocks.

Every message is written to an **outbox** table first, so the dashboard shows exactly what was dispatched
and whether it sent, failed or was simulated. With no SMTP or WhatsApp provider configured the system
still works end to end — messages are logged rather than sent, which makes it demonstrable offline.

### Wiring up real notifications

Copy `.env.example` to `.env`. Full walkthrough in [SETUP.md](SETUP.md) section 8.

- **Email** — set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`. A Gmail App Password works.
- **WhatsApp** — set `WHATSAPP_PROVIDER` to one of:
  - `callmebot` — free, personal numbers, one `CALLMEBOT_KEY`. Fastest to demo.
  - `meta` — WhatsApp Cloud API, needs `META_WA_TOKEN` and `META_WA_PHONE_ID`.
  - `twilio` — needs `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_WA_FROM`.

Both can also be set from the dashboard (Settings → Admin alerts), and **Send a test alert** proves the
wiring in one click.

---

## Admin dashboard

Reachable **only** at `ADMIN_PANEL_PATH` (default `/vault-7f3a91`). It is not linked from anywhere on the
public site, `dashboard.html` is stored outside the public folder, and every admin API route returns
**404** — not 403 — without an admin session, so the panel does not announce its own existence.

The two login surfaces are separate on purpose:

- An **admin account cannot sign in through the public form** — it returns the same "wrong username or
  password" as any bad credential, so admin emails cannot be probed from the storefront.
- A **customer account cannot sign in at the admin terminal.**
- Admin sessions use their own cookie and expire after 24 hours; customer sessions last 30 days.
- Changing someone's role invalidates all of their existing sessions immediately.

| Tab | What it covers |
|---|---|
| Overview | Queue counts, revenue all-time and 30-day, best sellers, live audit trail |
| Orders | Verify or reject payments, view uploaded receipts, unlock in one click |
| Scripts | Create, edit, retire and delete scripts; edit features; upload the deliverable file |
| Sales | Discount or un-discount anything; the public Sales page follows instantly |
| Users | Search, suspend, grant scripts, **lock or unlock one script for one customer**, appoint admins |
| Requests | Custom-work briefs with status and quoting; the customer is emailed on quote or decline |
| Community | Pin, hide or delete posts and replies; post a pinned announcement |
| Settings | Storefront copy, payment accounts, alert routing, SMTP, notification outbox |
| Logs | Full audit log of every admin action |

**Only the primary admin can appoint or remove admins.** Staff admins can do everything else — verify
payments, manage the catalogue, moderate — but the role controls are hidden and the API refuses them
with 403. The primary admin cannot be demoted or suspended by anyone.

### Sales stay in sync automatically

There is no separate sale catalogue. `/api/sales` reads the same `scripts` rows the shop does, filtered on
`on_sale = 1 AND sale_cents < price_cents AND (sale_ends IS NULL OR sale_ends > now)`. Ending a sale in the
dashboard removes the script from the Sales page on the next request; a sale with an end date expires by
itself. The smoke test asserts both directions.

### Per-user script locks

An admin can lock a single script for a single customer without touching their other purchases. The item
stays in their library marked **LOCKED BY ADMIN**, the download returns 403, and the customer gets a
notification. Unlocking restores it. Used for chargebacks, licence disputes or refunds in progress.

---

## Trust surface

Because a manual payment flow asks buyers to send money before they receive anything, the storefront is
built to earn that:

- A rolling ticker of **real recent purchases** — usernames shown, emails masked to `c****r@example.com`.
- Reviews are restricted to **verified buyers** — the API refuses a review from anyone without an
  entitlement, and every review carries a VERIFIED BUYER badge.
- Live counters for scripts, customers, deliveries, downloads and average rating, all read from the database.
- An explicit 24-hour promise with a named escalation path, repeated at checkout, on the order page and in the footer.
- The community forum is public and unfiltered, so prospective buyers can see real support happening.

---

## Layout

```
server.js               express app, hidden admin mount, static hosting
start.bat / start.sh    one-click launchers
src/
  db.js                 schema, migrations, settings, audit helper
  auth.js               scrypt passwords, dual-scope sessions, rate limiting
  notify.js             email + WhatsApp fan-out with an outbox log
  util.js               pricing, sale expiry, email masking, tag parsing
  seed.js               demo world: 14 scripts, 16 users, orders, reviews, forum
  routes/
    auth.js catalog.js shop.js community.js custom.js admin.js
private/
  dashboard.html        admin SPA - never served from the public root
public/
  *.html                storefront pages
  css/mc.css            the Minecraft design system
  js/*.js               one file per page + shared app.js
  assets/tex/*.svg      24 generated 16x16 block textures
tools/
  gen-textures.js       regenerates the textures (npm run textures)
  smoke.js              end-to-end test (npm run smoke)
storage/
  scripts/              deliverable files customers download
  proofs/               uploaded payment receipts
data/blockforge.db      SQLite database
```

### Typography

Display type is **Jersey 25**, a pixel face with correct glyphs at small sizes; body copy is **Inter**.
Both load from Google Fonts. Without internet the site falls back to a system stack — everything still
works, it just looks less Minecraft. Load the site once before presenting if the venue's wifi is unreliable.

### Notes

- Passwords use `scrypt` from Node's crypto module; no password is ever stored or logged in plain text.
- Uploaded receipts and script files are validated by MIME type and capped at 4 MB and 25 MB.

### If you would rather use Tebex

The payment step is isolated: `POST /api/checkout` creates the order and `POST /api/orders/:ref/claim`
marks it as reported. Swapping in Tebex means pointing checkout at a Tebex basket and calling the existing
verify path from their webhook instead of from the dashboard button. Nothing else — entitlements, library,
downloads, notifications — needs to change.
