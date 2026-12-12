'use strict';
module.exports = `ALTER TABLE payment_events ADD COLUMN adjustment_data TEXT;
CREATE INDEX pending_adjustments ON payment_events(intent,outcome);`;
