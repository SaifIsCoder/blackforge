'use strict';
module.exports = `CREATE TABLE plugin_images (
 id INTEGER PRIMARY KEY AUTOINCREMENT, script_id INTEGER NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
 alt TEXT NOT NULL, position INTEGER NOT NULL, content TEXT NOT NULL
);
CREATE INDEX gallery ON plugin_images(script_id,position);`;
