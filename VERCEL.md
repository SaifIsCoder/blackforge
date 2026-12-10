# Deploy Blackforge to Vercel with Supabase and Stripe Test

This deployment uses Supabase PostgreSQL for accounts, sessions, products, orders, and download
permissions. A private Supabase Storage bucket holds uploaded scripts and receipts. Stripe Test
handles checkout in USD. A verified Stripe webhook unlocks the buyer's downloads.

Use a fresh Supabase project for this test storefront. Existing SQLite and Turso data stay in their
original databases. Add sandbox products and files through the deployed dashboard.

## 1. Push the code to GitHub

Use Node.js 22.5 or later. Push the branch you want to deploy after reviewing and committing the
changes. The repository ignores the private environment files, local databases, and uploaded files.

## 2. Create your Supabase project and admin

1. Create a project on the [Supabase Free plan](https://supabase.com/pricing). Save the project
   database password privately.
2. Open **Connect → Session pooler** and copy the PostgreSQL URI on port **5432**. Replace
   `[YOUR-PASSWORD]` with your database password, URL-encoded if it contains special characters.
   Blackforge uses the session pooler so each connection keeps its private schema search path.
3. Under **Storage**, create a bucket named `blackforge-private`. Leave **Public bucket** off.
4. Copy the **Project URL** and the **secret key** from **Settings → API Keys**. A legacy
   `service_role` key also works. Keep that key on the server.

In your local checkout, copy [the setup template](.env.supabase.example) to `.env.supabase` and
fill in the values:

| Variable | Value |
| --- | --- |
| `SUPABASE_DB_URL` | The Session pooler URI with your database password |
| `PRIMARY_ADMIN_USER` | Your chosen admin username, 3–16 letters, numbers, or underscores |
| `PRIMARY_ADMIN_EMAIL` | Your admin email |
| `PRIMARY_ADMIN_PASS` | Your chosen unique password, at least 16 characters |

From the repository root on your computer, run:

```bash
npm ci
node --env-file=.env.supabase tools/setup-admin.js
```

The command initializes the private `blackforge` database schema and prints
`Primary admin created.` on the first run. The admin variables are only needed for this command.
Keep them out of Vercel. Run the demo seed only against local SQLite.

## 3. Import the project into Vercel

1. Open the [Vercel dashboard](https://vercel.com/dashboard), then select **Add New → Project**.
   Import the GitHub repository and select the branch containing these changes. Use the repository
   root and the **Other** framework preset. Leave the build command and output directory unset.
   Vercel uses the Node function configured in `vercel.json`.
2. Add the variables below in **Settings → Environment Variables** for the test project's deployment.
   Set the Stripe key from Stripe's test mode or a Stripe Sandbox.

| Variable | Value |
| --- | --- |
| `SUPABASE_DB_URL` | The Session pooler URI from step 2 |
| `SUPABASE_URL` | The Supabase project URL, e.g. `https://your-project.supabase.co` |
| `SUPABASE_SECRET_KEY` | The Supabase server secret key |
| `SUPABASE_STORAGE_BUCKET` | `blackforge-private`, or the name you chose |
| `ADMIN_PANEL_PATH` | `/vault-` followed by your own long random string |
| `STRIPE_TEST_MODE` | `1` |
| `STRIPE_SECRET_KEY` | Your Stripe secret key beginning with `sk_test_` |
| `SAFEPAY_SANDBOX` | `0` if this variable is set in your project |

3. Deploy and copy your stable public HTTPS domain from **Settings → Domains**. Stripe needs to
   deliver webhooks to this domain without a Vercel sign-in. Test checkout becomes available after
   adding the remaining Stripe settings in the next step.

## 4. Register the Stripe test webhook

In the [Stripe test dashboard](https://dashboard.stripe.com/test/webhooks), create a webhook
destination. If your Vercel domain is `https://example.vercel.app`, the endpoint is:

```text
https://example.vercel.app/api/payments/stripe/webhook
```

Subscribe to these Checkout Session events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`

Copy the destination's signing secret and add the last two Vercel variables:

| Variable | Value |
| --- | --- |
| `STRIPE_WEBHOOK_SECRET` | The test webhook signing secret beginning with `whsec_` |
| `STRIPE_RETURN_ORIGIN` | Your Vercel HTTPS origin, without a path |

Redeploy from **Deployments → latest deployment → Redeploy**.

## 5. Verify successful and declined payments

1. Open your admin dashboard at your deployed domain plus `ADMIN_PANEL_PATH`. Create a test
   product priced at $0.50 or higher and upload a ZIP. Vercel dashboard uploads support up to 3 MB
   per file.
2. In a private browser window, create a customer account and add the product to the cart.
   Choose **Continue to Stripe**, then **Pay with Stripe**.
3. Use Stripe's test card `4242 4242 4242 4242` with a future expiration and any three-digit CVC.
   After payment, check for **Paid and unlocked** and download the ZIP from the order or Library.
4. For a separate order, try Stripe's decline card `4000 0000 0000 0002`. The order should stay
   unpaid and the download locked.
5. If a successful payment stays pending, inspect the Stripe event delivery and Vercel function
   logs. Verify the exact endpoint and signing secret. Use a new purchase created through
   Blackforge for an end-to-end test so the Stripe session matches a stored order.

The current Stripe integration runs in test mode. Keep the Supabase project, products, and
credentials separate from a real storefront.

## Other supported storage

Existing Turso and private Vercel Blob deployments can continue using `TURSO_DATABASE_URL`,
`TURSO_AUTH_TOKEN`, and `BLOB_READ_WRITE_TOKEN`. Supabase settings take precedence when configured.
