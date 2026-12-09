# BlockForge — setup on a new computer

Everything you need to get the site running from the zip. Takes about three minutes.

---

## 1. Install Node.js (the only requirement)

**You need Node.js version 22.5 or newer.** This is not optional — the app uses Node's
built-in SQLite database (`node:sqlite`), which does not exist in older versions. On Node 20 or
earlier the server will crash on startup with `Cannot find module 'node:sqlite'`.

Download the **LTS** build from **https://nodejs.org** and install it with all the default options.

| Platform | Notes |
|---|---|
| Windows | Run the `.msi`. Accept defaults. You do **not** need the "Tools for Native Modules" checkbox — this project has no native dependencies. |
| macOS | Run the `.pkg`, or `brew install node` |
| Linux | `sudo apt install nodejs npm` often installs an old version. Prefer https://github.com/nodesource/distributions or `nvm install --lts` |

**Verify it worked.** Open a terminal (Windows: press `Win+R`, type `cmd`, press Enter) and run:

```bash
node -v
```

You should see `v22.5.0` or higher — for example `v24.15.0`. If you see "command not found" or
"'node' is not recognized", close the terminal, open a new one, and try again. Node adds itself to
your PATH only for terminals opened *after* installation.

---

## 2. Unzip the project

Extract `blockforge.zip` anywhere you like — Desktop, Documents, a USB stick, it does not matter.
You will end up with a `blockforge` folder containing `server.js`, `package.json`, `public/`
and so on.

**Avoid folders synced by OneDrive or Dropbox.** They occasionally lock the database file while the
server has it open, which causes confusing errors. A plain folder like `C:\blockforge` is safest.

---

## 3. Start it

### The easy way

Double-click **`start.bat`** (Windows) or run **`./start.sh`** (macOS / Linux).

It checks your Node version, prepares the database the first time, and starts the server. A terminal
window opens and stays open — that window **is** the server. Closing it stops the site.

### The manual way

Open a terminal, move into the folder, and run:

```bash
npm start
```

On Windows, the quickest way to get a terminal in the right folder is to open the `blockforge`
folder in File Explorer, click the address bar, type `cmd`, and press Enter.

You should see:

```
  BlockForge is live
  Shop         http://localhost:3000
  Admin panel  http://localhost:3000/vault-7f3a91
```

Open **http://localhost:3000** in any browser. That is the site.

To stop the server, press `Ctrl+C` in that terminal, or just close the window.

---

## 4. Sign in

| Role | Where to sign in | Username | Password |
|---|---|---|---|
| Customer | http://localhost:3000/account.html | `CobbleCrafter` | `demo1234` |
| Primary admin | http://localhost:3000/vault-7f3a91 | `Notch_Admin` | `ForgeMaster#2024` |
| Staff admin | http://localhost:3000/vault-7f3a91 | `IronStaff` | `StaffKey#2024` |

Any of the 14 seeded customers works with `demo1234` — `EnderQueenX`, `RedstoneRae`, `DiamondDug`,
`PixelPax`, `NetherNoor`, `CreeperCass`, `ObsidianOmar`, `LapisLuca`, `SculkSam`, `GoldenGia`,
`MossyMick`, `AmethystAva`, `BedrockBea`.

**The admin panel is deliberately hidden.** Nothing on the public site links to it, its page is
stored outside the public folder, and its API returns `404` rather than `403` when you are not
signed in — so it does not reveal that it exists. Admin accounts are also rejected on the normal
customer login form, with the same "wrong username or password" message as any bad guess.

---

## 5. Before you present

Run this to wipe any test clicking and restore clean demo data:

```bash
npm run reset
```

Then start the server again. Takes two seconds and guarantees the stats, reviews and the one
pending order in the admin queue all look right.

**Other useful commands:**

| Command | What it does |
|---|---|
| `npm start` | Start the server |
| `npm run dev` | Start with auto-restart when you edit a file |
| `npm run reset` | Wipe and re-seed clean demo data |
| `npm run seed` | Seed without wiping (adds anything missing) |
| `npm run smoke` | Run 40 end-to-end checks against a running server |
| `npm run textures` | Regenerate the 24 block textures |

`npm run smoke` is worth running once on the new machine — if all 40 pass, everything works.
Start the server in one terminal, then run it in a second terminal.

---

## 6. A suggested demo route

A path through the site that shows every feature in about five minutes.

1. **Home** — stats, the live ticker of recent buyers, featured scripts.
2. **Shop** → filter by category, search, sort by price.
3. Open **GuardianCore** — full description, feature grid, verified-buyer reviews.
4. **Sign in** as `CobbleCrafter` / `demo1234`.
5. **Add to cart** → open the cart → pick a payment method → **Pay**.
6. The payment screen generates a reference like `BF-F29S-FQGM` with your account details.
   Press **I have paid** — note the message: *available within 24 hours, if longer post in
   #script-help*.
7. Open a **private/incognito window** and go to `http://localhost:3000/vault-7f3a91`.
   Sign in as `Notch_Admin` / `ForgeMaster#2024`.
   *(Use a separate window so you stay signed in as the customer in the first one — it makes the
   two sides of the flow much easier to show.)*
8. **Orders** → the order you just placed is waiting → **Verify & unlock**.
9. Back in the customer window → **Account → Library** → the file is there and downloads.
10. **Admin → Sales** → discount something → refresh the public **Sales** page, it is there.
    End the sale → refresh, it is gone.
11. **Admin → Users** → open a customer's *Scripts & locks* → lock one script → show that their
    download now fails → unlock it.
12. **Admin → Settings → Send a test alert** → scroll to the **outbox** to show the email and
    WhatsApp messages that were dispatched.
13. **Community** — channels, hashtags, likes, replies.
14. **Custom Scripts** — submit a brief, show it appear under **Admin → Requests**.

---

## 7. Showing it on a phone or another device

The server accepts connections from your whole network, so you can open the site on a phone over
the same wifi. Find your computer's local IP:

```bash
ipconfig
```

Look for **IPv4 Address** under your active adapter — something like `192.168.1.42`. On the phone,
open `http://192.168.1.42:3000`.

If it does not load, Windows Firewall is blocking it. The first time you run the server Windows
usually shows a prompt — tick **Private networks** and click **Allow access**. If you dismissed it,
re-run as administrator once and the prompt returns.

---

## 8. Optional configuration

Copy `.env.example` to `.env` and edit it. Everything in it is optional — the site runs fine
without a `.env` file at all.

### Change the hidden admin URL

**Do this before showing the site to anyone.** The default path is public knowledge now.

```
ADMIN_PANEL_PATH=/pick-something-nobody-will-guess
```

Treat it like a password. The new URL becomes `http://localhost:3000/pick-something-nobody-will-guess`.

### Change the admin password

Either sign in and change it, or set these **before the first `npm run reset`** (they only apply
when the database is created):

```
PRIMARY_ADMIN_USER=YourName
PRIMARY_ADMIN_EMAIL=you@yourdomain.com
PRIMARY_ADMIN_PASS=something-long-and-private
PRIMARY_ADMIN_WHATSAPP=+923001234567
```

### Run on a different port

If something else already uses port 3000:

```
PORT=8080
```

### Real email alerts

Without this, emails are *logged* to the admin outbox instead of sent — which is enough to
demonstrate the flow, and the dashboard marks them `SIMULATED` so it is honest about it.

For a Gmail account, turn on 2-factor authentication, create an **App Password** at
https://myaccount.google.com/apppasswords, and use that — not your normal Gmail password:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=your-16-character-app-password
SMTP_FROM=BlockForge <you@gmail.com>
```

### Real WhatsApp alerts

Three providers are supported. **CallMeBot** is free and takes two minutes — best for a demo:

1. Save `+34 644 51 95 23` to your phone's contacts as *CallMeBot*.
2. WhatsApp it the message: `I allow callmebot to send me messages`
3. It replies with your API key. Put it in `.env`:

```
WHATSAPP_PROVIDER=callmebot
CALLMEBOT_KEY=123456
```

Then set your number on the admin account — sign into the dashboard, go to
**Settings → Admin alerts → Extra WhatsApp numbers**, and enter it as `+923001234567`.
Hit **Send a test alert** to confirm.

For production, use the official APIs instead — `WHATSAPP_PROVIDER=meta` (WhatsApp Cloud API) or
`WHATSAPP_PROVIDER=twilio`. The required keys for each are listed in `.env.example`.

**Restart the server after editing `.env`** — it is read once at startup.

---

## 9. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Cannot find module 'node:sqlite'` | Node is older than 22.5. Run `node -v`, install the current LTS from nodejs.org, open a **new** terminal. |
| `'node' is not recognized` / `command not found` | Node is not installed, or the terminal was open before you installed it. Open a new terminal. |
| `EADDRINUSE: address already in use :::3000` | Another program — probably an old copy of this server — holds port 3000. Close it, or set `PORT=8080` in `.env`. On Windows you can force it: `taskkill /F /IM node.exe` |
| Page loads but the fonts look plain | The pixel fonts come from Google Fonts and need internet. Everything still works, it just looks less Minecraft. Load the site once on wifi and the browser caches them. |
| Block textures missing | Run `npm run textures` to regenerate them. |
| `Access denied` at the admin panel | You are using a customer account. Admin accounts are separate — see the table in section 4. |
| `Locked out. Try again in 10 minutes.` | The brute-force guard tripped after 6 failed admin logins. Restart the server to clear it immediately. |
| Download says "file is not on the server yet" | The deliverable zips are missing from `storage/scripts/`. Run `npm run reset` to regenerate them. |
| Stats and reviews look wrong after testing | `npm run reset` |
| Nothing loads at all | Check the terminal running the server — the error is printed there. |

---

## 10. What is in the folder

```
server.js          the web server; the hidden admin path is set here
package.json       scripts and the two dependencies
start.bat          Windows launcher
start.sh           macOS / Linux launcher
.env.example       copy to .env to configure anything

src/               backend
  db.js            database schema and settings
  auth.js          passwords and sessions
  notify.js        email + WhatsApp fan-out
  util.js          pricing, sale expiry, email masking
  seed.js          builds the demo world
  routes/          the API

private/
  dashboard.html   the admin panel - deliberately outside public/

public/            the storefront (every page and its script)
  css/mc.css       the Minecraft design system
  assets/tex/      24 generated block textures

tools/
  gen-textures.js  regenerates the textures
  smoke.js         the 40 end-to-end checks

storage/
  scripts/         the files customers download
  proofs/          uploaded payment receipts

data/              the SQLite database (created on first run)
node_modules/      dependencies, already included - no internet needed
```

`data/` and `node_modules/` are rebuilt automatically, so you never need to back them up.
Everything that matters is the source files plus `storage/`.
