import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

const args = process.argv.slice(2);
const get = (key: string, fallback = '') => {
  const i = args.indexOf(`--${key}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const email = get('email').toLowerCase();
const password = get('password');
const name = get('name', 'Administrator');
if (!email || !password || password.length < 10) {
  console.error('Usage: npm run create-admin -- --email admin@example.com --password StrongPassword123 --name "Admin"');
  process.exit(1);
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const hash = await bcrypt.hash(password, 12);
  await pool.query(
    `INSERT INTO admins(name,email,password_hash) VALUES($1,$2,$3)
     ON CONFLICT(email) DO UPDATE SET name=EXCLUDED.name,password_hash=EXCLUDED.password_hash`,
    [name, email, hash]
  );
  console.log(`Admin account ready: ${email}`);
} finally {
  await pool.end();
}
