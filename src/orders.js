'use strict';
const { get, run } = require('./db');
const { environment } = require('./environment');

function orderMetadata(order) {
  const { adjustment, order_type, payment_provider, payment_environment, currency, payment_status, fulfillment_status } = order;
  return { adjustment, order_type, payment_provider, payment_environment, currency, payment_status, fulfillment_status };
}

// Called within checkout's cart revalidation transaction.
async function createPluginOrder(ref, userId, method, lines) {
  const total = lines.reduce((sum, line) => sum + line.price, 0);
  if (!lines.length || lines.some(line => !Number.isSafeInteger(line.price) || line.price <= 0)
      || !Number.isSafeInteger(total) || total > 2147483647) throw new Error('Invalid order amount.');
  const order=await createOrder(ref,userId,method,total,'plugin');
  await run(`INSERT INTO order_items(order_id,script_id,title,price_cents) VALUES
    ${lines.map(()=>'(?,?,?,?)').join(',')}`, ...lines.flatMap(line=>[order.id,line.id,line.title,line.price]));
  return order;
}

async function createOrder(ref,userId,method,total,type) {
  if (!(await require('./order-payment').checkoutMethods()).includes(method)
      || !Number.isSafeInteger(total) || total<require('./stripe').minimumTotal || total>require('./stripe').maximumTotal)
    throw new Error('Invalid automated checkout.');
  const {provider,currency}=method;
  return get(`INSERT INTO orders(ref,user_id,total_cents,method,payment_provider,payment_environment,currency,order_type)
    VALUES(?,?,?,?,?,?,?,?) RETURNING *`, ref, userId, total, method.label, provider, environment, currency,type);
}

async function orderLines(order) {
  return order.order_type==='custom'
    ? require('./db').all('SELECT title,amount AS price_cents FROM custom_orders WHERE order_id=?',order.id)
    : require('./db').all(`SELECT oi.title,oi.price_cents,s.slug,s.icon,s.id AS script_id FROM order_items oi
        JOIN scripts s ON s.id=oi.script_id WHERE oi.order_id=? ORDER BY oi.id`,order.id);
}

module.exports = { createOrder, orderLines, createPluginOrder, orderMetadata };
