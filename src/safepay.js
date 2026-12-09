'use strict';
const { createHmac, timingSafeEqual } = require('node:crypto');
const Safepay = require('@sfpy/node-core');

const HOST = 'https://sandbox.api.getsafepay.com';

function sandboxConfig() {
  const apiKey = process.env.SAFEPAY_API_KEY;
  const merchantSecret = process.env.SAFEPAY_MERCHANT_SECRET;
  const webhookSecret = process.env.SAFEPAY_WEBHOOK_SECRET;
  const returnOrigin = URL.parse(process.env.SAFEPAY_RETURN_ORIGIN || '');
  if (!apiKey || !merchantSecret || !webhookSecret || !returnOrigin) return null;
  const localHttp = returnOrigin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(returnOrigin.hostname);
  if ((!localHttp && returnOrigin.protocol !== 'https:') || returnOrigin.username || returnOrigin.password
      || returnOrigin.pathname !== '/' || returnOrigin.search || returnOrigin.hash) return null;
  return { apiKey, merchantSecret, webhookSecret, origin: returnOrigin.origin };
}

function client(config) {
  return Safepay(config.merchantSecret, { host: HOST, authType: 'secret', timeout: 10000 });
}

async function createTracker(config, ref, amount) {
  const response = await client(config).payments.session.setup({
    amount,
    currency: 'PKR',
    intent: 'CYBERSOURCE',
    mode: 'payment',
    merchant_api_key: config.apiKey,
    order_id: ref,
    source: 'hosted',
  });
  const tracker = response?.data?.tracker?.token;
  if (typeof tracker !== 'string' || !tracker) throw new Error('Missing Safepay tracker.');
  return tracker;
}

async function checkoutUrl(config, ref, tracker) {
  const response = await client(config).client.passport.create({});
  const passport = response?.data;
  if (typeof passport !== 'string' || !passport) throw new Error('Missing Safepay passport.');
  const orderUrl = new URL('/order.html', config.origin);
  orderUrl.searchParams.set('ref', ref);
  const cancelUrl = orderUrl.href;
  orderUrl.searchParams.set('payment', 'returned');
  return Safepay.checkout.createCheckoutUrl({
    env: 'sandbox',
    source: 'hosted',
    tbt: passport,
    tracker,
    order_id: ref,
    redirect_url: orderUrl.href,
    cancel_url: cancelUrl,
  });
}

function validWebhook(payload, signature, secret) {
  if (!payload?.data || !secret || typeof signature !== 'string' || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  // Safepay's v3 checkout integration signs the JSON envelope.
  const expected = createHmac('sha512', secret).update(JSON.stringify(payload)).digest();
  return timingSafeEqual(Buffer.from(signature, 'hex'), expected);
}

module.exports = { sandboxConfig, createTracker, checkoutUrl, validWebhook };
