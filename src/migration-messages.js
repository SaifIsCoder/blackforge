'use strict';
module.exports = `CREATE TABLE request_messages(
 id INTEGER PRIMARY KEY AUTOINCREMENT,request_id INTEGER NOT NULL REFERENCES custom_requests(id),
 sender_id INTEGER REFERENCES users(id),role TEXT NOT NULL,kind TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT
);
CREATE INDEX message_cursor ON request_messages(request_id,id);
INSERT INTO request_messages(request_id,role,kind,body)
 SELECT id,'Historical reply','legacy',admin_note FROM custom_requests WHERE trim(admin_note)<>'';`;
