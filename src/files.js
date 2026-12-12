'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { BlobNotFoundError, get, head, put, del } = require('@vercel/blob');
const { createClient } = require('@supabase/supabase-js');
const { STORAGE_DIR } = require('./db');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SECRET_KEY;
if (Boolean(supabaseUrl) !== Boolean(supabaseKey)) {
  throw new Error('Supabase Storage requires SUPABASE_URL and SUPABASE_SECRET_KEY.');
}
const supabase = supabaseUrl && createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'blackforge-private';
const useBlob = !supabase && Boolean(process.env.BLOB_READ_WRITE_TOKEN);
if (process.env.VERCEL && !supabase && !useBlob) throw new Error('Configure private Supabase Storage or Vercel Blob.');
// JSON base64 encoding expands uploads by one third. Vercel caps requests at 4.5 MB.
const uploadLimit = process.env.VERCEL ? 3 : 25;

const { namespace } = require('./environment');

async function privateBucket(requireLimit=false) {
  const { data, error } = await supabase.storage.getBucket(bucket);
  if (error || !data) throw new Error('Could not access the Supabase Storage bucket. Check the project URL, server key, and bucket name.');
  if (data.public !== false) throw new Error('The Supabase Storage bucket must be private.');
  if(requireLimit && !(Number(data.file_size_limit)>0 && Number(data.file_size_limit)<=25*1048576))
    throw new Error('Set a private bucket upload limit of at most 25 MiB.');
  return supabase.storage.from(bucket);
}

async function storeFile(folder, filename, content, contentType) {
  const key = `${randomUUID()}/${filename}`;
  await writePrivate(folder,key,content,contentType);
  return key;
}

async function writePrivate(folder,key,content,contentType) {
  if (!validFileKey(key)) throw new Error('Invalid storage key');
  if (supabase) {
    const storage = await privateBucket();
    const { error } = await storage.upload(`${namespace}/${folder}/${key}`, content, { contentType, upsert: false });
    if (error) throw new Error('Supabase Storage upload failed.');
  } else if (useBlob) {
    await put(`${namespace}/${folder}/${key}`, content, { access: 'private', contentType, addRandomSuffix: false });
  } else {
    const location = path.join(STORAGE_DIR, folder, key);
    await fs.mkdir(path.dirname(location), { recursive: true });
    await fs.writeFile(location,content,{flag:'wx'});
  }
  return key;
}

function validFileKey(key) {
  const segments = key.split('/');
  return segments.length <= 2 && segments.every((part) => /^[a-zA-Z0-9._-]+$/.test(part) && part !== '.' && part !== '..');
}

async function hasFile(folder, key) {
  if (!validFileKey(key)) return false;
  if (supabase) {
    const storage = await privateBucket();
    const { data,error } = await storage.exists(`${namespace}/${folder}/${key}`);
    return !error && data===true;
  }
  if (useBlob) {
    try {
      await head(`${namespace}/${folder}/${key}`);
      return true;
    } catch (error) {
      if (error instanceof BlobNotFoundError) return false;
      throw error;
    }
  }
  return Boolean(await findFile(folder, key));
}

async function findFile(folder, key) {
  if (!validFileKey(key)) return null;
  if (supabase) {
    const storage = await privateBucket();
    const { data, error } = await storage.download(`${namespace}/${folder}/${key}`);
    if (error && (String(error.status || error.statusCode) === '404' || error.code === 'NoSuchKey')) return null;
    if (error || !data) throw new Error('Supabase Storage download failed.');
    return { stream: data.stream() };
  }
  if (useBlob) {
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

async function checkSupabaseStorage() {
  if (!supabase) throw new Error('Set SUPABASE_URL and SUPABASE_SECRET_KEY.');
  const storage = await privateBucket();
  const zip = Buffer.alloc(22);
  zip.writeUInt32LE(0x06054b50); // End-of-central-directory record for an empty ZIP.
  const key = await storeFile('scripts', 'supabase-check.zip', zip, 'application/zip');
  try {
    if (!await hasFile('scripts', key)) throw new Error('Supabase Storage could not find the uploaded check file.');
    const file = await findFile('scripts', key);
    if (!file || !Buffer.from(await new Response(file.stream).arrayBuffer()).equals(zip)) {
      throw new Error('Supabase Storage did not return the original check file.');
    }
  } finally {
    const objectPath = `${namespace}/scripts/${key}`;
    const { error } = await storage.remove([objectPath]);
    if (error) throw new Error(`Supabase Storage could not remove the check file at ${objectPath}.`);
  }
}

async function uploadLink(key) {
  if(!validFileKey(key)) throw new Error('Invalid key.');
  if (!supabase) return null;
  const {data,error}=await (await privateBucket(true)).createSignedUploadUrl(namespace+'/deliveries/'+key,{upsert:false});
  if (error) throw new Error('Cannot authorize upload.');
  return data.signedUrl;
}

async function downloadDelivery(res,key) {
  if(!validFileKey(key)) return res.sendStatus(404);
  if (supabase) {
    const {data,error}=await (await privateBucket()).createSignedUrl(namespace+'/deliveries/'+key,60,{download:path.basename(key)});
    if(error) return res.sendStatus(404);
    return res.redirect(data.signedUrl);
  }
  const file=await findFile('deliveries',key);
  if(!file)return res.sendStatus(404);
  await sendFile(res,file,key);
}

async function removeUpload(key) {
  if (!validFileKey(key)) throw new Error('Invalid key.');
  const remote=namespace+'/deliveries/'+key;
  if (supabase) {
    const {error}=await (await privateBucket()).remove([remote]);
    if(error) throw new Error('Could not remove upload.');
  } else if (useBlob) await del(remote);
  else await fs.rm(path.join(STORAGE_DIR,'deliveries',key),{force:true});
}

module.exports = { uploadLink,downloadDelivery,removeUpload,writePrivate,direct:!!supabase,storeFile, hasFile, findFile, sendFile, uploadLimit, checkSupabaseStorage };
