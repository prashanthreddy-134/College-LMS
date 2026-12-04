'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDb(file) {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') fs.chmodSync(path.dirname(file), 0o700);
  }
  const db = new DatabaseSync(file);
  // The SQLite file contains account and student data; keep it private on POSIX hosts.
  if (file !== ':memory:' && process.platform !== 'win32') fs.chmodSync(file, 0o600);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','teacher','student')),
      pw_hash TEXT NOT NULL,
      must_change INTEGER NOT NULL DEFAULT 1,
      disabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL DEFAULT (datetime('now')),
      actor TEXT,
      action TEXT NOT NULL,
      target TEXT,
      ip TEXT
    );
  `);
  require('./classes').migrate(db);
  require('./learning').migrate(db);
  require('./assessments').migrate(db);
  require('./schedule').migrate(db);
  require('./mfa').migrate(db);
  require('./college').migrate(db);
  require('./workflows').migrate(db);
  require('./student_portal').migrate(db);
  require('./exams').migrate(db);
  require('./student_experience').migrate(db);
  require('./student_materials').migrate(db);
  require('./phase1_completion').migrate(db);
  require('./placement_resumes').migrate(db);
  require('./notification_delivery').migrate(db);
  require('./student_risk').migrate(db);
  require('./content_authoring').migrate(db);
  require('./question_bank').migrate(db);
  return db;
}
module.exports = { openDb };
