'use strict';

require('dotenv').config();
const fs = require('node:fs/promises');
const path = require('node:path');
const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('alibrohimiy:migrations'))");
    lockAcquired = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const directory = path.resolve(__dirname, '..', 'sql');
    const filenames = (await fs.readdir(directory))
      .filter(filename => /^\d+_[a-z0-9_]+\.sql$/.test(filename))
      .sort();

    for (const filename of filenames) {
      const applied = await client.query(
        'SELECT 1 FROM schema_migrations WHERE filename = $1',
        [filename]
      );
      if (applied.rowCount) continue;

      const sql = await fs.readFile(path.join(directory, filename), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(filename) VALUES ($1)', [filename]);
        await client.query('COMMIT');
        console.log(`Applied migration ${filename}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    try {
      if (lockAcquired) await client.query("SELECT pg_advisory_unlock(hashtext('alibrohimiy:migrations'))");
    } finally {
      client.release();
      await pool.end();
    }
  }
}

migrate().catch(error => {
  console.error('Database migration failed.', error);
  process.exitCode = 1;
});
