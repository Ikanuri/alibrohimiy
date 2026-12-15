'use strict';

const ROLES = ['superadmin', 'secretary', 'education', 'finance', 'alumni'];
const STUDENT_STATUSES = ['santri', 'alumni'];
const GENDERS = ['male', 'female'];
const FAN_CATEGORIES = ['pokok', 'non-pokok'];

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireValue(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ApiError(400, `${label} wajib diisi.`);
  }
  return value.trim();
}

function validateIsoDate(value, label, { optional = false, hijri = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return null;
  const date = requireValue(value, label);
  const pattern = hijri ? /^(\d{4})-(\d{2})-(\d{2})$/ : /^(\d{4})-(\d{2})-(\d{2})$/;
  const match = pattern.exec(date);
  if (!match) throw new ApiError(400, `${label} harus memakai format YYYY-MM-DD.`);
  const [, yearText, monthText, dayText] = match;
  const month = Number(monthText);
  const day = Number(dayText);
  if (month < 1 || month > 12 || day < 1 || day > (hijri ? 30 : 31)) {
    throw new ApiError(400, `${label} tidak valid.`);
  }
  if (!hijri) {
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new ApiError(400, `${label} tidak valid.`);
    }
  }
  return `${yearText}-${monthText}-${dayText}`;
}

function validAcademicYear(value) {
  const match = /^(\d{4})-(\d{4})$/.exec(value || '');
  return Boolean(match && Number(match[2]) === Number(match[1]) + 1);
}

function parseExistingOrdinal(nis, year, gender) {
  const value = String(nis || '');
  if (!value.startsWith(year)) return -1;
  const suffix = value.slice(year.length);
  const base = gender === 'male' ? 0 : 1;
  if (suffix.length === 4) {
    const code = Number(suffix[0]);
    const block = (code - base) / 2;
    const serial = Number(suffix.slice(1));
    if (Number.isInteger(block) && block >= 0 && block <= 4 && serial <= 999) {
      return block * 1000 + serial;
    }
  }
  if (suffix.length >= 5 && Number(suffix[0]) === base) {
    const expandedOrdinal = Number(suffix.slice(1));
    if (Number.isInteger(expandedOrdinal) && expandedOrdinal >= 5000) return expandedOrdinal;
  }
  return -1;
}

function formatNis(year, gender, ordinal) {
  const base = gender === 'male' ? 0 : 1;
  if (ordinal < 5000) {
    const code = base + 2 * Math.floor(ordinal / 1000);
    const serial = String(ordinal % 1000).padStart(3, '0');
    return `${year}${code}${serial}`;
  }
  return `${year}${base}${String(ordinal).padStart(4, '0')}`;
}

async function generateNis(client, year, gender) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`nis:${year}:${gender}`]);
  const sequenceResult = await client.query(
    `INSERT INTO nis_sequences(entry_hijri_year, gender, next_ordinal)
     VALUES ($1, $2, 0)
     ON CONFLICT (entry_hijri_year, gender)
     DO UPDATE SET next_ordinal = nis_sequences.next_ordinal
     RETURNING next_ordinal`,
    [year, gender]
  );
  const records = await client.query(
    `SELECT nis, gender FROM students
     WHERE left(nis, 4) = $1
     UNION ALL
     SELECT nis, gender FROM nis_history
     WHERE left(nis, 4) = $1`,
    [year]
  );
  const highestExisting = records.rows.reduce((highest, record) => {
    if (record.gender !== gender) return highest;
    return Math.max(highest, parseExistingOrdinal(record.nis, year, gender));
  }, -1);
  const ordinal = Math.max(Number(sequenceResult.rows[0].next_ordinal), highestExisting + 1);
  await client.query(
    `UPDATE nis_sequences
     SET next_ordinal = $3
     WHERE entry_hijri_year = $1 AND gender = $2`,
    [year, gender, ordinal + 1]
  );
  return formatNis(year, gender, ordinal);
}

function cleanText(value, maxLength, label, { optional = true } = {}) {
  if (value === undefined || value === null) {
    if (optional) return null;
    throw new ApiError(400, `${label} wajib diisi.`);
  }
  if (typeof value !== 'string') throw new ApiError(400, `${label} harus berupa teks.`);
  const cleaned = value.trim();
  if (!optional && !cleaned) throw new ApiError(400, `${label} wajib diisi.`);
  if (cleaned.length > maxLength) throw new ApiError(400, `${label} terlalu panjang.`);
  return cleaned || null;
}

function validateNik(value) {
  const nik = cleanText(value, 16, 'NIK');
  if (nik !== null && !/^\d{16}$/.test(nik)) {
    throw new ApiError(400, 'NIK harus terdiri dari 16 angka atau dikosongkan.');
  }
  return nik;
}

function validateStudentInput(body, { creating = false, alumniLimited = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'Bentuk data santri tidak valid.');
  }
  const student = {
    name: cleanText(body.name, 120, 'Nama', { optional: false }),
    nik: validateNik(body.nik),
    gender: body.gender,
    entryGregorian: validateIsoDate(body.entryGregorian, 'Tanggal masuk Masehi'),
    entryHijri: validateIsoDate(body.entryHijri, 'Tanggal masuk Hijriah', { hijri: true }),
    birthPlace: cleanText(body.birthPlace, 120, 'Tempat lahir'),
    birthDate: validateIsoDate(body.birthDate, 'Tanggal lahir', { optional: true }),
    provinceCode: cleanText(body.provinceCode, 20, 'Kode provinsi'),
    province: cleanText(body.province, 120, 'Provinsi'),
    regencyCode: cleanText(body.regencyCode, 20, 'Kode kabupaten/kota'),
    regency: cleanText(body.regency, 120, 'Kabupaten/kota'),
    districtCode: cleanText(body.districtCode, 20, 'Kode kecamatan'),
    district: cleanText(body.district, 120, 'Kecamatan'),
    villageCode: cleanText(body.villageCode, 20, 'Kode desa/kelurahan'),
    village: cleanText(body.village, 120, 'Desa/kelurahan'),
    hamlet: cleanText(body.hamlet, 120, 'Dusun'),
    fatherName: cleanText(body.fatherName, 120, 'Nama ayah'),
    motherName: cleanText(body.motherName, 120, 'Nama ibu'),
    parentContact: cleanText(body.parentContact, 40, 'Kontak orang tua'),
    classLevel: cleanText(body.classLevel, 80, 'Tingkatan kelas'),
    classSection: cleanText(body.classSection, 80, 'Rombongan kelas') || '',
    room: cleanText(body.room, 120, 'Kamar'),
    departureDate: validateIsoDate(body.departureDate, 'Tanggal boyong', { optional: true }),
    alumniContact: cleanText(body.alumniContact, 40, 'Kontak alumni'),
    isDeceased: body.isDeceased === undefined ? false : body.isDeceased,
    status: body.status || 'santri'
  };
  if (!GENDERS.includes(student.gender)) throw new ApiError(400, 'Jenis kelamin tidak valid.');
  if (typeof student.isDeceased !== 'boolean') throw new ApiError(400, 'Status wafat harus berupa boolean.');
  if (!STUDENT_STATUSES.includes(student.status)) throw new ApiError(400, 'Status santri tidak valid.');
  if (!creating && alumniLimited) {
    for (const key of ['gender', 'entryGregorian', 'entryHijri', 'status']) delete student[key];
  }
  return student;
}

module.exports = {
  ApiError,
  FAN_CATEGORIES,
  GENDERS,
  ROLES,
  STUDENT_STATUSES,
  cleanText,
  formatNis,
  generateNis,
  parseExistingOrdinal,
  requireValue,
  validAcademicYear,
  validateIsoDate,
  validateNik,
  validateStudentInput
};
