// app.js - frontend logic (runs in the browser)
const $ = id => document.getElementById(id);

let booksCache = [];   // list of books from the server
let editingId = null;  // id of the book being edited (null = adding new)

// Escape text so it is safe to show inside HTML
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const today = () => new Date().toISOString().slice(0, 10);

// Helper to call the backend API and handle errors in one place
async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data.errors && data.errors.join(', ')) || data.error || 'Something went wrong');
  }
  return data;
}

// Small popup message
function toast(message, isError = false) {
  const t = $('toast');
  t.textContent = message;
  t.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = 'toast'), 3000);
}

// ---------- DASHBOARD ----------
async function loadStats() {
  const s = await api('/api/stats');
  $('statTitles').textContent = s.titles;
  $('statCopies').textContent = s.copies;
  $('statIssued').textContent = s.issued;
  $('statOverdue').textContent = s.overdue;
}

// ---------- BOOKS ----------
async function loadBooks() {
  const search = $('searchBox').value.trim();
  booksCache = await api('/api/books?search=' + encodeURIComponent(search));

  $('booksBody').innerHTML = booksCache.length
    ? booksCache.map(b => `
        <tr>
          <td><strong>${esc(b.title)}</strong></td>
          <td>${esc(b.author)}</td>
          <td>${esc(b.category)}</td>
          <td>${esc(b.isbn || '-')}</td>
          <td>${b.copies}</td>
          <td><span class="badge ${b.available > 0 ? 'green' : 'red'}">${b.available}</span></td>
          <td class="actions">
            <button class="btn small" data-edit="${b.id}">Edit</button>
            <button class="btn small red" data-delete="${b.id}">Delete</button>
          </td>
        </tr>`).join('')
    : `<tr><td colspan="7" class="empty">No books found</td></tr>`;
}

function resetBookForm() {
  $('bookForm').reset();
  $('bCopies').value = 1;
  editingId = null;
  $('bookSubmit').textContent = 'Add Book';
  $('bookCancel').style.display = 'none';
}

function fillBookForm(b) {
  $('bTitle').value = b.title;
  $('bAuthor').value = b.author;
  $('bIsbn').value = b.isbn || '';
  $('bCategory').value = b.category;
  $('bCopies').value = b.copies;
  editingId = b.id;
  $('bookSubmit').textContent = 'Update Book';
  $('bookCancel').style.display = 'inline-block';
}

// Read values from the book form
function bookFormData() {
  return {
    title: $('bTitle').value.trim(),
    author: $('bAuthor').value.trim(),
    isbn: $('bIsbn').value.trim(),
    category: $('bCategory').value,
    copies: $('bCopies').value
  };
}

$('bookForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    if (editingId) {
      await api(`/api/books/${editingId}`, { method: 'PUT', body: JSON.stringify(bookFormData()) });
      toast('Book updated ✅');
    } else {
      await api('/api/books', { method: 'POST', body: JSON.stringify(bookFormData()) });
      toast('Book added ✅');
    }
    resetBookForm();
    await refreshAll();
  } catch (err) {
    toast(err.message, true);
  }
});

$('bookCancel').addEventListener('click', resetBookForm);

// Edit and Delete buttons (event delegation)
$('booksBody').addEventListener('click', async e => {
  const { edit, delete: del } = e.target.dataset;

  if (edit) {
    const b = booksCache.find(x => String(x.id) === edit);
    if (b) {
      fillBookForm(b);
      $('bookForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return;
  }

  if (del) {
    if (!confirm('Delete this book?')) return;
    try {
      await api(`/api/books/${del}`, { method: 'DELETE' });
      toast('Book deleted 🗑️');
      await refreshAll();
    } catch (err) {
      toast(err.message, true);
    }
  }
});

// Search: refresh list while typing
$('searchBox').addEventListener('input', () => {
  loadBooks().catch(err => toast(err.message, true));
});

// ---------- ISSUE / RETURN ----------
function loadBookOptions() {
  const available = booksCache.filter(b => b.available > 0);
  $('iBook').innerHTML = available.length
    ? available.map(b => `<option value="${b.id}">${esc(b.title)} (${b.available} left)</option>`).join('')
    : `<option value="">No books available</option>`;
}

async function loadIssues() {
  const issues = await api('/api/issues');
  const active = issues.filter(i => !i.return_date);

  $('issuedBody').innerHTML = active.length
    ? active.map(i => {
        const overdue = i.due_date < today();
        return `
          <tr>
            <td>${esc(i.book_title)}</td>
            <td>${esc(i.member_name)}</td>
            <td>${i.issue_date}</td>
            <td>${i.due_date}</td>
            <td>${overdue
              ? '<span class="badge red">Overdue</span>'
              : '<span class="badge orange">Issued</span>'}</td>
            <td><button class="btn small green" data-return="${i.id}">Return</button></td>
          </tr>`;
      }).join('')
    : `<tr><td colspan="6" class="empty">No books are currently issued</td></tr>`;
}

$('issueForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/api/issues', {
      method: 'POST',
      body: JSON.stringify({
        book_id: $('iBook').value,
        member_name: $('iMember').value.trim(),
        days: $('iDays').value
      })
    });
    toast('Book issued 📖');
    $('issueForm').reset();
    await refreshAll();
  } catch (err) {
    toast(err.message, true);
  }
});

$('issuedBody').addEventListener('click', async e => {
  const id = e.target.dataset.return;
  if (!id) return;
  try {
    const r = await api(`/api/issues/${id}/return`, { method: 'PUT' });
    toast(r.lateDays
      ? `Returned. Late ${r.lateDays} day(s), fine ₹${r.fine}`
      : 'Book returned successfully ✅');
    await refreshAll();
  } catch (err) {
    toast(err.message, true);
  }
});

// ---------- CONTACT FORM ----------
$('contactForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify({
        name: $('cName').value,
        email: $('cEmail').value,
        message: $('cMessage').value
      })
    });
    toast('Message sent! Thank you 🙏');
    e.target.reset();
  } catch (err) {
    toast(err.message, true);
  }
});

// ---------- MOBILE MENU ----------
$('menuBtn').addEventListener('click', () => $('navLinks').classList.toggle('open'));
document.querySelectorAll('.nav-links a').forEach(a =>
  a.addEventListener('click', () => $('navLinks').classList.remove('open'))
);

// ---------- REFRESH EVERYTHING ----------
async function refreshAll() {
  await loadBooks();
  await Promise.all([loadStats(), loadIssues()]);
  loadBookOptions();
}

// Start the app
resetBookForm();
refreshAll().catch(err => toast('Server not reachable: ' + err.message, true));
