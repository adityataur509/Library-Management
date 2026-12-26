// api/index.js - Express backend, runs as a Vercel serverless function
const express = require('express');
const path = require('path');
const { query, init } = require('../db');

const app = express();
const FINE_PER_DAY = 5; // Rs. per late day

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// Make sure tables exist before any API call
app.use('/api', async (req, res, next) => {
  try {
    await init();
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database connection failed. Check DATABASE_URL.' });
  }
});

// Helper: lets async route errors reach the error handler
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const today = () => new Date().toISOString().slice(0, 10);

function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Server-side validation for books
function validateBook(body) {
  const errors = [];
  const title = String(body.title || '').trim();
  const author = String(body.author || '').trim();
  const category = String(body.category || '').trim();
  const isbn = String(body.isbn || '').trim();
  const copies = Number(body.copies);

  if (title.length < 2 || title.length > 150) errors.push('Title must be 2-150 characters');
  if (author.length < 2 || author.length > 100) errors.push('Author must be 2-100 characters');
  if (!category) errors.push('Category is required');
  if (isbn && !/^[0-9Xx-]{10,17}$/.test(isbn)) errors.push('ISBN format is invalid');
  if (!Number.isInteger(copies) || copies < 1 || copies > 1000) {
    errors.push('Copies must be a whole number between 1 and 1000');
  }

  return { errors, value: { title, author, isbn, category, copies } };
}

// Adds "available" = total copies minus currently issued
const BOOK_SELECT = `
  SELECT b.*,
    b.copies - (SELECT COUNT(*)::int FROM issues i
                WHERE i.book_id = b.id AND i.return_date IS NULL) AS available
  FROM books b`;

// ---------- BOOKS (CRUD + search) ----------

app.get('/api/books', wrap(async (req, res) => {
  const q = `%${String(req.query.search || '').trim()}%`;
  const { rows } = await query(
    `${BOOK_SELECT}
     WHERE b.title ILIKE $1 OR b.author ILIKE $1 OR b.category ILIKE $1
     ORDER BY b.id DESC`,
    [q]
  );
  res.json(rows);
}));

app.post('/api/books', wrap(async (req, res) => {
  const { errors, value } = validateBook(req.body);
  if (errors.length) return res.status(400).json({ errors });

  const { rows } = await query(
    `INSERT INTO books (title, author, isbn, category, copies)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [value.title, value.author, value.isbn, value.category, value.copies]
  );
  res.status(201).json({ id: rows[0].id });
}));

app.put('/api/books/:id', wrap(async (req, res) => {
  const { errors, value } = validateBook(req.body);
  if (errors.length) return res.status(400).json({ errors });

  const id = Number(req.params.id);
  const issued = await query(
    'SELECT COUNT(*)::int AS n FROM issues WHERE book_id = $1 AND return_date IS NULL',
    [id]
  );
  if (value.copies < issued.rows[0].n) {
    return res.status(400).json({
      errors: [`Copies cannot be less than currently issued (${issued.rows[0].n})`]
    });
  }

  const result = await query(
    `UPDATE books SET title = $1, author = $2, isbn = $3, category = $4, copies = $5
     WHERE id = $6`,
    [value.title, value.author, value.isbn, value.category, value.copies, id]
  );
  if (!result.rowCount) return res.status(404).json({ error: 'Book not found' });
  res.json({ ok: true });
}));

app.delete('/api/books/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const issued = await query(
    'SELECT COUNT(*)::int AS n FROM issues WHERE book_id = $1 AND return_date IS NULL',
    [id]
  );
  if (issued.rows[0].n) {
    return res.status(400).json({ error: 'Book is currently issued. Return it first.' });
  }

  const result = await query('DELETE FROM books WHERE id = $1', [id]);
  if (!result.rowCount) return res.status(404).json({ error: 'Book not found' });
  res.json({ ok: true });
}));

// ---------- ISSUES (issue and return) ----------

app.get('/api/issues', wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT i.*, b.title AS book_title
     FROM issues i JOIN books b ON b.id = i.book_id
     ORDER BY i.id DESC`
  );
  res.json(rows);
}));

app.post('/api/issues', wrap(async (req, res) => {
  const bookId = Number(req.body.book_id);
  const member = String(req.body.member_name || '').trim();
  const days = Number(req.body.days);
  const errors = [];

  if (!Number.isInteger(bookId) || bookId < 1) errors.push('Please select a book');
  if (member.length < 2 || member.length > 100) errors.push('Member name must be 2-100 characters');
  if (!Number.isInteger(days) || days < 1 || days > 60) errors.push('Days must be between 1 and 60');
  if (errors.length) return res.status(400).json({ errors });

  const bookResult = await query(`${BOOK_SELECT} WHERE b.id = $1`, [bookId]);
  const book = bookResult.rows[0];
  if (!book) return res.status(404).json({ error: 'Book not found' });
  if (book.available < 1) return res.status(400).json({ error: 'No copies available' });

  const issueDate = today();
  const { rows } = await query(
    `INSERT INTO issues (book_id, member_name, issue_date, due_date)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [bookId, member, issueDate, addDays(issueDate, days)]
  );
  res.status(201).json({ id: rows[0].id });
}));

app.put('/api/issues/:id/return', wrap(async (req, res) => {
  const found = await query('SELECT * FROM issues WHERE id = $1', [Number(req.params.id)]);
  const issue = found.rows[0];
  if (!issue) return res.status(404).json({ error: 'Issue record not found' });
  if (issue.return_date) return res.status(400).json({ error: 'Book already returned' });

  const returnDate = today();
  await query('UPDATE issues SET return_date = $1 WHERE id = $2', [returnDate, issue.id]);

  const lateDays = Math.max(
    0,
    Math.round((Date.parse(returnDate) - Date.parse(issue.due_date)) / 86400000)
  );
  res.json({ ok: true, lateDays, fine: lateDays * FINE_PER_DAY });
}));

// ---------- STATS ----------

app.get('/api/stats', wrap(async (req, res) => {
  const { rows } = await query(`
    SELECT
      (SELECT COUNT(*)::int FROM books) AS titles,
      (SELECT COALESCE(SUM(copies), 0)::int FROM books) AS copies,
      (SELECT COUNT(*)::int FROM issues WHERE return_date IS NULL) AS issued,
      (SELECT COUNT(*)::int FROM issues WHERE return_date IS NULL AND due_date < $1) AS overdue
  `, [today()]);
  res.json(rows[0]);
}));

// ---------- CONTACT FORM ----------

app.post('/api/messages', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim();
  const message = String(req.body.message || '').trim();
  const errors = [];

  if (name.length < 2 || name.length > 100) errors.push('Name must be 2-100 characters');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Please enter a valid email');
  if (message.length < 10 || message.length > 1000) errors.push('Message must be 10-1000 characters');
  if (errors.length) return res.status(400).json({ errors });

  await query('INSERT INTO messages (name, email, message) VALUES ($1, $2, $3)', [name, email, message]);
  res.status(201).json({ ok: true });
}));

// ---------- Unknown API route ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ---------- Error handler (bad JSON, server errors) ----------
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.status === 400 ? 'Invalid request data' : 'Server error' });
});

module.exports = app;
