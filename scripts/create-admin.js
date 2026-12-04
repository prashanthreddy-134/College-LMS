'use strict';
const path = require('node:path');
const { openDb } = require('../src/db');
const { createAdmin } = require('../src/app');

const [username, ...rest] = process.argv.slice(2);
const name = rest.join(' ');
if (!username || !name || !process.env.ADMIN_PASSWORD) {
  console.error('Usage: ADMIN_PASSWORD=... node scripts/create-admin.js <username> <full name>');
  process.exit(1);
}
const db = openDb(process.env.DB_FILE || path.join(__dirname, '..', 'data', 'lms.db'));
try {
  createAdmin(db, { username, name, password: process.env.ADMIN_PASSWORD });
  console.log('Administrator created:', username);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
