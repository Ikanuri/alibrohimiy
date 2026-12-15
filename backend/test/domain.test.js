'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ApiError,
  formatNis,
  parseExistingOrdinal,
  validAcademicYear,
  validateIsoDate,
  validateNik
} = require('../src/domain');

test('NIS uses gender-coded blocks and rolls over after 999', () => {
  assert.equal(formatNis('1444', 'male', 0), '14440000');
  assert.equal(formatNis('1444', 'male', 999), '14440999');
  assert.equal(formatNis('1444', 'male', 1000), '14442000');
  assert.equal(formatNis('1444', 'female', 999), '14441999');
  assert.equal(formatNis('1444', 'female', 1000), '14443000');
});

test('NIS keeps a unique extended format after all one-digit blocks are used', () => {
  const maleNis = formatNis('1445', 'male', 5000);
  const femaleNis = formatNis('1445', 'female', 5000);
  assert.equal(maleNis, '144505000');
  assert.equal(femaleNis, '144515000');
  assert.equal(parseExistingOrdinal(maleNis, '1445', 'male'), 5000);
  assert.equal(parseExistingOrdinal(femaleNis, '1445', 'female'), 5000);
});

test('date validation accepts Hijri day 30 and rejects invalid day ranges', () => {
  assert.equal(validateIsoDate('1445-09-30', 'Tanggal Hijriah', { hijri: true }), '1445-09-30');
  assert.throws(
    () => validateIsoDate('1445-09-31', 'Tanggal Hijriah', { hijri: true }),
    error => error instanceof ApiError && error.status === 400
  );
  assert.throws(
    () => validateIsoDate('2024-02-30', 'Tanggal Masehi'),
    error => error instanceof ApiError && error.status === 400
  );
});

test('academic year must contain two consecutive Hijri years', () => {
  assert.equal(validAcademicYear('1444-1445'), true);
  assert.equal(validAcademicYear('1444-1446'), false);
  assert.equal(validAcademicYear('1444'), false);
});

test('NIK is optional but must contain exactly 16 digits when supplied', () => {
  assert.equal(validateNik(undefined), null);
  assert.equal(validateNik(''), null);
  assert.equal(validateNik('0012345678901234'), '0012345678901234');
  assert.throws(
    () => validateNik('123456789012345'),
    error => error instanceof ApiError && error.status === 400
  );
  assert.throws(
    () => validateNik('123456789012345a'),
    error => error instanceof ApiError && error.status === 400
  );
});
