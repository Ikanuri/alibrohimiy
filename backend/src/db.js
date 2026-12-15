'use strict';

const { Pool, types } = require('pg');

// Return PostgreSQL DATE columns as raw 'YYYY-MM-DD' strings so local timezone offsets never shift dates.
types.setTypeParser(types.builtins.DATE, value => value);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DATABASE_POOL_MAX || 10),
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : false,
  application_name: 'alibrohimiy-backend'
});

pool.on('error', error => {
  console.error('Unexpected PostgreSQL pool error.', error);
});

module.exports = pool;
