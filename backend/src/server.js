'use strict';

require('dotenv').config();
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const express = require('express');
const path = require('node:path');
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');
const QRCode = require('qrcode');
const XLSX = require('xlsx');
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const pool = require('./db');
const {
  ApiError,
  FAN_CATEGORIES,
  GENDERS,
  ROLES,
  STUDENT_STATUSES,
  cleanText,
  generateNis,
  validAcademicYear,
  validateIsoDate,
  validateNik,
  validateStudentInput
} = require('./domain');
const {
  clearSessionCookie,
  createAuthMiddleware,
  hashToken,
  requireAuth,
  requireCsrf,
  requireRoles,
  setSessionCookie
} = require('./auth');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be configured before starting the API.');
}

const app = express();
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const frontendRoot = path.resolve(__dirname, '..', '..');
const sessionHours = Math.max(1, Number(process.env.SESSION_HOURS || 8));
const secureCookie = process.env.COOKIE_SECURE === 'true';
const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const publicUser = user => ({
  id: user.id,
  email: user.email,
  displayName: user.display_name,
  role: user.role
});

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'connect-src': ["'self'"],
      ...(secureCookie ? {} : { 'upgrade-insecure-requests': null })
    }
  }
}));
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  // Biarkan multer yang menangani multipart/form-data (upload file)
  if (req.headers['content-type']?.startsWith('multipart/form-data')) return next();
  if (req.body === undefined || req.body === null) req.body = {};
  if (typeof req.body !== 'object' || Array.isArray(req.body)) {
    return next(new ApiError(400, 'Isi permintaan harus berupa objek JSON.'));
  }
  next();
});

app.get('/', (req, res) => res.sendFile(path.join(frontendRoot, 'index.html')));
app.get('/app.js', (req, res) => res.sendFile(path.join(frontendRoot, 'app.js')));
app.get('/style.css', (req, res) => res.sendFile(path.join(frontendRoot, 'style.css')));
app.get('/pondok-logo.jpg', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'pondok-logo.jpg')));
app.get('/js/xlsx.full.min.js', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'js', 'xlsx.full.min.js')));

function assertAcademicYear(value) {
  if (!validAcademicYear(value)) throw new ApiError(400, 'Tahun ajaran harus berformat YYYY-YYYY berurutan.');
  return value;
}

function assertSemester(value) {
  const semester = Number(value);
  if (![1, 2].includes(semester)) throw new ApiError(400, 'Semester harus 1 atau 2.');
  return semester;
}

function assertEnum(value, values, label) {
  if (!values.includes(value)) throw new ApiError(400, `${label} tidak valid.`);
  return value;
}

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function audit(client, req, action, entityType, entityId, metadata = {}, actorId = null) {
  await client.query(
    `INSERT INTO audit_log(actor_id, action, entity_type, entity_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [actorId || (req.auth ? req.auth.user.id : null), action, entityType, entityId ? String(entityId) : null, JSON.stringify(metadata)]
  );
}

function validateEmail(value) {
  const email = cleanText(value, 254, 'Email', { optional: false }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Format email tidak valid.');
  return email;
}

function validatePassword(value, label = 'Kata sandi') {
  if (typeof value !== 'string' || value.length < 16 || Buffer.byteLength(value, 'utf8') > 72) {
    throw new ApiError(400, `${label} harus memiliki 16 sampai 72 byte.`);
  }
  return value;
}

function getStudentInput(row) {
  const asIso = value => value instanceof Date ? value.toISOString().slice(0, 10) : value;
  return {
    name: row.name,
    nik: row.nik,
    gender: row.gender,
    entryGregorian: asIso(row.entry_gregorian),
    entryHijri: row.entry_hijri,
    birthPlace: row.birth_place,
    birthDate: asIso(row.birth_date),
    provinceCode: row.province_code,
    province: row.province,
    regencyCode: row.regency_code,
    regency: row.regency,
    districtCode: row.district_code,
    district: row.district,
    villageCode: row.village_code,
    village: row.village,
    hamlet: row.hamlet,
    fatherName: row.father_name,
    motherName: row.mother_name,
    parentContact: row.parent_contact,
    classLevel: row.class_level,
    classSection: row.class_section,
    room: row.room,
    departureDate: asIso(row.departure_date),
    alumniContact: row.alumni_contact,
    isDeceased: row.is_deceased,
    status: row.status
  };
}

const STUDENT_COLUMNS = {
  name: 'name',
  nik: 'nik',
  gender: 'gender',
  entryGregorian: 'entry_gregorian',
  entryHijri: 'entry_hijri',
  birthPlace: 'birth_place',
  birthDate: 'birth_date',
  provinceCode: 'province_code',
  province: 'province',
  regencyCode: 'regency_code',
  regency: 'regency',
  districtCode: 'district_code',
  district: 'district',
  villageCode: 'village_code',
  village: 'village',
  hamlet: 'hamlet',
  fatherName: 'father_name',
  motherName: 'mother_name',
  parentContact: 'parent_contact',
  classLevel: 'class_level',
  classSection: 'class_section',
  room: 'room',
  departureDate: 'departure_date',
  alumniContact: 'alumni_contact',
  isDeceased: 'is_deceased',
  status: 'status'
};

async function recordResidence(client, studentId, input, userId) {
  await client.query(
    `UPDATE student_residences SET valid_until = current_date
     WHERE student_id = $1 AND valid_until IS NULL`,
    [studentId]
  );
  await client.query(
    `INSERT INTO student_residences(
       student_id, province_code, province, regency_code, regency,
       district_code, district, village_code, village, hamlet, recorded_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      studentId, input.provinceCode, input.province, input.regencyCode, input.regency,
      input.districtCode, input.district, input.villageCode, input.village, input.hamlet, userId
    ]
  );
}

app.get('/health', asyncRoute(async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
}));

app.use('/api', createAuthMiddleware(pool, sessionHours));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan masuk. Silakan coba kembali nanti.' }
});
const pinSetupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan mengatur PIN. Silakan coba kembali nanti.' }
});
const cooperativePurchaseLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan transaksi. Silakan coba kembali nanti.' }
});
const dummyPasswordHash = bcrypt.hashSync('invalid-login-timing-equalizer', 12);

app.post('/api/auth/login', loginLimiter, asyncRoute(async (req, res) => {
  const email = validateEmail(req.body && req.body.email);
  const password = req.body && req.body.password;
  if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 72) {
    throw new ApiError(400, 'Email atau kata sandi tidak valid.');
  }
  const result = await pool.query('SELECT * FROM app_users WHERE email = $1', [email]);
  const user = result.rows[0];
  const matches = await bcrypt.compare(password, user ? user.password_hash : dummyPasswordHash);
  const locked = user && user.locked_until && new Date(user.locked_until).getTime() > Date.now();
  if (!user || !matches || !user.is_active || locked) {
    if (user && !matches) {
      await pool.query(
        `UPDATE app_users
         SET failed_login_attempts = failed_login_attempts + 1,
             locked_until = CASE
               WHEN failed_login_attempts + 1 >= 5 THEN now() + interval '15 minutes'
               ELSE locked_until
             END
         WHERE id = $1`,
        [user.id]
      );
    }
    throw new ApiError(401, 'Email atau kata sandi tidak valid.');
  }

  const token = crypto.randomBytes(32).toString('hex');
  const csrfToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  await transaction(async client => {
    await client.query(
      'UPDATE app_users SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1',
      [user.id]
    );
    await client.query('DELETE FROM user_sessions WHERE expires_at <= now()');
    await client.query(
      `INSERT INTO user_sessions(token_hash, user_id, csrf_token, expires_at)
       VALUES ($1, $2, $3, now() + ($4 * interval '1 hour'))`,
      [tokenHash, user.id, csrfToken, sessionHours]
    );
    await audit(client, req, 'login', 'app_user', user.id, {}, user.id);
  });
  setSessionCookie(res, token, sessionHours * 60 * 60, secureCookie);
  res.json({ user: publicUser(user), csrfToken });
}));

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.auth.user, csrfToken: req.auth.csrfToken });
});

app.post('/api/auth/logout', requireAuth, requireCsrf, asyncRoute(async (req, res) => {
  await transaction(async client => {
    await client.query('DELETE FROM user_sessions WHERE token_hash = $1', [req.auth.sessionHash]);
    await audit(client, req, 'logout', 'app_user', req.auth.user.id);
  });
  clearSessionCookie(res, secureCookie);
  res.status(204).end();
}));

app.post('/api/auth/change-password', requireAuth, requireCsrf, asyncRoute(async (req, res) => {
  const currentPassword = req.body && req.body.currentPassword;
  const newPassword = validatePassword(req.body && req.body.newPassword, 'Kata sandi baru');
  if (typeof currentPassword !== 'string' || Buffer.byteLength(currentPassword, 'utf8') > 72) {
    throw new ApiError(400, 'Kata sandi saat ini tidak sesuai.');
  }
  const result = await pool.query('SELECT password_hash FROM app_users WHERE id = $1', [req.auth.user.id]);
  if (!result.rowCount || !(await bcrypt.compare(currentPassword, result.rows[0].password_hash))) {
    throw new ApiError(400, 'Kata sandi saat ini tidak sesuai.');
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await transaction(async client => {
    await client.query(
      'UPDATE app_users SET password_hash = $2, password_changed_at = now() WHERE id = $1',
      [req.auth.user.id, passwordHash]
    );
    await client.query('DELETE FROM user_sessions WHERE user_id = $1', [req.auth.user.id]);
    await audit(client, req, 'change_password', 'app_user', req.auth.user.id);
  });
  clearSessionCookie(res, secureCookie);
  res.status(204).end();
}));

app.get('/api/admin/users', requireAuth, requireRoles('superadmin'), asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT id, email, display_name, role, is_active, created_at, updated_at
     FROM app_users ORDER BY display_name, email`
  );
  res.json({ users: result.rows });
}));

app.post('/api/admin/users', requireAuth, requireCsrf, requireRoles('superadmin'), asyncRoute(async (req, res) => {
  const email = validateEmail(req.body && req.body.email);
  const displayName = cleanText(req.body && req.body.displayName, 120, 'Nama admin', { optional: false });
  const role = assertEnum(req.body && req.body.role, ROLES, 'Peran admin');
  const password = validatePassword(req.body && req.body.password);
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await transaction(async client => {
    const result = await client.query(
      `INSERT INTO app_users(email, display_name, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, display_name, role, is_active, created_at`,
      [email, displayName, passwordHash, role]
    );
    await audit(client, req, 'create', 'app_user', result.rows[0].id, { role });
    return result.rows[0];
  });
  res.status(201).json({ user });
}));

app.post('/api/admin/users/:id/reset-password', requireAuth, requireCsrf, requireRoles('superadmin'), asyncRoute(async (req, res) => {
  const password = validatePassword(req.body && req.body.password, 'Kata sandi baru');
  const passwordHash = await bcrypt.hash(password, 12);
  await transaction(async client => {
    const updated = await client.query(
      `UPDATE app_users SET password_hash = $2, password_changed_at = now(), updated_at = now()
       WHERE id = $1`,
      [req.params.id, passwordHash]
    );
    if (!updated.rowCount) throw new ApiError(404, 'Admin tidak ditemukan.');
    await client.query('DELETE FROM user_sessions WHERE user_id = $1', [req.params.id]);
    await audit(client, req, 'reset_password', 'app_user', req.params.id);
  });
  res.status(204).end();
}));

app.delete('/api/admin/users/:id', requireAuth, requireCsrf, requireRoles('superadmin'), asyncRoute(async (req, res) => {
  const { id } = req.params;
  await transaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('alibrohimiy:superadmin-roster'))");
    const found = await client.query('SELECT id, email, display_name, role, is_active FROM app_users WHERE id = $1 FOR UPDATE', [id]);
    if (!found.rowCount) throw new ApiError(404, 'Admin tidak ditemukan.');
    const target = found.rows[0];
    if (id === req.auth.user.id) throw new ApiError(400, 'Akun yang sedang digunakan tidak dapat dihapus.');
    if (target.role === 'superadmin' && target.is_active) {
      const count = await client.query(
        "SELECT count(*)::int AS count FROM app_users WHERE role = 'superadmin' AND is_active = true"
      );
      if (count.rows[0].count <= 1) throw new ApiError(400, 'Setidaknya satu super admin aktif harus dipertahankan.');
    }
    await audit(client, req, 'delete', 'app_user', id, {
      email: target.email,
      displayName: target.display_name,
      role: target.role
    });
    await client.query('DELETE FROM app_users WHERE id = $1', [id]);
  });
  res.status(204).end();
}));

app.patch('/api/admin/users/:id', requireAuth, requireCsrf, requireRoles('superadmin'), asyncRoute(async (req, res) => {
  const { id } = req.params;
  const user = await transaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('alibrohimiy:superadmin-roster'))");
    const found = await client.query('SELECT * FROM app_users WHERE id = $1 FOR UPDATE', [id]);
    if (!found.rowCount) throw new ApiError(404, 'Admin tidak ditemukan.');
    const existing = found.rows[0];
    const displayName = req.body.displayName === undefined
      ? existing.display_name
      : cleanText(req.body.displayName, 120, 'Nama admin', { optional: false });
    const role = req.body.role === undefined
      ? existing.role
      : assertEnum(req.body.role, ROLES, 'Peran admin');
    const isActive = req.body.isActive === undefined ? existing.is_active : req.body.isActive;
    if (typeof isActive !== 'boolean') throw new ApiError(400, 'Status aktif harus berupa boolean.');
    if (id === req.auth.user.id && (!isActive || role !== 'superadmin')) {
      throw new ApiError(400, 'Akun yang sedang digunakan tidak dapat dinonaktifkan atau diturunkan perannya.');
    }
    if (existing.role === 'superadmin' && existing.is_active && (!isActive || role !== 'superadmin')) {
      const count = await client.query(
        "SELECT count(*)::int AS count FROM app_users WHERE role = 'superadmin' AND is_active = true"
      );
      if (count.rows[0].count <= 1) throw new ApiError(400, 'Setidaknya satu super admin aktif harus dipertahankan.');
    }
    const updated = await client.query(
      `UPDATE app_users SET display_name = $2, role = $3, is_active = $4, updated_at = now()
       WHERE id = $1
       RETURNING id, email, display_name, role, is_active, created_at, updated_at`,
      [id, displayName, role, isActive]
    );
    if (!isActive) await client.query('DELETE FROM user_sessions WHERE user_id = $1', [id]);
    await audit(client, req, 'update', 'app_user', id, { role, isActive });
    return updated.rows[0];
  });
  res.json({ user });
}));

app.get('/api/students', requireAuth, asyncRoute(async (req, res) => {
  const conditions = [];
  const values = [];
  const addFilter = (sql, value) => {
    values.push(value);
    conditions.push(sql.replace('?', `$${values.length}`));
  };
  if (req.auth.user.role === 'alumni') addFilter('status = ?', 'alumni');
  if (req.query.status !== undefined) {
    addFilter('status = ?', assertEnum(req.query.status, STUDENT_STATUSES, 'Status'));
  }
  if (req.query.classLevel) addFilter('class_level = ?', cleanText(req.query.classLevel, 80, 'Kelas'));
  if (req.query.classSection !== undefined) addFilter('class_section = ?', cleanText(req.query.classSection, 80, 'Rombongan kelas') || '');
  if (req.query.room) addFilter('room = ?', cleanText(req.query.room, 120, 'Kamar'));
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  values.push(limit, offset);
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const columns = ['superadmin', 'secretary', 'alumni'].includes(req.auth.user.role)
    ? '*'
    : 'id, nis, name, status, gender, class_level, class_section, room, updated_at';
  const result = await pool.query(
    `SELECT ${columns} FROM students ${where}
     ORDER BY lower(name), nis LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
  );
  res.json({ students: result.rows, limit, offset });
}));

app.get('/api/dashboard/stats', requireAuth, requireRoles('superadmin', 'secretary', 'education'), asyncRoute(async (req, res) => {
  const status = assertEnum(req.query.status || 'alumni', ['alumni', 'santri'], 'Status persebaran');
  const level = assertEnum(req.query.level || 'regency', ['regency', 'district', 'village'], 'Tingkat wilayah');
  const gender = assertEnum(req.query.gender || 'all', ['all', ...GENDERS], 'Jenis kelamin');
  const regency = req.query.regency ? cleanText(req.query.regency, 120, 'Kabupaten') : '';
  const district = req.query.district ? cleanText(req.query.district, 120, 'Kecamatan') : '';
  if (level !== 'regency' && !regency) throw new ApiError(400, 'Kabupaten wajib dipilih untuk melihat rincian wilayah.');
  if (level === 'village' && !district) throw new ApiError(400, 'Kecamatan wajib dipilih untuk melihat rincian desa.');

  const regionColumn = level === 'regency' ? 'regency' : level === 'district' ? 'district' : 'village';
  const populationConditions = [`status = $1`];
  const params = [status];
  if (gender !== 'all') {
    params.push(gender);
    populationConditions.push(`gender = $${params.length}`);
  }
  if (level !== 'regency') {
    params.push(regency);
    populationConditions.push(`regency = $${params.length}`);
  }
  if (level === 'village') {
    params.push(district);
    populationConditions.push(`district = $${params.length}`);
  }
  const conditions = [...populationConditions, `${regionColumn} IS NOT NULL`, `btrim(${regionColumn}) <> ''`];
  const groupColumns = level === 'regency' ? 'regency' : level === 'district' ? 'regency, district' : 'regency, district, village';
  const nameColumn = regionColumn;
  const [summaryResult, classResult, roomResult, regionResult, totalResult] = await Promise.all([
    pool.query(`SELECT gender, status, COUNT(*)::int AS count FROM students GROUP BY gender, status`),
    pool.query(`SELECT gender, class_level, COUNT(*)::int AS count FROM students
      WHERE status = 'santri' AND class_level IS NOT NULL AND btrim(class_level) <> ''
      GROUP BY gender, class_level ORDER BY gender, class_level`),
    pool.query(`SELECT gender, room, COUNT(*)::int AS count FROM students
      WHERE status = 'santri' AND room IS NOT NULL AND btrim(room) <> ''
      GROUP BY gender, room ORDER BY gender, room`),
    pool.query(`SELECT gender, ${nameColumn} AS name, COUNT(*)::int AS count FROM students
      WHERE ${conditions.join(' AND ')} GROUP BY gender, ${groupColumns}, ${nameColumn} ORDER BY gender, ${nameColumn}`,
    params),
    pool.query(`SELECT gender, COUNT(*)::int AS count FROM students
      WHERE ${populationConditions.join(' AND ')} GROUP BY gender`, params)
  ]);
  const regions = regionResult.rows.map(row => ({ gender: row.gender, name: row.name, count: row.count }));
  const totalByGender = Object.fromEntries(totalResult.rows.map(row => [row.gender, row.count]));
  res.json({
    summary: summaryResult.rows,
    classes: classResult.rows,
    rooms: roomResult.rows,
    regions,
    total: Object.values(totalByGender).reduce((sum, count) => sum + count, 0),
    totalByGender,
    status,
    level,
    regency,
    district
  });
}));

app.post('/api/students', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary', 'alumni'), asyncRoute(async (req, res) => {
  const isAlumniAdmin = req.auth.user.role === 'alumni';
  const input = validateStudentInput(req.body, { creating: true });
  if (isAlumniAdmin) input.status = 'alumni';
  const familyCardStatus = !isAlumniAdmin && req.body.familyCardStatus !== undefined
    ? assertEnum(req.body.familyCardStatus, ['pending', 'verified'], 'Status setor Kartu Keluarga')
    : 'pending';
  const student = await transaction(async client => {
    const nis = await generateNis(client, input.entryHijri.slice(0, 4), input.gender);
    const fields = Object.keys(STUDENT_COLUMNS);
    const columns = fields.map(field => STUDENT_COLUMNS[field]);
    const values = fields.map(field => input[field]);
    const placeholders = values.map((value, index) => `$${index + 1}`).join(',');
    const result = await client.query(
      `INSERT INTO students(
         nis, ${columns.join(',')}, family_card_status, family_card_verified_at,
         family_card_verified_by, created_by, updated_by
       )
       VALUES (
         $${values.length + 1}, ${placeholders}, $${values.length + 2},
         CASE WHEN $${values.length + 2}::family_card_status = 'verified' THEN now() ELSE NULL END,
         CASE WHEN $${values.length + 2}::family_card_status = 'verified' THEN $${values.length + 3}::uuid ELSE NULL END,
         $${values.length + 3}, $${values.length + 3}
       )
       RETURNING *`,
      [...values, nis, familyCardStatus, req.auth.user.id]
    );
    const created = result.rows[0];
    await recordResidence(client, created.id, input, req.auth.user.id);
    await audit(client, req, 'create', 'student', created.id, { status: input.status });
    return created;
  });
  res.status(201).json({ student });
}));

// ─── Import/Export Excel ───────────────────────────────────────────────────

// Format ISO → DD/MM/YYYY untuk tampilan di Excel
function isoToDmy(value) {
  if (!value) return '';
  const v = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

// Parse DD/MM/YYYY → ISO YYYY-MM-DD
function dmyToIso(value, { date1904 = false } = {}) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const parts = XLSX.SSF.parse_date_code(value, { date1904 });
    if (parts?.y && parts?.m && parts?.d) {
      return `${String(parts.y).padStart(4, '0')}-${String(parts.m).padStart(2, '0')}-${String(parts.d).padStart(2, '0')}`;
    }
    return '';
  }
  const s = String(value || '').trim();
  // Sudah ISO?
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (!m) return '';
  const [, d, mo, y] = m;
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

// Konversi tanggal Masehi ISO → Hijriah ISO menggunakan Intl (Umm al-Qura, sama dengan browser)
const _hijriFormatter = (() => {
  try {
    return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', {
      year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC'
    });
  } catch { return null; }
})();

function gregorianIsoToHijriIso(isoDate) {
  if (!isoDate || !_hijriFormatter) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return '';
  try {
    const parts = _hijriFormatter.formatToParts(new Date(`${isoDate}T00:00:00Z`));
    const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  } catch { return ''; }
}

const EXCEL_COLUMNS = [
  { key: 'nis',           header: 'No. Induk',               example: '(kosong = otomatis)' },
  { key: 'nik',           header: 'NIK',                     example: '3529010101000001' },
  { key: 'name',          header: 'Nama *',                  example: 'Ahmad Fauzi' },
  { key: 'gender',        header: 'Jenis Kelamin *',         example: 'Putra / Putri' },
  { key: 'status',        header: 'Status *',                example: 'santri / alumni' },
  { key: 'entryGregorian',header: 'Tgl Masuk Masehi',        example: '15/07/2024' },
  { key: 'entryHijri',    header: 'Tgl Masuk Hijriah',       example: '09/01/1446' },
  { key: 'birthPlace',    header: 'Tempat Lahir',            example: 'Sumenep' },
  { key: 'birthDate',     header: 'Tgl Lahir',               example: '20/05/2010' },
  { key: 'fatherName',    header: 'Nama Ayah',               example: 'Abdullah' },
  { key: 'motherName',    header: 'Nama Ibu',                example: 'Fatimah' },
  { key: 'parentContact', header: 'Kontak Ortu',             example: '08123456789' },
  { key: 'hamlet',        header: 'Dusun',                   example: 'Krajan' },
  { key: 'village',       header: 'Desa',                    example: 'Kebonagung' },
  { key: 'district',      header: 'Kecamatan',               example: 'Ambunten' },
  { key: 'regency',       header: 'Kabupaten',               example: 'Sumenep' },
  { key: 'province',      header: 'Provinsi',                example: 'Jawa Timur' },
  { key: 'classLevel',    header: 'Kelas',                   example: "Isti'dad" },
  { key: 'classSection',  header: 'Rombongan',               example: 'A' },
  { key: 'room',          header: 'Kamar',                   example: 'A1' },
  { key: 'departureDate', header: 'Tgl Boyong',              example: '01/06/2026' },
  { key: 'alumniContact', header: 'Kontak Alumni',           example: '08129876543' },
  { key: 'isDeceased',    header: 'Sudah Wafat',             example: 'Wafat / Belum' },
];

// Template kosong untuk diisi pengguna
app.get('/api/students/import/template', requireAuth, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const headers = EXCEL_COLUMNS.map(c => c.header);
  const example = EXCEL_COLUMNS.map(c => c.example);
  const ws = XLSX.utils.aoa_to_sheet([headers, example]);
  ws['!cols'] = EXCEL_COLUMNS.map(() => ({ wch: 22 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', 'attachment; filename="template-import-santri.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// Export semua data santri ke Excel
app.get('/api/students/export', requireAuth, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT * FROM students ORDER BY lower(name), nis`
  );
  const headers = EXCEL_COLUMNS.map(c => c.header);
  const rows = result.rows.map(row => {
    return EXCEL_COLUMNS.map(c => {
      const map = {
        nis: row.nis || '',
        nik: row.nik || '',
        name: row.name || '',
        gender: row.gender || '',
        status: row.status || '',
        entryGregorian: isoToDmy(row.entry_gregorian),
        entryHijri: isoToDmy(row.entry_hijri),
        birthPlace: row.birth_place || '',
        birthDate: isoToDmy(row.birth_date),
        fatherName: row.father_name || '',
        motherName: row.mother_name || '',
        parentContact: row.parent_contact || '',
        hamlet: row.hamlet || '',
        village: row.village || '',
        district: row.district || '',
        regency: row.regency || '',
        province: row.province || '',
        classLevel: row.class_level || '',
        classSection: row.class_section || '',
        room: row.room || '',
        departureDate: isoToDmy(row.departure_date),
        alumniContact: row.alumni_contact || '',
        isDeceased: String(row.is_deceased || false),
      };
      return map[c.key] ?? '';
    });
  });
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = EXCEL_COLUMNS.map(() => ({ wch: 22 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data Santri');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const filename = `data-santri-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
}));

// Import data dari Excel — menambahkan ke data yang sudah ada
app.post('/api/students/import', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), upload.single('file'), asyncRoute(async (req, res) => {
  if (!req.file) throw new ApiError(400, 'File Excel tidak ditemukan dalam permintaan.');
  let wb;
  try {
    wb = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: false });
  } catch {
    throw new ApiError(400, 'File tidak dapat dibaca. Pastikan format file adalah .xlsx atau .xls.');
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
  const date1904 = Boolean(wb.Workbook?.WBProps?.date1904);
  if (!rows.length) throw new ApiError(400, 'Sheet pertama tidak memiliki data.');
  if (rows.length > 2000) throw new ApiError(400, 'Maksimal 2.000 baris per sekali import.');

  const headerMap = Object.fromEntries(EXCEL_COLUMNS.map(c => [c.header.replace(' *', ''), c.key]));

  const results = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNum = i + 2;
    const body = {};
    for (const [excelHeader, jsKey] of Object.entries(headerMap)) {
      const val = row[excelHeader] ?? row[excelHeader + ' *'] ?? '';
      body[jsKey] = ['entryGregorian', 'birthDate', 'departureDate'].includes(jsKey)
        ? dmyToIso(val, { date1904 })
      : String(val).trim();
    }

    const genderValue = String(body.gender || '').trim().toLocaleLowerCase('id-ID');
    if (['putra', 'laki-laki', 'laki laki'].includes(genderValue)) body.gender = 'male';
    else if (['putri', 'perempuan'].includes(genderValue)) body.gender = 'female';

    // Parse semua tanggal dari DD/MM/YYYY → ISO YYYY-MM-DD
    for (const key of ['entryGregorian', 'entryHijri', 'birthDate', 'departureDate']) {
      body[key] = dmyToIso(body[key], { date1904 }) || undefined;
    }

    // Terima format ekspor (Wafat/Belum) dan format lama (true/false).
    const deceasedValue = String(body.isDeceased || '').trim().toLocaleLowerCase('id-ID');
    body.isDeceased = ['wafat', 'true', '1', 'ya'].includes(deceasedValue);

    // Kosongkan string kosong agar jadi undefined di validator
    for (const key of ['nik', 'birthDate', 'departureDate']) {
      if (!body[key]) body[key] = undefined;
    }

    const manualNis = body.nis || '';
    const hasManualNis = /^\d{7,14}$/.test(manualNis);

    try {
      if (!hasManualNis) {
        // Tanpa NIS manual: Tgl Masuk Masehi wajib
        if (!body.entryGregorian) {
          throw new ApiError(400, 'Isi No. Induk atau Tgl Masuk Masehi (DD/MM/YYYY) untuk data baru.');
        }
        // Konversi Masehi → Hijriah otomatis jika Hijriah kosong
        if (!body.entryHijri) {
          body.entryHijri = gregorianIsoToHijriIso(body.entryGregorian);
          if (!body.entryHijri) throw new ApiError(400, 'Gagal mengkonversi Tgl Masuk Masehi ke Hijriah. Periksa format tanggal (DD/MM/YYYY).');
        }
      } else {
        // NIS manual: tanggal boleh kosong, isi placeholder dari tahun NIS
        const year = manualNis.slice(0, 4);
        if (!body.entryGregorian) body.entryGregorian = `${year}-01-01`;
        if (!body.entryHijri) body.entryHijri = `${year}-01-01`;
      }

      const input = validateStudentInput(body, { creating: true });
      const student = await transaction(async client => {
        let nis;
        if (hasManualNis) {
          const existing = await client.query(
            `SELECT id FROM students WHERE nis = $1
             UNION ALL SELECT student_id as id FROM nis_history WHERE nis = $1`,
            [manualNis]
          );
          if (existing.rowCount) throw new ApiError(409, `No. Induk "${manualNis}" sudah digunakan.`);
          nis = manualNis;
        } else {
          nis = await generateNis(client, input.entryHijri.slice(0, 4), input.gender);
        }
        const fields = Object.keys(STUDENT_COLUMNS);
        const columns = fields.map(f => STUDENT_COLUMNS[f]);
        const values = fields.map(f => input[f]);
        const placeholders = values.map((_, idx) => `$${idx + 1}`).join(',');
        const inserted = await client.query(
          `INSERT INTO students(nis, ${columns.join(',')}, created_by, updated_by)
           VALUES ($${values.length + 1}, ${placeholders}, $${values.length + 2}, $${values.length + 2})
           RETURNING id, nis, name`,
          [...values, nis, req.auth.user.id]
        );
        await recordResidence(client, inserted.rows[0].id, input, req.auth.user.id);
        await audit(client, req, 'import', 'student', inserted.rows[0].id, { source: 'excel', nisMode: hasManualNis ? 'manual' : 'auto' });
        return inserted.rows[0];
      });
      results.push({ row: rowNum, status: 'ok', nis: student.nis, name: student.name });
    } catch (err) {
      results.push({ row: rowNum, status: 'error', name: body.name || '(kosong)', message: err.message });
    }
  }
  const successCount = results.filter(r => r.status === 'ok').length;
  const errorCount = results.filter(r => r.status === 'error').length;
  res.json({ successCount, errorCount, results });
}));

// ──────────────────────────────────────────────────────────────────────────

app.get('/api/students/:id', requireAuth, asyncRoute(async (req, res) => {
  const columns = ['superadmin', 'secretary', 'alumni'].includes(req.auth.user.role)
    ? '*'
    : 'id, nis, name, status, gender, class_level, class_section, room';
  const result = await pool.query(`SELECT ${columns} FROM students WHERE id = $1`, [req.params.id]);
  if (!result.rowCount) throw new ApiError(404, 'Data santri tidak ditemukan.');
  if (req.auth.user.role === 'alumni' && result.rows[0].status !== 'alumni') {
    throw new ApiError(404, 'Data alumni tidak ditemukan.');
  }
  res.json({ student: result.rows[0] });
}));

app.patch('/api/students/:id/family-card-verification', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const status = assertEnum(
    req.body.status,
    ['pending', 'verified', 'needs_correction'],
    'Status pemeriksaan kartu keluarga'
  );
  const note = cleanText(req.body.note, 1000, 'Catatan pemeriksaan');
  const student = await transaction(async client => {
    const updated = await client.query(
      `UPDATE students
       SET family_card_status = $2,
           family_card_verified_at = CASE WHEN $2 = 'verified' THEN now() ELSE NULL END,
           family_card_verified_by = CASE WHEN $2 = 'verified' THEN $3 ELSE NULL END,
           family_card_note = $4,
           updated_by = $3,
           updated_at = now()
       WHERE id = $1 RETURNING id, nis, name, family_card_status,
         family_card_verified_at, family_card_verified_by, family_card_note`,
      [req.params.id, status, req.auth.user.id, note]
    );
    if (!updated.rowCount) throw new ApiError(404, 'Data santri tidak ditemukan.');
    await audit(client, req, 'update_family_card_verification', 'student', req.params.id, { status });
    return updated.rows[0];
  });
  res.json({ student });
}));

app.put('/api/students/:id', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary', 'alumni'), asyncRoute(async (req, res) => {
  const student = await transaction(async client => {
    const found = await client.query('SELECT * FROM students WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!found.rowCount) throw new ApiError(404, 'Data santri tidak ditemukan.');
    const existing = found.rows[0];
    const alumniLimited = req.auth.user.role === 'alumni';
    if (alumniLimited && existing.status !== 'alumni') {
      throw new ApiError(403, 'Admin alumni hanya dapat mengubah data alumni.');
    }
    const input = validateStudentInput(
      { ...getStudentInput(existing), ...req.body, status: req.body.status || existing.status },
      { alumniLimited }
    );
    if (alumniLimited) input.status = existing.status;
    if (!alumniLimited && input.status === 'alumni') {
      input.classLevel = '';
      input.classSection = '';
      input.room = '';
    }

    const changedNisIdentity = !alumniLimited &&
      (input.gender !== existing.gender || input.entryHijri.slice(0, 4) !== existing.entry_hijri.slice(0, 4));
    let nis = existing.nis;
    if (changedNisIdentity) {
      if (req.auth.user.role !== 'superadmin') {
        throw new ApiError(403, 'Perubahan tahun masuk atau jenis kelamin yang memengaruhi nomor induk harus dilakukan super admin.');
      }
      const reason = cleanText(req.body.nisCorrectionReason, 500, 'Alasan koreksi NIS', { optional: false });
      await client.query(
        `INSERT INTO nis_history(student_id, nis, gender, reason, changed_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [existing.id, existing.nis, existing.gender, reason, req.auth.user.id]
      );
      nis = await generateNis(client, input.entryHijri.slice(0, 4), input.gender);
    }
    const permittedFields = alumniLimited
      ? ['name', 'birthPlace', 'birthDate', 'provinceCode', 'province', 'regencyCode', 'regency',
        'districtCode', 'district', 'villageCode', 'village', 'hamlet', 'fatherName', 'motherName', 'nik',
        'parentContact', 'departureDate', 'alumniContact', 'isDeceased']
      : Object.keys(STUDENT_COLUMNS);
    const fields = permittedFields.filter(field => field !== 'status' || !alumniLimited);
    const assignments = fields.map((field, index) => `${STUDENT_COLUMNS[field]} = $${index + 2}`);
    const values = fields.map(field => input[field]);
    const nextFamilyCardStatus = !alumniLimited && req.body.familyCardStatus !== undefined
      ? assertEnum(req.body.familyCardStatus, ['pending', 'verified'], 'Status setor Kartu Keluarga')
      : existing.family_card_status;
    const familyCardSql = !alumniLimited && req.body.familyCardStatus !== undefined
      ? `, family_card_status = $${values.length + 4},
         family_card_verified_at = CASE
           WHEN $${values.length + 4}::family_card_status = 'verified' THEN COALESCE(family_card_verified_at, now())
           ELSE NULL
         END,
         family_card_verified_by = CASE
           WHEN $${values.length + 4}::family_card_status = 'verified' THEN COALESCE(family_card_verified_by, $${values.length + 3}::uuid)
           ELSE NULL
         END`
      : '';
    const queryParams = !alumniLimited && req.body.familyCardStatus !== undefined
      ? [existing.id, ...values, nis, req.auth.user.id, nextFamilyCardStatus]
      : [existing.id, ...values, nis, req.auth.user.id];
    const updated = await client.query(
      `UPDATE students SET nis = $${values.length + 2}, ${assignments.join(',')}${familyCardSql},
       updated_by = $${values.length + 3}, updated_at = now()
       WHERE id = $1 RETURNING *`,
      queryParams
    );
    const placementChanged = ['class_level', 'class_section', 'room'].some(
      field => existing[field] !== updated.rows[0][field]
    );
    if (placementChanged) {
      await client.query(
        `INSERT INTO student_placement_history(
           student_id, old_class_level, old_class_section, old_room,
           new_class_level, new_class_section, new_room, changed_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          existing.id, existing.class_level, existing.class_section, existing.room,
          updated.rows[0].class_level, updated.rows[0].class_section, updated.rows[0].room,
          req.auth.user.id
        ]
      );
    }
    const residenceChanged = [
      'province_code', 'province', 'regency_code', 'regency', 'district_code', 'district',
      'village_code', 'village', 'hamlet'
    ]
      .some(field => existing[field] !== updated.rows[0][field]);
    if (residenceChanged) await recordResidence(client, existing.id, input, req.auth.user.id);
    if (existing.status !== updated.rows[0].status) {
      const statusReason = cleanText(
        req.body.statusReason,
        500,
        'Alasan perubahan status',
        { optional: false }
      );
      await client.query(
        `INSERT INTO student_status_history(student_id, old_status, new_status, reason, changed_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [existing.id, existing.status, updated.rows[0].status, statusReason, req.auth.user.id]
      );
    }
    await audit(client, req, 'update', 'student', existing.id, {
      statusChanged: existing.status !== updated.rows[0].status,
      nisChanged: existing.nis !== nis
    });
    return updated.rows[0];
  });
  res.json({ student });
}));

app.get('/api/students/:id/history/residences', requireAuth, requireRoles('superadmin', 'secretary', 'alumni'), asyncRoute(async (req, res) => {
  if (req.auth.user.role === 'alumni') {
    const student = await pool.query('SELECT status FROM students WHERE id = $1', [req.params.id]);
    if (!student.rowCount || student.rows[0].status !== 'alumni') throw new ApiError(404, 'Data alumni tidak ditemukan.');
  }
  const result = await pool.query(
    `SELECT * FROM student_residences WHERE student_id = $1
     ORDER BY valid_from DESC, created_at DESC`,
    [req.params.id]
  );
  res.json({ residences: result.rows });
}));

app.get('/api/students/:id/history/placements', requireAuth, requireRoles('superadmin', 'secretary', 'alumni'), asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT * FROM student_placement_history WHERE student_id = $1 ORDER BY changed_at DESC`,
    [req.params.id]
  );
  res.json({ placements: result.rows });
}));

app.delete('/api/students/:id/history/:kind/:historyId', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const table = req.params.kind === 'residences' ? 'student_residences'
    : req.params.kind === 'placements' ? 'student_placement_history' : null;
  if (!table) throw new ApiError(404, 'Jenis riwayat tidak ditemukan.');
  const result = await pool.query(`DELETE FROM ${table} WHERE id = $1 AND student_id = $2`, [req.params.historyId, req.params.id]);
  if (!result.rowCount) throw new ApiError(404, 'Riwayat tidak ditemukan.');
  await audit(pool, req, 'delete_history', `student_${req.params.kind}`, req.params.historyId, { studentId: req.params.id });
  res.status(204).end();
}));

const REGION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const regionCache = new Map();

async function fetchRegionPayload(cacheKey, upstreamUrl) {
  const cached = regionCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < REGION_CACHE_TTL_MS) {
    return cached.payload;
  }
  try {
    const response = await fetch(upstreamUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    if (!payload || !Array.isArray(payload.data)) {
      throw new Error('Format data wilayah tidak valid.');
    }
    if (regionCache.size >= 5000) regionCache.clear();
    regionCache.set(cacheKey, { payload, fetchedAt: Date.now() });
    return payload;
  } catch (error) {
    if (cached) return cached.payload;
    throw new ApiError(502, `Gagal memuat daftar wilayah dari wilayah.id (${error.message}).`);
  }
}

app.get('/api/regions/provinces.json', requireAuth, asyncRoute(async (req, res) => {
  const payload = await fetchRegionPayload('provinces', 'https://wilayah.id/api/provinces.json');
  res.json(payload);
}));

app.get('/api/regions/:level/:parentCode.json', requireAuth, asyncRoute(async (req, res) => {
  const level = assertEnum(req.params.level, ['regencies', 'districts', 'villages'], 'Tingkat wilayah');
  const parentCode = String(req.params.parentCode || '').trim();
  if (!/^[0-9.]{1,20}$/.test(parentCode)) {
    throw new ApiError(400, 'Kode wilayah induk tidak valid.');
  }
  const payload = await fetchRegionPayload(
    `${level}:${parentCode}`,
    `https://wilayah.id/api/${level}/${encodeURIComponent(parentCode)}.json`
  );
  res.json(payload);
}));

app.get('/api/classes', requireAuth, asyncRoute(async (req, res) => {
  const values = [];
  let where = '';
  if (req.query.academicYear) {
    values.push(assertAcademicYear(req.query.academicYear));
    where = 'WHERE academic_year = $1';
  }
  const result = await pool.query(`SELECT * FROM class_groups ${where} ORDER BY academic_year DESC, class_level, class_section`, values);
  res.json({ classes: result.rows });
}));

app.post('/api/classes', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const year = assertAcademicYear(req.body.academicYear);
  const level = cleanText(req.body.classLevel, 80, 'Tingkatan kelas', { optional: false });
  const section = cleanText(req.body.classSection || '', 80, 'Nama kelas') || '';
  const result = await transaction(async client => {
    const created = await client.query(
      `INSERT INTO class_groups(academic_year, class_level, class_section, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [year, level, section, req.auth.user.id]
    );
    await audit(client, req, 'create', 'class_group', created.rows[0].id);
    return created.rows[0];
  });
  res.status(201).json({ classGroup: result });
}));

app.get('/api/class-levels', requireAuth, asyncRoute(async (req, res) => {
  const values = [];
  const filters = [];
  if (req.query.gender) { values.push(assertEnum(req.query.gender, ['male', 'female'], 'Jenis kelamin')); filters.push(`gender = $${values.length}`); }
  const result = await pool.query(`SELECT * FROM class_levels ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''} ORDER BY gender, sort_order, name`, values);
  res.json({ classLevels: result.rows });
}));

app.post('/api/class-levels', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const gender = assertEnum(req.body.gender, ['male', 'female'], 'Jenis kelamin');
  const name = cleanText(req.body.name, 80, 'Tingkatan kelas', { optional: false });
  const order = Number.isInteger(Number(req.body.sortOrder)) ? Number(req.body.sortOrder) : 0;
  const result = await pool.query(`INSERT INTO class_levels(gender,name,sort_order,created_by,is_active) VALUES($1,$2,$3,$4,true) ON CONFLICT(gender,name) DO UPDATE SET sort_order=EXCLUDED.sort_order,is_active=true RETURNING *`, [gender, name, order, req.auth.user.id]);
  res.status(201).json({ classLevel: result.rows[0] });
}));

app.delete('/api/class-levels/:id', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const result = await pool.query(`UPDATE class_levels SET is_active=false WHERE id=$1`, [req.params.id]);
  if (!result.rowCount) throw new ApiError(404, 'Tingkatan tidak ditemukan.');
  res.status(204).end();
}));

app.patch('/api/class-levels/:id', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const name = cleanText(req.body.name, 80, 'Tingkatan kelas', { optional: false });
  const sortOrder = Number.isInteger(Number(req.body.sortOrder)) ? Number(req.body.sortOrder) : 0;
  const result = await transaction(async client => {
    const found = await client.query(`SELECT * FROM class_levels WHERE id=$1 FOR UPDATE`, [req.params.id]);
    if (!found.rowCount) throw new ApiError(404, 'Tingkatan tidak ditemukan.');
    const current = found.rows[0];
    const updated = await client.query(`UPDATE class_levels SET name=$2,sort_order=$3 WHERE id=$1 RETURNING *`, [req.params.id, name, sortOrder]);
    if (current.name !== name) {
      const changed = await client.query(`SELECT id,class_level,class_section,room FROM students WHERE gender=$1 AND class_level=$2 AND status='santri' FOR UPDATE`, [current.gender, current.name]);
      for (const student of changed.rows) {
        await client.query(`UPDATE students SET class_level=$2,updated_by=$3,updated_at=now() WHERE id=$1`, [student.id, name, req.auth.user.id]);
        await client.query(`INSERT INTO student_placement_history(student_id,old_class_level,old_class_section,old_room,new_class_level,new_class_section,new_room,changed_by) VALUES($1,$2,$3,$4,$5,$3,$4,$6)`, [student.id, current.name, student.class_section, student.room, name, req.auth.user.id]);
      }
    }
    return updated.rows[0];
  });
  res.json({ classLevel: result });
}));

app.post('/api/education/promote-class', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const gender = assertEnum(req.body.gender, ['male', 'female'], 'Jenis kelamin');
  const from = cleanText(req.body.fromClass, 80, 'Kelas asal', { optional: false });
  const academicYear = assertAcademicYear(req.body.academicYear);
  const semester = assertSemester(req.body.semester);
  const exclusions = Array.isArray(req.body.excludeStudentIds) ? [...new Set(req.body.excludeStudentIds.map(String))] : [];
  const result = await transaction(async client => {
    const levels = await client.query(`SELECT name, sort_order FROM class_levels WHERE gender=$1 AND is_active=true ORDER BY sort_order,name`, [gender]);
    const index = levels.rows.findIndex(row => row.name === from);
    if (index < 0 || index === levels.rows.length - 1) throw new ApiError(400, 'Kelas asal atau kelas berikutnya tidak tersedia pada daftar kelas aktif.');
    const to = levels.rows[index + 1].name;
    const eligible = await client.query(`SELECT id,class_level,class_section,room FROM students WHERE status='santri' AND gender=$1 AND class_level=$2 AND NOT(id=ANY($3::uuid[])) FOR UPDATE`, [gender, from, exclusions]);
    const alreadyPromoted = await client.query(
      `SELECT student_id FROM student_promotions
       WHERE student_id = ANY($1::uuid[]) AND academic_year = $2 AND semester = $3`,
      [eligible.rows.map(student => student.id), academicYear, semester]
    );
    if (alreadyPromoted.rowCount) throw new ApiError(409, 'Sebagian santri sudah pernah dinaikkan pada tahun ajaran dan semester ini.');
    for (const student of eligible.rows) {
      await client.query(`UPDATE students SET class_level=$2,updated_by=$3,updated_at=now() WHERE id=$1`, [student.id, to, req.auth.user.id]);
      await client.query(`INSERT INTO student_placement_history(student_id,old_class_level,old_class_section,old_room,new_class_level,new_class_section,new_room,changed_by) VALUES($1,$2,$3,$4,$5,$3,$4,$6)`, [student.id, from, student.class_section, student.room, to, req.auth.user.id]);
      await client.query(
        `INSERT INTO student_promotions(
           student_id, academic_year, semester, from_class, from_section,
           to_class, to_section, promoted_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$5,$7)`,
        [student.id, academicYear, semester, from, student.class_section || '', to, req.auth.user.id]
      );
    }
    await audit(client, req, 'promote_class', 'class_level', from, { gender, to, promotedCount: eligible.rowCount, excludedCount: exclusions.length, academicYear, semester });
    return { from, to, promotedCount: eligible.rowCount, excludedCount: exclusions.length, academicYear, semester };
  });
  res.json(result);
}));

app.post('/api/education/promote-selected', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const ids = Array.isArray(req.body.studentIds) ? [...new Set(req.body.studentIds.map(String))] : [];
  if (!ids.length) throw new ApiError(400, 'Pilih minimal satu santri untuk dinaikkan kelas.');
  const academicYear = assertAcademicYear(req.body.academicYear);
  const semester = assertSemester(req.body.semester);
  if (ids.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
    throw new ApiError(400, 'Daftar santri yang dipilih tidak valid.');
  }
  const result = await transaction(async client => {
    const selected = await client.query(`SELECT id,gender,class_level,class_section,room FROM students WHERE id=ANY($1::uuid[]) AND status='santri' FOR UPDATE`, [ids]);
    if (selected.rowCount !== ids.length) throw new ApiError(409, 'Sebagian santri yang dipilih sudah tidak berstatus santri. Muat ulang daftar nilai lalu pilih kembali.');
    const alreadyPromoted = await client.query(
      `SELECT student_id FROM student_promotions
       WHERE student_id = ANY($1::uuid[]) AND academic_year = $2 AND semester = $3`,
      [ids, academicYear, semester]
    );
    if (alreadyPromoted.rowCount) throw new ApiError(409, 'Sebagian santri sudah pernah dinaikkan pada tahun ajaran dan semester ini.');
    const levels = await client.query(`SELECT gender,name,sort_order FROM class_levels WHERE is_active=true ORDER BY gender,sort_order,name`);
    const levelsByGender = new Map(['male','female'].map(gender => [gender, levels.rows.filter(level => level.gender === gender)]));
    const moves = selected.rows.map(student => {
      const sequence = levelsByGender.get(student.gender) || [];
      const index = sequence.findIndex(level => level.name === student.class_level);
      if (index < 0 || index === sequence.length - 1) {
        throw new ApiError(400, `Kelas berikutnya belum diatur untuk ${student.gender === 'male' ? 'putra' : 'putri'} kelas ${student.class_level || '(kosong)'}. Periksa urutan kelas di Ringkasan.`);
      }
      return { ...student, nextClass: sequence[index + 1].name };
    });
    for (const student of moves) {
      await client.query(`UPDATE students SET class_level=$2,updated_by=$3,updated_at=now() WHERE id=$1`, [student.id, student.nextClass, req.auth.user.id]);
      await client.query(`INSERT INTO student_placement_history(student_id,old_class_level,old_class_section,old_room,new_class_level,new_class_section,new_room,changed_by) VALUES($1,$2,$3,$4,$5,$3,$4,$6)`, [student.id, student.class_level, student.class_section, student.room, student.nextClass, req.auth.user.id]);
      await client.query(
        `INSERT INTO student_promotions(
           student_id, academic_year, semester, from_class, from_section,
           to_class, to_section, promoted_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$5,$7)`,
        [student.id, academicYear, semester, student.class_level, student.class_section || '', student.nextClass, req.auth.user.id]
      );
    }
    await audit(client, req, 'promote_selected_students', 'student', null, { studentIds: ids, promotedCount: moves.length, academicYear, semester });
    return { promotedCount: moves.length, academicYear, semester };
  });
  res.json(result);
}));

app.get('/api/rooms', requireAuth, asyncRoute(async (req, res) => {
  const values = [];
  let where = '';
  if (req.query.gender) { values.push(assertEnum(req.query.gender, ['male', 'female'], 'Jenis kelamin')); where = `WHERE gender = $${values.length}`; }
  const result = await pool.query(`SELECT * FROM rooms ${where ? `${where} AND is_active=true` : 'WHERE is_active=true'} ORDER BY gender, name`, values);
  res.json({ rooms: result.rows });
}));

app.post('/api/rooms', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const gender = assertEnum(req.body.gender, ['male', 'female'], 'Jenis kelamin');
  const name = cleanText(req.body.name, 120, 'Nama kamar', { optional: false });
  const result = await transaction(async client => {
    const created = await client.query(
      `INSERT INTO rooms(gender, name, created_by, is_active) VALUES ($1, $2, $3, true) ON CONFLICT(gender,name) DO UPDATE SET is_active=true RETURNING *`,
      [gender, name, req.auth.user.id]
    );
    await audit(client, req, 'create', 'room', created.rows[0].id);
    return created.rows[0];
  });
  res.status(201).json({ room: result });
}));

app.delete('/api/rooms/:id', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const result = await pool.query(`DELETE FROM rooms WHERE id=$1`, [req.params.id]);
  if (!result.rowCount) throw new ApiError(404, 'Kamar tidak ditemukan.');
  res.status(204).end();
}));

app.patch('/api/rooms/:id', requireAuth, requireCsrf, requireRoles('superadmin', 'secretary'), asyncRoute(async (req, res) => {
  const name = cleanText(req.body.name, 120, 'Nama kamar', { optional: false });
  const result = await transaction(async client => {
    const found = await client.query(`SELECT * FROM rooms WHERE id=$1 FOR UPDATE`, [req.params.id]);
    if (!found.rowCount) throw new ApiError(404, 'Kamar tidak ditemukan.');
    const current = found.rows[0];
    const updated = await client.query(`UPDATE rooms SET name=$2 WHERE id=$1 RETURNING *`, [req.params.id, name]);
    if (current.name !== name) {
      const changed = await client.query(`SELECT id,class_level,class_section,room FROM students WHERE gender=$1 AND room=$2 AND status='santri' FOR UPDATE`, [current.gender, current.name]);
      for (const student of changed.rows) {
        await client.query(`UPDATE students SET room=$2,updated_by=$3,updated_at=now() WHERE id=$1`, [student.id, name, req.auth.user.id]);
        await client.query(`INSERT INTO student_placement_history(student_id,old_class_level,old_class_section,old_room,new_class_level,new_class_section,new_room,changed_by) VALUES($1,$2,$3,$4,$2,$3,$5,$6)`, [student.id, student.class_level, student.class_section, current.name, name, req.auth.user.id]);
      }
    }
    return updated.rows[0];
  });
  res.json({ room: result });
}));

async function snapshotExamParticipants(client, examId, classLevel, classSection) {
  await client.query(
    `INSERT INTO exam_participants(
       exam_id, student_id, student_nis_snapshot, student_name_snapshot,
       class_level_snapshot, class_section_snapshot
     )
     SELECT $1, student.id, student.nis, student.name, student.class_level,
            COALESCE(student.class_section, '')
     FROM exams AS exam
     JOIN students AS student ON true
     WHERE exam.id = $1 AND student.status = 'santri' AND student.class_level = $2
       AND ($3 = '' OR COALESCE(student.class_section, '') = $3)
       AND NOT EXISTS (
         SELECT 1 FROM student_promotions promotion
         WHERE promotion.student_id = student.id
           AND promotion.academic_year = exam.academic_year
           AND promotion.semester = exam.semester
           AND promotion.to_class = $2 AND promotion.to_section = $3
       )
     ON CONFLICT (exam_id, student_id) DO NOTHING`,
    [examId, classLevel, classSection]
  );
}

app.get('/api/education/exams', requireAuth, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const conditions = [];
  const values = [];
  if (req.query.academicYear) {
    values.push(assertAcademicYear(req.query.academicYear));
    conditions.push(`academic_year = $${values.length}`);
  }
  if (req.query.semester) {
    values.push(assertSemester(req.query.semester));
    conditions.push(`semester = $${values.length}`);
  }
  if (req.query.classLevel) {
    values.push(cleanText(req.query.classLevel, 80, 'Tingkatan kelas'));
    conditions.push(`class_level = $${values.length}`);
  }
  if (req.query.classSection !== undefined) {
    values.push(cleanText(req.query.classSection, 80, 'Rombongan kelas') || '');
    conditions.push(`class_section = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT * FROM exams ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
     ORDER BY exam_date, exam_type, subject_name`,
    values
  );
  res.json({ exams: result.rows });
}));

app.post('/api/education/exams', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const body = req.body || {};
  const year = assertAcademicYear(body.academicYear);
  const semester = assertSemester(body.semester);
  const classLevel = cleanText(body.classLevel, 80, 'Tingkatan kelas', { optional: false });
  const classSection = cleanText(body.classSection || '', 80, 'Rombongan kelas') || '';
  const examType = cleanText(body.examType, 80, 'Jenis ujian', { optional: false });
  const category = assertEnum(body.category, FAN_CATEGORIES, 'Kategori fan');
  const examDate = validateIsoDate(body.examDate, 'Tanggal ujian');
  const subjectName = cleanText(body.subjectName, 120, 'Nama materi', { optional: false });
  const legacyName = `${examType} · ${subjectName}`;
  const exam = await transaction(async client => {
    const created = await client.query(
      `INSERT INTO exams(
         academic_year, semester, class_level, class_section, subject_name,
         category, name, exam_type, exam_date, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [year, semester, classLevel, classSection, subjectName, category, legacyName, examType, examDate, req.auth.user.id]
    );
    await snapshotExamParticipants(client, created.rows[0].id, classLevel, classSection);
    await audit(client, req, 'create', 'exam', created.rows[0].id);
    return created.rows[0];
  });
  res.status(201).json({ exam });
}));

app.post('/api/education/exams/bulk', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const entries = req.body && req.body.exams;
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 1000) {
    throw new ApiError(400, 'Daftar ujian harus berisi 1 sampai 1.000 baris.');
  }
  const prepared = entries.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ApiError(400, `Data ujian pada baris ${index + 1} tidak valid.`);
    }
    const year = assertAcademicYear(entry.academicYear);
    const semester = assertSemester(entry.semester);
    const classLevel = cleanText(entry.classLevel, 80, 'Tingkatan kelas', { optional: false });
    const classSection = cleanText(entry.classSection || '', 80, 'Rombongan kelas') || '';
    const examType = cleanText(entry.examType, 80, 'Jenis ujian', { optional: false });
    const category = assertEnum(entry.category, FAN_CATEGORIES, 'Kategori fan');
    const examDate = validateIsoDate(entry.examDate, 'Tanggal ujian');
    const subjectName = cleanText(entry.subjectName, 120, 'Nama materi', { optional: false });
    return {
      year, semester, classLevel, classSection, examType,
      category, examDate, subjectName,
      name: `${examType} · ${subjectName}`
    };
  });
  const createdExams = await transaction(async client => {
    const created = [];
    for (const entry of prepared) {
      const result = await client.query(
        `INSERT INTO exams(
           academic_year, semester, class_level, class_section, subject_name,
           category, name, exam_type, exam_date, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [
          entry.year, entry.semester, entry.classLevel, entry.classSection,
          entry.subjectName, entry.category, entry.name, entry.examType,
          entry.examDate, req.auth.user.id
        ]
      );
      created.push(result.rows[0]);
      await snapshotExamParticipants(client, result.rows[0].id, entry.classLevel, entry.classSection);
      await audit(client, req, 'create', 'exam', result.rows[0].id);
    }
    return created;
  });
  res.status(201).json({ exams: createdExams });
}));

app.patch('/api/education/exams/:examId', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const exam = await transaction(async client => {
    const found = await client.query('SELECT * FROM exams WHERE id = $1 FOR UPDATE', [req.params.examId]);
    if (!found.rowCount) throw new ApiError(404, 'Ujian tidak ditemukan.');
    const existing = found.rows[0];
    const examType = req.body.examType === undefined
      ? existing.exam_type
      : cleanText(req.body.examType, 80, 'Jenis ujian', { optional: false });
    const category = req.body.category === undefined
      ? existing.category
      : assertEnum(req.body.category, FAN_CATEGORIES, 'Kategori fan');
    const examDate = req.body.examDate === undefined
      ? existing.exam_date
      : validateIsoDate(req.body.examDate, 'Tanggal ujian');
    const subjectName = req.body.subjectName === undefined
      ? existing.subject_name
      : cleanText(req.body.subjectName, 120, 'Nama materi', { optional: false });
    const legacyName = `${examType} · ${subjectName}`;
    const updated = await client.query(
      `UPDATE exams SET name = $2, exam_type = $3, category = $4, exam_date = $5,
       subject_name = $6, updated_at = now() WHERE id = $1 RETURNING *`,
      [existing.id, legacyName, examType, category, examDate, subjectName]
    );
    await audit(client, req, 'update', 'exam', existing.id);
    return updated.rows[0];
  });
  res.json({ exam });
}));

app.delete('/api/education/exams/:examId', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const result = await transaction(async client => {
    const found = await client.query(
      `SELECT id FROM exams WHERE id = $1 AND is_scheduled = true FOR UPDATE`,
      [req.params.examId]
    );
    if (!found.rowCount) throw new ApiError(404, 'Jadwal ujian tidak ditemukan atau sudah dihapus.');
    await client.query('DELETE FROM exam_scores WHERE exam_id = $1', [req.params.examId]);
    await client.query('DELETE FROM exams WHERE id = $1', [req.params.examId]);
    await audit(client, req, 'remove_from_schedule', 'exam', req.params.examId);
    return found.rows[0];
  });
  res.json({ exam: result });
}));

app.get('/api/education/fan-weights', requireAuth, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  if (!req.query.academicYear) {
    const weights = await pool.query(
      'SELECT * FROM fan_weights ORDER BY academic_year DESC, class_level NULLS LAST'
    );
    return res.json({ weights: weights.rows });
  }
  const year = assertAcademicYear(req.query.academicYear);
  const level = req.query.classLevel
    ? cleanText(req.query.classLevel, 80, 'Tingkatan kelas')
    : null;
  const result = await pool.query(
    `SELECT * FROM fan_weights
     WHERE academic_year = $1 AND (class_level IS NOT DISTINCT FROM $2 OR ($2::text IS NOT NULL AND class_level IS NULL))
     ORDER BY class_level NULLS LAST LIMIT 1`,
    [year, level]
  );
  res.json({ weights: result.rows[0] || { academic_year: year, class_level: level, core_percent: 70, non_core_percent: 30 } });
}));

app.put('/api/education/fan-weights', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const year = assertAcademicYear(req.body.academicYear);
  const level = req.body.classLevel ? cleanText(req.body.classLevel, 80, 'Tingkatan kelas') : null;
  const core = Number(req.body.corePercent);
  const nonCore = Number(req.body.nonCorePercent);
  if (!Number.isInteger(core) || !Number.isInteger(nonCore) || core < 0 || nonCore < 0 || core + nonCore !== 100) {
    throw new ApiError(400, 'Persentase fan pokok dan non-pokok harus berupa bilangan bulat dengan jumlah 100.');
  }
  const weights = await transaction(async client => {
    const found = await client.query(
      `SELECT id FROM fan_weights
       WHERE academic_year = $1 AND class_level IS NOT DISTINCT FROM $2 FOR UPDATE`,
      [year, level]
    );
    const result = found.rowCount
      ? await client.query(
        `UPDATE fan_weights
         SET core_percent = $2, non_core_percent = $3, updated_by = $4, updated_at = now()
         WHERE id = $1 RETURNING *`,
        [found.rows[0].id, core, nonCore, req.auth.user.id]
      )
      : await client.query(
        `INSERT INTO fan_weights(academic_year, class_level, core_percent, non_core_percent, updated_by)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [year, level, core, nonCore, req.auth.user.id]
      );
    await audit(client, req, 'update', 'fan_weights', result.rows[0].id);
    return result.rows[0];
  });
  res.json({ weights });
}));

app.get('/api/education/gradebook', requireAuth, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const year = assertAcademicYear(req.query.academicYear);
  const semester = assertSemester(req.query.semester);
  const level = cleanText(req.query.classLevel, 80, 'Tingkatan kelas', { optional: false });
  const section = cleanText(req.query.classSection || '', 80, 'Rombongan kelas') || '';
  const [examResult, studentResult, weightResult] = await Promise.all([
    pool.query(
      `SELECT * FROM exams
       WHERE academic_year = $1 AND semester = $2 AND class_level = $3
         AND (class_section = $4 OR class_section = '')
       ORDER BY exam_date, name`,
      [year, semester, level, section]
    ),
    pool.query(
      `SELECT id, nis, name, gender, room, status, class_level, class_section
       FROM students
       WHERE id IN (
            SELECT DISTINCT participant.student_id
            FROM exam_participants participant
            JOIN exams archived_exam ON archived_exam.id = participant.exam_id
            WHERE archived_exam.academic_year = $3 AND archived_exam.semester = $4
              AND archived_exam.class_level = $1
              AND (archived_exam.class_section = $2 OR archived_exam.class_section = '')
              AND participant.class_level_snapshot = $1
              AND participant.class_section_snapshot = $2
              AND NOT EXISTS (
                SELECT 1 FROM student_promotions promotion
                WHERE promotion.student_id = participant.student_id
                  AND promotion.academic_year = $3 AND promotion.semester = $4
                  AND promotion.to_class = $1 AND promotion.to_section = $2
              )
          )
          OR ($3 = (SELECT MAX(academic_year) FROM exams)
              AND status = 'santri' AND class_level = $1 AND COALESCE(class_section, '') = $2
              AND NOT EXISTS (
                SELECT 1 FROM student_promotions promotion
                WHERE promotion.student_id = students.id
                  AND promotion.academic_year = $3 AND promotion.semester = $4
                  AND promotion.to_class = $1 AND promotion.to_section = $2
              ))
          OR EXISTS (
            SELECT 1 FROM student_promotions promotion
            WHERE promotion.student_id = students.id
              AND promotion.academic_year = $3 AND promotion.semester = $4
              AND promotion.from_class = $1 AND promotion.from_section = $2
          )
       ORDER BY lower(name), nis`,
      [level, section, year, semester]
    ),
    pool.query(
      `SELECT * FROM fan_weights
       WHERE academic_year = $1
         AND (class_level = $2 OR class_level IS NULL)
       ORDER BY class_level NULLS LAST LIMIT 1`,
      [year, level]
    )
  ]);
  const exams = examResult.rows;
  const studentIds = studentResult.rows.map(student => student.id);
  const scoresResult = exams.length && studentIds.length
    ? await pool.query(
      `SELECT exam_id, student_id, score, student_nis_snapshot, student_name_snapshot FROM exam_scores
       WHERE exam_id = ANY($1::uuid[]) AND student_id = ANY($2::uuid[])`,
      [exams.map(exam => exam.id), studentIds]
    )
    : { rows: [] };
  const weights = weightResult.rows[0] || { core_percent: 70, non_core_percent: 30 };
  const scoreIndex = new Map();
  const participantSnapshots = new Map();
  for (const score of scoresResult.rows) {
    scoreIndex.set(`${score.student_id}:${score.exam_id}`, Number(score.score));
  }
  const participantResult = exams.length
    ? await pool.query(
      `SELECT DISTINCT ON (student_id) student_id, student_nis_snapshot, student_name_snapshot
       FROM exam_participants
       WHERE exam_id = ANY($1::uuid[])
       ORDER BY student_id, created_at, exam_id`,
      [exams.map(exam => exam.id)]
    )
    : { rows: [] };
  for (const participant of participantResult.rows) {
    participantSnapshots.set(participant.student_id, {
      nis: participant.student_nis_snapshot,
      name: participant.student_name_snapshot
    });
  }
  const results = studentResult.rows.map(student => {
    const snapshot = participantSnapshots.get(student.id);
    const scores = exams.map(exam => ({
      examId: exam.id,
      score: scoreIndex.has(`${student.id}:${exam.id}`)
        ? scoreIndex.get(`${student.id}:${exam.id}`)
        : null
    }));
    const complete = exams.length > 0 && scores.every(item => item.score !== null);
    const averageFor = category => {
      const values = exams
        .filter(exam => exam.category === category)
        .map(exam => scoreIndex.get(`${student.id}:${exam.id}`))
        .filter(value => value !== undefined);
      return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    };
    const coreAverage = averageFor('pokok');
    const nonCoreAverage = averageFor('non-pokok');
    const hasRequiredGroups =
      (Number(weights.core_percent) === 0 || coreAverage !== null) &&
      (Number(weights.non_core_percent) === 0 || nonCoreAverage !== null);
    const finalScore = complete && hasRequiredGroups
      ? Number((
        (coreAverage || 0) * Number(weights.core_percent) / 100 +
        (nonCoreAverage || 0) * Number(weights.non_core_percent) / 100
      ).toFixed(2))
      : null;
    const participant = snapshot
      ? { ...student, nis: snapshot.nis, name: snapshot.name }
      : student;
    return { student: participant, scores, coreAverage, nonCoreAverage, finalScore, rank: null };
  });
  const ranked = results.filter(result => result.finalScore !== null)
    .sort((left, right) => right.finalScore - left.finalScore || left.student.nis.localeCompare(right.student.nis));
  let priorScore = null;
  let rank = 0;
  ranked.forEach((result, index) => {
    if (result.finalScore !== priorScore) rank = index + 1;
    result.rank = rank;
    priorScore = result.finalScore;
  });
  res.json({ academicYear: year, semester, classLevel: level, classSection: section, weights, exams, results });
}));

app.put('/api/education/exams/:examId/scores/:studentId', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const score = Number(req.body && req.body.score);
  if (!Number.isFinite(score) || score < 0 || score > 100) throw new ApiError(400, 'Nilai harus berada pada rentang 0 sampai 100.');
  const saved = await transaction(async client => {
    const exam = await client.query('SELECT * FROM exams WHERE id = $1', [req.params.examId]);
    if (!exam.rowCount) throw new ApiError(404, 'Ujian tidak ditemukan.');
    const student = await client.query('SELECT status, nis, name, class_level, class_section FROM students WHERE id = $1', [req.params.studentId]);
    if (!student.rowCount) throw new ApiError(404, 'Peserta ujian tidak ditemukan.');
    const existingParticipant = await client.query(
      'SELECT exam_id FROM exam_participants WHERE exam_id = $1 AND student_id = $2',
      [req.params.examId, req.params.studentId]
    );
    const stillInExamClass = student.rows[0].status === 'santri' &&
      student.rows[0].class_level === exam.rows[0].class_level &&
      (!exam.rows[0].class_section || student.rows[0].class_section === exam.rows[0].class_section);
    if (!stillInExamClass && !existingParticipant.rowCount) {
      throw new ApiError(400, 'Santri tidak berada pada kelas ujian ini.');
    }
    await client.query(
      `INSERT INTO exam_participants(
         exam_id, student_id, student_nis_snapshot, student_name_snapshot,
         class_level_snapshot, class_section_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (exam_id, student_id) DO NOTHING`,
      [req.params.examId, req.params.studentId, student.rows[0].nis, student.rows[0].name,
        exam.rows[0].class_level, exam.rows[0].class_section || student.rows[0].class_section || '']
    );
    const result = await client.query(
      `INSERT INTO exam_scores(
         exam_id, student_id, score, updated_by, student_nis_snapshot,
         student_name_snapshot, class_level_snapshot, class_section_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (exam_id, student_id)
       DO UPDATE SET score = EXCLUDED.score, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [req.params.examId, req.params.studentId, score, req.auth.user.id, student.rows[0].nis,
        student.rows[0].name, student.rows[0].class_level, student.rows[0].class_section || '']
    );
    await audit(client, req, 'update', 'exam_score', result.rows[0].id);
    return result.rows[0];
  });
  res.json({ score: saved });
}));

app.delete('/api/education/exams/:examId/scores/:studentId', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  await transaction(async client => {
    const result = await client.query(
      'DELETE FROM exam_scores WHERE exam_id = $1 AND student_id = $2 RETURNING id',
      [req.params.examId, req.params.studentId]
    );
    if (result.rowCount) await audit(client, req, 'delete', 'exam_score', result.rows[0].id);
  });
  res.status(204).end();
}));

app.get('/api/education/comments', requireAuth, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const studentId = req.query.studentId
    ? cleanText(req.query.studentId, 36, 'ID santri', { optional: false })
    : null;
  const result = await pool.query(
    `SELECT c.*, COALESCE(u.display_name, 'Akun dihapus') AS author_name
     FROM teacher_comments c LEFT JOIN app_users u ON u.id = c.author_id
     WHERE ($1::uuid IS NULL OR c.student_id = $1)
     ORDER BY c.comment_date DESC, c.created_at DESC
     LIMIT 1000`,
    [studentId]
  );
  res.json({ comments: result.rows });
}));

app.post('/api/education/comments', requireAuth, requireCsrf, requireRoles('superadmin', 'education'), asyncRoute(async (req, res) => {
  const studentId = cleanText(req.body.studentId, 36, 'ID santri', { optional: false });
  const comment = cleanText(req.body.body, 2000, 'Komentar', { optional: false });
  const commentDate = req.body.commentDate
    ? validateIsoDate(req.body.commentDate, 'Tanggal komentar')
    : new Date().toISOString().slice(0, 10);
  const result = await transaction(async client => {
    const student = await client.query("SELECT status FROM students WHERE id = $1", [studentId]);
    if (!student.rowCount || student.rows[0].status !== 'santri') throw new ApiError(404, 'Santri aktif tidak ditemukan.');
    const created = await client.query(
      `INSERT INTO teacher_comments(student_id, author_id, comment_date, body)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [studentId, req.auth.user.id, commentDate, comment]
    );
    await audit(client, req, 'create', 'teacher_comment', created.rows[0].id);
    return created.rows[0];
  });
  res.status(201).json({ comment: result });
}));

app.get('/api/finance/policies/:academicYear', requireAuth, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const year = assertAcademicYear(req.params.academicYear);
  const result = await pool.query(
    'SELECT * FROM finance_policies WHERE academic_year = $1',
    [year]
  );
  res.json({ policy: result.rows[0] || null });
}));

app.put('/api/finance/policies/:academicYear', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const year = assertAcademicYear(req.params.academicYear);
  const academicStart = validateIsoDate(req.body.academicStart, 'Tanggal mulai tahun pelajaran');
  const academicEnd = validateIsoDate(req.body.academicEnd, 'Tanggal akhir tahun pelajaran');
  if (academicEnd < academicStart) {
    throw new ApiError(400, 'Tanggal akhir tahun pelajaran tidak boleh sebelum tanggal mulai.');
  }
  const policy = await transaction(async client => {
    const result = await client.query(
      `INSERT INTO finance_policies(
         academic_year, academic_start, academic_end, updated_by
       ) VALUES ($1,$2,$3,$4)
       ON CONFLICT (academic_year) DO UPDATE SET
         academic_start = EXCLUDED.academic_start,
         academic_end = EXCLUDED.academic_end,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING *`,
      [year, academicStart, academicEnd, req.auth.user.id]
    );
    await audit(client, req, 'update', 'finance_policy', year, {
      note: 'Perubahan tanggal tahun pelajaran tidak mengubah tagihan yang sudah dibuat.'
    });
    return result.rows[0];
  });
  res.json({ policy });
}));

app.get('/api/finance/families', requireAuth, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT f.id, f.family_name, f.verified_at, f.created_at,
       COALESCE(json_agg(json_build_object(
         'studentId', s.id, 'nis', s.nis, 'name', s.name,
         'entryDate', s.entry_gregorian
       ) ORDER BY s.entry_gregorian, s.created_at, s.id)
       FILTER (WHERE s.id IS NOT NULL), '[]'::json) AS members
     FROM student_families f
     LEFT JOIN student_family_members fm ON fm.family_id = f.id
     LEFT JOIN students s ON s.id = fm.student_id
     GROUP BY f.id
     ORDER BY f.family_name`,
    []
  );
  res.json({ families: result.rows });
}));

app.patch('/api/finance/families/:familyId', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const familyName = cleanText(req.body.familyName, 120, 'Nama/label keluarga', { optional: false });
  const family = await transaction(async client => {
    const updated = await client.query(
      `UPDATE student_families SET family_name = $2 WHERE id = $1 RETURNING id, family_name`,
      [req.params.familyId, familyName]
    );
    if (!updated.rowCount) throw new ApiError(404, 'Data keluarga tidak ditemukan.');
    await audit(client, req, 'rename', 'student_family', updated.rows[0].id, { familyName });
    return updated.rows[0];
  });
  res.json({ family });
}));

app.post('/api/finance/families', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const familyName = cleanText(req.body.familyName, 120, 'Nama/label keluarga', { optional: false });
  const studentIds = Array.isArray(req.body.studentIds)
    ? [...new Set(req.body.studentIds.map(id => cleanText(id, 36, 'ID santri', { optional: false })))]
    : [];
  if (studentIds.length < 2) throw new ApiError(400, 'Pilih setidaknya dua santri untuk satu keluarga.');
  const family = await transaction(async client => {
    const eligible = await client.query(
      `SELECT id FROM students
       WHERE id = ANY($1::uuid[]) AND status = 'santri'
       FOR UPDATE`,
      [studentIds]
    );
    if (eligible.rowCount !== studentIds.length) {
      throw new ApiError(400, 'Semua anggota keluarga harus santri aktif.');
    }
    const existingMembers = await client.query(
      'SELECT student_id FROM student_family_members WHERE student_id = ANY($1::uuid[]) FOR UPDATE',
      [studentIds]
    );
    if (existingMembers.rowCount) {
      throw new ApiError(409, 'Ada santri yang sudah terhubung ke keluarga lain.');
    }
    const created = await client.query(
      `INSERT INTO student_families(family_name, verified_by, created_by)
       VALUES ($1,$2,$2) RETURNING *`,
      [familyName, req.auth.user.id]
    );
    for (const studentId of studentIds) {
      await client.query(
        'INSERT INTO student_family_members(family_id, student_id, linked_by) VALUES ($1,$2,$3)',
        [created.rows[0].id, studentId, req.auth.user.id]
      );
    }
    await audit(client, req, 'create', 'student_family', created.rows[0].id, {
      verified: true,
      memberCount: studentIds.length
    });
    return created.rows[0];
  });
  res.status(201).json({ family });
}));

app.post('/api/finance/families/:familyId/members', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const studentId = cleanText(req.body.studentId, 36, 'ID santri', { optional: false });
  const member = await transaction(async client => {
    const family = await client.query(
      'SELECT id FROM student_families WHERE id = $1 FOR UPDATE',
      [req.params.familyId]
    );
    if (!family.rowCount) throw new ApiError(404, 'Data keluarga tidak ditemukan.');
    const student = await client.query(
      "SELECT id FROM students WHERE id = $1 AND status = 'santri' FOR UPDATE",
      [studentId]
    );
    if (!student.rowCount) throw new ApiError(400, 'Anggota harus merupakan santri aktif.');
    const existingMember = await client.query(
      'SELECT family_id FROM student_family_members WHERE student_id = $1 FOR UPDATE',
      [studentId]
    );
    if (existingMember.rowCount) throw new ApiError(409, 'Santri sudah terhubung ke keluarga lain.');
    const result = await client.query(
      `INSERT INTO student_family_members(family_id, student_id, linked_by)
       VALUES ($1,$2,$3) RETURNING *`,
      [req.params.familyId, studentId, req.auth.user.id]
    );
    await audit(client, req, 'add_member', 'student_family', req.params.familyId, { studentId });
    return result.rows[0];
  });
  res.status(201).json({ member });
}));

app.patch('/api/finance/families/:familyId/members/:studentId', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const replacementStudentId = cleanText(req.body.replacementStudentId, 36, 'ID santri pengganti', { optional: false });
  const member = await transaction(async client => {
    const family = await client.query(
      'SELECT id FROM student_families WHERE id = $1 FOR UPDATE',
      [req.params.familyId]
    );
    if (!family.rowCount) throw new ApiError(404, 'Data keluarga tidak ditemukan.');
    const currentMember = await client.query(
      'SELECT student_id FROM student_family_members WHERE family_id = $1 AND student_id = $2 FOR UPDATE',
      [req.params.familyId, req.params.studentId]
    );
    if (!currentMember.rowCount) throw new ApiError(404, 'Anggota keluarga tidak ditemukan.');
    const student = await client.query(
      "SELECT id FROM students WHERE id = $1 AND status = 'santri' FOR UPDATE",
      [replacementStudentId]
    );
    if (!student.rowCount) throw new ApiError(400, 'Anggota pengganti harus merupakan santri aktif.');
    const existingLink = await client.query(
      'SELECT family_id FROM student_family_members WHERE student_id = $1 FOR UPDATE',
      [replacementStudentId]
    );
    if (existingLink.rowCount) throw new ApiError(409, 'Santri pengganti sudah terhubung ke keluarga lain.');
    await client.query(
      'DELETE FROM student_family_members WHERE family_id = $1 AND student_id = $2',
      [req.params.familyId, req.params.studentId]
    );
    const inserted = await client.query(
      'INSERT INTO student_family_members(family_id, student_id, linked_by) VALUES ($1,$2,$3) RETURNING *',
      [req.params.familyId, replacementStudentId, req.auth.user.id]
    );
    await audit(client, req, 'replace_member', 'student_family', req.params.familyId, {
      removedStudentId: req.params.studentId,
      replacementStudentId
    });
    return inserted.rows[0];
  });
  res.json({ member });
}));

app.delete('/api/finance/families/:familyId/members/:studentId', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const result = await transaction(async client => {
    const removed = await client.query(
      'DELETE FROM student_family_members WHERE family_id = $1 AND student_id = $2 RETURNING student_id',
      [req.params.familyId, req.params.studentId]
    );
    if (!removed.rowCount) throw new ApiError(404, 'Anggota keluarga tidak ditemukan.');
    await audit(client, req, 'remove_member', 'student_family', req.params.familyId, {
      studentId: removed.rows[0].student_id,
      note: 'Tagihan yang sudah dibuat tetap memakai nilai sebelumnya.'
    });
    return removed.rows[0];
  });
  res.json({ removed: result });
}));

app.get('/api/finance/fees', requireAuth, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const values = [];
  let where = '';
  if (req.query.academicYear) {
    values.push(assertAcademicYear(req.query.academicYear));
    where = 'WHERE academic_year = $1';
  }
  const result = await pool.query(
    `SELECT * FROM fee_types ${where} ORDER BY academic_year DESC, name`,
    values
  );
  res.json({ fees: result.rows });
}));

app.post('/api/finance/fees', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const body = req.body || {};
  const year = assertAcademicYear(body.academicYear);
  const classLevel = body.classLevel ? cleanText(body.classLevel, 80, 'Tingkatan kelas') : null;
  const name = cleanText(body.name, 120, 'Nama biaya', { optional: false });
  const amount = Number(body.amount);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new ApiError(400, 'Nominal harus berupa bilangan bulat positif.');
  const requestedDueDate = body.dueDate ? validateIsoDate(body.dueDate, 'Jatuh tempo') : null;
  const note = cleanText(body.note, 1000, 'Catatan');
  const requestedSiblingDiscount = body.siblingDiscountPercent === undefined
    ? null
    : Number(body.siblingDiscountPercent);
  if (requestedSiblingDiscount !== null && (!Number.isInteger(requestedSiblingDiscount) || requestedSiblingDiscount < 0 || requestedSiblingDiscount > 100)) {
    throw new ApiError(400, 'Diskon saudara untuk jenis biaya harus berupa persentase 0 sampai 100.');
  }
  const applyToCurrentStudents = body.applyToCurrentStudents === true;
  if (body.applyToCurrentStudents !== undefined && typeof body.applyToCurrentStudents !== 'boolean') {
    throw new ApiError(400, 'Pilihan pembuatan tagihan santri tidak valid.');
  }
  const fee = await transaction(async client => {
    const siblingDiscountPercent = requestedSiblingDiscount ?? 0;
    const dueDate = requestedDueDate;
    const created = await client.query(
      `INSERT INTO fee_types(
         academic_year, class_level, name, amount, due_date, note,
         sibling_discount_eligible, sibling_discount_percent, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [year, classLevel, name, amount, dueDate, note, siblingDiscountPercent > 0, siblingDiscountPercent, req.auth.user.id]
    );
    let chargesCreated = 0;
    if (applyToCurrentStudents) {
      const charges = await client.query(
        `WITH candidates AS (
          SELECT s.id, s.class_level, fm.family_id,
             CASE WHEN fm.family_id IS NULL THEN 1
               ELSE row_number() OVER (
                 PARTITION BY fm.family_id ORDER BY s.entry_gregorian, s.created_at, s.id
               )
             END AS family_order
           FROM students s
           LEFT JOIN student_family_members fm ON fm.student_id = s.id
          WHERE s.status = 'santri'
         ),
         charge_values AS (
           SELECT id,
             CASE WHEN $6::smallint > 0 AND family_id IS NOT NULL AND family_order > 1
               THEN $6::smallint ELSE 0 END AS discount_percent
          FROM candidates WHERE ($5::text IS NULL OR class_level = $5)
         )
         INSERT INTO student_charges(
           fee_type_id, student_id, base_amount, amount_due, sibling_discount_percent,
           due_date, created_by
         )
         SELECT $1, cv.id, $2,
           round($2::numeric * (100 - cv.discount_percent) / 100),
           cv.discount_percent, $3, $4
         FROM charge_values cv
         ON CONFLICT (fee_type_id, student_id) DO NOTHING`,
        [
          created.rows[0].id,
          amount,
          dueDate,
          req.auth.user.id,
          classLevel,
          siblingDiscountPercent
        ]
      );
      chargesCreated = charges.rowCount;
    }
    await audit(client, req, 'create', 'fee_type', created.rows[0].id, { chargesCreated });
    return { ...created.rows[0], chargesCreated };
  });
  res.status(201).json({ fee });
}));

app.post('/api/finance/fees/:feeId/charges', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const studentId = cleanText(req.body.studentId, 36, 'ID santri', { optional: false });
  const charge = await transaction(async client => {
    const feeResult = await client.query(
      'SELECT * FROM fee_types WHERE id = $1 AND is_active = true FOR SHARE',
      [req.params.feeId]
    );
    if (!feeResult.rowCount) throw new ApiError(404, 'Tarif aktif tidak ditemukan.');
    const fee = feeResult.rows[0];
    const studentResult = await client.query(
      `SELECT id, class_level, entry_gregorian, created_at
       FROM students WHERE id = $1 AND status = 'santri' FOR UPDATE`,
      [studentId]
    );
    if (!studentResult.rowCount) throw new ApiError(404, 'Santri aktif tidak ditemukan.');
    const student = studentResult.rows[0];
    if (fee.class_level && fee.class_level !== student.class_level) {
      throw new ApiError(400, 'Tarif ini tidak berlaku untuk tingkatan kelas santri tersebut.');
    }
    let discountPercent = 0;
    if (Number(fee.sibling_discount_percent) > 0) {
      const familyResult = await client.query(
        'SELECT family_id FROM student_family_members WHERE student_id = $1',
        [studentId]
      );
      if (familyResult.rowCount) {
        const olderSiblings = await client.query(
          `SELECT count(*)::int AS count
           FROM student_family_members fm
           JOIN students s ON s.id = fm.student_id
           WHERE fm.family_id = $1 AND s.status = 'santri'
             AND (s.entry_gregorian, s.created_at, s.id)
               < ($2::date, $3::timestamptz, $4::uuid)`,
          [familyResult.rows[0].family_id, student.entry_gregorian, student.created_at, student.id]
        );
        if (olderSiblings.rows[0].count > 0) {
          discountPercent = Number(fee.sibling_discount_percent);
        }
      }
    }
    const amount = Number(fee.amount);
    const created = await client.query(
      `INSERT INTO student_charges(
         fee_type_id, student_id, base_amount, amount_due, sibling_discount_percent,
         due_date, created_by
       ) VALUES ($1,$2,$3,round($3::numeric * (100 - $4) / 100),$4,$5,$6)
       ON CONFLICT (fee_type_id, student_id) DO NOTHING
       RETURNING *`,
      [fee.id, student.id, amount, discountPercent, fee.due_date, req.auth.user.id]
    );
    if (!created.rowCount) throw new ApiError(409, 'Tagihan untuk santri ini sudah dibuat dari tarif tersebut.');
    await audit(client, req, 'create', 'student_charge', created.rows[0].id, {
      feeTypeId: fee.id,
      studentId: student.id,
      siblingDiscountPercent: discountPercent
    });
    return created.rows[0];
  });
  res.status(201).json({ charge });
}));

app.post('/api/finance/fees/:feeId/charges/all', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const result = await transaction(async client => {
    const feeResult = await client.query(
      'SELECT * FROM fee_types WHERE id = $1 AND is_active = true FOR UPDATE',
      [req.params.feeId]
    );
    if (!feeResult.rowCount) throw new ApiError(404, 'Tarif aktif tidak ditemukan.');
    const fee = feeResult.rows[0];
    const eligibleResult = await client.query(
      `SELECT count(*)::int AS count FROM students
       WHERE status = 'santri' AND ($1::text IS NULL OR class_level = $1)`,
      [fee.class_level]
    );
    const inserted = await client.query(
      `WITH candidates AS (
         SELECT s.id, s.class_level, fm.family_id,
           CASE WHEN fm.family_id IS NULL THEN 1 ELSE row_number() OVER (
             PARTITION BY fm.family_id ORDER BY s.entry_gregorian, s.created_at, s.id
           ) END AS family_order
         FROM students s
         LEFT JOIN student_family_members fm ON fm.student_id = s.id
         WHERE s.status = 'santri'
       ), charge_values AS (
         SELECT id,
           CASE WHEN $6::smallint > 0 AND family_id IS NOT NULL AND family_order > 1
             THEN $6::smallint ELSE 0 END AS discount_percent
         FROM candidates WHERE ($5::text IS NULL OR class_level = $5)
       )
       INSERT INTO student_charges(
         fee_type_id, student_id, base_amount, amount_due, sibling_discount_percent,
         due_date, created_by
       )
       SELECT $1, cv.id, $2,
         round($2::numeric * (100 - cv.discount_percent) / 100),
         cv.discount_percent, $3, $4
       FROM charge_values cv
       ON CONFLICT (fee_type_id, student_id) DO NOTHING
       RETURNING id`,
      [
        fee.id,
        fee.amount,
        fee.due_date,
        req.auth.user.id,
        fee.class_level,
        fee.sibling_discount_percent
      ]
    );
    const chargesCreated = inserted.rowCount;
    const skippedExisting = Math.max(0, Number(eligibleResult.rows[0].count) - chargesCreated);
    await audit(client, req, 'bulk_create_charges', 'fee_type', fee.id, {
      academicYear: fee.academic_year,
      feeName: fee.name,
      classLevel: fee.class_level,
      chargesCreated,
      skippedExisting
    });
    return { feeId: fee.id, feeName: fee.name, academicYear: fee.academic_year, chargesCreated, skippedExisting };
  });
  res.status(201).json(result);
}));

app.patch('/api/finance/fees/:feeId', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const fee = await transaction(async client => {
    const found = await client.query('SELECT * FROM fee_types WHERE id = $1 FOR UPDATE', [req.params.feeId]);
    if (!found.rowCount) throw new ApiError(404, 'Jenis biaya tidak ditemukan.');
    const existing = found.rows[0];
    const name = req.body.name === undefined
      ? existing.name
      : cleanText(req.body.name, 120, 'Nama biaya', { optional: false });
    const amount = req.body.amount === undefined ? Number(existing.amount) : Number(req.body.amount);
    if (!Number.isSafeInteger(amount) || amount < 0) throw new ApiError(400, 'Nominal harus berupa bilangan bulat positif.');
    const dueDate = req.body.dueDate === undefined
      ? existing.due_date
      : (req.body.dueDate ? validateIsoDate(req.body.dueDate, 'Jatuh tempo') : null);
    const note = req.body.note === undefined ? existing.note : cleanText(req.body.note, 1000, 'Catatan');
    const siblingDiscountPercent = req.body.siblingDiscountPercent === undefined
      ? Number(existing.sibling_discount_percent)
      : Number(req.body.siblingDiscountPercent);
    if (!Number.isInteger(siblingDiscountPercent) || siblingDiscountPercent < 0 || siblingDiscountPercent > 100) {
      throw new ApiError(400, 'Diskon saudara untuk jenis biaya harus berupa persentase 0 sampai 100.');
    }
    const isActive = req.body.isActive === undefined ? existing.is_active : req.body.isActive;
    if (typeof isActive !== 'boolean') throw new ApiError(400, 'Status aktif harus berupa boolean.');
    const updated = await client.query(
      `UPDATE fee_types SET name = $2, amount = $3, due_date = $4, note = $5,
       sibling_discount_percent = $6, sibling_discount_eligible = ($6 > 0),
       is_active = $7, updated_at = now() WHERE id = $1 RETURNING *`,
      [existing.id, name, amount, dueDate, note, siblingDiscountPercent, isActive]
    );
    await audit(client, req, 'update', 'fee_type', existing.id);
    return updated.rows[0];
  });
  res.json({ fee });
}));

app.get('/api/finance/charge-report', requireAuth, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const academicYear = req.query.academicYear ? String(req.query.academicYear) : null;
  if (academicYear && !validAcademicYear(academicYear)) throw new ApiError(400, 'Tahun ajaran tidak valid.');
  const feeTypeId = req.query.feeTypeId ? cleanText(req.query.feeTypeId, 36, 'ID tarif') : null;
  if (feeTypeId) {
    const feeResult = await pool.query('SELECT academic_year FROM fee_types WHERE id = $1', [feeTypeId]);
    if (!feeResult.rowCount) throw new ApiError(404, 'Tarif tidak ditemukan.');
    if (academicYear && feeResult.rows[0].academic_year !== academicYear) {
      throw new ApiError(400, 'Tarif tidak termasuk dalam tahun ajaran yang dipilih.');
    }
  }
  const classLevel = req.query.classLevel ? cleanText(req.query.classLevel, 80, 'Kelas') : null;
  const room = req.query.room ? cleanText(req.query.room, 120, 'Kamar') : null;
  const search = req.query.q ? cleanText(req.query.q, 100, 'Pencarian') : null;
  const paymentStatus = req.query.status ? String(req.query.status) : null;
  if (paymentStatus && !['paid', 'unpaid', 'partial', 'unbilled'].includes(paymentStatus)) {
    throw new ApiError(400, 'Filter status pembayaran tidak valid.');
  }
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const result = await pool.query(
    `WITH charge_totals AS (
       SELECT s.id, s.nis, s.name, s.class_level, s.class_section, s.room,
         COUNT(c.id)::int AS charge_count,
         COALESCE(SUM(c.amount_due), 0)::numeric(14,0) AS amount_due,
         COALESCE(SUM(c.amount_waived), 0)::numeric(14,0) AS amount_waived,
         COALESCE(SUM(p.amount_paid), 0)::numeric(14,0) AS amount_paid,
         COALESCE(SUM(GREATEST(c.amount_due - c.amount_waived - COALESCE(p.amount_paid, 0), 0)), 0)::numeric(14,0) AS amount_remaining
       FROM students s
       LEFT JOIN student_charges c ON c.student_id = s.id
         AND c.fee_type_id IN (
           SELECT f.id FROM fee_types f
           WHERE ($1::text IS NULL OR f.academic_year = $1)
             AND ($2::uuid IS NULL OR f.id = $2)
         )
       LEFT JOIN (
         SELECT charge_id, SUM(amount)::numeric(14,0) AS amount_paid
         FROM payments GROUP BY charge_id
       ) p ON p.charge_id = c.id
       WHERE s.status = 'santri'
         AND ($2::uuid IS NULL OR EXISTS (
           SELECT 1 FROM fee_types scoped_fee
           WHERE scoped_fee.id = $2 AND (scoped_fee.class_level IS NULL OR scoped_fee.class_level = s.class_level)
         ))
       GROUP BY s.id
     ), report_rows AS (
       SELECT *, CASE
         WHEN charge_count = 0 THEN 'unbilled'
         WHEN amount_remaining = 0 THEN 'paid'
         WHEN amount_paid > 0 THEN 'partial'
         ELSE 'unpaid'
       END AS payment_status
       FROM charge_totals
     )
     SELECT *, COUNT(*) OVER()::int AS total_count
     FROM report_rows
     WHERE ($3::text IS NULL OR class_level = $3)
       AND ($4::text IS NULL OR room = $4)
       AND ($5::text IS NULL OR name ILIKE '%' || $5 || '%' OR nis ILIKE '%' || $5 || '%')
       AND ($6::text IS NULL OR payment_status = $6)
     ORDER BY name, nis
     LIMIT $7 OFFSET $8`,
    [academicYear, feeTypeId, classLevel, room, search, paymentStatus, limit, offset]
  );
  res.json({
    students: result.rows,
    total: Number(result.rows[0]?.total_count || 0),
    limit,
    offset
  });
}));

app.get('/api/finance/students/:studentId/charges', requireAuth, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT c.*, f.name AS fee_name, f.academic_year,
       COALESCE(sum(p.amount), 0)::numeric(12,0) AS amount_paid
     FROM student_charges c
     JOIN fee_types f ON f.id = c.fee_type_id
     LEFT JOIN payments p ON p.charge_id = c.id
     WHERE c.student_id = $1
     GROUP BY c.id, f.name, f.academic_year
     ORDER BY f.academic_year DESC, f.name`,
    [req.params.studentId]
  );
  res.json({ charges: result.rows });
}));

app.patch('/api/finance/charges/:chargeId', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const charge = await transaction(async client => {
    const found = await client.query('SELECT * FROM student_charges WHERE id = $1 FOR UPDATE', [req.params.chargeId]);
    if (!found.rowCount) throw new ApiError(404, 'Tagihan tidak ditemukan.');
    const existing = found.rows[0];
    const amountDue = req.body.amountDue === undefined ? Number(existing.amount_due) : Number(req.body.amountDue);
    if (!Number.isSafeInteger(amountDue) || amountDue < 0) {
      throw new ApiError(400, 'Nominal tagihan khusus harus berupa bilangan bulat nol atau lebih.');
    }
    const manualOverride = req.body.amountDue === undefined
      ? existing.manual_override
      : true;
    const adjustmentReason = req.body.adjustmentReason === undefined
      ? existing.adjustment_reason
      : cleanText(req.body.adjustmentReason, 500, 'Alasan perubahan nominal', { optional: false });
    if (req.body.amountDue !== undefined && !adjustmentReason) {
      throw new ApiError(400, 'Tuliskan alasan untuk nominal tagihan khusus.');
    }
    const amountWaived = req.body.amountWaived === undefined ? Number(existing.amount_waived) : Number(req.body.amountWaived);
    if (!Number.isSafeInteger(amountWaived) || amountWaived < 0 || amountWaived > amountDue) {
      throw new ApiError(400, 'Potongan harus berada di antara 0 dan nominal tagihan.');
    }
    const paid = await client.query(
      'SELECT COALESCE(sum(amount), 0)::numeric(12,0) AS total FROM payments WHERE charge_id = $1',
      [existing.id]
    );
    if (amountWaived + Number(paid.rows[0].total) > amountDue) {
      throw new ApiError(400, 'Potongan dan pembayaran yang tercatat melebihi tagihan.');
    }
    const dueDate = req.body.dueDate === undefined
      ? existing.due_date
      : (req.body.dueDate ? validateIsoDate(req.body.dueDate, 'Jatuh tempo') : null);
    const note = req.body.note === undefined ? existing.note : cleanText(req.body.note, 1000, 'Catatan');
    const result = await client.query(
      `UPDATE student_charges SET amount_due = $2, amount_waived = $3, due_date = $4,
       note = $5, manual_override = $6, adjustment_reason = $7
       WHERE id = $1 RETURNING *`,
      [existing.id, amountDue, amountWaived, dueDate, note, manualOverride, adjustmentReason]
    );
    await audit(client, req, 'update', 'student_charge', existing.id, {
      manualOverride,
      adjustmentReason
    });
    return result.rows[0];
  });
  res.json({ charge });
}));

app.post('/api/finance/charges/:chargeId/payments', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const amount = Number(req.body && req.body.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError(400, 'Nominal pembayaran harus berupa bilangan bulat lebih besar dari nol.');
  const payment = await transaction(async client => {
    const found = await client.query('SELECT * FROM student_charges WHERE id = $1 FOR UPDATE', [req.params.chargeId]);
    if (!found.rowCount) throw new ApiError(404, 'Tagihan tidak ditemukan.');
    const paid = await client.query(
      'SELECT COALESCE(sum(amount), 0)::numeric(12,0) AS total FROM payments WHERE charge_id = $1',
      [req.params.chargeId]
    );
    const outstanding = Number(found.rows[0].amount_due) -
      Number(found.rows[0].amount_waived) - Number(paid.rows[0].total);
    if (amount > outstanding) throw new ApiError(400, 'Pembayaran melebihi sisa tagihan.');
    const receiptNumber = `PP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const created = await client.query(
      `INSERT INTO payments(charge_id, receipt_number, amount, note, recorded_by)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [req.params.chargeId, receiptNumber, amount, cleanText(req.body.note, 500, 'Catatan'), req.auth.user.id]
    );
    await audit(client, req, 'create', 'payment', created.rows[0].id);
    return created.rows[0];
  });
  res.status(201).json({ payment });
}));

app.get('/api/finance/charges/:chargeId/payments', requireAuth, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT p.*, u.display_name AS recorded_by_name
     FROM payments p LEFT JOIN app_users u ON u.id = p.recorded_by
     WHERE p.charge_id = $1 ORDER BY p.paid_at DESC`,
    [req.params.chargeId]
  );
  res.json({ payments: result.rows });
}));

app.get('/api/finance/students/:studentId/savings', requireAuth, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const student = await pool.query('SELECT id FROM students WHERE id = $1', [req.params.studentId]);
  if (!student.rowCount) throw new ApiError(404, 'Data santri tidak ditemukan.');
  const [transactions, balanceResult] = await Promise.all([
    pool.query(
      `SELECT t.*, u.display_name AS recorded_by_name
       FROM savings_transactions t
       LEFT JOIN app_users u ON u.id = t.recorded_by
       WHERE t.student_id = $1
       ORDER BY t.created_at DESC
       LIMIT 200`,
      [req.params.studentId]
    ),
    pool.query(
      `SELECT COALESCE(sum(CASE
         WHEN transaction_type IN ('deposit', 'adjustment_credit') THEN amount
         ELSE -amount
       END), 0)::numeric(12,0) AS balance
       FROM savings_transactions WHERE student_id = $1`,
      [req.params.studentId]
    )
  ]);
  res.json({ transactions: transactions.rows, balance: balanceResult.rows[0].balance });
}));

app.post('/api/finance/students/:studentId/savings', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const type = assertEnum(req.body.type, ['deposit', 'withdrawal'], 'Jenis transaksi tabungan');
  const amount = Number(req.body.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ApiError(400, 'Nominal transaksi harus berupa bilangan bulat lebih besar dari nol.');
  }
  const description = cleanText(req.body.description, 250, 'Keterangan transaksi', { optional: false });
  const transactionResult = await transaction(async client => {
    const student = await client.query(
      'SELECT id FROM students WHERE id = $1 FOR UPDATE',
      [req.params.studentId]
    );
    if (!student.rowCount) throw new ApiError(404, 'Data santri tidak ditemukan.');
    const balanceResult = await client.query(
      `SELECT COALESCE(sum(CASE
         WHEN transaction_type IN ('deposit', 'adjustment_credit') THEN amount
         ELSE -amount
       END), 0)::numeric(12,0) AS balance
       FROM savings_transactions WHERE student_id = $1`,
      [req.params.studentId]
    );
    const balance = Number(balanceResult.rows[0].balance);
    if (type === 'withdrawal' && amount > balance) {
      throw new ApiError(400, 'Saldo tabungan tidak cukup untuk penarikan ini.');
    }
    const created = await client.query(
      `INSERT INTO savings_transactions(student_id, transaction_type, amount, description, recorded_by)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [req.params.studentId, type, amount, description, req.auth.user.id]
    );
    const newBalance = balance + (type === 'deposit' ? amount : -amount);
    await audit(client, req, 'create', 'savings_transaction', created.rows[0].id, {
      type,
      amount,
      newBalance
    });
    return { transaction: created.rows[0], balance: newBalance };
  });
  res.status(201).json(transactionResult);
}));

app.get('/api/finance/students/:studentId/qr', requireAuth, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const result = await pool.query(
    "SELECT nis FROM students WHERE id = $1 AND status = 'santri'",
    [req.params.studentId]
  );
  if (!result.rowCount) throw new ApiError(404, 'Santri aktif tidak ditemukan.');
  const svg = await QRCode.toString(result.rows[0].nis, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 240
  });
  res.type('image/svg+xml').send(svg);
}));

app.post('/api/finance/students/:studentId/pin-activation', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), asyncRoute(async (req, res) => {
  const activationCode = crypto.randomBytes(24).toString('hex');
  const activationHash = hashToken(activationCode);
  const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  await transaction(async client => {
    const student = await client.query(
      "SELECT id FROM students WHERE id = $1 AND status = 'santri' FOR UPDATE",
      [req.params.studentId]
    );
    if (!student.rowCount) throw new ApiError(404, 'Santri aktif tidak ditemukan.');
    await client.query(
      `INSERT INTO student_security(
         student_id, pin_hash, pin_activation_hash, pin_activation_expires_at,
         failed_pin_attempts, pin_locked_until, updated_at
       ) VALUES ($1,NULL,$2,$3,0,NULL,now())
       ON CONFLICT (student_id) DO UPDATE SET
         pin_hash = NULL,
         pin_activation_hash = EXCLUDED.pin_activation_hash,
         pin_activation_expires_at = EXCLUDED.pin_activation_expires_at,
         failed_pin_attempts = 0,
         pin_locked_until = NULL,
         updated_at = now()`,
      [req.params.studentId, activationHash, expiresAt]
    );
    await audit(client, req, 'issue_pin_activation', 'student', req.params.studentId);
  });
  res.status(201).json({
    activationCode,
    expiresAt,
    message: 'Berikan kode ini langsung kepada santri. Kode hanya ditampilkan sekali.'
  });
}));

app.post('/api/student/pin/setup', pinSetupLimiter, asyncRoute(async (req, res) => {
  const nis = cleanText(req.body.nis, 14, 'Nomor induk', { optional: false });
  const activationCode = cleanText(req.body.activationCode, 100, 'Kode aktivasi', { optional: false });
  const pin = req.body.pin;
  if (!/^[a-f0-9]{48}$/.test(activationCode) || typeof pin !== 'string' || !/^[0-9]{6}$/.test(pin)) {
    throw new ApiError(400, 'Kode aktivasi atau PIN tidak sesuai format.');
  }
  const setupResult = await transaction(async client => {
    const found = await client.query(
      `SELECT s.id, ss.pin_activation_hash, ss.pin_activation_expires_at,
         ss.failed_pin_attempts, ss.pin_locked_until
       FROM students s
       JOIN student_security ss ON ss.student_id = s.id
       WHERE s.nis = $1 AND s.status = 'santri'
       FOR UPDATE OF ss`,
      [nis]
    );
    if (!found.rowCount) return false;
    const row = found.rows[0];
    if (row.pin_locked_until && new Date(row.pin_locked_until).getTime() > Date.now()) return false;
    const suppliedHash = Buffer.from(hashToken(activationCode), 'hex');
    const storedHash = Buffer.from(String(row.pin_activation_hash || '').trim(), 'hex');
    const matches = storedHash.length === suppliedHash.length &&
      crypto.timingSafeEqual(storedHash, suppliedHash);
    const notExpired = row.pin_activation_expires_at &&
      new Date(row.pin_activation_expires_at).getTime() > Date.now();
    if (!matches || !notExpired) {
      await client.query(
        `UPDATE student_security SET
           failed_pin_attempts = failed_pin_attempts + 1,
           pin_locked_until = CASE
             WHEN failed_pin_attempts + 1 >= 5 THEN now() + interval '15 minutes'
             ELSE pin_locked_until
           END,
           updated_at = now()
         WHERE student_id = $1`,
        [row.id]
      );
      return false;
    }
    const pinHash = await bcrypt.hash(pin, 12);
    await client.query(
      `UPDATE student_security SET pin_hash = $2, pin_activation_hash = NULL,
         pin_activation_expires_at = NULL, failed_pin_attempts = 0,
         pin_locked_until = NULL, pin_changed_at = now(), updated_at = now()
       WHERE student_id = $1`,
      [row.id, pinHash]
    );
    await audit(client, req, 'set_student_pin', 'student', row.id);
    return true;
  });
  if (!setupResult) throw new ApiError(400, 'NIS atau kode aktivasi tidak valid atau sudah kedaluwarsa.');
  res.status(204).end();
}));

app.post('/api/finance/cooperative/purchases', requireAuth, requireCsrf, requireRoles('superadmin', 'finance'), cooperativePurchaseLimiter, asyncRoute(async (req, res) => {
  const nis = cleanText(req.body.nis, 14, 'Nomor induk', { optional: false });
  const pin = req.body.pin;
  const amount = Number(req.body.amount);
  const description = cleanText(req.body.description, 250, 'Nama barang', { optional: false });
  if (typeof pin !== 'string' || !/^[0-9]{6}$/.test(pin)) {
    throw new ApiError(400, 'PIN harus terdiri dari enam angka.');
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ApiError(400, 'Nominal pembelian harus berupa bilangan bulat lebih besar dari nol.');
  }
  const purchase = await transaction(async client => {
    const studentResult = await client.query(
      "SELECT id, name FROM students WHERE nis = $1 AND status = 'santri' FOR UPDATE",
      [nis]
    );
    if (!studentResult.rowCount) return { error: 'NIS atau PIN tidak valid.' };
    const student = studentResult.rows[0];
    const securityResult = await client.query(
      `SELECT pin_hash, failed_pin_attempts, pin_locked_until
       FROM student_security WHERE student_id = $1 FOR UPDATE`,
      [student.id]
    );
    if (!securityResult.rowCount || !securityResult.rows[0].pin_hash) {
      return { error: 'PIN santri belum diaktifkan.' };
    }
    const security = securityResult.rows[0];
    if (security.pin_locked_until && new Date(security.pin_locked_until).getTime() > Date.now()) {
      return { error: 'PIN terkunci sementara. Hubungi petugas keuangan.' };
    }
    const pinMatches = await bcrypt.compare(pin, security.pin_hash);
    if (!pinMatches) {
      await client.query(
        `UPDATE student_security SET
           failed_pin_attempts = failed_pin_attempts + 1,
           pin_locked_until = CASE
             WHEN failed_pin_attempts + 1 >= 5 THEN now() + interval '15 minutes'
             ELSE pin_locked_until
           END,
           updated_at = now()
         WHERE student_id = $1`,
        [student.id]
      );
      return { error: 'NIS atau PIN tidak valid.' };
    }
    const balanceResult = await client.query(
      `SELECT COALESCE(sum(CASE
         WHEN transaction_type IN ('deposit', 'adjustment_credit') THEN amount
         ELSE -amount
       END), 0)::numeric(12,0) AS balance
       FROM savings_transactions WHERE student_id = $1`,
      [student.id]
    );
    const balance = Number(balanceResult.rows[0].balance);
    if (amount > balance) return { error: 'Saldo tabungan tidak cukup.' };
    const receiptNumber = `KP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const created = await client.query(
      `INSERT INTO savings_transactions(
         student_id, transaction_type, amount, description, receipt_number, recorded_by
       ) VALUES ($1,'cooperative_purchase',$2,$3,$4,$5) RETURNING *`,
      [student.id, amount, description, receiptNumber, req.auth.user.id]
    );
    await client.query(
      `UPDATE student_security SET failed_pin_attempts = 0,
         pin_locked_until = NULL, updated_at = now() WHERE student_id = $1`,
      [student.id]
    );
    const newBalance = balance - amount;
    await audit(client, req, 'cooperative_purchase', 'student', student.id, {
      amount,
      receiptNumber,
      newBalance
    });
    return { transaction: created.rows[0], studentName: student.name, balance: newBalance };
  });
  if (purchase.error) throw new ApiError(400, purchase.error);
  res.status(201).json(purchase);
}));

app.get('/api/admin/audit', requireAuth, requireRoles('superadmin'), asyncRoute(async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const before = req.query.before ? cleanText(req.query.before, 40, 'ID audit') : null;
  const result = await pool.query(
    `SELECT a.*, u.display_name AS actor_name, u.email AS actor_email
     FROM audit_log a LEFT JOIN app_users u ON u.id = a.actor_id
     WHERE ($1::bigint IS NULL OR a.id < $1::bigint)
     ORDER BY a.id DESC LIMIT $2`,
    [before, limit]
  );
  res.json({ events: result.rows });
}));

app.use('/api', (req, res, next) => next(new ApiError(404, 'Endpoint tidak ditemukan.')));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof ApiError) return res.status(error.status).json({ error: error.message });
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Ukuran file Excel melebihi batas 20 MB. Pecah data menjadi beberapa file yang lebih kecil lalu impor satu per satu.' });
    }
    return res.status(400).json({ error: 'File Excel tidak dapat diunggah. Periksa file lalu coba kembali.' });
  }
  if (error && error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON tidak valid.' });
  }
  if (error && error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Ukuran isi permintaan terlalu besar.' });
  }
  if (error && error.code === '23505') return res.status(409).json({ error: 'Data bertabrakan dengan data yang sudah tersimpan.' });
  if (error && ['23503', '23514', '22P02'].includes(error.code)) {
    return res.status(400).json({ error: 'Data tidak sesuai dengan aturan sistem.' });
  }
  console.error('Unhandled API error.', error);
  res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
});

const server = app.listen(port, host, () => {
  console.log(`Al-ibrohimiy API listening on port ${port}`);
});

async function shutDown(signal) {
  console.log(`Received ${signal}; shutting down.`);
  server.close(async error => {
    if (error) {
      console.error('HTTP server shutdown failed.', error);
      process.exitCode = 1;
    }
    await pool.end();
  });
}

process.on('SIGINT', () => shutDown('SIGINT'));
process.on('SIGTERM', () => shutDown('SIGTERM'));
