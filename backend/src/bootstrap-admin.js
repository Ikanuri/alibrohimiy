'use strict';

require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('./db');

async function bootstrapAdmin() {
  const email = String(process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.BOOTSTRAP_ADMIN_PASSWORD || '');
  const displayName = String(process.env.BOOTSTRAP_ADMIN_NAME || '').trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Set a valid BOOTSTRAP_ADMIN_EMAIL in the environment.');
  }
  if (password.length < 16 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('BOOTSTRAP_ADMIN_PASSWORD must contain 16 to 72 UTF-8 bytes.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('alibrohimiy:bootstrap-admin'))");
    const existingAdmin = await client.query(
      "SELECT 1 FROM app_users WHERE role = 'superadmin' LIMIT 1"
    );
    if (existingAdmin.rowCount) {
      throw new Error('A super admin already exists. Use the user-management API instead.');
    }
    await client.query(
      `INSERT INTO app_users(email, display_name, password_hash, role)
       VALUES ($1, $2, $3, 'superadmin')`,
      [email, displayName || email, passwordHash]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  console.log(`Created initial super admin: ${email}`);
}

bootstrapAdmin()
  .catch(error => {
    console.error('Super-admin bootstrap failed.', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
