# Deploy Blackforge to Vercel

This deployment runs the Express app on Vercel. Turso stores accounts, sessions, products, orders
and download permissions. A **private** Vercel Blob store holds scripts and receipts. The app checks
the customer's permission before streaming a script.

The steps below use **Safepay Sandbox** and PKR. Use a fresh Turso database for this test storefront.
Your local SQLite data stays on your computer. Add products and files through the deployed dashboard.

## 1. Push the code to GitHub

Use Node.js 22.5 or later for local commands. From the Blackforge repository, review the changes,
commit them, and push the branch you want to deploy:

```bash
git status --short
git add -A
git commit -m "Prepare Blackforge for Vercel"
git push -u origin HEAD
```

The repository ignores `.env`, local databases, and uploaded files. Keep your merchant and database
credentials out of Git.

## 2. Create the database and first admin

Create a database in [Turso](https://app.turso.tech/). Copy its database URL and create a database
auth token with read and write access. With the Turso CLI, the commands are:

```bash
turso db create blackforge-sandbox
turso db show blackforge-sandbox --url
turso db tokens create blackforge-sandbox
```

In your local checkout, copy the [Turso template](.env.turso.example) to a private `.env.turso` file
if you don't already have one:

```bash
cp .env.turso.example .env.turso
```

Fill in the Turso URL and token. Pick a unique admin username, email and password of at least
16 characters. Git ignores `.env.turso`.

Run these commands from the repository root on your computer:

```bash
npm ci
node --env-file=.env.turso tools/setup-admin.js
```

The command creates the schema and a single primary admin, and can be run again without changing
an existing primary admin. The admin credentials are used only by this command. The deployment
uses the password hash stored in Turso, so leave these three `PRIMARY_ADMIN_*` variables out of Vercel.
Use `npm run seed` only with a local database for the demo.

## 3. Create the Vercel project and connect storage

1. In the [Vercel dashboard](https://vercel.com/dashboard), select **Add New → Project** and import
   the GitHub repository. Select the branch you pushed as the production branch if it differs from
   the project's default.
2. Use the repository root and the **Other** framework preset. Keep the build command and output
   directory unset. Vercel reads `vercel.json` and uses the function in `api/index.js`. Use Node.js 22.x
   or 24.x.
3. Add the values below in **Environment Variables** during import or under **Settings →
   Environment Variables** after the project is created. Target the **Production** environment
   of this test project. Use a private custom admin path.

   | Variable | Value |
   | --- | --- |
   | `TURSO_DATABASE_URL` | The Turso database URL from step 2 |
   | `TURSO_AUTH_TOKEN` | Its read/write database token |
   | `ADMIN_PANEL_PATH` | A custom path such as `/vault-` followed by a long random string |
   | `SAFEPAY_SANDBOX` | `1` |
   | `SAFEPAY_API_KEY` | Your Safepay Sandbox API key |
   | `SAFEPAY_MERCHANT_SECRET` | Your Safepay Sandbox merchant secret |

4. If needed, finish the import first to create the project. The app needs Blob to serve requests.
   Open **Storage**, create a **private** Blob store, and connect it to this project in the same
   environment. Verify that Vercel added `BLOB_READ_WRITE_TOKEN` to the project.
5. After adding the variables, go to **Deployments** and select **Redeploy** from the latest
   deployment's menu. Copy the stable public HTTPS domain from
   **Settings → Domains**. Safepay must be able to reach that domain without a Vercel sign-in.
   Use the stable domain for return URLs and webhooks rather than a URL that changes per deployment.

## 4. Register the Safepay webhook

In the [Safepay Sandbox dashboard](https://sandbox.api.getsafepay.com/dashboard/home), open
**Developers → Webhooks** and select **Create endpoint**. If your actual Vercel domain is
`https://example.vercel.app`, enter:

```text
https://example.vercel.app/api/payments/safepay/webhook
```

Enable payment completion notifications for that endpoint if the dashboard asks you to select events.
Copy the endpoint's signing secret. Add these last two Vercel environment variables, then redeploy:

| Variable | Value |
| --- | --- |
| `SAFEPAY_RETURN_ORIGIN` | The storefront origin, e.g. `https://example.vercel.app`, without a path |
| `SAFEPAY_WEBHOOK_SECRET` | The Safepay endpoint's signing secret |

## 5. Verify a purchase

1. Visit your storefront and open the full admin URL using your `ADMIN_PANEL_PATH`. Sign in with
   the primary admin created in step 2.
2. In **Scripts**, create a product with a positive PKR price and upload a test ZIP. The deployed
   upload limit is **3 MB** per script or receipt through the dashboard because Vercel limits
   request size. Existing local upload limits are 25 MB for scripts and 4 MB for receipts.
3. Open a private browser window, create a customer account, and add the test product to the cart.
   Choose **Continue to Safepay**, then **Pay with Safepay**. Use a sandbox test card from Safepay.
4. After payment, check that the order reads **Paid and unlocked** and that **Download** returns the
   uploaded ZIP. Confirm the product also appears in the customer's Library. No admin action is needed.
5. If the order still awaits payment, check the webhook delivery history on Safepay and the Vercel
   function logs. A 403 means the signature was rejected. Vercel authentication on the webhook
   URL can also prevent delivery. Check that the webhook secret is from this sandbox endpoint,
   that you redeployed after updating the variables, and that the URL is the public domain.

Safepay Sandbox uses test payments. Keep this storefront and its test orders separate from a live
merchant launch.
