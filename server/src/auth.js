import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { HttpError } from './errors.js';
import { createLimiter } from './rateLimit.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const publicUser = ({ id, email, name, role }) => ({ id, email, name, role });

export function createAuth({ store, config }) {
  const sign = (user) => jwt.sign({ sub: String(user.id) }, config.jwtSecret, { expiresIn: '7d' });
  const loginLimit = createLimiter(10, 60_000);

  /** Requires a valid bearer token. The role is read from the database, never trusted from the client. */
  function requireUser(req, _res, next) {
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'Log in to do that');
    try {
      req.user = store.userById(Number(jwt.verify(token, config.jwtSecret).sub));
    } catch {
      throw new HttpError(401, 'Your session has expired. Log in again');
    }
    if (!req.user) throw new HttpError(401, 'Account no longer exists');
    next();
  }

  const requireRole = (role) => [
    requireUser,
    (req, _res, next) => {
      if (req.user.role !== role) throw new HttpError(403, `Only ${role}s can do that`);
      next();
    },
  ];

  const router = Router();

  router.post('/signup', async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const name = String(req.body?.name ?? '').trim();
    if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address');
    if (password.length < 6 || password.length > 72) throw new HttpError(400, 'Password must be 6 to 72 characters');
    if (!name || name.length > 40) throw new HttpError(400, 'Name must be 1 to 40 characters');

    const passwordHash = await bcrypt.hash(password, 10);
    if (store.userByEmail(email)) throw new HttpError(409, 'That email already has an account');
    // Signup always creates a fan; any "role" in the request body is ignored.
    const id = store.createUser({ email, passwordHash, name, role: 'fan' });
    const user = store.userById(id);
    res.status(201).json({ token: sign(user), user });
  });

  router.post('/login', async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (!loginLimit(`${req.ip}:${email}`).allowed) throw new HttpError(429, 'Too many attempts. Wait a minute');
    const row = store.userByEmail(email);
    const ok = row && (await bcrypt.compare(String(req.body?.password ?? ''), row.password_hash));
    if (!ok) throw new HttpError(401, 'Wrong email or password');
    res.json({ token: sign(row), user: publicUser(row) });
  });

  /** Creates (or promotes) the admin named in the environment. */
  async function seedAdmin() {
    const { adminEmail, adminPassword } = config;
    if (!adminEmail || !adminPassword) return;
    const email = adminEmail.toLowerCase();
    const passwordHash = await bcrypt.hash(adminPassword, 10);
    const existing = store.userByEmail(email);
    if (existing) store.makeAdmin(existing.id, passwordHash);
    else store.createUser({ email, passwordHash, name: 'Admin', role: 'admin' });
  }

  return { router, requireUser, requireRole, seedAdmin };
}
