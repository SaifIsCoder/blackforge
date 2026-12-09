'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { get, put } = require('@vercel/blob');
const { STORAGE_DIR, SAFEPAY_SANDBOX } = require('./db');

const useBlob = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
if (process.env.VERCEL && !useBlob) {
  throw new Error('Connect a private Vercel Blob store and set BLOB_READ_WRITE_TOKEN.');
}
// JSON base64 encoding expands uploads by one third. Vercel caps requests at 4.5 MB.
const uploadLimit = process.env.VERCEL ? 3 : 25;
const proofLimit = process.env.VERCEL ? 3 : 4;

async function storeFile(folder, filename, content, contentType) {
  const key = `${randomUUID()}/${filename}`;
  if (useBlob) {
    const namespace = SAFEPAY_SANDBOX ? 'sandbox' : 'store';
    await put(`${namespace}/${folder}/${key}`, content, { access: 'private', contentType, addRandomSuffix: false });
  } else {
    const location = path.join(STORAGE_DIR, folder, key);
    await fs.mkdir(path.dirname(location), { recursive: true });
    await fs.writeFile(location, content);
  }
  return key;
}

async function findFile(folder, key) {
  const segments = key.split('/');
  if (segments.length > 2 || segments.some((part) => !/^[a-zA-Z0-9._-]+$/.test(part) || part === '.' || part === '..')) {
    return null;
  }
  if (useBlob) {
    const namespace = SAFEPAY_SANDBOX ? 'sandbox' : 'store';
    return get(`${namespace}/${folder}/${key}`, { access: 'private' });
  }
  const location = path.join(STORAGE_DIR, folder, key);
  try {
    return (await fs.stat(location)).isFile() ? { location } : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function sendFile(res, file, key, inline = false) {
  res.set('Cache-Control', 'private, no-store');
  if (file.location) {
    if (inline) return res.sendFile(file.location);
    return res.download(file.location, path.basename(key));
  }
  res.attachment(path.basename(key));
  res.set('Content-Type', 'application/octet-stream');
  await pipeline(Readable.fromWeb(file.stream), res);
}

module.exports = { storeFile, findFile, sendFile, uploadLimit, proofLimit };
