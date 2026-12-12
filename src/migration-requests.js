'use strict';
module.exports = `ALTER TABLE custom_requests ADD COLUMN deleted_at TEXT;
ALTER TABLE custom_requests ADD COLUMN closed_by INTEGER REFERENCES users(id);
ALTER TABLE custom_requests ADD COLUMN close_reason TEXT;
ALTER TABLE custom_requests ADD COLUMN assigned_admin_id INTEGER REFERENCES users(id);
ALTER TABLE custom_requests ADD COLUMN legacy_review INTEGER NOT NULL DEFAULT 0;
UPDATE custom_requests SET legacy_review=1 WHERE status IN ('quoted','accepted');
CREATE TABLE request_participants(
 request_id INTEGER NOT NULL REFERENCES custom_requests(id),user_id INTEGER NOT NULL REFERENCES users(id),
 archived INTEGER NOT NULL DEFAULT 0, last_read INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(request_id,user_id)
);
CREATE INDEX request_owner ON custom_requests(user_id,id);`;
