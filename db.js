// db.js - connection to Neon PostgreSQL database
const { Pool } = require('pg');

// Vercel + Neon sets DATABASE_URL (or POSTGRES_URL) automatically
const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!connectionString) {
  console.warn('WARNING: DATABASE_URL is not set');
}

const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false }, // Neon needs SSL
  max: 1                              // recommended for serverless
});

// Run any SQL query
function query(text, params = []) {
  return pool.query(text, params);
}

// Create tables once (and add sample books if the table is empty)
let ready = null;
function init() {
  if (!ready) {
    ready = createTables().catch(err => {
      ready = null; // allow retry on next request
      throw err;
    });
  }
  return ready;
}

async function createTables() {
  await query(`
    CREATE TABLE IF NOT EXISTS books (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      isbn TEXT,
      category TEXT NOT NULL,
      copies INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT NOW()
    )`);

  await query(`
    CREATE TABLE IF NOT EXISTS issues (
      id SERIAL PRIMARY KEY,
      book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      member_name TEXT NOT NULL,
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      return_date TEXT
    )`);

  await query(`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    )`);

  const { rows } = await query('SELECT COUNT(*)::int AS n FROM books');
  if (rows[0].n === 0) {
    const samples = [
      ['Wings of Fire', 'A.P.J. Abdul Kalam', '9788173711466', 'Biography', 3],
      ['The Alchemist', 'Paulo Coelho', '9780062315007', 'Fiction', 2],
      ['A Brief History of Time', 'Stephen Hawking', '9780553380163', 'Science', 2],
      ['Clean Code', 'Robert C. Martin', '9780132350884', 'Technology', 1],
      ['Sapiens', 'Yuval Noah Harari', '9780062316097', 'History', 2]
    ];
    for (const s of samples) {
      await query(
        'INSERT INTO books (title, author, isbn, category, copies) VALUES ($1, $2, $3, $4, $5)',
        s
      );
    }
  }
}

module.exports = { query, init };
