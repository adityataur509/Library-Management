// server.js - runs the project on your own computer (local testing only)
// On Vercel, api/index.js is used directly, so this file is not needed there.
require('dotenv').config(); // reads DATABASE_URL from the .env file

const app = require('./api/index');

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
