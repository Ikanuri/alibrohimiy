'use strict';

const crypto = require('node:crypto');
const { ApiError } = require('./domain');

const COOKIE_NAME = 'ppai_session';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function cookieValue(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return null;
}

function cookieOptions(maxAge, secure) {
  return [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    ...(secure ? ['Secure'] : [])
  ].join('; ');
}

function setSessionCookie(res, token, maxAge, secure) {
  const attributes = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    ...(secure ? ['Secure'] : [])
  ];
  res.setHeader('Set-Cookie', attributes.join('; '));
}

function clearSessionCookie(res, secure) {
  res.setHeader('Set-Cookie', cookieOptions(0, secure));
}

function createAuthMiddleware(pool, sessionHours) {
  return async function loadAuthentication(req, res, next) {
    try {
      const token = cookieValue(req.headers.cookie, COOKIE_NAME);
      if (!token || !/^[a-f0-9]{64}$/.test(token)) return next();

      const result = await pool.query(
        `SELECT s.token_hash, s.csrf_token, u.id, u.email, u.display_name, u.role
         FROM user_sessions s
         JOIN app_users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_active = true`,
        [hashToken(token)]
      );
      if (!result.rowCount) return next();

      const row = result.rows[0];
      req.auth = {
        sessionHash: row.token_hash,
        csrfToken: row.csrf_token,
        user: {
          id: row.id,
          email: row.email,
          displayName: row.display_name,
          role: row.role
        }
      };
      await pool.query(
        `UPDATE user_sessions
         SET last_seen_at = now(), expires_at = now() + ($2 * interval '1 hour')
         WHERE token_hash = $1`,
        [row.token_hash, sessionHours]
      );
      next();
    } catch (error) {
      next(error);
    }
  };
}

function requireAuth(req, res, next) {
  if (!req.auth) return next(new ApiError(401, 'Silakan masuk terlebih dahulu.'));
  next();
}

function requireRoles(...roles) {
  return function checkRole(req, res, next) {
    if (!req.auth) return next(new ApiError(401, 'Silakan masuk terlebih dahulu.'));
    if (!roles.includes(req.auth.user.role)) {
      return next(new ApiError(403, 'Anda tidak memiliki izin untuk tindakan ini.'));
    }
    next();
  };
}

function requireCsrf(req, res, next) {
  if (!req.auth) return next(new ApiError(401, 'Silakan masuk terlebih dahulu.'));
  const origin = req.get('origin');
  const expectedOrigins = (process.env.APP_ORIGIN || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  if (origin && expectedOrigins.length && !expectedOrigins.includes(origin)) {
    return next(new ApiError(403, 'Asal permintaan tidak diizinkan.'));
  }

  const supplied = req.get('x-csrf-token') || '';
  const expected = req.auth.csrfToken;
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expected);
  if (suppliedBuffer.length !== expectedBuffer.length ||
      !require('node:crypto').timingSafeEqual(suppliedBuffer, expectedBuffer)) {
    return next(new ApiError(403, 'Token keamanan permintaan tidak valid.'));
  }
  next();
}

module.exports = {
  COOKIE_NAME,
  clearSessionCookie,
  createAuthMiddleware,
  hashToken,
  requireAuth,
  requireCsrf,
  requireRoles,
  setSessionCookie
};
