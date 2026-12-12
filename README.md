# BlockForge

A Minecraft-themed marketplace for selling server plugins — storefront, community forum,
private custom development, automated test checkout and a hidden admin dashboard.

Everything is pixel-rendered: 24 procedurally generated 16×16 block textures, Minecraft GUI panels,
bevelled buttons, inventory slots, item rarity colours, heart ratings and a hotbar for navigation.

## Run it

Use Node.js 24.x and a disposable checkout for the demo. Startup applies migrations automatically.
Back up the database and private files before using an existing store.

```sh
npm ci
npm test
```

For a new private demo only, set BLOCKFORGE_ENV=test, run `npm run seed` and then `npm start`.
Use the same environment and provider flags for every command. Do not seed a shared deployment.
For Stripe Test, set `BLOCKFORGE_ENV=test`, `STRIPE_TEST_MODE=1`, a test-only `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET` and `STRIPE_RETURN_ORIGIN`. Use a dedicated test database and storage bucket.
There is no manual fallback. Live checkout remains disabled.

### Demo accounts

| Role | Sign in | Credentials |
|---|---|---|
| Primary admin | `/vault-7f3a91` only | `Notch_Admin` / `ForgeMaster#2024` |
| Staff admin | `/vault-7f3a91` only | `IronStaff` / `StaffKey#2024` |
| Customer | `/account.html` | `CobbleCrafter` / `demo1234` |

Use demo credentials only on an isolated machine with synthetic data.

## Workflows

- Browse `/plugins.html` and `/plugin.html?s=slug`. Existing script URLs and JSON fields remain valid.
- Use the cart and a saved order to open Stripe Test. Payment requires a signed provider event
  or matching server-side session lookup. Historical manual orders are read-only.
- At `/custom.html#mine`, open a private conversation. Propose or counter terms, agree on a version,
  pay the saved order and review deliveries. The proposed 48-hour full payment policy is test-only.
- Staff use the configured private dashboard to manage plugin files, galleries, prices, sales and
  customer access. Open Requests for assignment, negotiation, work queues and delivery history.
- Community, reviews, account notifications and the library retain their existing entry points.

## Testing

`npm test` runs disposable SQLite checks. `npm run smoke` uses the same isolated harness.
Set PG_BIN to a local PostgreSQL bin directory and CHROME_PATH to a Chrome executable,
then run `npm test -- --postgres` for both engines and headless browser workflows. The test runner
does not read project environment files. It creates loopback servers and a temporary database cluster.
Signed fixtures exercise application behavior without provider credentials.

## Vercel build check

On Linux x64 with Node 24.x, the Vercel CLI and local project settings, run
`vercel build --prod --standalone` followed by `node tools/check-vercel-build.js`.
The checker inspects the packaged function, routes and static files without starting the server.
Hosted testing still requires a dedicated Supabase project, private storage, a custom admin path,
an HTTPS return origin and a Stripe Test webhook at `/api/payments/stripe/webhook`.
