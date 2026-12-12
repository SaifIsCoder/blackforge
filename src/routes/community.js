'use strict';
const express = require('express');
const { all, get, run, tx } = require('../db');
const A = require('../auth');
const U = require('../util');

const router = express.Router();

const CHANNELS = [
  { id: 'general', label: 'general', icon: 'grass_top', blurb: 'Say hi, hang out, talk servers.' },
  { id: 'script-help', label: 'script-help', icon: 'redstone', blurb: 'Stuck on a config? Ask here.' },
  { id: 'showcase', label: 'showcase', icon: 'diamond', blurb: 'Show what you built with our plugins.' },
  { id: 'bug-reports', label: 'bug-reports', icon: 'netherrack', blurb: 'Found something broken? Tell us.' },
  { id: 'suggestions', label: 'suggestions', icon: 'emerald', blurb: 'Ideas for the next release.' },
  { id: 'off-topic', label: 'off-topic', icon: 'lapis', blurb: 'Anything that is not Minecraft. Somehow.' },
];
const CHANNEL_IDS = new Set(CHANNELS.map((c) => c.id));

router.get('/channels', U.asyncRoute(async (req, res) => {
  const counts = Object.fromEntries(
    (await all('SELECT channel, COUNT(*) n FROM posts WHERE hidden = 0 GROUP BY channel')).map((r) => [r.channel, r.n])
  );
  res.json({ channels: CHANNELS.map((c) => ({ ...c, count: counts[c.id] || 0 })) });
}));

router.get('/tags', U.asyncRoute(async (req, res) => {
  res.json({
    tags: await all(
      `SELECT t.tag, COUNT(*) n FROM post_tags t JOIN posts p ON p.id = t.post_id
       WHERE p.hidden = 0 GROUP BY t.tag ORDER BY n DESC, t.tag LIMIT 24`
    ),
  });
}));

async function decorate(rows, userId) {
  return (await Promise.all(rows.map(async (p) => ({
    id: p.id,
    channel: p.channel,
    body: p.body,
    pinned: !!p.pinned,
    created_at: p.created_at,
    author: { username: p.username, skin: p.skin, role: p.role },
    tags: (await all('SELECT tag FROM post_tags WHERE post_id = ?', p.id)).map((t) => t.tag),
    likes: (await get('SELECT COUNT(*) n FROM post_likes WHERE post_id = ?', p.id)).n,
    liked: userId ? !!await get('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?', p.id, userId) : false,
    comment_count: (await get('SELECT COUNT(*) n FROM comments WHERE post_id = ? AND hidden = 0', p.id)).n,
    mine: userId === p.user_id,
  }))));
}

router.get('/posts', U.asyncRoute(async (req, res) => {
  const channel = U.clean(req.query.channel, 30);
  const tag = U.clean(req.query.tag, 30).toLowerCase().replace(/^#/, '');
  const q = U.clean(req.query.q, 60).toLowerCase();
  const limit = Math.max(1, Math.min(60, parseInt(req.query.limit,10) || 40));

  let sql = `SELECT p.*, u.username, u.skin, u.role FROM posts p JOIN users u ON u.id = p.user_id
             WHERE p.hidden = 0`;
  const params = [];
  if (channel && CHANNEL_IDS.has(channel)) { sql += ' AND p.channel = ?'; params.push(channel); }
  if (tag) { sql += ' AND EXISTS (SELECT 1 FROM post_tags t WHERE t.post_id = p.id AND t.tag = ?)'; params.push(tag); }
  if (q) { sql += ' AND lower(p.body) LIKE ?'; params.push(`%${q}%`); }
  sql += ' ORDER BY p.pinned DESC, p.id DESC LIMIT ?';
  params.push(limit);

  res.json({ posts: await decorate(await all(sql, ...params), req.user ? req.user.id : null) });
}));

router.get('/posts/:id', U.asyncRoute(async (req, res) => {
  const p = await get(
    `SELECT p.*, u.username, u.skin, u.role FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.id = ? AND p.hidden = 0`, Number(req.params.id) || 0
  );
  if (!p) return res.status(404).json({ error: 'Post not found.' });
  const post = (await decorate([p], req.user ? req.user.id : null))[0];
  post.comments = (await all(
    `SELECT c.id, c.body, c.created_at, c.user_id, u.username, u.skin, u.role
     FROM comments c JOIN users u ON u.id = c.user_id
     WHERE c.post_id = ? AND c.hidden = 0 ORDER BY c.id`, p.id
  )).map((c) => ({
    id: c.id, body: c.body, created_at: c.created_at,
    author: { username: c.username, skin: c.skin, role: c.role },
    mine: req.user ? req.user.id === c.user_id : false,
  }));
  res.json({ post });
}));

router.post('/posts', A.requireAuth, U.asyncRoute(async (req, res) => {
  const body = U.clean(req.body.body, 1200);
  const channel = CHANNEL_IDS.has(U.clean(req.body.channel, 30)) ? U.clean(req.body.channel, 30) : 'general';
  if (body.length < 2) return res.status(400).json({ error: 'Write something first.' });
  if (!await A.throttle('post:' + req.user.id, 8, 60000)) {
    return res.status(429).json({ error: 'Slow down a little - try again in a minute.' });
  }
  const id = await tx(async () => {
    const { id: pid } = await get('INSERT INTO posts(user_id, channel, body) VALUES(?,?,?) RETURNING id', req.user.id, channel, body);
    for (const t of U.extractTags(body)) await run('INSERT INTO post_tags(post_id, tag) VALUES(?,?) ON CONFLICT DO NOTHING', pid, t);
    return pid;
  });
  const p = await get(`SELECT p.*, u.username, u.skin, u.role FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`, id);
  res.json({ post: (await decorate([p], req.user.id))[0] });
}));

router.post('/posts/:id/like', A.requireAuth, U.asyncRoute(async (req, res) => {
  const id = Number(req.params.id) || 0;
  if (!await get('SELECT 1 FROM posts WHERE id = ? AND hidden = 0', id)) {
    return res.status(404).json({ error: 'Post not found.' });
  }
  const liked = await get('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?', id, req.user.id);
  if (liked) await run('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?', id, req.user.id);
  else await run('INSERT INTO post_likes(post_id, user_id) VALUES(?,?)', id, req.user.id);
  res.json({ liked: !liked, likes: (await get('SELECT COUNT(*) n FROM post_likes WHERE post_id = ?', id)).n });
}));

router.post('/posts/:id/comments', A.requireAuth, U.asyncRoute(async (req, res) => {
  const id = Number(req.params.id) || 0;
  const body = U.clean(req.body.body, 600);
  if (!await get('SELECT 1 FROM posts WHERE id = ? AND hidden = 0', id)) {
    return res.status(404).json({ error: 'Post not found.' });
  }
  if (body.length < 2) return res.status(400).json({ error: 'Write something first.' });
  await run('INSERT INTO comments(post_id, user_id, body) VALUES(?,?,?)', id, req.user.id, body);
  res.json({ ok: true });
}));

router.delete('/posts/:id', A.requireAuth, U.asyncRoute(async (req, res) => {
  const p = await get('SELECT * FROM posts WHERE id = ?', Number(req.params.id) || 0);
  if (!p) return res.status(404).json({ error: 'Post not found.' });
  if (p.user_id !== req.user.id && !req.admin) return res.status(403).json({ error: 'Not your post.' });
  await run('DELETE FROM posts WHERE id = ?', p.id);
  res.json({ ok: true });
}));

router.delete('/comments/:id', A.requireAuth, U.asyncRoute(async (req, res) => {
  const c = await get('SELECT * FROM comments WHERE id = ?', Number(req.params.id) || 0);
  if (!c) return res.status(404).json({ error: 'Comment not found.' });
  if (c.user_id !== req.user.id && !req.admin) return res.status(403).json({ error: 'Not your comment.' });
  await run('DELETE FROM comments WHERE id = ?', c.id);
  res.json({ ok: true });
}));

/* Members panel, Discord-style. */
router.get('/members', U.asyncRoute(async (req, res) => {
  res.json({
    members: await all(
      `SELECT u.username, u.skin, u.role, u.bio,
              (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.hidden = 0) posts
       FROM users u WHERE u.banned = 0 ORDER BY u.role DESC, posts DESC, u.id LIMIT 40`
    ),
  });
}));

module.exports = { router, CHANNELS };
