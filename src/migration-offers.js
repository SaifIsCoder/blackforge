'use strict';
module.exports = postgres => `CREATE TABLE request_offers (
 id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL REFERENCES custom_requests(id),
 parent_id INTEGER REFERENCES request_offers(id), proposer INTEGER NOT NULL REFERENCES users(id),
 side TEXT NOT NULL, scope TEXT NOT NULL, terms TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount BETWEEN 50 AND 99999999),
 currency TEXT NOT NULL CHECK(currency='USD'), days INTEGER NOT NULL, revisions INTEGER NOT NULL,
 expires BIGINT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL DEFAULT (datetime('now')),
 accepted_by INTEGER REFERENCES users(id),accepted_at TEXT
);
CREATE UNIQUE INDEX active_proposal ON request_offers(request_id) WHERE status IN ('pending','accepted');
CREATE TABLE custom_orders (
 order_id INTEGER PRIMARY KEY REFERENCES orders(id), request_id INTEGER UNIQUE NOT NULL REFERENCES custom_requests(id),
 offer_id INTEGER UNIQUE NOT NULL REFERENCES request_offers(id), title TEXT NOT NULL, amount INTEGER NOT NULL,
 payment_deadline BIGINT NOT NULL, state TEXT NOT NULL DEFAULT 'awaiting_payment',due_at BIGINT,
 used_revisions INTEGER NOT NULL DEFAULT 0
);
${postgres ? `
CREATE FUNCTION frozen_agreement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable agreement'; END; $$;
CREATE TRIGGER frozen_offer BEFORE UPDATE OR DELETE ON request_offers FOR EACH ROW WHEN (OLD.status='accepted') EXECUTE FUNCTION frozen_agreement();
CREATE TRIGGER frozen_job BEFORE UPDATE OF amount,title,order_id,offer_id,request_id,payment_deadline OR DELETE ON custom_orders FOR EACH ROW EXECUTE FUNCTION frozen_agreement();
` : `
CREATE TRIGGER frozen_offer BEFORE UPDATE ON request_offers WHEN OLD.status='accepted' BEGIN SELECT RAISE(ABORT,'immutable agreement'); END;
CREATE TRIGGER frozen_offer_delete BEFORE DELETE ON request_offers WHEN OLD.status='accepted' BEGIN SELECT RAISE(ABORT,'immutable agreement'); END;
CREATE TRIGGER frozen_job BEFORE UPDATE OF amount,title,order_id,offer_id,request_id,payment_deadline ON custom_orders BEGIN SELECT RAISE(ABORT,'immutable agreement'); END;
CREATE TRIGGER frozen_job_delete BEFORE DELETE ON custom_orders BEGIN SELECT RAISE(ABORT,'immutable agreement'); END;
`}`;
