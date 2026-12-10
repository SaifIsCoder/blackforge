'use strict';
/* Seeds a believable demo world: catalogue, customers, paid orders, reviews,
   community chatter and a couple of custom requests.  `npm run reset` wipes first. */
try { process.loadEnvFile(); } catch {}

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { db, all, get, run, tx, setSetting, STORAGE_DIR, remoteDatabase } = require('./db');
const { hashPassword } = require('./auth');
const { slugify, makeRef } = require('./util');

if (remoteDatabase) throw new Error('Demo seed/reset is local only. Use npm run setup:admin for a shared database.');

const RESET = process.argv.includes('--reset');
const SCRIPT_DIR = path.join(STORAGE_DIR, 'scripts');
fs.mkdirSync(SCRIPT_DIR, { recursive: true });

/* ---------- minimal store-only ZIP writer, so downloads are real files ---------- */
function zipOf(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() / 2)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const crc = zlib.crc32 ? zlib.crc32(data) : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc >>> 0, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += local.length + nameBuf.length + data.length;
  }

  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

/* ---------- catalogue ---------- */
const SCRIPTS = [
  {
    title: 'GuardianCore', category: 'anti-cheat', icon: 'diamond', rarity: 'legendary',
    price: 34.99, featured: 1, version: '4.2.1', platform: 'Paper / Purpur',
    tagline: 'Movement, combat and packet checks that catch cheaters without punishing lag.',
    description: `GuardianCore is a full anti-cheat built for servers that actually have players on them. Every check runs off the main thread and is tuned against real latency instead of a lab environment, so legitimate players on 250ms connections stop getting flagged.

Sixty-one checks cover movement (fly, speed, step, no-slow), combat (reach, aim, auto-clicker, killaura), world interaction (nuker, fast-break, scaffold) and packet integrity. Every flag is scored, and only a sustained pattern triggers an action, so one lag spike never bans a paying player.

The bundled dashboard replays the last ten seconds of a flagged player's movement so your staff can judge for themselves before swinging the ban hammer.`,
    install_notes: 'Drop the jar into /plugins, restart once, then run /gc setup. The wizard detects your server software and writes a tuned config. No database required for under 500 players.',
    features: [
      { icon: 'redstone', title: '61 checks, all async', body: 'Movement, combat, packet and world checks that never touch the main thread.' },
      { icon: 'lapis', title: 'Lag-aware scoring', body: 'Flags decay with ping and TPS, so high-latency players are not punished for their connection.' },
      { icon: 'gold', title: 'Replay viewer', body: 'Rewind ten seconds of any flagged player before you decide.' },
      { icon: 'emerald', title: 'Punishment ladder', body: 'Warn, kick, temp-ban, ban. Fully scriptable per check and per world.' },
      { icon: 'iron', title: 'Zero false-ban policy', body: 'Ships in observe-only mode so you can tune before it acts.' },
    ],
  },
  {
    title: 'EchoQuests', category: 'gameplay', icon: 'emerald', rarity: 'epic',
    price: 24.99, sale: 16.99, featured: 1, version: '3.0.4',
    tagline: 'A branching quest engine your builders can author without touching code.',
    description: `EchoQuests turns quest design into something a builder can do in-game. Point at a mob, an NPC or a chest, run /quest bind, and you have an objective. Chain objectives into branches, gate them behind items, permissions, worlds or previous quests, and the engine handles the rest.

Quests persist per player across restarts and server hops. The included proxy module keeps progress in sync across a BungeeCord or Velocity network, so a player who starts a quest on Survival can finish it on Skyblock.

Dialogue supports MiniMessage formatting, typewriter pacing, player choices and conditional branches. Rewards can be items, commands, economy, permissions or another quest.`,
    install_notes: 'Requires Java 17+. For networks, also install echoquests-proxy.jar on your Velocity/Bungee instance and point both at the same MySQL database.',
    features: [
      { icon: 'grass_top', title: 'In-game authoring', body: 'Build entire quest lines with commands. Nobody needs to open a YAML file.' },
      { icon: 'amethyst', title: 'Branching dialogue', body: 'Player choices, conditions and consequences with MiniMessage formatting.' },
      { icon: 'lapis', title: 'Cross-server progress', body: 'Velocity and BungeeCord module keeps quest state in sync network-wide.' },
      { icon: 'gold', title: '40 reward hooks', body: 'Items, commands, economy, permissions, or chain straight into the next quest.' },
    ],
  },
  {
    title: 'VaultKeeper', category: 'economy', icon: 'gold', rarity: 'epic',
    price: 19.99, featured: 1, version: '2.8.0',
    tagline: 'Economy, player shops and a tax system that keeps inflation under control.',
    description: `Most economy plugins hand out money and hope for the best. VaultKeeper models the whole loop: earning, spending, and the sinks that pull currency back out of circulation.

Player shops are chest-based, searchable from a global menu, and support buy orders as well as sell offers. Shop rent, transaction tax and an optional wealth tax all feed a configurable sink so your economy does not drown in diamonds by month three.

The admin dashboard graphs total money supply, velocity and the top holders, so you can see inflation coming before your players do.`,
    install_notes: 'Hooks Vault automatically. Migrate from Essentials Economy with /vk import essentials. Back up first - the importer is one-way.',
    features: [
      { icon: 'emerald', title: 'Chest shops with buy orders', body: 'Players post what they want to buy, not just what they are selling.' },
      { icon: 'redstone', title: 'Inflation controls', body: 'Transaction tax, shop rent and wealth tax feed a configurable currency sink.' },
      { icon: 'lapis', title: 'Money supply graphs', body: 'Watch velocity and distribution from the admin dashboard.' },
      { icon: 'iron', title: 'Vault + PlaceholderAPI', body: 'Drops into an existing stack without a migration weekend.' },
    ],
  },
  {
    title: 'SkyPlots', category: 'gamemode', icon: 'end_stone', rarity: 'legendary',
    price: 39.99, version: '5.1.2', platform: 'Paper',
    tagline: 'A skyblock core that survives 300 concurrent islands without eating your TPS.',
    description: `SkyPlots is a complete skyblock gamemode: island creation, borders, upgrades, coop, levels, missions and a top-islands leaderboard, all built on an async world engine that generates and unloads islands without stalling the main thread.

Islands are stored as region slices rather than whole worlds, so 300 active islands cost roughly what 12 worlds would under the naive approach. Deleting an island is instant and reclaims disk immediately.

The level calculator runs on a worker pool and caches per-chunk, so a full recalculation of a large island takes milliseconds instead of freezing the server.`,
    install_notes: 'Needs a dedicated world named skyplots_world. Run /sp generate on first boot. Allocate at least 4GB heap for 100+ islands.',
    features: [
      { icon: 'diamond', title: 'Region-sliced islands', body: '300 islands for the cost of a dozen worlds. Instant deletion, instant reclaim.' },
      { icon: 'emerald', title: 'Async level engine', body: 'Per-chunk caching means recalculation never blocks the tick loop.' },
      { icon: 'gold', title: 'Missions and upgrades', body: 'Island levels, member slots, generator tiers, crop growth multipliers.' },
      { icon: 'amethyst', title: 'Coop and roles', body: 'Owner, co-owner, member, visitor - each with granular permissions.' },
      { icon: 'lapis', title: 'Leaderboards', body: 'Top islands by level, value and activity, updated on a schedule you set.' },
    ],
  },
  {
    title: 'CrateForge', category: 'gameplay', icon: 'amethyst', rarity: 'rare',
    price: 14.99, sale: 9.49, version: '2.3.7',
    tagline: 'Crates, keys and animated openings that do not lag the server.',
    description: `CrateForge gives you eight opening animations (roulette, csgo-style, cascade, firework, wheel, chest-burst, void-pull and instant), weighted loot tables with guaranteed-drop pity counters, and a preview GUI so players can see exactly what is inside before they spend.

Every animation is rendered client-side through packets. A hundred players opening crates at once costs the server almost nothing.

Keys can be physical items, virtual balances or both, and the milestone system rewards players for their tenth, fiftieth and hundredth opening.`,
    install_notes: 'Place the jar, restart, then /crate create <name>. Loot tables live in /plugins/CrateForge/crates/ as readable YAML.',
    features: [
      { icon: 'gold', title: '8 packet-based animations', body: 'Client-side rendering keeps the server tick free.' },
      { icon: 'diamond', title: 'Pity counters', body: 'Guarantee a rare drop after N openings so players never feel cheated.' },
      { icon: 'emerald', title: 'Preview GUI', body: 'Full odds shown up front. Builds trust and cuts support tickets.' },
      { icon: 'redstone', title: 'Virtual + physical keys', body: 'Sell keys from your web store or hand them out in-game.' },
    ],
  },
  {
    title: 'MobArchitect', category: 'gameplay', icon: 'netherrack', rarity: 'epic',
    price: 27.99, sale: 18.99, version: '3.4.0',
    tagline: 'Design custom mobs, bosses and multi-phase fights from a GUI.',
    description: `MobArchitect is a visual editor for custom entities. Set health, damage, armour, movement, model and drops, then attach behaviours from a library of ninety: charge, summon, leap, ground-slam, projectile volley, teleport, enrage, heal-on-hit and more.

Bosses support phases with their own behaviour sets and transition triggers, plus a boss bar that reflects the current phase. Spawner rules can be biome-gated, time-gated, y-level-gated or driven by a command.

The pathfinding rewrite means custom mobs stop getting stuck on fences, which is more than can be said for vanilla.`,
    install_notes: 'Optional ModelEngine hook for custom models. Works standalone with vanilla entity types.',
    features: [
      { icon: 'redstone', title: '90 behaviours', body: 'Compose attacks and reactions without writing a line of code.' },
      { icon: 'obsidian', title: 'Multi-phase bosses', body: 'Each phase gets its own stats, abilities and boss bar segment.' },
      { icon: 'emerald', title: 'Smart spawn rules', body: 'Biome, time, y-level, moon phase, or trigger it from a command.' },
      { icon: 'iron', title: 'Rewritten pathfinding', body: 'Custom mobs navigate fences, stairs and doors properly.' },
    ],
  },
  {
    title: 'AuctionHall', category: 'economy', icon: 'iron', rarity: 'rare',
    price: 17.99, version: '1.9.3',
    tagline: 'A player auction house with bidding, buyouts and a searchable history.',
    description: `AuctionHall gives players a global marketplace with timed auctions, instant buyouts, and a bid history that makes price discovery possible. Listings are searchable by material, enchantment, name and price range.

Expired listings return to a collection box rather than vanishing, and every transaction is logged so you can settle disputes with a command instead of a guess.

The anti-scam layer blocks listings priced far outside the rolling market average and flags them for staff review.`,
    install_notes: 'Requires Vault and an economy plugin. MySQL recommended above 200 concurrent listings.',
    features: [
      { icon: 'gold', title: 'Bids and buyouts', body: 'Timed auctions with anti-snipe extension, or instant purchase.' },
      { icon: 'lapis', title: 'Deep search', body: 'Filter by material, enchantment, custom name and price band.' },
      { icon: 'emerald', title: 'Collection box', body: 'Expired and sold items wait safely instead of disappearing.' },
      { icon: 'redstone', title: 'Scam guard', body: 'Outlier prices are held for staff review before going live.' },
    ],
  },
  {
    title: 'NetherRoutes', category: 'utility', icon: 'obsidian', rarity: 'rare',
    price: 12.99, version: '2.1.0',
    tagline: 'Warps, homes and portal linking that finally behave predictably.',
    description: `NetherRoutes replaces the tangle of warp plugins most servers end up with. Homes, warps, spawn, back, TPA and portal linking all live in one plugin with one permission scheme and one config.

Nether portal linking uses a proper coordinate mapping with configurable scale, and it stops building duplicate portals fifteen blocks from the one you already made.

Every teleport is safety-checked: no more materialising inside bedrock or over a lava lake.`,
    install_notes: 'Import from Essentials with /nr import. Home limits are permission-driven: netherroutes.homes.<n>.',
    features: [
      { icon: 'obsidian', title: 'Deterministic portal links', body: 'Correct coordinate scaling, no duplicate portals.' },
      { icon: 'grass_top', title: 'Safe-landing checks', body: 'Every destination is validated before the player arrives.' },
      { icon: 'lapis', title: 'One permission scheme', body: 'Homes, warps, TPA and back under a single, readable tree.' },
    ],
  },
  {
    title: 'RedstoneLogic', category: 'developer', icon: 'redstone', rarity: 'epic',
    price: 22.5, version: '1.6.2',
    tagline: 'A scripting layer so your builders can automate without a Java compiler.',
    description: `RedstoneLogic embeds a small, sandboxed scripting language into your server. Builders write event handlers in readable script files, hot-reload them with a command, and never touch Maven.

The API surface covers events, scheduling, regions, inventories, entities, persistent storage and HTTP. Scripts run in a sandbox with a configurable instruction budget, so a runaway loop throws instead of freezing the server.

Errors report with a line number and a stack trace pointing into the script, not into obfuscated plugin internals.`,
    install_notes: 'Scripts go in /plugins/RedstoneLogic/scripts/. Use /rl reload to hot-swap. Sandbox limits are in config.yml.',
    features: [
      { icon: 'diamond', title: 'Sandboxed execution', body: 'Instruction budgets mean a bad loop errors out instead of hanging the tick.' },
      { icon: 'emerald', title: 'Hot reload', body: 'Change a script, run one command, see the result. No restart.' },
      { icon: 'gold', title: 'Readable stack traces', body: 'Errors point at your script line, with context.' },
      { icon: 'iron', title: 'Full server API', body: 'Events, scheduler, regions, inventories, storage and outbound HTTP.' },
    ],
  },
  {
    title: 'TerraSculpt', category: 'building', icon: 'grass_side', rarity: 'rare',
    price: 15.99, version: '4.0.1',
    tagline: 'Terrain brushes that make hand-built landscapes look generated.',
    description: `TerraSculpt is a brush toolkit for builders: erosion, noise displacement, smoothing, ridge carving, river tracing, cliff stratification and biome-aware palette painting.

Every operation is undoable per-player with a hundred-step history, and large edits stream in over several ticks so a canyon does not cost you a timeout.

The palette system reads real block distributions from a sample area, which is how you get a hand-built mountain that matches your generated terrain.`,
    install_notes: 'Works alongside WorldEdit; does not replace it. Requires the fawe-compat module if you use FastAsyncWorldEdit.',
    features: [
      { icon: 'grass_top', title: 'Erosion and stratification', body: 'Physically plausible weathering in one brush stroke.' },
      { icon: 'sand', title: 'Palette sampling', body: 'Copy the block distribution of any area and paint with it.' },
      { icon: 'lapis', title: 'Streamed large edits', body: 'Million-block operations spread across ticks. No timeouts.' },
    ],
  },
  {
    title: 'ChatRunes', category: 'utility', icon: 'lapis', rarity: 'common',
    price: 8.99, version: '3.2.0',
    tagline: 'Chat formatting, channels and a filter that catches what regex misses.',
    description: `ChatRunes handles formatting, per-world and staff channels, private messaging, and a filter layer that goes beyond a word list: leetspeak normalisation, unicode homoglyph folding, spacing tricks and repeat-character collapsing all get resolved before the filter runs.

Rate limits and similarity detection stop advertising bots without inconveniencing regular chatters, and every filtered message is logged for staff review rather than silently dropped.`,
    install_notes: 'PlaceholderAPI supported. Filter word lists are plain text files you can edit live.',
    features: [
      { icon: 'redstone', title: 'Normalising filter', body: 'Leetspeak, homoglyphs and spacing tricks are folded before matching.' },
      { icon: 'emerald', title: 'Channels', body: 'Global, local, staff, per-world and party channels with their own formats.' },
      { icon: 'iron', title: 'Reviewable log', body: 'Filtered messages are held for staff, not silently deleted.' },
    ],
  },
  {
    title: 'PulseAnalytics', category: 'utility', icon: 'diamond', rarity: 'common',
    price: 11.99, version: '2.0.5',
    tagline: 'Know which plugin is eating your TPS, with receipts.',
    description: `PulseAnalytics samples the main thread continuously and attributes tick time to plugins, listeners and individual chunks. When TPS drops, you get a named cause instead of a shrug.

It also tracks player retention, session length, join sources and the funnel from first join to first purchase, exported as CSV or pushed to a webhook.

The overhead is roughly 0.4% of one core at default sampling.`,
    install_notes: 'Web dashboard binds to 127.0.0.1:8099 by default. Put it behind your reverse proxy before exposing it.',
    features: [
      { icon: 'gold', title: 'Per-plugin tick attribution', body: 'See exactly which listener costs you the tick.' },
      { icon: 'lapis', title: 'Retention funnels', body: 'First join to first purchase, with drop-off at every step.' },
      { icon: 'emerald', title: 'CSV and webhook export', body: 'Feed your own dashboards or a Discord channel.' },
    ],
  },
  {
    title: 'VoidGuard', category: 'utility', icon: 'bedrock', rarity: 'rare',
    price: 13.99, sale: 8.99, version: '1.7.4',
    tagline: 'Incremental backups and surgical rollbacks that take seconds, not hours.',
    description: `VoidGuard takes incremental, deduplicated snapshots of your worlds and plugin data while the server is running, with no save-off pause and no stutter.

Restores are surgical: roll back one chunk, one player inventory, one region or one plugin folder to any snapshot, without touching anything else. Griefing incidents go from a lost evening to a thirty-second fix.

Snapshots can push to S3-compatible storage, and a verification pass proves each one is restorable rather than assuming it.`,
    install_notes: 'Set a retention policy before your first run. Default keeps hourly for 48h, daily for 30d, weekly for a year.',
    features: [
      { icon: 'iron', title: 'Live incremental snapshots', body: 'Deduplicated, no save-off, no visible stutter.' },
      { icon: 'diamond', title: 'Surgical restore', body: 'One chunk, one inventory, one region. Not the whole world.' },
      { icon: 'emerald', title: 'Verified backups', body: 'Every snapshot is test-restored, so you know it works.' },
      { icon: 'lapis', title: 'S3 offsite', body: 'Push to any S3-compatible bucket on a schedule.' },
    ],
  },
  {
    title: 'BedrockBridge', category: 'utility', icon: 'sand', rarity: 'common',
    price: 9.99, version: '1.4.0', platform: 'Paper + Geyser',
    tagline: 'Make your GUIs, forms and inputs work properly for Bedrock players.',
    description: `Running Geyser gets Bedrock players onto your server. BedrockBridge makes the experience not annoying: chest GUIs are translated into native Bedrock forms, sign inputs become text prompts, and anvil-rename inputs become proper dialogs.

It also fixes the small indignities: skin rendering in menus, item name truncation, and the offhand button that Bedrock players otherwise cannot find.`,
    install_notes: 'Requires Geyser and Floodgate. Detects Bedrock clients automatically; no per-player configuration.',
    features: [
      { icon: 'sand', title: 'Native form translation', body: 'Chest GUIs become real Bedrock forms, not a scrolling mess.' },
      { icon: 'emerald', title: 'Input dialogs', body: 'Sign and anvil text inputs become prompts that actually work.' },
      { icon: 'iron', title: 'Automatic detection', body: 'No per-player setup. Java players see no change at all.' },
    ],
  },
];

/* ---------- people ---------- */
const CUSTOMERS = [
  ['CobbleCrafter', 'cobble@example.com', 'steve', 'Runs a 40-slot survival server for a school club.'],
  ['EnderQueenX', 'enderq@example.com', 'enderman', 'Building an RPG map. Ask me about quest design.'],
  ['RedstoneRae', 'rae@example.com', 'alex', 'Redstone engineer. Automation or nothing.'],
  ['DiamondDug', 'dug@example.com', 'steve', 'Skyblock admin, 300 islands and counting.'],
  ['PixelPax', 'pax@example.com', 'alex', 'Builder for hire. Terrain mostly.'],
  ['NetherNoor', 'noor@example.com', 'zombie', 'Nether hub specialist.'],
  ['CreeperCass', 'cass@example.com', 'creeper', 'That was not an accident.'],
  ['ObsidianOmar', 'omar@example.com', 'skeleton', 'Anti-cheat nerd, ex-staff on a 2k server.'],
  ['LapisLuca', 'luca@example.com', 'alex', 'Economy balancing is my whole personality.'],
  ['SculkSam', 'sam@example.com', 'enderman', 'Deep dark enjoyer.'],
  ['GoldenGia', 'gia@example.com', 'alex', 'Runs a small SMP for family and friends.'],
  ['MossyMick', 'mick@example.com', 'steve', 'Server owner since beta 1.7.'],
  ['AmethystAva', 'ava@example.com', 'alex', 'Plugin developer, occasional customer.'],
  ['BedrockBea', 'bea@example.com', 'zombie', 'Bedrock crossplay advocate.'],
];

const POSTS = [
  ['showcase', 'Finally launched the RPG server using #EchoQuests — 40 quests, three branching endings, zero java written. My builders authored the whole thing in-game. #showcase #questing'],
  ['script-help', 'Anyone got a sane #GuardianCore config for a server where half the players are on 200ms+? Getting a few flags I do not trust. #anticheat #help'],
  ['general', 'Two weeks on #VaultKeeper and the diamond price finally stabilised. The wealth tax did what three previous economy plugins could not. #economy'],
  ['showcase', 'Carved an entire river valley by hand with #TerraSculpt erosion brushes. Took an afternoon instead of a fortnight. #building #terrain'],
  ['suggestions', 'Feature request for #CrateForge: let the pity counter be shared across crate types. Would make the milestone rewards land better. #suggestions'],
  ['bug-reports', 'Small one — #BedrockBridge form titles truncate at 30 chars on iOS but not Android. Not blocking, just noting. #bugs #bedrock'],
  ['script-help', 'How are people handling island resets with #SkyPlots? Do you wipe the region slice or regenerate? #skyblock'],
  ['general', 'Support answered my ticket in about forty minutes on a Sunday. Genuinely did not expect that. #support'],
  ['showcase', 'Three-phase boss built in #MobArchitect with no code. The ground-slam behaviour chained into a summon is chef kiss. #bosses #showcase'],
  ['suggestions', 'Would pay real money for a #PulseAnalytics export straight into Grafana. #suggestions #monitoring'],
  ['general', 'PSA: back up before running the Essentials importer in #NetherRoutes. It is one-way and I learned that the hard way. Plugin is great though. #tips'],
  ['script-help', 'Is #RedstoneLogic sandbox instruction budget per-tick or per-script? Docs are slightly ambiguous. #developer'],
  ['showcase', 'Auction house has been live a month. 4,000 listings, zero disputes I could not resolve from the log. #AuctionHall #economy'],
  ['off-topic', 'Unrelated but my cat walked across the keyboard and somehow fixed my YAML indentation. #offtopic'],
  ['bug-reports', 'Rolled back a griefed spawn region with #VoidGuard in about twenty seconds. Not a bug, just wanted to say it worked exactly as advertised. #backups'],
];

const REVIEW_TEXTS = [
  [5, 'Dropped it in on a Friday night and the flag noise stopped by Saturday. The replay viewer alone justifies the price.'],
  [5, 'My builders authored 40 quests without me. That has never happened with any other plugin.'],
  [4, 'Excellent, though the MySQL setup for the proxy module could use a clearer guide.'],
  [5, 'The inflation graphs made the problem obvious in ten minutes. Fixed an economy I had been guessing at for a year.'],
  [5, '300 islands, TPS still 19.9. I do not know what black magic this is.'],
  [4, 'Animations are smooth and the preview GUI cut my support tickets in half. Would like more loot table examples.'],
  [5, 'Built a three-phase boss in an afternoon. The pathfinding fix is worth it on its own.'],
  [5, 'Support replied on a Sunday. Plugin is good, but that is why I will buy the next one too.'],
  [4, 'Does exactly what it says. Docs are thorough. Only wish the dashboard had a dark theme.'],
  [5, 'Restored a griefed region in under a minute. Paid for itself immediately.'],
  [5, 'Bedrock players stopped complaining about menus, which I did not think was possible.'],
  [4, 'Solid chat plugin. The homoglyph folding catches things my old filter never did.'],
];

/* ---------- run ---------- */
async function seed() {
  if (RESET) {
    for (const t of ['post_likes', 'post_tags', 'comments', 'posts', 'reviews', 'entitlements',
      'order_items', 'orders', 'cart_items', 'features', 'scripts', 'custom_requests',
      'notifications', 'sessions', 'audit_log', 'outbox', 'users', 'settings']) {
      try { await run(`DELETE FROM ${t}`); } catch {}
    }
    try { await run("DELETE FROM sqlite_sequence"); } catch {}
    console.log('  wiped existing data');
  }

  const ADMIN_USER = process.env.PRIMARY_ADMIN_USER || 'Notch_Admin';
  const ADMIN_EMAIL = process.env.PRIMARY_ADMIN_EMAIL || 'admin@blockforge.local';
  const ADMIN_PASS = process.env.PRIMARY_ADMIN_PASS || 'ForgeMaster#2024';
  const ADMIN_WA = process.env.PRIMARY_ADMIN_WHATSAPP || '';

  await tx(async () => {
    /* primary admin */
    if (!await get('SELECT 1 FROM users WHERE email = ?', ADMIN_EMAIL)) {
      await run(
        'INSERT INTO users(username, email, pass_hash, role, is_primary, skin, bio, whatsapp) VALUES(?,?,?,?,1,?,?,?)',
        ADMIN_USER, ADMIN_EMAIL, hashPassword(ADMIN_PASS), 'admin', 'steve',
        'Primary admin. Only this account can appoint new admins.', ADMIN_WA
      );
    }
    /* second admin, to demonstrate the role hierarchy */
    if (!await get("SELECT 1 FROM users WHERE email = 'staff@blockforge.local'")) {
      await run(
        'INSERT INTO users(username, email, pass_hash, role, is_primary, skin, bio) VALUES(?,?,?,?,0,?,?)',
        'IronStaff', 'staff@blockforge.local', hashPassword('StaffKey#2024'), 'admin', 'alex',
        'Support admin. Can verify payments, but cannot appoint admins.'
      );
    }

    for (const [username, email, skin, bio] of CUSTOMERS) {
      if (await get('SELECT 1 FROM users WHERE email = ?', email)) continue;
      await run('INSERT INTO users(username, email, pass_hash, role, skin, bio) VALUES(?,?,?,?,?,?)',
        username, email, hashPassword('demo1234'), 'customer', skin, bio);
    }

    /* catalogue */
    for (const s of SCRIPTS) {
      const slug = slugify(s.title);
      if (await get('SELECT 1 FROM scripts WHERE slug = ?', slug)) continue;
      const file = `${slug}-v${s.version || '1.0.0'}.zip`;
      const r = await run(
        `INSERT INTO scripts(slug, title, tagline, description, install_notes, price_cents, sale_cents,
          on_sale, category, platform, version, mc_versions, icon, rarity, featured, downloads, file_name)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        slug, s.title, s.tagline, s.description, s.install_notes,
        Math.round(s.price * 100), s.sale ? Math.round(s.sale * 100) : null, s.sale ? 1 : 0,
        s.category, s.platform || 'Paper / Spigot', s.version || '1.0.0', s.mc || '1.20 - 1.21.4',
        s.icon, s.rarity, s.featured || 0, 40 + Math.floor(Math.random() * 900), file
      );
      const sid = Number(r.lastInsertRowid);
      for (const [i, f] of (s.features || []).entries()) {
        await run('INSERT INTO features(script_id, icon, title, body, sort) VALUES(?,?,?,?,?)',
          sid, f.icon, f.title, f.body, i);
      }

      fs.writeFileSync(path.join(SCRIPT_DIR, file), zipOf({
        'README.txt': `${s.title} v${s.version || '1.0.0'}\n${'='.repeat(50)}\n\n${s.tagline}\n\nINSTALLATION\n${s.install_notes}\n\nThis is the BlockForge demo build.\nLicensed to the purchasing account only.\n`,
        'plugin.yml': `name: ${s.title}\nversion: ${s.version || '1.0.0'}\napi-version: '1.20'\nmain: gg.blockforge.${slug.replace(/-/g, '')}.Main\nauthor: BlockForge\ndescription: ${s.tagline}\n`,
        'config.yml': `# ${s.title} configuration\nenabled: true\ndebug: false\nlanguage: en_US\n`,
      }));
    }
  });

  /* orders, entitlements, reviews - built after users and scripts exist */
  const users = await all("SELECT * FROM users WHERE role = 'customer'");
  const scripts = await all('SELECT * FROM scripts');

  if (users.length && scripts.length && (await get('SELECT COUNT(*) n FROM orders')).n === 0) {
    const admin = await get("SELECT * FROM users WHERE is_primary = 1");
    let reviewIdx = 0;
    for (const [i, u] of users.entries()) {
      const picks = [scripts[i % scripts.length], scripts[(i * 3 + 2) % scripts.length]]
        .filter((v, idx, arr) => arr.findIndex((x) => x.id === v.id) === idx);
      const total = picks.reduce((a, s) => a + (s.on_sale && s.sale_cents ? s.sale_cents : s.price_cents), 0);
      const daysAgo = 30 - i * 2;

      await tx(async () => {
        const r = await run(
          `INSERT INTO orders(ref, user_id, status, total_cents, method, txn_ref, created_at, claimed_at, verified_at, verified_by)
           VALUES(?,?,?,?,?,?, datetime('now', ?), datetime('now', ?), datetime('now', ?), ?)`,
          makeRef('BF'), u.id, 'paid', total, ['Bank Transfer', 'Easypaisa', 'PayPal', 'USDT (TRC-20)'][i % 4],
          'TXN' + (100000 + i * 7919), `-${daysAgo} days`, `-${daysAgo} days`, `-${daysAgo - 1} days`, admin ? admin.id : null
        );
        const oid = Number(r.lastInsertRowid);
        for (const s of picks) {
          const price = s.on_sale && s.sale_cents ? s.sale_cents : s.price_cents;
          await run('INSERT INTO order_items(order_id, script_id, title, price_cents) VALUES(?,?,?,?)', oid, s.id, s.title, price);
          await run(`INSERT OR IGNORE INTO entitlements(user_id, script_id, order_id, source, granted_at)
               VALUES(?,?,?,'purchase', datetime('now', ?))`, u.id, s.id, oid, `-${daysAgo - 1} days`);
        }
      });

      /* about two thirds of buyers leave a review */
      if (i % 3 !== 2) {
        const [rating, body] = REVIEW_TEXTS[reviewIdx++ % REVIEW_TEXTS.length];
        await run(`INSERT OR IGNORE INTO reviews(user_id, script_id, rating, body, created_at)
             VALUES(?,?,?,?, datetime('now', ?))`, u.id, picks[0].id, rating, body, `-${Math.max(1, daysAgo - 3)} days`);
      }
    }

    /* one order sitting in the admin queue, so the dashboard has something to verify */
    const waiting = users[3];
    const target = scripts[6];
    await tx(async () => {
      const r = await run(
        `INSERT INTO orders(ref, user_id, status, total_cents, method, txn_ref, note, created_at, claimed_at)
         VALUES(?,?,'awaiting_verification',?,?,?,?, datetime('now','-3 hours'), datetime('now','-2 hours'))`,
        makeRef('BF'), waiting.id, target.price_cents, 'Easypaisa', 'TXN884120',
        'Paid from my brother’s account, name will not match mine.'
      );
      await run('INSERT INTO order_items(order_id, script_id, title, price_cents) VALUES(?,?,?,?)',
        Number(r.lastInsertRowid), target.id, target.title, target.price_cents);
    });
  }

  /* community */
  if ((await get('SELECT COUNT(*) n FROM posts')).n === 0) {
    const everyone = await all('SELECT * FROM users');
    for (const [i, [channel, body]] of POSTS.entries()) {
      const author = everyone[(i * 5 + 1) % everyone.length];
      await tx(async () => {
        const r = await run(`INSERT INTO posts(user_id, channel, body, created_at) VALUES(?,?,?, datetime('now', ?))`,
          author.id, channel, body, `-${POSTS.length - i} days`);
        const pid = Number(r.lastInsertRowid);
        for (const t of (body.match(/#[a-z0-9_]{2,24}/gi) || [])) {
          await run('INSERT OR IGNORE INTO post_tags(post_id, tag) VALUES(?,?)', pid, t.slice(1).toLowerCase());
        }
        for (let k = 0; k < (i % 7) + 1; k++) {
          await run('INSERT OR IGNORE INTO post_likes(post_id, user_id) VALUES(?,?)', pid, everyone[(i + k * 3) % everyone.length].id);
        }
        if (i % 3 === 0) {
          await run(`INSERT INTO comments(post_id, user_id, body, created_at) VALUES(?,?,?, datetime('now', ?))`,
            pid, everyone[(i + 4) % everyone.length].id,
            ['Same experience here, can confirm.', 'This is really useful, thanks for writing it up.',
              'Try bumping the tolerance in config.yml — fixed it for me.',
              'Screenshots or it did not happen (please post screenshots).'][i % 4],
            `-${POSTS.length - i - 1} days`);
        }
      });
    }
    const staff = await get("SELECT * FROM users WHERE is_primary = 1");
    if (staff) {
      await run(`INSERT INTO posts(user_id, channel, body, pinned, created_at) VALUES(?,?,?,1, datetime('now','-1 day'))`,
        staff.id, 'general',
        'Welcome to the BlockForge community. Use #script-help for support, #showcase for builds, and tag your posts so people can find them later. Every purchase is delivered by a human within 24 hours — if yours is late, post here and we will chase it. #welcome #rules');
    }
  }

  /* custom requests */
  if ((await get('SELECT COUNT(*) n FROM custom_requests')).n === 0) {
    const u = await all("SELECT * FROM users WHERE role='customer'");
    await run(`INSERT INTO custom_requests(ref, user_id, contact, title, category, platform, mc_version, budget_cents, deadline, description, status, created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?, datetime('now','-4 days'))`,
      makeRef('REQ'), u[1].id, u[1].email, 'Seasonal event framework with a leaderboard',
      'plugin', 'Paper / Spigot', '1.21', 25000, 'Before the winter break',
      'We run four seasonal events a year and rebuild the scoring by hand every time. I want one framework where staff define an event (start, end, scoring rules, rewards) from a config, players see a live leaderboard on a scoreboard and in a GUI, and rewards pay out automatically when the event closes. Must survive restarts and work across two servers behind Velocity.',
      'quoted');
    await run(`INSERT INTO custom_requests(ref, user_id, contact, title, category, platform, mc_version, budget_cents, deadline, description, status, created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?, datetime('now','-1 day'))`,
      makeRef('REQ'), u[5].id, u[5].email, 'Discord bridge with role sync',
      'bot', 'Velocity / BungeeCord', '1.21', 12000, 'No rush',
      'Two-way chat bridge between the server and our Discord, plus role sync: when someone buys a rank in-game they get the matching Discord role, and losing the rank removes it. Needs to handle people leaving and rejoining the Discord without losing their link.',
      'new');
    await run('UPDATE custom_requests SET quote_cents = ?, admin_note = ? WHERE status = ?',
      32000, 'Scoped at roughly 14 days. Quote covers the framework, two example events and the Velocity sync layer.', 'quoted');
  }

  await setSetting('site_name', 'BlockForge');

  console.log('');
  console.log('  Seed complete');
  console.log('  ------------------------------------------------');
  console.log(`  Scripts     ${(await get('SELECT COUNT(*) n FROM scripts')).n}`);
  console.log(`  Users       ${(await get('SELECT COUNT(*) n FROM users')).n}`);
  console.log(`  Orders      ${(await get('SELECT COUNT(*) n FROM orders')).n}`);
  console.log(`  Reviews     ${(await get('SELECT COUNT(*) n FROM reviews')).n}`);
  console.log(`  Posts       ${(await get('SELECT COUNT(*) n FROM posts')).n}`);
  console.log('  ------------------------------------------------');
  console.log(`  Primary admin : ${ADMIN_USER} / ${ADMIN_PASS}`);
  console.log('  Staff admin   : IronStaff / StaffKey#2024');
  console.log('  Any customer  : e.g. CobbleCrafter / demo1234');
  console.log('');
}

seed().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.close());
