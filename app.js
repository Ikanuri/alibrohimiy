'use strict';

const STORAGE_KEYS = {
  addressCache: 'alibrohimiy.prototype.address-cache.v1'
};

const ADDRESS_API_BASE = '/api/regions';
const ADDRESS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ADDRESS_FIELDS = {
  province: { selectId: 'province', label: 'provinsi', endpoint: 'provinces', parent: null },
  regency: { selectId: 'regency', label: 'kabupaten/kota', endpoint: 'regencies', parent: 'province' },
  district: { selectId: 'district', label: 'kecamatan', endpoint: 'districts', parent: 'regency' },
  village: { selectId: 'village', label: 'desa/kelurahan', endpoint: 'villages', parent: 'district' }
};
const ADDRESS_PLACEHOLDERS = {
  province: 'Pilih provinsi',
  regency: 'Pilih kabupaten/kota',
  district: 'Pilih kecamatan',
  village: 'Pilih desa/kelurahan'
};

const ROLES = {
  superadmin: 'Super admin',
  secretary: 'Admin sekretaris',
  education: 'Admin pendidikan',
  finance: 'Admin keuangan',
  alumni: 'Admin alumni'
};

const CLASS_LEVELS = ["Isti'dad", 'Shorof', 'Emrithi', 'Alfiyah 1', 'Alfiyah 2', 'Alfiyah 3', 'Alfiyah 4', 'Ulya'];
const hijriFormatter = createHijriFormatter();
let activePage = 'dashboard';
let activeRole = '';
let financeUser = null;
let financeCsrfToken = '';
let financeAuthChecked = false;
let financeAuthLoading = false;
let authNotice = '';
let pinSetupMessage = '';
let appDataLoading = false;
let appDataError = '';
let financeLoading = false;
let financeDataLoaded = false;
let financeError = '';
let financeTab = 'settings';
let financeStudents = [];
let financeFamilies = [];
let financeCharges = [];
let financeChargeReportRows = [];
let financeChargeReportTotal = 0;
let financeChargeReportLoading = false;
let financeChargeReportLoaded = false;
let financeChargeReportError = '';
let financeChargeReportOffset = 0;
let financeChargeReportRequestId = 0;
let financeChargeReportFilters = { academicYear: '', feeTypeId: '', classLevel: '', room: '', q: '', status: '' };
let financeSavings = { balance: 0, transactions: [] };
let selectedFinanceStudentId = '';
let financeLedgerType = '';
let studentFilter = 'santri';
let studentGenderFilter = 'all';
let studentSort = 'name';
let studentSortDirection = 'asc';
let studentSearchQuery = '';
let studentFilterRegency = '';
let studentFilterDistrict = '';
let studentFilterVillage = '';
let alumniSearchQuery = '';
let alumniSort = 'nis';
let alumniSortDirection = 'asc';
let alumniFilterDeceased = 'alive';
let alumniFilterGender = 'all';
let alumniFilterRegency = '';
let alumniFilterDistrict = '';
let alumniFilterVillage = '';
let educationTab = 'exams';
let examFormOpen = false;
let editingExamId = '';
let examEntrySequence = 0;
let feeFormOpen = false;
let editingFeeId = null;
let addingAlumniRecord = false;
let gradebookFilter = { academicYear: '', semester: '', classLevel: '', classSection: '' };
let selectedPromotionStudentIds = new Set();
let commentClassFilter = '';
let editingStudentId = null;
let placementGender = 'male';
let students = [];
let dashboardStats = null;
let dashboardStatsLoading = false;
let dashboardStatsError = '';
let dashboardStatsRequestId = 0;
let dashboardRegionStatus = 'alumni';
let dashboardRegionPaths = {
  male: { regency: '', district: '' },
  female: { regency: '', district: '' }
};
let dashboardRegionLoading = { male: false, female: false };
let dashboardRegionRequestId = { male: 0, female: 0 };
let comments = [];
let exams = [];
let scores = [];
let gradebookRoster = [];
let educationWeights = [];
let fees = [];
let knownClassGroups = [];
let knownRooms = [];
let knownClassLevels = [];
let adminUsers = [];
let adminAuditEvents = [];
let adminAuditHasMore = false;
let adminUsersLoaded = false;
let adminLoading = false;
let adminError = '';
let resetTargetUser = null;
let activeQrObjectUrl = '';
let addressCache = loadAddressCache();
let addressOptions = { province: [], regency: [], district: [], village: [] };
let addressRequestTokens = { province: 0, regency: 0, district: 0, village: 0 };

const ALLOWED_PAGES = {
  superadmin: ['dashboard', 'students', 'education', 'finance', 'alumni', 'admin'],
  secretary: ['dashboard', 'students', 'alumni'],
  education: ['dashboard', 'education'],
  finance: ['dashboard', 'finance'],
  alumni: ['dashboard', 'alumni']
};

const pageContent = document.getElementById('page-content');
const studentModal = document.getElementById('student-modal');
const studentForm = document.getElementById('student-form');
const formError = document.getElementById('form-error');
const passwordModal = document.getElementById('password-modal');
const passwordForm = document.getElementById('password-form');
const passwordFormError = document.getElementById('password-form-error');
const resetPasswordModal = document.getElementById('reset-password-modal');
const resetPasswordForm = document.getElementById('reset-password-form');
const resetPasswordError = document.getElementById('reset-password-error');

async function financeApi(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && financeCsrfToken) headers['X-CSRF-Token'] = financeCsrfToken;
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      const hadSession = Boolean(financeUser);
      clearAppSession();
      if (hadSession) {
        financeAuthChecked = true;
        if (studentModal.open) studentModal.close();
        if (passwordModal?.open) passwordModal.close();
        if (resetPasswordModal?.open) resetPasswordModal.close();
        render();
      }
    }
    throw new Error(payload.error || `Permintaan gagal (${response.status}).`);
  }
  return payload;
}

function updateSessionChrome() {
  const sessionUser = document.getElementById('session-user');
  const displayName = document.getElementById('session-display-name');
  const roleName = document.getElementById('session-role');
  if (!sessionUser || !displayName || !roleName) return;
  sessionUser.hidden = !financeUser;
  displayName.textContent = financeUser ? financeUser.displayName : '';
  roleName.textContent = financeUser ? `${ROLES[financeUser.role]} · ${financeUser.email}` : '';
  const allowed = ALLOWED_PAGES[financeUser?.role] || [];
  document.querySelectorAll('.nav-item, .mobile-nav-item').forEach(button => {
    button.hidden = !financeUser || !allowed.includes(button.dataset.page);
  });
  const mobileNav = document.querySelector('.mobile-nav');
  if (mobileNav) mobileNav.hidden = !financeUser;
}

function clearAppSession() {
  financeUser = null;
  financeCsrfToken = '';
  activeRole = '';
  financeDataLoaded = false;
  financeStudents = [];
  financeFamilies = [];
  financeCharges = [];
  financeChargeReportRows = [];
  financeChargeReportTotal = 0;
  financeChargeReportLoading = false;
  financeChargeReportLoaded = false;
  financeChargeReportError = '';
  financeChargeReportOffset = 0;
  financeChargeReportFilters = { academicYear: '', feeTypeId: '', classLevel: '', room: '', q: '', status: '' };
  financeSavings = { balance: 0, transactions: [] };
  selectedFinanceStudentId = '';
  financeLedgerType = '';
  financeError = '';
  fees = [];
  students = [];
  dashboardStats = null;
  dashboardStatsLoading = false;
  dashboardStatsError = '';
  dashboardStatsRequestId += 1;
  dashboardRegionStatus = 'alumni';
  dashboardRegionPaths = { male: { regency: '', district: '' }, female: { regency: '', district: '' } };
  dashboardRegionLoading = { male: false, female: false };
  dashboardRegionRequestId = { male: dashboardRegionRequestId.male + 1, female: dashboardRegionRequestId.female + 1 };
  comments = [];
  exams = [];
  scores = [];
  gradebookRoster = [];
  educationWeights = [];
  knownClassGroups = [];
  knownRooms = [];
  adminUsers = [];
  adminAuditEvents = [];
  adminAuditHasMore = false;
  adminUsersLoaded = false;
  adminLoading = false;
  adminError = '';
  resetTargetUser = null;
  studentFilter = 'santri';
  studentGenderFilter = 'all';
  studentSort = 'name';
  studentSortDirection = 'asc';
  studentSearchQuery = '';
  alumniSearchQuery = '';
  alumniSort = 'nis';
  alumniSortDirection = 'asc';
  alumniFilterDeceased = 'alive';
  alumniFilterGender = 'all';
  alumniFilterRegency = '';
  alumniFilterDistrict = '';
  alumniFilterVillage = '';
  educationTab = 'exams';
  financeTab = 'settings';
  examFormOpen = false;
  feeFormOpen = false;
  editingFeeId = null;
  editingStudentId = null;
  addingAlumniRecord = false;
  gradebookFilter = { academicYear: '', semester: '', classLevel: '', classSection: '' };
  selectedPromotionStudentIds = new Set();
  commentClassFilter = '';
  placementGender = 'male';
  appDataError = '';
  if (activeQrObjectUrl) {
    URL.revokeObjectURL(activeQrObjectUrl);
    activeQrObjectUrl = '';
  }
  updateSessionChrome();
}

function setFinanceSession(user, csrfToken) {
  financeUser = user;
  financeCsrfToken = csrfToken;
  financeAuthChecked = true;
  activeRole = user.role;
  updateSessionChrome();
}

async function restoreFinanceSession() {
  financeAuthLoading = true;
  render();
  try {
    const response = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (response.status === 401) return;
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Tidak dapat memeriksa sesi backend.');
    setFinanceSession(payload.user, payload.csrfToken);
    activePage = roleHomePage(payload.user.role);
    await loadAppData();
    if (activePage === 'finance') await loadFinanceData();
  } catch (error) {
    financeError = error.message;
  } finally {
    financeAuthLoading = false;
    financeAuthChecked = true;
    render();
  }
}

function roleHomePage(role) {
  return ({
    superadmin: 'dashboard',
    secretary: 'students',
    education: 'education',
    finance: 'finance',
    alumni: 'alumni'
  })[role] || 'dashboard';
}

function apiDate(value) {
  if (!value) return '';
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function apiTimestamp(value) {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

function formatIndonesianAddressName(value) {
  return String(value || '').trim().replace(/[\p{L}\p{N}]+/gu, word => {
    if (/^[A-Z0-9]{2,}$/u.test(word)) return word;
    const lower = word.toLocaleLowerCase('id-ID');
    return lower.replace(/^\p{L}/u, character => character.toLocaleUpperCase('id-ID'));
  });
}

function mapApiStudent(row) {
  return {
    id: row.id,
    nis: row.nis,
    nik: row.nik || '',
    name: row.name,
    status: row.status,
    gender: row.gender,
    entryGregorian: apiDate(row.entry_gregorian),
    entryHijri: String(row.entry_hijri || '').trim(),
    birthPlace: row.birth_place || '',
    birthDate: apiDate(row.birth_date),
    provinceCode: row.province_code || '',
    province: formatIndonesianAddressName(row.province),
    regencyCode: row.regency_code || '',
    regency: formatIndonesianAddressName(row.regency),
    districtCode: row.district_code || '',
    district: formatIndonesianAddressName(row.district),
    villageCode: row.village_code || '',
    village: formatIndonesianAddressName(row.village),
    hamlet: row.hamlet || '',
    fatherName: row.father_name || '',
    motherName: row.mother_name || '',
    parentContact: row.parent_contact || '',
    classLevel: row.class_level,
    classSection: row.class_section,
    room: row.room,
    departureDate: apiDate(row.departure_date),
    alumniContact: row.alumni_contact || '',
    isDeceased: Boolean(row.is_deceased),
    familyCardStatus: row.family_card_status || 'pending',
    familyCardVerifiedAt: apiTimestamp(row.family_card_verified_at),
    familyCardNote: row.family_card_note || '',
    createdAt: apiTimestamp(row.created_at),
    updatedAt: apiTimestamp(row.updated_at)
  };
}

function mapApiExam(row) {
  return {
    id: row.id,
    academicYear: row.academic_year,
    semester: String(row.semester),
    classLevel: row.class_level,
    classSection: row.class_section || '',
    subjectName: row.subject_name,
    category: row.category,
    examType: row.exam_type,
    date: apiDate(row.exam_date),
    isScheduled: row.is_scheduled !== false,
    createdAt: apiTimestamp(row.created_at)
  };
}

function mapApiWeight(row) {
  return {
    id: row.id,
    academicYear: row.academic_year,
    classLevel: row.class_level || '',
    core: Number(row.core_percent),
    nonCore: Number(row.non_core_percent),
    updatedAt: apiTimestamp(row.updated_at)
  };
}

async function loadAppData() {
  if (!financeUser || financeUser.role === 'finance') return;
  appDataLoading = true;
  appDataError = '';
  try {
    const loadedStudents = [];
    let offset = 0;
    while (true) {
      const result = await financeApi(`/students?limit=500&offset=${offset}`);
      loadedStudents.push(...result.students.map(mapApiStudent));
      if (result.students.length < 500) break;
      offset += 500;
    }

    let loadedExams = [];
    let loadedWeights = [];
    let loadedComments = [];
    if (['superadmin', 'education'].includes(financeUser.role)) {
      const [examResult, weightResult, commentResult] = await Promise.all([
        financeApi('/education/exams'),
        financeApi('/education/fan-weights'),
        financeApi('/education/comments')
      ]);
      loadedExams = examResult.exams.map(mapApiExam);
      loadedWeights = weightResult.weights.map(mapApiWeight);
      loadedComments = commentResult.comments.map(comment => ({
        id: comment.id,
        studentId: comment.student_id,
        author: comment.author_name,
        date: apiDate(comment.comment_date),
        body: comment.body,
        createdAt: apiTimestamp(comment.created_at)
      }));
    }

    let loadedClassGroups = [];
    let loadedRooms = [];
    let loadedClassLevels = [];
    if (financeUser.role) {
      const [classResult, roomResult, levelsResult] = await Promise.all([
        financeApi('/classes'),
        financeApi('/rooms'),
        financeApi('/class-levels')
      ]);
      loadedClassGroups = classResult.classes || [];
      loadedRooms = roomResult.rooms || [];
      loadedClassLevels = levelsResult.classLevels || [];
    }

    students = loadedStudents;
    exams = loadedExams;
    educationWeights = loadedWeights;
    comments = loadedComments;
    knownClassGroups = loadedClassGroups;
    knownRooms = loadedRooms;
    knownClassLevels = loadedClassLevels;
    if (activePage === 'dashboard' && !dashboardStatsLoading) loadDashboardStats();
  } catch (error) {
    appDataError = error.message;
    throw error;
  } finally {
    appDataLoading = false;
    render();
  }
}

async function loadFinanceData() {
  financeLoading = true;
  financeDataLoaded = false;
  financeError = '';
  financeChargeReportLoaded = false;
  financeChargeReportError = '';
  try {
    const [feeResult, familyResult, roomResult, levelsResult] = await Promise.all([
      financeApi('/finance/fees'),
      financeApi('/finance/families'),
      financeApi('/rooms'),
      financeApi('/class-levels')
    ]);
    knownRooms = roomResult.rooms || [];
    knownClassLevels = levelsResult.classLevels || [];
    const loadedFinanceStudents = [];
    let offset = 0;
    while (true) {
      const studentResult = await financeApi(`/students?status=santri&limit=500&offset=${offset}`);
      loadedFinanceStudents.push(...studentResult.students.map(mapApiStudent));
      if (studentResult.students.length < 500) break;
      offset += 500;
    }
    financeStudents = loadedFinanceStudents;
    fees = feeResult.fees.map(fee => ({
      id: fee.id,
      academicYear: fee.academic_year,
      classLevel: fee.class_level || '',
      name: fee.name,
      amount: Number(fee.amount),
      dueDate: fee.due_date,
      note: fee.note || '',
      siblingDiscountPercent: Number(fee.sibling_discount_percent ?? 0),
      isActive: fee.is_active,
      createdAt: fee.created_at
    }));
    if (!financeChargeReportFilters.academicYear && fees.length) {
      financeChargeReportFilters.academicYear = [...fees].sort((a, b) => b.academicYear.localeCompare(a.academicYear))[0].academicYear;
    }
    financeFamilies = familyResult.families;
    financeDataLoaded = true;
  } catch (error) {
    financeDataLoaded = false;
    financeError = error.message;
  } finally {
    financeLoading = false;
    if (activePage === 'finance') render();
  }
}

function loadAddressCache() {
  const raw = localStorage.getItem(STORAGE_KEYS.addressCache);
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Format cache alamat tidak valid.');
    return value;
  } catch (error) {
    console.error('Cache wilayah lokal tidak dapat dibaca; daftar akan dimuat ulang dari sumber.', error);
    return {};
  }
}

function saveAddressCache() {
  try {
    localStorage.setItem(STORAGE_KEYS.addressCache, JSON.stringify(addressCache));
    return true;
  } catch (error) {
    console.error('Daftar wilayah berhasil dimuat tetapi tidak dapat disimpan untuk penggunaan offline.', error);
    return false;
  }
}

function addressCacheKey(level, parentCode) {
  return `${level}:${parentCode || 'all'}`;
}

function addressRequestUrl(level, parentCode) {
  const config = ADDRESS_FIELDS[level];
  if (!config.parent) return `${ADDRESS_API_BASE}/${config.endpoint}.json`;
  if (!parentCode) throw new Error(`Pilih ${ADDRESS_FIELDS[config.parent].label} terlebih dahulu.`);
  return `${ADDRESS_API_BASE}/${config.endpoint}/${encodeURIComponent(parentCode)}.json`;
}

function normalizeAddressPayload(payload) {
  if (!payload || !Array.isArray(payload.data)) throw new Error('Bentuk data wilayah dari server tidak sesuai.');
  const items = payload.data.map(item => {
    if (!item || typeof item.code !== 'string' || typeof item.name !== 'string') {
      throw new Error('Ada entri wilayah yang tidak memiliki kode atau nama.');
    }
    return { code: item.code, name: formatIndonesianAddressName(item.name) };
  });
  if (!items.length) throw new Error('Server tidak mengembalikan daftar wilayah.');
  return { items, updatedAt: typeof payload.meta?.updated_at === 'string' ? payload.meta.updated_at : '' };
}

async function getAddressList(level, parentCode) {
  const key = addressCacheKey(level, parentCode);
  const cached = addressCache[key];
  const cacheIsValid = cached && Array.isArray(cached.items) && cached.items.length > 0;
  if (cacheIsValid && Date.now() - cached.fetchedAt < ADDRESS_CACHE_TTL_MS) {
    return { ...cached, source: 'cache', stale: false };
  }

  try {
    const response = await fetch(addressRequestUrl(level, parentCode), {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      cache: 'no-cache'
    });
    if (response.status === 401) {
      clearAppSession();
      financeAuthChecked = true;
      if (studentModal.open) studentModal.close();
      render();
      throw new Error('Sesi berakhir. Silakan masuk kembali.');
    }
    if (!response.ok) throw new Error(`Server wilayah menjawab HTTP ${response.status}.`);
    const payload = await response.json();
    const normalized = normalizeAddressPayload(payload);
    const entry = { ...normalized, fetchedAt: Date.now() };
    addressCache[key] = entry;
    const cacheSaved = saveAddressCache();
    return { ...entry, source: 'network', stale: false, cacheSaved };
  } catch (error) {
    if (cacheIsValid) {
      console.warn(`Gagal memperbarui daftar ${level}; memakai cache lokal.`, error);
      return { ...cached, source: 'cache', stale: true, fetchError: error.message };
    }
    throw new Error(`Daftar ${ADDRESS_FIELDS[level].label} gagal dimuat dari wilayah.id. Periksa koneksi lalu coba lagi. ${error.message}`);
  }
}

function formatAddressUpdateDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'tanggal pembaruan tidak dicantumkan';
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

function setAddressMessage(message, type = 'success') {
  const status = document.getElementById('address-status');
  status.textContent = message;
  status.className = `field-note full-width address-${type}`;
}

function showAddressSource(result) {
  const updateDate = formatAddressUpdateDate(result.updatedAt);
  if (result.stale) {
    setAddressMessage(`Koneksi ke wilayah.id gagal. Memakai daftar tersimpan; pembaruan sumber ${updateDate}. Daftar ini mungkin belum terbaru.`, 'warning');
  } else if (result.source === 'cache') {
    setAddressMessage(`Memakai daftar wilayah tersimpan dari wilayah.id; pembaruan sumber ${updateDate}.`, 'success');
  } else if (result.cacheSaved === false) {
    setAddressMessage(`Daftar wilayah dari wilayah.id dimuat (pembaruan sumber ${updateDate}), tetapi tidak bisa disimpan untuk penggunaan offline.`, 'warning');
  } else {
    setAddressMessage(`Daftar dimuat dari wilayah.id; data sumber diperbarui ${updateDate}.`, 'success');
  }
}

function resetAddressSelect(level) {
  const select = document.getElementById(ADDRESS_FIELDS[level].selectId);
  addressRequestTokens[level] += 1;
  addressOptions[level] = [];
  select.replaceChildren(new Option(ADDRESS_PLACEHOLDERS[level], ''));
  select.value = '';
  select.disabled = true;
}

function resetAddressChildren(level) {
  const children = {
    province: ['regency', 'district', 'village'],
    regency: ['district', 'village'],
    district: ['village'],
    village: []
  };
  for (const child of children[level]) resetAddressSelect(child);
}

function matchAddressItem(items, code, name) {
  if (code) {
    const byCode = items.find(item => item.code === code);
    if (byCode) return byCode;
  }
  if (name) {
    const normalizedName = name.trim().toLocaleLowerCase('id');
    return items.find(item => item.name.trim().toLocaleLowerCase('id') === normalizedName) || null;
  }
  return null;
}

async function loadAddressOptions(level, parentCode, selection = {}) {
  const config = ADDRESS_FIELDS[level];
  const select = document.getElementById(config.selectId);
  const requestToken = ++addressRequestTokens[level];
  select.disabled = true;
  select.replaceChildren(new Option(`Memuat ${config.label}...`, ''));
  setAddressMessage(`Memuat daftar ${config.label} dari wilayah.id...`, 'warning');

  try {
    const result = await getAddressList(level, parentCode);
    if (requestToken !== addressRequestTokens[level]) return null;
    addressOptions[level] = result.items;
    const options = result.items.map(item => new Option(item.name, item.code));
    select.replaceChildren(new Option(ADDRESS_PLACEHOLDERS[level], ''), ...options);
    select.disabled = false;
    const selected = matchAddressItem(result.items, selection.code, selection.name);
    if (selected) select.value = selected.code;
    showAddressSource(result);
    return selected;
  } catch (error) {
    if (requestToken === addressRequestTokens[level]) {
      addressOptions[level] = [];
      select.replaceChildren(new Option(`Gagal memuat ${config.label}`, ''));
      select.disabled = true;
      setAddressMessage(error.message, 'error');
    }
    console.error(`Gagal memuat pilihan ${config.label}.`, error);
    return null;
  }
}

async function populateAddressForm(student) {
  resetAddressSelect('province');
  resetAddressChildren('province');
  const province = await loadAddressOptions('province', null, {
    code: student?.provinceCode,
    name: student?.province
  });
  if (!province) return;
  const regency = await loadAddressOptions('regency', province.code, {
    code: student?.regencyCode,
    name: student?.regency
  });
  if (!regency) return;
  const district = await loadAddressOptions('district', regency.code, {
    code: student?.districtCode,
    name: student?.district
  });
  if (!district) return;
  await loadAddressOptions('village', district.code, {
    code: student?.villageCode,
    name: student?.village
  });
}

function selectedAddress(level) {
  const select = document.getElementById(ADDRESS_FIELDS[level].selectId);
  return addressOptions[level].find(item => item.code === select.value) || null;
}

function createHijriFormatter() {
  try {
    return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      timeZone: 'UTC'
    });
  } catch (error) {
    console.error('Kalender Hijriah browser tidak tersedia.', error);
    return null;
  }
}

function parseDisplayDate(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value || '');
  if (!match) return '';
  const [, dayText, monthText, yearText] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  const year = Number(yearText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
  return `${yearText}-${monthText}-${dayText}`;
}

function parseHijriDisplayDate(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value || '');
  if (!match) return '';
  const [, dayText, monthText, yearText] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  if (month < 1 || month > 12 || day < 1 || day > 30) return '';
  return `${yearText}-${monthText}-${dayText}`;
}

function formatDisplayDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

function datePickerControl({ id, name, value = '', required = false, clearable = false, disabled = false, label = 'tanggal' }) {
  const disabledAttribute = disabled ? 'disabled' : '';
  return `<div class="date-picker-control${clearable ? ' has-clear' : ''}">
    <input id="${escapeHtml(id)}" class="date-picker-display" name="${escapeHtml(name)}" type="text" inputmode="none" placeholder="DD/MM/YYYY" pattern="[0-3][0-9]/[0-1][0-9]/[0-9]{4}" value="${escapeHtml(value)}" data-date-display readonly ${required ? 'required' : ''} ${disabledAttribute}>
    <button class="date-picker-trigger" type="button" data-open-date-picker="${escapeHtml(id)}" aria-label="Pilih ${escapeHtml(label)}" title="Pilih tanggal" ${disabledAttribute}>▦</button>
    ${clearable ? `<button class="date-picker-clear" type="button" data-clear-date-picker="${escapeHtml(id)}" aria-label="Hapus ${escapeHtml(label)}" title="Hapus tanggal" ${disabledAttribute}>×</button>` : ''}
    <input id="${escapeHtml(id)}-picker" class="date-picker-native" type="date" data-native-date-picker="${escapeHtml(id)}" tabindex="-1" aria-hidden="true" ${disabledAttribute}>
  </div>`;
}

function openNativeDatePicker(displayId) {
  const display = document.getElementById(displayId);
  const picker = document.getElementById(`${displayId}-picker`);
  if (!display || !picker || display.disabled) return;
  picker.value = parseDisplayDate(display.value);
  if (typeof picker.showPicker === 'function') picker.showPicker();
  else picker.click();
}

function bindDatePickerActions(root) {
  root.querySelectorAll('[data-open-date-picker]').forEach(button => button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    openNativeDatePicker(button.dataset.openDatePicker);
  }));
  root.querySelectorAll('[data-date-display]').forEach(input => input.addEventListener('click', () => {
    openNativeDatePicker(input.id);
  }));
  root.querySelectorAll('[data-native-date-picker]').forEach(picker => picker.addEventListener('change', () => {
    const display = document.getElementById(picker.dataset.nativeDatePicker);
    if (!display || !picker.value) return;
    const formattedDate = formatDisplayDate(picker.value);
    if (!formattedDate) {
      window.alert('Tanggal tidak dapat dikonversi. Periksa kalender yang digunakan.');
      return;
    }
    display.value = formattedDate;
    display.dispatchEvent(new Event('change', { bubbles: true }));
  }));
  root.querySelectorAll('[data-clear-date-picker]').forEach(button => button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    const displayId = button.dataset.clearDatePicker;
    const display = document.getElementById(displayId);
    const picker = document.getElementById(`${displayId}-picker`);
    if (!display || !picker) return;
    display.value = '';
    picker.value = '';
    display.dispatchEvent(new Event('change', { bubbles: true }));
  }));
}

function todayIsoDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function hijriDateParts(date) {
  if (!hijriFormatter || !(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const parts = hijriFormatter.formatToParts(date);
  const value = {};
  for (const part of parts) {
    if (part.type === 'year' || part.type === 'month' || part.type === 'day') value[part.type] = Number(part.value);
  }
  if (!value.year || !value.month || !value.day) return null;
  return value;
}

function gregorianToHijri(isoDate) {
  if (!isoDate || !hijriFormatter) return '';
  const date = new Date(`${isoDate}T00:00:00Z`);
  const parts = hijriDateParts(date);
  return parts ? `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}` : '';
}

function hijriToGregorian(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match || !hijriFormatter) return '';
  const [, yearText, monthText, dayText] = match;
  const target = { year: Number(yearText), month: Number(monthText), day: Number(dayText) };
  if (target.month < 1 || target.month > 12 || target.day < 1 || target.day > 30) return '';

  const approximateGregorianYear = Math.floor((target.year - 1) * 354.367 / 365.2425 + 622);
  const start = Date.UTC(approximateGregorianYear - 1, 0, 1);
  const end = Date.UTC(approximateGregorianYear + 2, 0, 1);
  const oneDay = 24 * 60 * 60 * 1000;

  for (let timestamp = start; timestamp < end; timestamp += oneDay) {
    const parts = hijriDateParts(new Date(timestamp));
    if (parts && parts.year === target.year && parts.month === target.month && parts.day === target.day) {
      return new Date(timestamp).toISOString().slice(0, 10);
    }
  }
  return '';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function studentClass(student) {
  if (!student.classLevel) return '—';
  return student.classSection ? `${student.classLevel} - ${student.classSection}` : student.classLevel;
}

function studentCanEdit(student) {
  if (activeRole === 'superadmin' || activeRole === 'secretary') return true;
  return activeRole === 'alumni' && student.status === 'alumni';
}

function canAddStudent() {
  return activeRole === 'superadmin' || activeRole === 'secretary';
}

function canWriteComment() {
  return activeRole === 'superadmin' || activeRole === 'education';
}

function countByStatus(status) {
  return students.filter(student => student.status === status).length;
}

async function loadDashboardStats(force = false) {
  if (!financeUser || !['superadmin', 'secretary', 'education', 'finance', 'alumni'].includes(financeUser.role) || (dashboardStatsLoading && !force)) return;
  const requestId = ++dashboardStatsRequestId;
  dashboardStatsLoading = true;
  dashboardStatsError = '';
  try {
    const result = await financeApi(`/dashboard/stats?status=${encodeURIComponent(dashboardRegionStatus)}&level=regency`);
    if (requestId !== dashboardStatsRequestId) return;
    const summary = Object.fromEntries(result.summary.map(row => [`${row.gender}:${row.status}`, Number(row.count)]));
    const classes = { male: [], female: [] };
    result.classes.forEach(row => classes[row.gender]?.push({ name: row.class_level, count: Number(row.count) }));
    const rooms = { male: [], female: [] };
    result.rooms.forEach(row => rooms[row.gender]?.push({ name: row.room, count: Number(row.count) }));
    dashboardStats = {
      summary,
      classes,
      rooms,
      geography: {
        male: { regions: result.regions.filter(row => row.gender === 'male'), total: Number(result.totalByGender?.male || 0) },
        female: { regions: result.regions.filter(row => row.gender === 'female'), total: Number(result.totalByGender?.female || 0) }
      }
    };
  } catch (error) {
    if (requestId === dashboardStatsRequestId) dashboardStatsError = error.message;
  } finally {
    if (requestId === dashboardStatsRequestId) {
      dashboardStatsLoading = false;
      if (activePage === 'dashboard') render();
    }
  }
}

async function loadDashboardGeography(gender, level, regency = '', district = '') {
  const requestId = ++dashboardRegionRequestId[gender];
  dashboardRegionLoading[gender] = true;
  render();
  try {
    const query = new URLSearchParams({ status: dashboardRegionStatus, level, gender, regency, district });
    const result = await financeApi(`/dashboard/stats?${query}`);
    if (requestId !== dashboardRegionRequestId[gender]) return;
    dashboardStats = dashboardStats || { summary: {}, classes: { male: [], female: [] }, geography: {} };
    dashboardStats.geography[gender] = { regions: result.regions, total: Number(result.total) };
  } catch (error) {
    dashboardStatsError = error.message;
  } finally {
    if (requestId === dashboardRegionRequestId[gender]) {
      dashboardRegionLoading[gender] = false;
      if (activePage === 'dashboard') render();
    }
  }
}

function setDashboardRegionStatus(status) {
  dashboardRegionStatus = status;
  dashboardRegionPaths = { male: { regency: '', district: '' }, female: { regency: '', district: '' } };
  dashboardRegionRequestId = { male: dashboardRegionRequestId.male + 1, female: dashboardRegionRequestId.female + 1 };
  dashboardRegionLoading = { male: false, female: false };
  dashboardStats = null;
  loadDashboardStats(true);
}

async function openDashboardRegion(gender, name, level) {
  const path = dashboardRegionPaths[gender];
  if (level === 'regency') {
    path.regency = name;
    path.district = '';
    await loadDashboardGeography(gender, 'district', name);
  } else if (level === 'district') {
    path.district = name;
    await loadDashboardGeography(gender, 'village', path.regency, name);
  }
}

async function backDashboardRegion(gender, level) {
  const path = dashboardRegionPaths[gender];
  if (level === 'regency') {
    path.regency = '';
    path.district = '';
    await loadDashboardGeography(gender, 'regency');
  } else {
    path.district = '';
    await loadDashboardGeography(gender, 'district', path.regency);
  }
}

function pageHeading(eyebrow, title, subtitle, action = '') {
  return `
    <div class="page-heading">
      <div>
        <p class="eyebrow">${eyebrow}</p>
        <h1>${title}</h1>
        <p class="page-subtitle">${subtitle}</p>
      </div>
      ${action}
    </div>`;
}

const indonesianTitleConjunctions = new Set([
  'agar', 'akan', 'antar', 'antara', 'atau', 'atas', 'bagi', 'bahwa', 'bawah',
  'bila', 'dalam', 'dan', 'dari', 'dengan', 'di', 'hingga', 'jika', 'karena',
  'ke', 'kepada', 'maka', 'meski', 'meskipun', 'oleh', 'pada', 'per', 'sampai',
  'sebagai', 'sebelum', 'sejak', 'selama', 'setelah', 'sehingga', 'seperti',
  'serta', 'tanpa', 'tentang', 'terhadap', 'tetapi', 'untuk', 'yang'
]);

function capitalizeIndonesianHeadings(root = document) {
  const selectors = [
    'h1, h2, h3, h4, th',
    '.nav-item > span:not(.nav-icon)',
    '.mobile-nav-item',
    '.field > span',
    '.sort-control > span',
    '.filter-tab, .education-tab',
    '.form-section-title'
  ].join(', ');
  root.querySelectorAll(selectors).forEach(element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    let firstWord = true;
    textNodes.forEach(node => {
      node.textContent = node.textContent.split(/(\s+)/u).map(word => {
        if (!word.trim()) return word;
        if (!/[\p{L}\p{N}]/u.test(word)) return word;
        const isAcronym = /^[A-Z0-9]{2,}$/.test(word);
        const normalized = word.toLocaleLowerCase('id-ID');
        if (isAcronym) { firstWord = false; return word; }
        if (indonesianTitleConjunctions.has(normalized)) {
          const capitalize = firstWord;
          firstWord = false;
          return capitalize ? normalized.replace(/^\p{L}/u, letter => letter.toLocaleUpperCase('id-ID')) : normalized;
        }
        firstWord = false;
        return normalized.replace(/(^|[-–])([\p{L}\p{N}])/gu, (_match, separator, letter) => `${separator}${letter.toLocaleUpperCase('id-ID')}`);
      }).join('');
    });
  });
}

function render() {
  updateSessionChrome();
  if (!financeAuthChecked || financeAuthLoading) {
    pageContent.innerHTML = `${pageHeading('MASUK', 'Memeriksa sesi', 'Menghubungkan ke server pondok...')}<div class="role-note">Memeriksa sesi admin yang aman.</div>`;
    capitalizeIndonesianHeadings();
    return;
  }
  if (!financeUser) {
    pageContent.innerHTML = renderLoginPage();
    capitalizeIndonesianHeadings();
    bindPageActions();
    return;
  }
  if (appDataLoading) {
    pageContent.innerHTML = `${pageHeading('DATA TERPUSAT', 'Memuat data', 'Mengambil data yang diizinkan untuk akun Anda.')}<div class="role-note">Memuat data dari server pondok...</div>`;
    capitalizeIndonesianHeadings();
    return;
  }
  if (!ALLOWED_PAGES[activeRole]?.includes(activePage)) activePage = roleHomePage(activeRole);
  document.querySelectorAll('.nav-item').forEach(button => {
    button.classList.toggle('active', button.dataset.page === activePage);
  });
  document.querySelectorAll('.mobile-nav-item').forEach(button => {
    button.classList.toggle('active', button.dataset.page === activePage);
  });

  const renderers = {
    dashboard: renderDashboard,
    students: renderStudents,
    education: renderEducation,
    finance: renderFinance,
    alumni: renderAlumni,
    admin: renderAdmin
  };
  pageContent.innerHTML = (renderers[activePage] || renderDashboard)();
  capitalizeIndonesianHeadings();
  if (appDataError) {
    pageContent.insertAdjacentHTML('afterbegin', `<div class="role-note address-warning" role="alert">${escapeHtml(appDataError)} <button class="table-action" type="button" data-app-data-retry>Coba muat ulang</button></div>`);
  }
  bindPageActions();
}

function renderLoginPage() {
  return `
    ${pageHeading('PONDOK PESANTREN AL-IBROHIMIY', 'Masuk ke sistem', 'Gunakan akun admin yang dibuat oleh super admin.') }
    ${authNotice ? `<div class="role-note auth-notice" role="status">${escapeHtml(authNotice)}</div>` : ''}
    <section class="panel auth-login-panel">
      <form id="auth-login-form" class="panel-body form-grid">
        <label class="field full-width"><span>Email admin <b>*</b></span><input name="email" type="email" required autocomplete="username"></label>
        <label class="field full-width"><span>Kata sandi <b>*</b></span><input name="password" type="password" required autocomplete="current-password"></label>
        <p id="auth-login-error" class="form-error full-width" role="alert" hidden></p>
        <div class="form-actions full-width"><button class="button button-primary" type="submit">Masuk</button></div>
      </form>
    </section>
    ${financeError ? `<p class="role-note address-warning" role="alert">${escapeHtml(financeError)}</p>` : ''}
    ${renderStudentPinSetupForm()}`;
}

function renderDashboard() {
  const recent = [...students].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  const summary = dashboardStats?.summary || {};
  const statCards = [
    ['Santri putra', summary['male:santri'] || 0, 'Santri aktif putra', '♂'],
    ['Alumni putra', summary['male:alumni'] || 0, 'Alumni putra', '♂'],
    ['Santri putri', summary['female:santri'] || 0, 'Santri aktif putri', '♀'],
    ['Alumni putri', summary['female:alumni'] || 0, 'Alumni putri', '♀']
  ].map(([label, value, hint, icon]) => statCard(label, dashboardStatsLoading && !dashboardStats ? '…' : value, hint, icon)).join('');
  const classes = ['male', 'female'].map(gender => {
    const label = gender === 'male' ? 'Putra' : 'Putri';
    const rows = (dashboardStats?.classes?.[gender] || []).map(row => `<tr><td>${escapeHtml(row.name)}</td><td class="dashboard-count-cell">${row.count}</td></tr>`).join('');
    return `<section class="panel dashboard-class-panel"><div class="panel-header"><div><h2>Santri ${label} per kelas</h2><p>Jumlah santri aktif pada setiap kelas.</p></div></div>${rows ? `<div class="table-wrap"><table class="dashboard-stat-table"><tbody>${rows}</tbody></table></div>` : `<div class="panel-body secondary-text">Belum ada data kelas.</div>`}</section>`;
  }).join('');
  const rooms = ['male', 'female'].map(gender => {
    const label = gender === 'male' ? 'putra' : 'putri';
    const rows = (dashboardStats?.rooms?.[gender] || []).map(row => `<tr><td>${escapeHtml(row.name)}</td><td class="dashboard-count-cell">${row.count}</td></tr>`).join('');
    return `<section class="panel dashboard-class-panel"><div class="panel-header"><div><h2>Santri ${label} per kamar</h2><p>Jumlah santri aktif pada setiap kamar.</p></div></div>${rows ? `<div class="table-wrap"><table class="dashboard-stat-table"><tbody>${rows}</tbody></table></div>` : `<div class="panel-body secondary-text">Belum ada data kamar.</div>`}</section>`;
  }).join('');
  return `
    ${pageHeading('PONDOK PESANTREN AL-IBROHIMIY', 'Ringkasan', 'Gambaran data santri dari database pusat.')}
    ${dashboardStatsError ? `<div class="role-note address-warning">${escapeHtml(dashboardStatsError)} <button class="table-action" type="button" data-dashboard-retry>Coba lagi</button></div>` : ''}
    <div class="stat-grid dashboard-gender-stats">${statCards}</div>
    <div class="dashboard-class-grid">${classes}</div>
    <div class="dashboard-class-grid">${rooms}</div>
    <section class="dashboard-distribution-section">
      <div class="dashboard-distribution-heading"><div><h2>Statistik persebaran wilayah</h2><p>Klik nama kabupaten atau kecamatan untuk membuka rincian wilayah.</p></div>
        <label class="sort-control"><span>Status</span><select id="dashboard-region-status"><option value="alumni" ${dashboardRegionStatus === 'alumni' ? 'selected' : ''}>Alumni</option><option value="santri" ${dashboardRegionStatus === 'santri' ? 'selected' : ''}>Santri aktif</option></select></label>
      </div>
      <div class="dashboard-geo-grid">${renderDashboardGeoPanel('male', 'Putra')}${renderDashboardGeoPanel('female', 'Putri')}</div>
    </section>
    ${['superadmin', 'secretary'].includes(activeRole) ? renderPlacementCatalog() : ''}
    ${['education', 'finance'].includes(activeRole) ? '' : `<div class="dashboard-grid">
      <section class="panel">
        <div class="panel-header">
          <div><h2>Data terakhir diperbarui</h2><p>Profil santri terbaru dari database pusat.</p></div>
          <button class="table-action" type="button" data-go="students">Lihat semua →</button>
        </div>
        ${recent.length ? studentTable(recent, { compact: true }) : emptyState('Belum ada data santri', 'Tambahkan data contoh untuk mencoba alur sekretariat.', '▤')}
      </section>
    </div>`}
  `;
}

function renderDashboardGeoPanel(gender, label) {
  const path = dashboardRegionPaths[gender];
  const level = path.district ? 'village' : path.regency ? 'district' : 'regency';
  const geography = dashboardStats?.geography?.[gender];
  const regions = geography?.regions || [];
  const breadcrumb = [
    `<button type="button" data-region-back="${gender}:regency">Semua Kabupaten</button>`,
    ...(path.regency ? [`<button type="button" data-region-back="${gender}:${path.district ? 'district' : 'regency'}">− ${escapeHtml(formatIndonesianAddressName(path.regency))}</button>`] : []),
    ...(path.district ? [`<button type="button" data-region-back="${gender}:district">− ${escapeHtml(formatIndonesianAddressName(path.district))}</button>`] : [])
  ].join('<span class="dashboard-breadcrumb-separator">›</span>');
  const rows = regions.map(row => {
    const canDrill = level !== 'village';
    const name = canDrill
      ? `<button type="button" class="dashboard-region-link" data-region-open data-region-gender="${gender}" data-region-level="${level}" data-region-name="${escapeHtml(row.name)}"><span class="dashboard-region-expand">+</span>${escapeHtml(formatIndonesianAddressName(row.name))}</button>`
      : `<span class="dashboard-village-name">${escapeHtml(formatIndonesianAddressName(row.name))}</span>`;
    return `<tr class="dashboard-region-level-${level}"><td>${name}</td><td class="dashboard-count-cell">${Number(row.count).toLocaleString('id-ID')}</td></tr>`;
  }).join('');
  const heading = level === 'regency' ? 'Kabupaten' : level === 'district' ? 'Kecamatan' : 'Desa';
  const total = geography ? geography.total : 0;
  const statusLabel = dashboardRegionStatus === 'alumni' ? 'Alumni' : 'Santri aktif';
  return `<section class="panel dashboard-geo-panel"><div class="panel-header"><div><h2>${statusLabel} ${label} per alamat</h2><p>${heading}</p></div><strong class="dashboard-geo-total">Total ${Number(total).toLocaleString('id-ID')}</strong></div>
    <nav class="dashboard-breadcrumb" aria-label="Navigasi wilayah">${breadcrumb}</nav>
    ${dashboardRegionLoading[gender] && !geography ? '<div class="panel-body secondary-text">Memuat wilayah…</div>' : rows ? `<div class="table-wrap"><table class="dashboard-stat-table"><tbody>${rows}</tbody></table></div>` : `<div class="panel-body secondary-text">Tidak ada data di wilayah ini.</div>`}</section>`;
}

function renderPlacementCatalog() {
  if (!['superadmin', 'secretary'].includes(activeRole)) return '';
  const canEditCatalog = ['superadmin', 'secretary'].includes(activeRole);
  const genderTables = ['male', 'female'].map(gender => {
    const classRows = knownClassLevels.filter(item => item.gender === gender && item.is_active !== false)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'id'))
      .map(item => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.sort_order)}</td>${canEditCatalog ? `<td><button class="table-action" type="button" data-edit-class-level="${escapeHtml(item.id)}">Ubah</button><button class="table-action" type="button" data-remove-class-level="${escapeHtml(item.id)}">Hapus</button></td>` : ''}</tr>`).join('');
    const roomRows = knownRooms.filter(item => item.gender === gender)
      .sort((a, b) => a.name.localeCompare(b.name, 'id'))
      .map(item => `<tr><td>${escapeHtml(item.name)}</td>${canEditCatalog ? `<td><button class="table-action" type="button" data-edit-room="${escapeHtml(item.id)}">Ubah</button><button class="table-action" type="button" data-remove-room="${escapeHtml(item.id)}">Hapus</button></td>` : ''}</tr>`).join('');
    const label = gender === 'male' ? 'Putra' : 'Putri';
    return `<section class="placement-catalog-group"><h3>Daftar kamar dan kelas ${label.toLowerCase()}</h3><h4>Kelas</h4>
      ${classRows ? `<div class="table-wrap"><table class="placement-catalog-table"><thead><tr><th>Nama kelas</th><th>Urutan</th>${canEditCatalog ? '<th>Aksi</th>' : ''}</tr></thead><tbody>${classRows}</tbody></table></div>` : '<p class="secondary-text">Belum ada kelas.</p>'}
      <h4>Kamar</h4>${roomRows ? `<div class="table-wrap"><table class="placement-catalog-table"><thead><tr><th>Nama kamar</th>${canEditCatalog ? '<th>Aksi</th>' : ''}</tr></thead><tbody>${roomRows}</tbody></table></div>` : '<p class="secondary-text">Belum ada kamar.</p>'}
    </section>`;
  }).join('');
  const editForm = canEditCatalog ? `<form id="placement-catalog-form" class="panel-body placement-catalog-form" autocomplete="off">
      <label class="field placement-gender-field"><span>Jenis kelamin</span><select name="gender"><option value="male" ${placementGender === 'male' ? 'selected' : ''}>Putra</option><option value="female" ${placementGender === 'female' ? 'selected' : ''}>Putri</option></select></label>
      <div class="placement-catalog-entry-row"><label class="field"><span>Nama kelas/tingkatan baru</span><input name="className" maxlength="80" placeholder="Contoh: Isti'dad"></label><label class="field placement-order-field"><span>Urutan</span><input name="sortOrder" type="number" value="${knownClassLevels.length + 1}" min="0"></label><button class="button button-primary button-small" type="submit">Tambah kelas</button></div>
      <div class="placement-catalog-entry-row"><label class="field"><span>Nama kamar baru</span><input name="roomName" maxlength="120" placeholder="Contoh: A1"></label><button class="button button-secondary button-small" type="button" data-add-room>Tambah kamar</button></div>
    </form>` : '';
  return `<section class="panel placement-catalog-panel"><div class="panel-header"><div><h2>Daftar kamar dan kelas pondok</h2><p>${canEditCatalog ? 'Pengaturan tetap untuk semua tahun ajaran. Perubahan berlaku setelah disimpan dan digunakan saat mengisi data santri.' : 'Ringkasan daftar kelas dan kamar (hanya dapat dilihat, tidak dapat diubah).'} </p></div></div>
    ${editForm}
    <div class="panel-body placement-catalog-tables">${genderTables}</div>
  </section>`;
}

function statCard(label, value, hint, icon) {
  return `<div class="stat-card"><div class="stat-head"><span>${label}</span><span class="stat-icon">${icon}</span></div><strong class="stat-value">${value}</strong><span class="stat-hint">${hint}</span></div>`;
}

function renderStudents() {
  const canImportExport = ['superadmin', 'secretary'].includes(activeRole);
  const canAdd = canAddStudent();
  const addButton = canAdd ? '<button class="button button-primary" type="button" data-add-student>＋ Tambah santri</button>' : '';
  const importTemplateButtons = canImportExport
    ? '<div class="table-actions-right"><label class="button button-quiet button-small" style="cursor:pointer">⬆ Import Excel<input type="file" accept=".xlsx,.xls" data-import-students style="display:none"></label><button class="button button-quiet button-small" type="button" data-download-template>⬇ Template</button></div>'
    : '';
  const exportButton = canImportExport ? '<button class="button button-quiet button-small table-export-btn" type="button" data-export-students>⬇ Export Excel</button>' : '';
  const visible = visibleStudents(studentSearchQuery);
  const totalByStudentStatus = studentFilter === 'all'
    ? students.length
    : students.filter(student => student.status === studentFilter).length;
  const studentCountLabel = studentFilter === 'alumni' ? 'alumni' : studentFilter === 'all' ? 'data' : 'santri';
  const regencies = [...new Set(students.map(student => student.regency).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
  const districts = studentFilterRegency
    ? [...new Set(students.filter(student => student.regency === studentFilterRegency).map(student => student.district).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'))
    : [];
  const villages = studentFilterDistrict
    ? [...new Set(students.filter(student => student.regency === studentFilterRegency && student.district === studentFilterDistrict).map(student => student.village).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'))
    : [];
  const regencyOptions = `<option value="">Semua kabupaten</option>${regencies.map(name => `<option value="${escapeHtml(name)}" ${studentFilterRegency === name ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}`;
  const districtOptions = `<option value="">Semua kecamatan</option>${districts.map(name => `<option value="${escapeHtml(name)}" ${studentFilterDistrict === name ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}`;
  const villageOptions = `<option value="">Semua desa</option>${villages.map(name => `<option value="${escapeHtml(name)}" ${studentFilterVillage === name ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}`;
  return `
    <div class="page-heading">
      <div>
        <p class="eyebrow">SEKRETARIAT</p>
        <h1>Data santri</h1>
        <p class="page-subtitle">Pencarian, pendaftaran, dan penempatan santri.</p>
      </div>
      <div class="page-actions-right">${addButton}</div>
    </div>
    <section class="panel">
      <div class="table-tools student-table-tools">
        <label class="search-box">
          <span class="search-icon">⌕</span>
          <input id="student-search" type="search" value="${escapeHtml(studentSearchQuery)}" placeholder="Cari nama, nomor induk, kelas, atau kamar..." aria-label="Cari data santri">
        </label>
        <span class="secondary-text student-count" data-student-count>${visible.length} dari ${totalByStudentStatus} ${studentCountLabel}</span>
        ${importTemplateButtons}
      </div>
      <div class="alumni-filter-bar">
          <label class="sort-control"><span>Status</span><select id="student-status-filter" aria-label="Filter status santri">
            <option value="santri" ${studentFilter === 'santri' ? 'selected' : ''}>Santri</option>
            <option value="alumni" ${studentFilter === 'alumni' ? 'selected' : ''}>Alumni</option>
            <option value="all" ${studentFilter === 'all' ? 'selected' : ''}>Semua</option>
          </select></label>
          <label class="sort-control"><span>Kelamin</span><select id="student-gender-filter" aria-label="Filter jenis kelamin">
            <option value="all" ${studentGenderFilter === 'all' ? 'selected' : ''}>Semua</option>
            <option value="male" ${studentGenderFilter === 'male' ? 'selected' : ''}>Putra</option>
            <option value="female" ${studentGenderFilter === 'female' ? 'selected' : ''}>Putri</option>
          </select></label>
          <label class="sort-control"><span>Urutkan</span><div class="sort-control-row"><select id="student-sort" aria-label="Pilih kolom untuk mengurutkan daftar santri">
            <option value="name" ${studentSort === 'name' ? 'selected' : ''}>Nama</option>
            <option value="nis" ${studentSort === 'nis' ? 'selected' : ''}>NIS / nomor induk</option>
            <option value="room" ${studentSort === 'room' ? 'selected' : ''}>Kamar</option>
            <option value="class" ${studentSort === 'class' ? 'selected' : ''}>Kelas</option>
          </select><button class="sort-direction-toggle" type="button" data-student-sort-direction aria-label="${studentSortDirection === 'desc' ? 'Urutan menurun; ubah ke menaik' : 'Urutan menaik; ubah ke menurun'}" title="Ubah arah urutan">${studentSortDirection === 'desc' ? '↑' : '↓'}</button></div></label>
      </div>
      <div class="alumni-filter-bar alumni-filter-bar-location">
        <label class="sort-control"><span>Kabupaten</span><select id="student-filter-regency">${regencyOptions}</select></label>
        <label class="sort-control" ${!studentFilterRegency ? 'hidden' : ''}><span>Kecamatan</span><select id="student-filter-district">${districtOptions}</select></label>
        <label class="sort-control" ${!studentFilterDistrict ? 'hidden' : ''}><span>Desa</span><select id="student-filter-village">${villageOptions}</select></label>
      </div>
      <div id="student-table-region">${visible.length ? studentTable(visible, { allowDelete: true }) : emptyState('Data belum tersedia', canAdd ? 'Gunakan tombol “Tambah santri” untuk mendaftarkan data ke server.' : 'Belum ada data yang dapat ditampilkan.', '▤')}</div>
      ${exportButton ? `<div class="table-footer-actions">${exportButton}</div>` : ''}
    </section>
    <p class="secondary-text page-footnote">Data santri pada halaman ini dimuat dan disimpan melalui database pusat.</p>`;
}

function compareStudentText(left, right) {
  const leftText = String(left || '').trim();
  const rightText = String(right || '').trim();
  if (!leftText && rightText) return 1;
  if (leftText && !rightText) return -1;
  return leftText.localeCompare(rightText, 'id', { numeric: true, sensitivity: 'base' });
}

function classLevelOrder(gender, name) {
  const level = knownClassLevels.find(item => item.gender === gender && item.name === name);
  return level ? level.sort_order : 9999;
}

function sortStudents(list) {
  const direction = studentSortDirection === 'desc' ? -1 : 1;
  return [...list].sort((a, b) => {
    let comparison = 0;
    if (studentSort === 'nis') {
      comparison = (a.nis || '').localeCompare(b.nis || '', 'id', { numeric: true });
    } else if (studentSort === 'room') {
      comparison = compareStudentText(a.room, b.room) ||
        (classLevelOrder(a.gender, a.classLevel) - classLevelOrder(b.gender, b.classLevel)) ||
        compareStudentText(a.classSection, b.classSection) ||
        compareStudentText(a.name, b.name);
    } else if (studentSort === 'class') {
      comparison = (classLevelOrder(a.gender, a.classLevel) - classLevelOrder(b.gender, b.classLevel)) ||
        compareStudentText(a.classSection, b.classSection) ||
        compareStudentText(a.room, b.room) ||
        compareStudentText(a.name, b.name);
    } else {
      comparison = compareStudentText(a.name, b.name);
    }
    return direction * comparison;
  });
}

function visibleStudents(query = '') {
  const normalizedQuery = query.trim().toLocaleLowerCase('id');
  return sortStudents(students.filter(student => {
    if (studentFilter !== 'all' && student.status !== studentFilter) return false;
    if (studentGenderFilter !== 'all' && student.gender !== studentGenderFilter) return false;
    if (studentFilterRegency && student.regency !== studentFilterRegency) return false;
    if (studentFilterDistrict && student.district !== studentFilterDistrict) return false;
    if (studentFilterVillage && student.village !== studentFilterVillage) return false;
    if (!normalizedQuery) return true;
    return [student.name, student.nis, studentClass(student), student.room]
      .some(value => String(value || '').toLocaleLowerCase('id').includes(normalizedQuery));
  }));
}

// ─── Export / Import Excel ─────────────────────────────────────────────────

// Kolom Excel — harus sinkron dengan EXCEL_COLUMNS di server.js
const EXPORT_COLUMNS = [
  { key: 'nis',           header: 'No. Induk' },
  { key: 'nik',           header: 'NIK' },
  { key: 'name',          header: 'Nama *' },
  { key: 'gender',        header: 'Jenis Kelamin *' },
  { key: 'status',        header: 'Status *' },
  { key: 'entryGregorian',header: 'Tgl Masuk Masehi',  date: true },
  { key: 'entryHijri',    header: 'Tgl Masuk Hijriah', date: true },
  { key: 'birthPlace',    header: 'Tempat Lahir' },
  { key: 'birthDate',     header: 'Tgl Lahir',         date: true },
  { key: 'fatherName',    header: 'Nama Ayah' },
  { key: 'motherName',    header: 'Nama Ibu' },
  { key: 'parentContact', header: 'Kontak Ortu' },
  { key: 'hamlet',        header: 'Dusun' },
  { key: 'village',       header: 'Desa' },
  { key: 'district',      header: 'Kecamatan' },
  { key: 'regency',       header: 'Kabupaten' },
  { key: 'province',      header: 'Provinsi' },
  { key: 'classLevel',    header: 'Kelas' },
  { key: 'classSection',  header: 'Rombongan' },
  { key: 'room',          header: 'Kamar' },
  { key: 'departureDate', header: 'Tgl Boyong',        date: true },
  { key: 'alumniContact', header: 'Kontak Alumni' },
  { key: 'isDeceased',    header: 'Sudah Wafat' },
];

function buildExcelBlob(list) {
  const header = EXPORT_COLUMNS.map(c => c.header);
  const rows = list.map(s =>
    EXPORT_COLUMNS.map(c => {
      const val = s[c.key];
      if (c.date) return formatDisplayDate(String(val || ''));
      if (c.key === 'gender') return val === 'male' ? 'Putra' : val === 'female' ? 'Putri' : '';
      if (c.key === 'isDeceased') return val === true ? 'Wafat' : 'Belum';
      if (typeof val === 'boolean') return String(val);
      return val ?? '';
    })
  );
  if (typeof XLSX === 'undefined') {
    console.error('XLSX library not loaded. Check CSP and network.');
    throw new Error('Library SheetJS (XLSX) belum termuat. Buka DevTools (F12) → Console untuk detail error. Pastikan akses via http://localhost:3000 (bukan file://) dan backend sudah restart setelah update CSP.');
  }
  console.log('XLSX loaded, generating workbook...');
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, 'Data');
  const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function excelFilenamePart(value) {
  return String(value || '').trim().toLocaleLowerCase('id-ID')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

function exportStudentsExcel() {
  try {
    const list = visibleStudents(studentSearchQuery);
    if (!list.length) { window.alert('Tidak ada data yang sesuai filter untuk diekspor.'); return; }
    const today = new Date().toISOString().slice(0, 10);
    const parts = ['data-santri'];
    parts.push(studentFilter === 'all' ? 'semua-status' : excelFilenamePart(studentFilter));
    parts.push(({ all: 'semua-kelamin', male: 'putra', female: 'putri' })[studentGenderFilter] || excelFilenamePart(studentGenderFilter));
    if (studentFilterRegency) parts.push(excelFilenamePart(studentFilterRegency));
    if (studentFilterDistrict) parts.push(excelFilenamePart(studentFilterDistrict));
    if (studentFilterVillage) parts.push(excelFilenamePart(studentFilterVillage));
    if (studentSearchQuery.trim()) parts.push(`cari-${excelFilenamePart(studentSearchQuery)}`);
    parts.push(`urut-${excelFilenamePart({ name: 'nama', nis: 'nomor-induk', room: 'kamar', class: 'kelas' }[studentSort] || studentSort)}-${studentSortDirection === 'desc' ? 'atas-ke-bawah' : 'bawah-ke-atas'}`);
    parts.push(today);
    downloadBlob(buildExcelBlob(list), `${parts.join('-')}.xlsx`);
  } catch (err) {
    window.alert(err.message);
  }
}

function exportAlumniExcel() {
  try {
    const list = visibleAlumni(alumniSearchQuery);
    if (!list.length) { window.alert('Tidak ada data yang sesuai filter untuk diekspor.'); return; }
    const today = new Date().toISOString().slice(0, 10);
    const parts = ['data-alumni'];
    parts.push(({ alive: 'masih-hidup', deceased: 'sudah-wafat', all: 'semua-status' })[alumniFilterDeceased]);
    parts.push(({ all: 'semua-kelamin', male: 'putra', female: 'putri' })[alumniFilterGender] || excelFilenamePart(alumniFilterGender));
    if (alumniFilterRegency) parts.push(excelFilenamePart(alumniFilterRegency));
    if (alumniFilterDistrict) parts.push(excelFilenamePart(alumniFilterDistrict));
    if (alumniFilterVillage) parts.push(excelFilenamePart(alumniFilterVillage));
    if (alumniSearchQuery.trim()) parts.push(`cari-${excelFilenamePart(alumniSearchQuery)}`);
    parts.push(`urut-${excelFilenamePart(alumniSort === 'nis' ? 'nomor-induk' : alumniSort === 'name' ? 'nama' : alumniSort)}-${alumniSortDirection === 'desc' ? 'atas-ke-bawah' : 'bawah-ke-atas'}`);
    parts.push(today);
    downloadBlob(buildExcelBlob(list), `${parts.join('-')}.xlsx`);
  } catch (err) {
    window.alert(err.message);
  }
}

async function downloadImportTemplate() {
  try {
    if (typeof XLSX === 'undefined') {
      throw new Error('Library SheetJS (XLSX) belum termuat. Buka DevTools (F12) → Console untuk detail error.');
    }
    console.log('Fetching template...');
    const response = await fetch('/api/students/import/template', {
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': financeCsrfToken }
    });
    console.log('Template response status:', response.status);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Gagal mengunduh template (${response.status}): ${text || 'Unknown error'}`);
    }
    const blob = await response.blob();
    console.log('Template blob size:', blob.size);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template-import-santri.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error('downloadImportTemplate error:', err);
    window.alert(err.message);
  }
}

async function importStudentsExcel(file) {
  if (!file) return;
  const modal = document.getElementById('import-result-modal');
  const body = document.getElementById('import-result-body');
  if (!modal || !body) return;
  body.innerHTML = '<p class="secondary-text">Sedang memproses file...</p>';
  modal.showModal();
  try {
    const formData = new FormData();
    formData.append('file', file);
    const response = await fetch('/api/students/import', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': financeCsrfToken },
      body: formData
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Gagal import (${response.status}).`);
    const { successCount, errorCount, results } = payload;
    if (!Array.isArray(results)) {
      throw new Error(payload.error || payload.message || 'Respons server tidak berisi daftar hasil impor. Periksa apakah backend PHP yang terbaru sudah berjalan, lalu coba lagi.');
    }
    const rows = results.map(r => {
      if (r.status === 'ok') {
        return `<tr><td>${r.row}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.nis)}</td><td><span class="status-pill status-active">Berhasil</span></td><td>—</td></tr>`;
      }
      return `<tr><td>${r.row}</td><td>${escapeHtml(r.name)}</td><td>—</td><td><span class="status-pill status-inactive">Gagal</span></td><td>${escapeHtml(r.message)}</td></tr>`;
    }).join('');
    body.innerHTML = `
      <p><strong>${successCount}</strong> data berhasil ditambahkan, <strong>${errorCount}</strong> baris gagal.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Baris</th><th>Nama</th><th>No. Induk</th><th>Status</th><th>Keterangan</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
    if (successCount > 0) await loadAppData();
  } catch (err) {
    body.innerHTML = `<p class="address-warning">${escapeHtml(err.message)}</p>`;
  }
}

// ─── Alumni Import/Export ────────────────────────────────────────────────────

async function downloadAlumniImportTemplate() {
  try {
    if (typeof XLSX === 'undefined') {
      throw new Error('Library SheetJS (XLSX) belum termuat. Buka DevTools (F12) → Console untuk detail error.');
    }
    console.log('Fetching alumni template...');
    const response = await fetch('/api/students/import/template', {
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': financeCsrfToken }
    });
    console.log('Alumni template response status:', response.status);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Gagal mengunduh template (${response.status}): ${text || 'Unknown error'}`);
    }
    const blob = await response.blob();
    console.log('Alumni template blob size:', blob.size);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template-import-alumni.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error('downloadAlumniImportTemplate error:', err);
    window.alert(err.message);
  }
}

async function importAlumniExcel(file) {
  if (!file) return;
  const modal = document.getElementById('import-result-modal');
  const body = document.getElementById('import-result-body');
  if (!modal || !body) return;
  body.innerHTML = '<p class="secondary-text">Sedang memproses file...</p>';
  modal.showModal();
  try {
    const formData = new FormData();
    formData.append('file', file);
    const response = await fetch('/api/students/import', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': financeCsrfToken },
      body: formData
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Gagal import (${response.status}).`);
    const { successCount, errorCount, results } = payload;
    if (!Array.isArray(results)) {
      throw new Error(payload.error || payload.message || 'Respons server tidak berisi daftar hasil impor. Periksa apakah backend PHP yang terbaru sudah berjalan, lalu coba lagi.');
    }
    const rows = results.map(r => {
      if (r.status === 'ok') {
        return `<tr><td>${r.row}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.nis)}</td><td><span class="status-pill status-active">Berhasil</span></td><td>—</td></tr>`;
      }
      return `<tr><td>${r.row}</td><td>${escapeHtml(r.name)}</td><td>—</td><td><span class="status-pill status-inactive">Gagal</span></td><td>${escapeHtml(r.message)}</td></tr>`;
    }).join('');
    body.innerHTML = `
      <p><strong>${successCount}</strong> data berhasil ditambahkan, <strong>${errorCount}</strong> baris gagal.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Baris</th><th>Nama</th><th>No. Induk</th><th>Status</th><th>Keterangan</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
    if (successCount > 0) await loadAppData();
  } catch (err) {
    body.innerHTML = `<p class="address-warning">${escapeHtml(err.message)}</p>`;
  }
}

// ───────────────────────────────────────────────────────────────────────────

function studentTable(list, options = {}) {
  const rows = list.map(student => {
    const editable = studentCanEdit(student);
    const canDelete = options.allowDelete === true && ['superadmin', 'secretary'].includes(activeRole);
    const action = editable
      ? `<button class="table-action" type="button" data-edit-student="${escapeHtml(student.id)}">Buka</button>${canDelete ? ` <button class="table-action table-action-danger" type="button" data-delete-student="${escapeHtml(student.id)}">Hapus</button>` : ''}`
      : '<span class="secondary-text">Lihat saja</span>';
    const statusLabel = student.status === 'alumni'
      ? (student.isDeceased ? 'Alumni (Wafat)' : 'Alumni')
      : 'Santri';
    const address = [student.village, student.district, student.regency].filter(Boolean).join(', ');
    const subInfo = [
      address || 'Alamat belum diisi',
      student.status === 'alumni' && student.departureDate ? `Boyong ${formatDisplayDate(student.departureDate)}` : ''
    ].filter(Boolean).join(' · ');
    return `<tr>
      <td><span class="student-name">${escapeHtml(student.name)}</span><span class="secondary-text">${escapeHtml(subInfo)}</span></td>
      <td class="nis-cell">${escapeHtml(student.nis || '—')}</td>
      <td>${escapeHtml(studentClass(student))}</td>
      <td>${escapeHtml(student.room || '—')}</td>
      <td><span class="status-pill ${student.status === 'alumni' ? 'status-alumni' : 'status-active'}">${statusLabel}</span></td>
      <td>${action}</td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>Nama santri</th><th>Nomor induk</th><th>Kelas</th><th>Kamar</th><th>Status</th><th></th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function emptyState(title, message, icon) {
  return `<div class="empty-state"><span class="empty-icon">${icon}</span><strong>${title}</strong><p>${message}</p></div>`;
}

function renderComments() {
  const classGroups = commentClassGroups();
  if (!classGroups.some(group => group.key === commentClassFilter)) commentClassFilter = '';
  const studentsForSelect = commentClassFilter
    ? students.filter(student => student.status === 'santri' && studentClassGroupKey(student) === commentClassFilter)
    : [];
  const studentOptions = studentsForSelect.map(student => `<option value="${escapeHtml(student.id)}">${escapeHtml(student.name)} · ${escapeHtml(student.nis)}</option>`).join('');
  const classOptions = classGroups.map(group =>
    `<option value="${escapeHtml(group.key)}" ${group.key === commentClassFilter ? 'selected' : ''}>${escapeHtml(group.label)}</option>`
  ).join('');
  const visibleComments = commentClassFilter
    ? comments.filter(comment => students.some(student =>
      student.id === comment.studentId && studentClassGroupKey(student) === commentClassFilter
    ))
    : comments;
  const recentComments = [...visibleComments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const writerEnabled = canWriteComment() && studentsForSelect.length > 0;
  return `
    <div class="comment-layout">
      <section class="panel panel-body comment-form">
        <h2>Tulis komentar</h2>
        <p>Nama penulis dicatat otomatis dari akun admin yang sedang masuk.</p>
        ${!canWriteComment() ? '<div class="role-note">Hanya super admin atau admin pendidikan yang dapat menambahkan komentar.</div>' : ''}
        ${classGroups.length === 0 ? '<div class="role-note">Tambahkan santri aktif dan tempatkan ke kelas terlebih dahulu.</div>' : ''}
        <label class="field"><span>Tingkatan dan rombongan kelas <b>*</b></span><select id="comment-class" class="comment-student-select" ${canWriteComment() && classGroups.length ? '' : 'disabled'}><option value="">Pilih kelas terlebih dahulu</option>${classOptions}</select></label>
        <label class="field"><span>Nama santri <b>*</b></span><select id="comment-student" class="comment-student-select" ${writerEnabled ? '' : 'disabled'}><option value="">${commentClassFilter ? 'Pilih santri' : 'Pilih kelas terlebih dahulu'}</option>${studentOptions}</select></label>
        <p class="field-note">Penulis: <strong>${escapeHtml(financeUser?.displayName || '')}</strong></p>
        <label class="field"><span>Tanggal catatan <b>*</b></span>${datePickerControl({ id: 'comment-date', name: 'commentDate', value: formatDisplayDate(todayIsoDate()), required: true, disabled: !writerEnabled, label: 'tanggal catatan' })}</label>
        <label class="field"><span>Komentar <b>*</b></span><textarea id="comment-body" maxlength="2000" placeholder="Tulis catatan keseharian atau perkembangan santri..." ${writerEnabled ? '' : 'disabled'}></textarea></label>
        <button class="button button-primary" type="button" data-save-comment ${writerEnabled ? '' : 'disabled'}>Simpan komentar</button>
      </section>
      <section class="panel">
        <div class="panel-header"><div><h2>${commentClassFilter ? `Riwayat komentar · ${escapeHtml(classGroups.find(group => group.key === commentClassFilter).label)}` : 'Riwayat komentar'}</h2><p>${recentComments.length} catatan tersimpan di database.</p></div></div>
        <div class="panel-body">
          ${!commentClassFilter ? emptyState('Pilih kelas terlebih dahulu', 'Pilih tingkatan dan rombongan kelas untuk melihat daftar santri dan komentar mereka.', '✎') : recentComments.length ? recentComments.map(renderCommentCard).join('') : emptyState('Belum ada komentar', 'Belum ada komentar untuk santri di kelas ini.', '✎')}
        </div>
      </section>
    </div>`;
}

function studentClassGroupKey(student) {
  return JSON.stringify([student.classLevel || '', student.classSection || '']);
}

function commentClassGroups() {
  const groups = new Map();
  students.filter(student => student.status === 'santri').forEach(student => {
    const key = studentClassGroupKey(student);
    const label = student.classLevel
      ? `${student.classLevel}${student.classSection ? ` - ${student.classSection}` : ''}`
      : 'Belum ditempatkan';
    groups.set(key, { key, label });
  });
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'id'));
}

function renderCommentCard(comment) {
  const student = students.find(item => item.id === comment.studentId);
  return `<article class="comment-card">
    <div class="comment-meta"><span><strong>${escapeHtml(student ? student.name : 'Santri tidak ditemukan')}</strong> · ${escapeHtml(comment.author)}</span><time>${escapeHtml(formatDisplayDate(comment.date) || comment.date)}</time></div>
    <p class="comment-text">${escapeHtml(comment.body)}</p>
  </article>`;
}

function canManageEducation() {
  return activeRole === 'superadmin' || activeRole === 'education';
}

function canManageFinance() {
  return Boolean(financeUser && ['superadmin', 'finance'].includes(financeUser.role));
}

function classLevelOptions(includeAll = false, selectedValue = '') {
  const allOption = includeAll ? '<option value="">Semua kelas</option>' : '<option value="">Pilih tingkatan</option>';
  const configured = [...new Set(knownClassLevels.filter(item => item.is_active !== false).sort((a,b)=>a.gender.localeCompare(b.gender) || a.sort_order-b.sort_order).map(item => item.name))];
  const levels = configured.length ? configured : CLASS_LEVELS;
  const options = levels.map(level => `<option value="${escapeHtml(level)}" ${level === selectedValue ? 'selected' : ''}>${escapeHtml(level)}</option>`).join('');
  return includeAll && !selectedValue ? allOption.replace('<option value="">', '<option value="" selected>') + options : allOption + options;
}

function educationTabs() {
  const tabs = [
    ['exams', 'Jenis ujian & jadwal'],
    ['gradebook', 'Nilai per kelas'],
    ['comments', 'Komentar wali kelas']
  ];
  return `<div class="education-tabs" role="tablist" aria-label="Menu pendidikan">${tabs.map(([key, label]) =>
    `<button class="education-tab ${educationTab === key ? 'active' : ''}" type="button" role="tab" aria-selected="${educationTab === key}" data-education-tab="${key}">${label}</button>`
  ).join('')}</div>`;
}

function renderEducation() {
  if (!canManageEducation()) {
    return `
      ${pageHeading('PENDIDIKAN', 'Pendidikan', 'Akses modul pendidikan dibatasi sesuai peran.')}
      <div class="role-note">Hanya admin pendidikan dan super admin yang dapat membuka data pendidikan dan komentar wali kelas.</div>`;
  }
  const panel = {
    gradebook: renderGradesPanel,
    exams: renderExamsPanel,
    comments: renderComments
  }[educationTab]();
  return `
    ${pageHeading('PENDIDIKAN', 'Pendidikan', 'Kelola nilai per kelas, jadwal ujian, bobot fan, dan komentar wali kelas.')}
    ${educationTabs()}
    ${panel}`;
}

function sectionsForClass(classLevel) {
  return [...new Set(students
    .filter(student => student.status === 'santri' && student.classLevel === classLevel && student.classSection)
    .map(student => student.classSection))]
    .sort((a, b) => a.localeCompare(b, 'id'));
}

function gradebookSectionOptions(classLevel, selected, sections = sectionsForClass(classLevel)) {
  if (sections.length > 1) {
    return `<option value="">Pilih rombongan</option>${sections.map(section =>
      `<option value="${escapeHtml(section)}" ${section === selected ? 'selected' : ''}>${escapeHtml(section)}</option>`
    ).join('')}`;
  }
  if (sections.length === 1) {
    return sections.map(section =>
      `<option value="${escapeHtml(section)}" selected>${escapeHtml(section)}</option>`
    ).join('');
  }
  return '<option value="" selected>Tanpa rombongan khusus</option>';
}

function gradebookSectionsForPeriod(classLevel, academicYear, semester) {
  return [...new Set([
    ...sectionsForClass(classLevel),
    ...exams.filter(exam => exam.classLevel === classLevel && exam.academicYear === academicYear &&
      String(exam.semester) === String(semester)).map(exam => exam.classSection).filter(Boolean)
  ])].sort((a, b) => a.localeCompare(b, 'id'));
}

function examSectionOptions(classLevel) {
  const sections = sectionsForClass(classLevel);
  if (!classLevel) return '<option value="">Pilih tingkatan kelas terlebih dahulu</option>';
  if (sections.length > 1) {
    return `<option value="">Pilih rombongan kelas</option>${sections.map(section =>
      `<option value="${escapeHtml(section)}">${escapeHtml(section)}</option>`
    ).join('')}`;
  }
  if (sections.length === 1) {
    return `<option value="${escapeHtml(sections[0])}" selected>${escapeHtml(sections[0])}</option>`;
  }
  return '<option value="">Tanpa rombongan khusus</option>';
}

function availableAcademicPeriods() {
  const periods = new Map();
  exams.forEach(exam => {
    const key = `${exam.academicYear}|${exam.semester}`;
    periods.set(key, { academicYear: exam.academicYear, semester: String(exam.semester) });
  });
  return [...periods.values()].sort((a, b) =>
    b.academicYear.localeCompare(a.academicYear) || Number(b.semester) - Number(a.semester)
  );
}

async function applyGradebookFilter(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  const [academicYear, semester] = String(data.period || '').split('|');
  if (!availableAcademicPeriods().some(period =>
    period.academicYear === academicYear && period.semester === semester
  )) {
    window.alert('Pilih tahun ajaran dan semester dari periode yang tersedia.');
    return;
  }
  if (!data.classLevel) {
    window.alert('Pilih tingkatan kelas.');
    return;
  }
  const sections = gradebookSectionsForPeriod(data.classLevel, academicYear, semester);
  if (sections.length > 1 && !data.classSection) {
    window.alert('Pilih satu rombongan kelas agar nilai dan peringkat tidak tercampur.');
    return;
  }
  const nextFilter = {
    academicYear,
    semester,
    classLevel: data.classLevel,
    classSection: data.classSection || sections[0] || ''
  };
  try {
    selectedPromotionStudentIds = new Set();
    await loadGradebookData(nextFilter);
    gradebookFilter = nextFilter;
    render();
  } catch (error) {
    window.alert(error.message);
  }
}

async function loadGradebookData(filter) {
  const query = new URLSearchParams({
    academicYear: filter.academicYear,
    semester: filter.semester,
    classLevel: filter.classLevel,
    classSection: filter.classSection || ''
  });
  const result = await financeApi(`/education/gradebook?${query}`);
  gradebookRoster = result.results.map(row => {
    const existing = students.find(student => student.id === row.student.id);
    return existing ? { ...existing, ...row.student } : {
      ...row.student,
      status: 'alumni',
      classLevel: filter.classLevel,
      classSection: filter.classSection
    };
  });
  const examRows = result.exams.map(mapApiExam);
  const examIds = new Set(examRows.map(exam => exam.id));
  exams = [
    ...examRows,
    ...exams.filter(exam => !examIds.has(exam.id) &&
      !(exam.academicYear === filter.academicYear &&
        exam.semester === filter.semester &&
        exam.classLevel === filter.classLevel &&
        (!exam.classSection || exam.classSection === filter.classSection))
    )
  ];
  scores = scores.filter(score => !examIds.has(score.examId));
  for (const row of result.results) {
    for (const item of row.scores) {
      if (item.score !== null) {
        scores.push({
          id: `${row.student.id}:${item.examId}`,
          studentId: row.student.id,
          examId: item.examId,
          value: Number(item.score)
        });
      }
    }
  }
  if (result.weights && result.weights.academic_year) {
    const weight = mapApiWeight(result.weights);
    educationWeights = educationWeights.filter(item =>
      item.academicYear !== weight.academicYear ||
      (item.classLevel || '') !== (weight.classLevel || '')
    );
    educationWeights.push(weight);
  }
  return result;
}

function gradebookExams() {
  const filter = gradebookFilter;
  if (!filter.academicYear || !filter.classLevel) return [];
  return exams.filter(exam =>
    exam.academicYear === filter.academicYear &&
    String(exam.semester) === String(filter.semester) &&
    exam.classLevel === filter.classLevel &&
    (exam.classSection === filter.classSection || !exam.classSection)
  ).sort((a, b) =>
    a.date.localeCompare(b.date) ||
    a.examType.localeCompare(b.examType, 'id') ||
    (a.subjectName || '').localeCompare(b.subjectName || '', 'id')
  );
}

function gradebookStudents() {
  return [...gradebookRoster].sort((a, b) => a.name.localeCompare(b.name, 'id'));
}

function examFanCategory(exam) {
  if (exam.category === 'pokok' || exam.category === 'non-pokok') return exam.category;
  return '';
}

function gradeForStudentAndExam(studentId, examId) {
  return scores.find(score => score.studentId === studentId && score.examId === examId);
}

function gradebookWeight() {
  return educationWeights.find(weight =>
    weight.academicYear === gradebookFilter.academicYear &&
    weight.classLevel === gradebookFilter.classLevel
  ) || educationWeights.find(weight =>
    weight.academicYear === gradebookFilter.academicYear &&
    !weight.classLevel
  );
}

function weightedGradeResult(student, classExams, weight) {
  if (!classExams.length) return { value: null, reason: 'Belum ada ujian' };
  const entries = classExams.map(exam => ({
    exam,
    score: gradeForStudentAndExam(student.id, exam.id),
    category: examFanCategory(exam)
  }));
  if (entries.some(entry => !entry.score)) return { value: null, reason: 'Belum lengkap' };
  if (entries.some(entry => !entry.category)) return { value: null, reason: 'Fan belum dipilih' };
  if (!weight) return { value: null, reason: 'Bobot belum diatur' };

  const coreScores = entries.filter(entry => entry.category === 'pokok').map(entry => Number(entry.score.value));
  const nonCoreScores = entries.filter(entry => entry.category === 'non-pokok').map(entry => Number(entry.score.value));
  if ((weight.core > 0 && !coreScores.length) || (weight.nonCore > 0 && !nonCoreScores.length)) {
    return { value: null, reason: 'Ujian fan belum lengkap' };
  }
  const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const coreAverage = coreScores.length ? average(coreScores) : 0;
  const nonCoreAverage = nonCoreScores.length ? average(nonCoreScores) : 0;
  const value = Math.round((coreAverage * weight.core / 100 + nonCoreAverage * weight.nonCore / 100) * 100) / 100;
  return { value, reason: '' };
}

function renderGradebookTable(classStudents, classExams, weight) {
  const rows = classStudents.map(student => ({
    student,
    result: weightedGradeResult(student, classExams, weight)
  }));
  const rankedRows = rows.filter(row => row.result.value !== null).sort((a, b) => b.result.value - a.result.value);
  let previousScore = null;
  let previousRank = 0;
  rankedRows.forEach((row, index) => {
    const rank = row.result.value === previousScore ? previousRank : index + 1;
    row.rank = rank;
    previousScore = row.result.value;
    previousRank = rank;
  });

  const body = rows.map(row => {
    const activeParticipant = row.student.status === 'santri' &&
      row.student.classLevel === gradebookFilter.classLevel &&
      (row.student.classSection || '') === (gradebookFilter.classSection || '');
    const cells = classExams.map(exam => {
      const score = gradeForStudentAndExam(row.student.id, exam.id);
      return `<td><input class="score-input" type="number" min="0" max="100" step="0.01" value="${score ? escapeHtml(score.value) : ''}" aria-label="Nilai ${escapeHtml(row.student.name)} untuk ${escapeHtml(exam.examType)} ${escapeHtml(exam.subjectName || '')}" data-grade-student="${escapeHtml(row.student.id)}" data-grade-exam="${escapeHtml(exam.id)}"></td>`;
    }).join('');
    const finalValue = row.result.value === null
      ? `<span class="grade-incomplete">${escapeHtml(row.result.reason)}</span>`
      : `<strong class="grade-final">${row.result.value.toFixed(2)}</strong>`;
    const promoteCheckbox = canManageEducation() ? `<td class="promotion-select-cell">${activeParticipant ? `<input type="checkbox" data-promote-student="${escapeHtml(row.student.id)}" aria-label="Pilih ${escapeHtml(row.student.name)} untuk naik kelas" ${selectedPromotionStudentIds.has(row.student.id) ? 'checked' : ''}>` : '—'}</td>` : '';
    return `<tr><td><span class="student-name">${escapeHtml(row.student.name)}${activeParticipant ? '' : ' · Arsip'}</span><span class="secondary-text">${escapeHtml(row.student.nis)}</span></td>${cells}<td>${finalValue}</td><td class="rank-cell">${row.rank ? row.rank : String.fromCharCode(8212)}</td>${promoteCheckbox}</tr>`;
  }).join('');
  const examHeaders = classExams.map(exam =>
    `<th><span>${escapeHtml(exam.examType)}</span><span class="secondary-text">${escapeHtml(exam.subjectName || 'Materi')} · Fan ${escapeHtml(examFanCategory(exam) || 'belum diatur')}</span></th>`
  ).join('');
  return `
    <div class="gradebook-toolbar">
      <div><strong>${escapeHtml(gradebookFilter.classLevel)}${gradebookFilter.classSection ? ` - ${escapeHtml(gradebookFilter.classSection)}` : ''}</strong><span>${escapeHtml(gradebookFilter.academicYear)} · Semester ${escapeHtml(gradebookFilter.semester)} · ${classStudents.length} peserta arsip/aktif · ${classExams.length} materi ujian</span></div>
      <div><span class="grade-save-hint">${canManageEducation() ? 'Nilai tersimpan saat kolom ditinggalkan.' : 'Mode lihat saja.'}</span> <button class="button button-quiet button-small" type="button" data-export-gradebook>Export Excel</button></div>
    </div>
    <div class="table-wrap gradebook-wrap"><table class="gradebook-table">
      <thead><tr><th class="grade-student-column">Santri</th>${examHeaders}<th>Nilai akhir</th><th>Peringkat</th>${canManageEducation() ? `<th class="promotion-select-cell">Naik</th>` : ''}</tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    ${canManageEducation() ? `<div class="gradebook-promotion-actions"><label class="gradebook-select-all"><input type="checkbox" data-promote-select-all> Ceklis semua santri</label><button class="button button-primary button-small" type="button" data-promote-selected ${selectedPromotionStudentIds.size ? '' : 'disabled'}>Naikkan yang diceklis</button></div>` : ''}
    <p class="gradebook-note">Nilai akhir = rata-rata Fan Pokok × bobot Pokok + rata-rata Fan Non-Pokok × bobot Non-Pokok. Nilai yang belum lengkap tidak diberi peringkat. Nilai seri memakai peringkat kompetisi (1, 1, 3).</p>`;
}

function renderGradesPanel() {
  const periods = availableAcademicPeriods();
  const selectedPeriod = periods.find(period =>
    period.academicYear === gradebookFilter.academicYear && period.semester === gradebookFilter.semester
  ) || periods[0];
  if (selectedPeriod && (!gradebookFilter.academicYear ||
      !periods.some(period => period.academicYear === gradebookFilter.academicYear && period.semester === gradebookFilter.semester))) {
    gradebookFilter = { ...gradebookFilter, academicYear: selectedPeriod.academicYear, semester: selectedPeriod.semester };
  }
  const sections = gradebookSectionsForPeriod(gradebookFilter.classLevel, gradebookFilter.academicYear, gradebookFilter.semester);
  const filterReady = periods.some(period =>
    period.academicYear === gradebookFilter.academicYear && period.semester === gradebookFilter.semester
  ) && Boolean(gradebookFilter.classLevel);
  const periodOptions = periods.length
    ? periods.map(period => {
      const value = `${period.academicYear}|${period.semester}`;
      const selected = period.academicYear === gradebookFilter.academicYear &&
        period.semester === gradebookFilter.semester;
      return `<option value="${escapeHtml(value)}" ${selected ? 'selected' : ''}>${escapeHtml(period.academicYear)} · Semester ${escapeHtml(period.semester)}</option>`;
    }).join('')
    : '<option value="">Belum ada periode tersimpan</option>';
  const classExams = filterReady ? gradebookExams() : [];
  const classStudents = filterReady ? gradebookStudents() : [];
  const weight = filterReady ? gradebookWeight() : null;
  let tableContent = periods.length
    ? emptyState('Pilih kelas dan periode', 'Pilih periode yang sudah tersedia, lalu tentukan tingkatan dan rombongan kelas.', '▧')
    : emptyState('Belum ada periode ujian', 'Tambahkan jenis ujian dan jadwal pada tab “Jenis ujian & jadwal” terlebih dahulu.', '▧');

  if (filterReady && sections.length > 1 && !gradebookFilter.classSection) {
    tableContent = '<div class="role-note">Pilih rombongan kelas yang spesifik agar kolom ujian dan peringkat tidak mencampur beberapa kelas.</div>';
  } else if (filterReady && !classStudents.length) {
    tableContent = emptyState('Belum ada santri di kelas ini', 'Periksa penempatan kelas pada data sekretariat.', '▤');
  } else if (filterReady && !classExams.length) {
    tableContent = emptyState('Belum ada ujian untuk kelas ini', 'Tambahkan ujian dan jadwal pada tab “Jenis ujian & jadwal”.', '▧');
  } else if (filterReady) {
    tableContent = `${!weight ? '<div class="role-note">Bobot fan untuk tahun ajaran dan kelas ini belum diatur. Isi bobot di tab “Jenis ujian & jadwal” agar nilai akhir dan peringkat dapat dihitung.</div>' : ''}${renderGradebookTable(classStudents, classExams, weight)}`;
  }

  return `
    <section class="panel">
      <div class="panel-header"><div><h2>Buku nilai per kelas</h2><p>Masukkan nilai langsung pada kolom ujian. Rekap dan peringkat dihitung dari nilai yang lengkap.</p></div></div>
      <form id="gradebook-filter-form" class="panel-body gradebook-filters" autocomplete="off">
        <label class="field"><span>Tahun ajaran dan semester <b>*</b></span><select name="period" required ${periods.length ? '' : 'disabled'}><option value="">Pilih periode</option>${periodOptions}</select></label>
        <label class="field"><span>Tingkatan kelas <b>*</b></span><select id="gradebook-class" name="classLevel" required>${classLevelOptions(false, gradebookFilter.classLevel)}</select></label>
        <label class="field"><span>Rombongan kelas</span><select id="gradebook-section" name="classSection">${gradebookSectionOptions(gradebookFilter.classLevel, gradebookFilter.classSection, sections)}</select></label>
        <button class="button button-primary gradebook-filter-button" type="submit">Tampilkan tabel</button>
      </form>
      ${tableContent}
    </section>`;
}

function examEntryRowMarkup(id) {
  const dateId = `exam-date-${id}`;
  return `<div class="exam-entry-row" data-exam-entry>
    <label class="field"><span>Jenis ujian <b>*</b></span><input data-exam-type required maxlength="80" list="known-exam-types" placeholder="Contoh: Tulis, lisan, praktik"></label>
    <label class="field"><span>Nama materi/fan <b>*</b></span><input data-exam-subject required maxlength="120" placeholder="Contoh: Nahwu"></label>
    <label class="field"><span>Kelompok fan <b>*</b></span><select data-exam-category><option value="pokok">Fan pokok</option><option value="non-pokok">Fan non-pokok</option></select></label>
    <label class="field"><span>Tanggal ujian <b>*</b></span>${datePickerControl({ id: dateId, name: `date-${id}`, required: true, label: 'tanggal ujian' })}</label>
    <button class="button button-quiet exam-entry-remove" type="button" data-remove-exam-row aria-label="Hapus baris ujian">Hapus</button>
  </div>`;
}

function availableAcademicYears() {
  return [...new Set([
    ...exams.map(exam => exam.academicYear),
    ...educationWeights.map(weight => weight.academicYear)
  ])].filter(Boolean).sort((a, b) => b.localeCompare(a));
}

function renderExamsPanel() {
  const editable = canManageEducation();
  const scheduledExams = exams.filter(exam => exam.isScheduled !== false);
  const grouped = new Map();
  [...scheduledExams].sort((a, b) => a.date.localeCompare(b.date)).forEach(exam => {
    const key = [exam.academicYear, exam.semester, exam.date, exam.examType, exam.subjectName, exam.category].join('|');
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(exam);
  });
  const periods = [...new Set(scheduledExams.map(e => `${e.academicYear}|${e.semester}`))].sort((a, b) => b.localeCompare(a));
  const examRows = periods.map(period => {
    const [year, semester] = period.split('|');
    const rows = [...grouped.values()].filter(group => group[0].academicYear === year && String(group[0].semester) === semester)
      .sort((a, b) => a[0].date.localeCompare(b[0].date)).map(group => {
        const exam = group[0];
        const classes = group.map(item => {
          const label = `${item.classLevel}${item.classSection ? ` - ${item.classSection}` : ''}`;
          const remove = editable ? `<button class="exam-class-delete" type="button" data-delete-exam="${escapeHtml(item.id)}" aria-label="Hapus jadwal untuk kelas ${escapeHtml(label)}" title="Hapus jadwal kelas ini">×</button>` : '';
          return `<span class="exam-class-item">${escapeHtml(label)}${remove}</span>`;
        }).join('');
        return `<tr><td>${escapeHtml(formatDisplayDate(exam.date))}</td><td>${escapeHtml(exam.examType)}</td><td>${escapeHtml(exam.subjectName)}<span class="secondary-text">Fan ${escapeHtml(exam.category)}</span></td><td><div class="exam-class-list">${classes}</div></td></tr>`;
      }).join('');
    return `<details class="exam-period-archive" ${period === periods[0] ? 'open' : ''}><summary><strong>Tahun ajaran ${escapeHtml(year)} · Semester ${escapeHtml(semester)}</strong><button class="button button-quiet button-small" type="button" data-export-exams="${escapeHtml(period)}">Export Excel</button></summary><div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Jenis ujian</th><th>Materi/fan</th><th>Kelas</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
  }).join('');
  const knownTypes = [...new Set(exams.map(exam => exam.examType))].filter(Boolean);
  const firstExamEntry = examEntrySequence++;
  const examClassChoices = [...new Set([
    ...knownClassGroups.filter(group => group.is_active !== false && typeof group.class_level === 'string' && group.class_level.trim()).map(group => `${group.class_level.trim()}|${String(group.class_section || '').trim()}`),
    ...students.filter(student => student.status === 'santri' && typeof student.classLevel === 'string' && student.classLevel.trim()).map(student => `${student.classLevel.trim()}|${String(student.classSection || '').trim()}`)
  ])].filter(key => key.split('|')[0].trim() && key.split('|')[0] !== 'null' && key.split('|')[0] !== 'undefined').sort((a, b) => a.localeCompare(b, 'id'));
  const yearOptions = availableAcademicYears().map(year =>
    `<option value="${escapeHtml(year)}">${escapeHtml(year)}</option>`
  ).join('');
  return `
    <section class="panel">
      <div class="panel-header"><div><h2>Jenis ujian dan jadwal</h2><p>Tentukan periode dan kelas sekali, lalu tambahkan beberapa materi ujian dalam daftar.</p></div>
        ${editable ? `<button class="button button-primary button-small" type="button" data-toggle-exam-form>${examFormOpen ? 'Tutup formulir' : '＋ Tambah ujian'}</button>` : ''}
      </div>
      ${editable && examFormOpen ? `<form id="exam-form" class="panel-body" autocomplete="off">
        <div class="form-grid exam-form-settings">
          <label class="field"><span>Tahun ajaran Hijriah <b>*</b></span><input name="academicYear" required maxlength="9" pattern="[0-9]{4}-[0-9]{4}" placeholder="1448-1449"></label>
          <label class="field"><span>Semester <b>*</b></span><select name="semester" required><option value="1">Semester 1</option><option value="2">Semester 2</option></select></label>
          <fieldset class="field full-width exam-class-selection"><legend>Kelas yang mengikuti ujian <b>*</b></legend>
            <div class="exam-class-toolbar"><span>${examClassChoices.length} kelas tersedia</span><div><button type="button" data-exam-classes-select-all>Pilih semua</button><button type="button" data-exam-classes-clear>Hapus pilihan</button></div></div>
            <div class="exam-class-checklist">${examClassChoices.length ? examClassChoices.map(key => { const [level, section] = key.split('|'); return `<label><input type="checkbox" name="examClasses" value="${escapeHtml(key)}"><span>${escapeHtml(level)}${section ? ` <small>${escapeHtml(section)}</small>` : ''}</span></label>`; }).join('') : '<p class="exam-class-empty">Belum ada kelas terdaftar.</p>'}</div>
          </fieldset>
        </div>
        <div class="form-section-title section-spaced">Daftar jenis ujian dan materi</div>
        <datalist id="known-exam-types">${knownTypes.map(type => `<option value="${escapeHtml(type)}">`).join('')}</datalist>
        <div id="exam-entry-list" class="exam-entry-list">${examEntryRowMarkup(firstExamEntry)}</div>
        <div class="exam-list-actions">
          <button class="button button-quiet" type="button" data-add-exam-row>＋ Tambah baris</button>
          <div class="form-actions"><button class="button button-quiet" type="button" data-toggle-exam-form>Batal</button><button class="button button-primary" type="submit">Simpan semua ujian</button></div>
        </div>
      </form>` : ''}
      ${examRows || emptyState('Belum ada ujian', editable ? 'Tambahkan jenis ujian, materi/fan, kelas, dan jadwal.' : 'Belum ada data ujian untuk ditampilkan.', '-')}
    </section>
    ${renderWeightsPanel()}`;
}

function renderWeightsPanel() {
  const rows = [...educationWeights].sort((a, b) => b.academicYear.localeCompare(a.academicYear)).map(weight =>
    `<tr><td>${escapeHtml(weight.academicYear)}</td><td>${escapeHtml(weight.classLevel || 'Semua kelas')}</td><td>${escapeHtml(weight.core)}%</td><td>${escapeHtml(weight.nonCore)}%</td></tr>`
  ).join('');
  const years = availableAcademicYears();
  const yearOptions = years.map(year => `<option value="${escapeHtml(year)}">${escapeHtml(year)}</option>`).join('');
  return `
    <section class="panel weight-panel">
      <div class="panel-header"><div><h2>Bobot Fan Pokok dan Non-Pokok</h2><p>Pengaturan bobot berada bersama jadwal ujian dan berlaku per tahun ajaran/kelas.</p></div></div>
      <form id="weight-form" class="panel-body form-grid" autocomplete="off">
        <label class="field"><span>Tahun ajaran Hijriah <b>*</b></span><select name="academicYear" required ${years.length ? '' : 'disabled'}><option value="">${years.length ? 'Pilih tahun ajaran' : 'Tambahkan jadwal ujian dahulu'}</option>${yearOptions}</select></label>
        <label class="field"><span>Tingkatan kelas</span><select name="classLevel">${classLevelOptions(true)}</select></label>
        <label class="field"><span>Fan pokok (%) <b>*</b></span><input name="core" type="number" min="0" max="100" step="1" required></label>
        <label class="field"><span>Fan non-pokok (%) <b>*</b></span><input name="nonCore" type="number" min="0" max="100" step="1" required></label>
        <div class="form-actions full-width"><button class="button button-primary" type="submit">Simpan bobot</button></div>
      </form>
      ${rows ? `<div class="table-wrap"><table><thead><tr><th>Tahun ajaran</th><th>Kelas</th><th>Fan pokok</th><th>Fan non-pokok</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
    </section>`;
}

function formatCurrency(amount) {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(amount) || 0);
}

function renderFeesPanel() {
  const editable = canManageFinance();
  const editingFee = fees.find(fee => fee.id === editingFeeId);
  const years = [...new Set(fees.map(fee => fee.academicYear))].sort((a, b) => b.localeCompare(a));
  const yearGroups = years.map(year => {
    const rows = fees.filter(fee => fee.academicYear === year).sort((a, b) => a.name.localeCompare(b.name, 'id')).map(fee =>
      `<tr><td><span class="student-name">${escapeHtml(fee.name)}</span><span class="secondary-text">${escapeHtml(fee.note || '—')}</span></td><td>${escapeHtml(fee.classLevel || 'Semua kelas')}</td><td>${escapeHtml(formatCurrency(fee.amount))}</td><td>${escapeHtml(fee.dueDate ? formatDisplayDate(fee.dueDate) : 'Belum ditentukan')}</td><td>${fee.siblingDiscountPercent}%</td><td>${editable ? `<button class="table-action" type="button" data-edit-fee="${escapeHtml(fee.id)}">Ubah</button> ${fee.isActive ? `<button class="table-action" type="button" data-bulk-charge-fee="${escapeHtml(fee.id)}">Tagih semua</button>` : '<span class="secondary-text">Nonaktif</span>'}` : ''}</td></tr>`
    ).join('');
    return `<details class="exam-period-archive finance-fee-year" ${year === years[0] ? 'open' : ''}><summary><strong>Tahun ajaran ${escapeHtml(year)}</strong></summary><div class="table-wrap"><table><thead><tr><th>Jenis biaya</th><th>Kelas</th><th>Nominal dasar</th><th>Jatuh tempo</th><th>Diskon saudara kedua+</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
  }).join('');
  const newestFeeYear = years[0] || '';
  return `
    <section class="panel">
      <div class="panel-header"><div><h2>Biaya dan tagihan per tahun</h2><p>Tambahkan jenis biaya, nominal, cakupan kelas, dan tanggal jatuh tempo.</p></div>
        ${editable ? `<button class="button button-primary button-small" type="button" data-toggle-fee-form>${editingFee ? 'Batal mengubah' : '＋ Tambah biaya'}</button>` : ''}
      </div>
      ${editable && feeFormOpen ? `<form id="fee-form" class="panel-body form-grid" autocomplete="off">
        <label class="field"><span>Tahun ajaran Hijriah <b>*</b></span><input name="academicYear" required maxlength="9" pattern="[0-9]{4}-[0-9]{4}" placeholder="1448-1449" value="${escapeHtml(editingFee?.academicYear || newestFeeYear)}"></label>
        <label class="field"><span>Nama biaya <b>*</b></span><input name="name" required maxlength="120" placeholder="Contoh: Biaya tahunan" value="${escapeHtml(editingFee?.name || '')}"></label>
        <label class="field"><span>Cakupan tingkatan kelas</span><select name="classLevel">${classLevelOptions(true, editingFee?.classLevel || '')}</select></label>
        <label class="field"><span>Nominal dasar (rupiah) <b>*</b></span><input name="amount" type="number" min="0" step="1000" required placeholder="Contoh: 1500000" value="${editingFee ? escapeHtml(editingFee.amount) : ''}"></label>
        <label class="field"><span>Tanggal jatuh tempo</span>${datePickerControl({ id: 'fee-due-date', name: 'dueDate', value: editingFee?.dueDate ? formatDisplayDate(editingFee.dueDate) : '', clearable: true, label: 'tanggal jatuh tempo' })}</label>
        <label class="field"><span>Diskon saudara kedua dan seterusnya (%) <b>*</b></span><input name="siblingDiscountPercent" type="number" min="0" max="100" step="1" required value="${escapeHtml(editingFee ? editingFee.siblingDiscountPercent : 0)}"><small>Isi 0 jika biaya ini tidak mendapat diskon.</small></label>
        ${!editingFee ? '<label class="field"><span>Buat tagihan untuk santri aktif sekarang</span><select name="applyToCurrentStudents"><option value="true">Ya, buat tagihan</option><option value="false">Belum, hanya simpan tarif</option></select></label>' : ''}
        <label class="field full-width"><span>Keterangan</span><input name="note" maxlength="250" placeholder="Catatan kebijakan, keringanan, atau rincian" value="${escapeHtml(editingFee?.note || '')}"></label>
        <div class="form-actions full-width"><button class="button button-quiet" type="button" data-toggle-fee-form>Batal</button><button class="button button-primary" type="submit">${editingFee ? 'Simpan perubahan' : 'Simpan biaya'}</button></div>
      </form>` : ''}
      ${yearGroups || emptyState('Belum ada biaya', editable ? 'Tambahkan jenis biaya untuk mulai membuat tagihan.' : 'Belum ada konfigurasi biaya untuk ditampilkan.', '◈')}
    </section>
    <div class="role-note">Nominal dasar disalin ke tagihan saat tagihan dibuat. Tagihan khusus dapat disesuaikan per santri dengan alasan; perubahan kebijakan tidak mengubah tagihan lama.</div>
    ${!editable ? '<div class="role-note">Hanya admin keuangan dan super admin yang dapat mengubah konfigurasi biaya.</div>' : ''}`;
}

function financeStudentOptions(selectedId = selectedFinanceStudentId) {
  return `<option value="">Pilih santri</option>${financeStudents.map(student =>
    `<option value="${escapeHtml(student.id)}" ${student.id === selectedId ? 'selected' : ''}>${escapeHtml(student.nis)} · ${escapeHtml(student.name)}</option>`
  ).join('')}`;
}

function renderFinanceFamiliesCompact() {
  const families = financeFamilies.map(family => `
    <details class="family-card">
      <summary class="family-card-summary"><span>${escapeHtml(family.family_name)}</span><span class="family-card-chevron" aria-hidden="true">⌄</span></summary>
      <div class="family-card-content">
        <div class="family-card-header">
          <span class="secondary-text">${family.verified_at ? 'Terverifikasi' : 'Belum diverifikasi'} · ${family.members.length} anggota</span>
          <form class="family-rename-form" data-family-rename="${escapeHtml(family.id)}">
            <label class="field"><span>Ubah nama keluarga</span><input name="familyName" maxlength="120" required value="${escapeHtml(family.family_name)}"></label>
            <button class="button button-quiet button-small" type="submit">Simpan nama</button>
          </form>
        </div>
        <div class="family-member-list">${family.members.map(member => `
          <div class="family-member-row"><span><strong>${escapeHtml(member.name)}</strong><small>NIS ${escapeHtml(member.nis)}</small></span>
            <span class="family-member-actions"><button class="table-action" type="button" data-edit-family-member="${escapeHtml(family.id)}" data-student-id="${escapeHtml(member.studentId)}">Ubah</button>
            <button class="table-action" type="button" data-remove-family-member="${escapeHtml(family.id)}" data-student-id="${escapeHtml(member.studentId)}">Hapus</button></span>
            <div class="family-member-edit" data-member-edit-box="${escapeHtml(member.studentId)}" hidden>
              <label class="field"><span>Cari santri pengganti berdasarkan nama atau NIS</span><input type="search" autocomplete="off" placeholder="Ketik minimal 2 karakter…" data-member-replace-search="${escapeHtml(family.id)}:${escapeHtml(member.studentId)}"></label>
              <div class="family-search-results" data-member-replace-results="${escapeHtml(family.id)}:${escapeHtml(member.studentId)}" role="listbox"></div>
            </div>
          </div>`).join('')}</div>
        <label class="field family-member-search"><span>Cari santri untuk ditambahkan</span><input type="search" autocomplete="off" placeholder="Ketik nama atau NIS santri…" data-family-member-search="${escapeHtml(family.id)}"></label>
        <div class="family-search-results" data-family-search-results="${escapeHtml(family.id)}" role="listbox"></div>
      </div>
    </details>`).join('');
  return `<section class="finance-families-section">
    ${pageHeading('DATA KELUARGA', 'Keluarga santri', 'Bagian ini khusus untuk data keluarga. Klik nama keluarga untuk melihat atau mengubah anggotanya.')}
    <section class="panel family-directory-panel">
      ${families ? `<div class="family-list">${families}</div>` : emptyState('Belum ada keluarga', 'Buat keluarga baru untuk menghubungkan santri yang bersaudara.', '⌂')}
    </section>
    <details class="panel family-add-panel">
      <summary class="family-add-summary">Buat keluarga baru</summary>
      <form id="finance-family-form" class="panel-body form-grid" autocomplete="off">
        <label class="field full-width"><span>Nama/label keluarga <b>*</b></span><input name="familyName" maxlength="120" required placeholder="Contoh: Keluarga Ahmad"></label>
        <label class="field full-width"><span>Cari santri berdasarkan nama atau NIS <b>*</b></span><input type="search" autocomplete="off" placeholder="Ketik minimal 2 karakter…" data-new-family-search></label>
        <div class="family-search-results full-width" data-new-family-results role="listbox"><span class="field-note">Hasil pencarian akan muncul setelah Anda mengetik.</span></div>
        <div class="family-selected-members full-width" data-new-family-selected><span class="field-note">Pilih minimal dua santri yang bersaudara.</span></div>
        <div class="form-actions full-width"><button class="button button-primary" type="submit">Simpan keluarga</button></div>
      </form>
    </details>
  </section>`;
}

function renderFinanceFamilies() {
  const families = financeFamilies.map(family => `
    <article class="family-card">
      <div class="family-card-header">
        <div><h3>${escapeHtml(family.family_name)}</h3><span class="secondary-text">${family.verified_at ? 'Terverifikasi' : 'Belum diverifikasi'}</span></div>
        <form class="family-rename-form" data-family-rename="${escapeHtml(family.id)}">
          <label class="field"><span>Ubah nama keluarga</span><input name="familyName" maxlength="120" required value="${escapeHtml(family.family_name)}"></label>
          <button class="button button-quiet button-small" type="submit">Simpan nama</button>
        </form>
      </div>
      <div class="family-member-list">${family.members.map(member => `
        <div class="family-member-row"><span><strong>${escapeHtml(member.name)}</strong><small>NIS ${escapeHtml(member.nis)}</small></span>
          <span class="family-member-actions"><button class="table-action" type="button" data-edit-family-member="${escapeHtml(family.id)}" data-student-id="${escapeHtml(member.studentId)}">Ubah</button>
          <button class="table-action" type="button" data-remove-family-member="${escapeHtml(family.id)}" data-student-id="${escapeHtml(member.studentId)}">Hapus</button></span>
          <div class="family-member-edit" data-member-edit-box="${escapeHtml(member.studentId)}" hidden>
            <label class="field"><span>Cari santri pengganti berdasarkan nama atau NIS</span><input type="search" autocomplete="off" placeholder="Ketik minimal 2 karakter…" data-member-replace-search="${escapeHtml(family.id)}:${escapeHtml(member.studentId)}"></label>
            <div class="family-search-results" data-member-replace-results="${escapeHtml(family.id)}:${escapeHtml(member.studentId)}" role="listbox"></div>
          </div>
        </div>`).join('')}</div>
      <label class="field family-member-search"><span>Cari santri untuk ditambahkan</span><input type="search" autocomplete="off" placeholder="Ketik nama atau NIS santri…" data-family-member-search="${escapeHtml(family.id)}"></label>
      <div class="family-search-results" data-family-search-results="${escapeHtml(family.id)}" role="listbox"></div>
    </article>`).join('');
  return `<section class="panel">
    <div class="panel-header"><div><h2>Data keluarga dan saudara</h2><p>Anggota keluarga digunakan untuk menerapkan aturan diskon saudara saat tagihan baru dibuat. Gunakan pencarian agar mudah menemukan santri.</p></div></div>
    <form id="finance-family-form" class="panel-body form-grid" autocomplete="off">
      <div class="full-width"><div class="form-section-title">Buat keluarga baru</div></div>
      <label class="field full-width"><span>Nama/label keluarga <b>*</b></span><input name="familyName" maxlength="120" required placeholder="Contoh: Keluarga Ahmad"></label>
      <label class="field full-width"><span>Cari santri berdasarkan nama atau NIS <b>*</b></span><input type="search" autocomplete="off" placeholder="Ketik minimal 2 karakter…" data-new-family-search></label>
      <div class="family-search-results full-width" data-new-family-results role="listbox"><span class="field-note">Hasil pencarian akan muncul setelah Anda mengetik.</span></div>
      <div class="family-selected-members full-width" data-new-family-selected><span class="field-note">Pilih minimal dua santri yang bersaudara.</span></div>
      <div class="form-actions full-width"><button class="button button-primary" type="submit">Simpan keluarga</button></div>
    </form>
    ${families ? `<div class="family-list">${families}</div>` : emptyState('Belum ada keluarga terhubung', 'Tambahkan minimal dua santri yang memiliki orang tua sama.', '⌂')}
  </section>`;
}

function renderFinanceFamiliesLegacy() {
  const rows = financeFamilies.map(family =>
    `<tr><td>${escapeHtml(family.family_name)}</td><td>${family.members.map(member => `${escapeHtml(member.name)} (${escapeHtml(member.nis)})`).join('<br>')}</td><td>${family.verified_at ? 'Terverifikasi' : 'Belum diverifikasi'}</td></tr>`
  ).join('');
  return `<section class="panel">
    <div class="panel-header"><div><h2>Hubungkan saudara</h2><p>Anggota dalam satu keluarga akan memakai aturan diskon saudara saat tagihan baru dibuat.</p></div></div>
    <form id="finance-family-form" class="panel-body form-grid" autocomplete="off">
      <label class="field"><span>Keluarga yang sudah ada</span><select name="familyId"><option value="">Buat keluarga baru</option>${financeFamilies.map(family => `<option value="${escapeHtml(family.id)}">${escapeHtml(family.family_name)}</option>`).join('')}</select></label>
      <label class="field"><span>Nama/label keluarga jika membuat baru</span><input name="familyName" maxlength="120" placeholder="Contoh: Keluarga Ahmad"></label>
      <label class="field"><span>Pilih santri <b>*</b></span><select name="studentIds" multiple required size="5">${financeStudentOptions('')}</select></label>
      <div class="form-actions full-width"><button class="button button-primary" type="submit">Verifikasi dan simpan keluarga</button></div>
    </form>
    ${rows ? `<div class="table-wrap"><table><thead><tr><th>Keluarga</th><th>Santri</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('Belum ada keluarga terhubung', 'Pilih santri yang memiliki orang tua sama untuk menerapkan keringanan.', '⌂')}
  </section>`;
}

function renderFamilySearchResults(query, resultElement, excludedIds = []) {
  const normalized = query.trim().toLocaleLowerCase('id');
  if (normalized.length < 2) {
    resultElement.innerHTML = '<span class="field-note">Ketik minimal 2 karakter untuk mencari santri.</span>';
    return;
  }
  const excluded = new Set(excludedIds);
  const alreadyLinked = new Set(financeFamilies.flatMap(family => family.members.map(member => member.studentId)));
  const matches = financeStudents.filter(student => !excluded.has(student.id) && !alreadyLinked.has(student.id)
    && `${student.name} ${student.nis} ${student.classLevel || ''}`.toLocaleLowerCase('id').includes(normalized)).slice(0, 8);
  resultElement.innerHTML = matches.length
    ? matches.map(student => `<button class="family-search-result" type="button" role="option" data-select-family-student="${escapeHtml(student.id)}"><strong>${escapeHtml(student.name)}</strong><span>NIS ${escapeHtml(student.nis)}${student.classLevel ? ` · ${escapeHtml(student.classLevel)}` : ''}</span></button>`).join('')
    : '<span class="field-note">Santri tidak ditemukan atau sudah terhubung ke keluarga lain.</span>';
}

async function reloadFinanceFamilies() {
  const result = await financeApi('/finance/families');
  financeFamilies = result.families;
  financeError = '';
  render();
}

function bindFamilyActions() {
  const search = document.querySelector('[data-new-family-search]');
  const results = document.querySelector('[data-new-family-results]');
  const selected = document.querySelector('[data-new-family-selected]');
  if (search && results && selected) {
    const selectedIds = () => [...selected.querySelectorAll('[data-selected-student]')].map(item => item.dataset.selectedStudent);
    search.addEventListener('input', () => renderFamilySearchResults(search.value, results, selectedIds()));
    results.addEventListener('click', event => {
      const button = event.target.closest('[data-select-family-student]');
      if (!button) return;
      const student = financeStudents.find(item => item.id === button.dataset.selectFamilyStudent);
      if (!student) return;
      const chip = document.createElement('span');
      chip.className = 'family-selected-chip';
      chip.dataset.selectedStudent = student.id;
      chip.innerHTML = `<span>${escapeHtml(student.name)} · ${escapeHtml(student.nis)}</span><button type="button" aria-label="Hapus ${escapeHtml(student.name)} dari pilihan">×</button>`;
      selected.querySelector('.field-note')?.remove();
      selected.append(chip);
      renderFamilySearchResults(search.value, results, selectedIds());
    });
    selected.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      button.closest('[data-selected-student]')?.remove();
      if (!selected.querySelector('[data-selected-student]')) selected.innerHTML = '<span class="field-note">Pilih minimal dua santri yang bersaudara.</span>';
      renderFamilySearchResults(search.value, results, selectedIds());
    });
  }
  document.querySelectorAll('[data-family-member-search]').forEach(input => input.addEventListener('input', () => {
    const resultElement = document.querySelector(`[data-family-search-results="${CSS.escape(input.dataset.familyMemberSearch)}"]`);
    if (resultElement) renderFamilySearchResults(input.value, resultElement);
  }));
  document.querySelectorAll('[data-edit-family-member]').forEach(button => button.addEventListener('click', () => {
    const box = document.querySelector(`[data-member-edit-box="${CSS.escape(button.dataset.studentId)}"]`);
    if (box) box.hidden = !box.hidden;
  }));
  document.querySelectorAll('[data-member-replace-search]').forEach(input => input.addEventListener('input', () => {
    const resultElement = document.querySelector(`[data-member-replace-results="${CSS.escape(input.dataset.memberReplaceSearch)}"]`);
    if (resultElement) renderFamilySearchResults(input.value, resultElement);
  }));
  document.querySelectorAll('[data-member-replace-results]').forEach(resultElement => resultElement.addEventListener('click', async event => {
    const button = event.target.closest('[data-select-family-student]');
    if (!button) return;
    const [familyId, studentId] = resultElement.dataset.memberReplaceResults.split(':');
    try {
      await financeApi(`/finance/families/${encodeURIComponent(familyId)}/members/${encodeURIComponent(studentId)}`, { method: 'PATCH', body: { replacementStudentId: button.dataset.selectFamilyStudent } });
      await reloadFinanceFamilies();
    } catch (error) {
      financeError = error.message;
      render();
    }
  }));
  document.querySelectorAll('[data-family-search-results]').forEach(resultElement => resultElement.addEventListener('click', async event => {
    const button = event.target.closest('[data-select-family-student]');
    if (!button) return;
    try {
      await financeApi(`/finance/families/${encodeURIComponent(resultElement.dataset.familySearchResults)}/members`, { method: 'POST', body: { studentId: button.dataset.selectFamilyStudent } });
      await reloadFinanceFamilies();
    } catch (error) {
      financeError = error.message;
      render();
    }
  }));
  document.querySelectorAll('[data-family-rename]').forEach(form => form.addEventListener('submit', async event => {
    event.preventDefault();
    try {
      await financeApi(`/finance/families/${encodeURIComponent(form.dataset.familyRename)}`, { method: 'PATCH', body: { familyName: form.elements.familyName.value.trim() } });
      await reloadFinanceFamilies();
    } catch (error) {
      financeError = error.message;
      render();
    }
  }));
  document.querySelectorAll('[data-remove-family-member]').forEach(button => button.addEventListener('click', async () => {
    const member = financeStudents.find(item => item.id === button.dataset.studentId);
    if (!window.confirm(`Hapus ${member?.name || 'santri ini'} dari keluarga? Tagihan yang sudah dibuat tidak berubah.`)) return;
    try {
      await financeApi(`/finance/families/${encodeURIComponent(button.dataset.removeFamilyMember)}/members/${encodeURIComponent(button.dataset.studentId)}`, { method: 'DELETE' });
      await reloadFinanceFamilies();
    } catch (error) {
      financeError = error.message;
      render();
    }
  }));
}

function financeChargeStudentSearchResults(query) {
  const normalized = query.trim().toLocaleLowerCase('id');
  if (normalized.length < 2) return '<span class="field-note">Ketik minimal 2 karakter untuk mencari nama atau NIS.</span>';
  const matches = financeStudents.filter(student => `${student.name} ${student.nis}`.toLocaleLowerCase('id').includes(normalized)).slice(0, 8);
  return matches.length
    ? matches.map(student => `<button class="finance-student-search-result" type="button" data-select-finance-charge-student="${escapeHtml(student.id)}"><strong>${escapeHtml(student.name)}</strong><span>NIS ${escapeHtml(student.nis)}${student.classLevel ? ` · ${escapeHtml(student.classLevel)}` : ''}</span></button>`).join('')
    : '<span class="field-note">Santri tidak ditemukan.</span>';
}

function renderFinanceChargeReport() {
  const years = [...new Set(fees.map(fee => fee.academicYear))].sort((a, b) => b.localeCompare(a));
  const selectedYear = financeChargeReportFilters.academicYear;
  const reportFees = [...fees].filter(fee => !selectedYear || fee.academicYear === selectedYear)
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  const rooms = [...new Set(financeStudents.map(student => String(student.room || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
  const statusLabels = { paid: 'Lunas', unpaid: 'Belum bayar', partial: 'Sebagian', unbilled: 'Belum ditagih' };
  const rows = financeChargeReportRows.map(student => `<tr>
    <td class="nis-cell">${escapeHtml(student.nis)}</td>
    <td><button class="table-action" type="button" data-open-charge-ledger="${escapeHtml(student.id)}">${escapeHtml(student.name)}</button></td>
    <td>${escapeHtml(student.class_level || '—')}${student.class_section ? ` · ${escapeHtml(student.class_section)}` : ''}</td>
    <td>${escapeHtml(student.room || '—')}</td>
    <td>${escapeHtml(student.charge_count)}</td>
    <td>${escapeHtml(formatCurrency(student.amount_due))}</td>
    <td>${escapeHtml(formatCurrency(student.amount_waived))}</td>
    <td>${escapeHtml(formatCurrency(student.amount_paid))}</td>
    <td><strong>${escapeHtml(formatCurrency(student.amount_remaining))}</strong></td>
    <td><span class="payment-status payment-status-${escapeHtml(student.payment_status)}">${statusLabels[student.payment_status] || '—'}</span></td>
  </tr>`).join('');
  if (financeDataLoaded && !financeChargeReportLoaded && !financeChargeReportLoading) loadFinanceChargeReport(financeChargeReportFilters, 0);
  const currentPage = financeChargeReportTotal ? Math.floor(financeChargeReportOffset / 50) + 1 : 0;
  const pageCount = Math.ceil(financeChargeReportTotal / 50);
  return `<section class="panel finance-charge-report">
    <div class="panel-header"><div><h2>Rekap tagihan semua santri</h2><p>Ringkasan tagihan, potongan, pembayaran, dan sisa untuk seluruh santri aktif. Santri tanpa tagihan ditandai “Belum ditagih”.</p></div></div>
    <form id="finance-charge-report-filter" class="panel-body form-grid finance-report-filters" autocomplete="off">
      <label class="field"><span>Tahun ajaran tagihan</span><select name="academicYear"><option value="">Semua tahun ajaran</option>${years.map(year => `<option value="${escapeHtml(year)}" ${selectedYear === year ? 'selected' : ''}>${escapeHtml(year)}</option>`).join('')}</select></label>
      <label class="field"><span>Jenis tagihan</span><select name="feeTypeId"><option value="">Semua jenis tagihan</option>${reportFees.map(fee => `<option value="${escapeHtml(fee.id)}" ${financeChargeReportFilters.feeTypeId === fee.id ? 'selected' : ''}>${escapeHtml(fee.name)} · ${escapeHtml(fee.academicYear)}</option>`).join('')}</select></label>
      <label class="field"><span>Kelas</span><select name="classLevel">${classLevelOptions(true, financeChargeReportFilters.classLevel)}</select></label>
      <label class="field"><span>Kamar</span><select name="room"><option value="">Semua kamar</option>${rooms.map(room => `<option value="${escapeHtml(room)}" ${financeChargeReportFilters.room === room ? 'selected' : ''}>${escapeHtml(room)}</option>`).join('')}</select></label>
      <label class="field"><span>Status pembayaran</span><select name="status"><option value="">Semua status</option><option value="paid" ${financeChargeReportFilters.status === 'paid' ? 'selected' : ''}>Lunas</option><option value="unpaid" ${financeChargeReportFilters.status === 'unpaid' ? 'selected' : ''}>Belum bayar</option><option value="partial" ${financeChargeReportFilters.status === 'partial' ? 'selected' : ''}>Sebagian</option><option value="unbilled" ${financeChargeReportFilters.status === 'unbilled' ? 'selected' : ''}>Belum ditagih</option></select></label>
      <label class="field"><span>Cari nama atau NIS</span><input name="q" type="search" maxlength="100" placeholder="Nama atau NIS santri…" value="${escapeHtml(financeChargeReportFilters.q)}"></label>
      <div class="form-actions full-width"><button class="button button-primary" type="submit">Terapkan filter</button></div>
    </form>
    ${financeChargeReportError ? `<div class="role-note address-warning" role="alert">${escapeHtml(financeChargeReportError)} <button class="table-action" type="button" data-reload-charge-report>Muat ulang</button></div>` : ''}
    ${financeChargeReportLoading ? '<div class="role-note">Memuat rekap pembayaran…</div>' : ''}
    ${!financeChargeReportLoading && financeChargeReportLoaded ? (rows ? `<div class="table-wrap"><table class="finance-report-table"><thead><tr><th>NIS</th><th>Nama santri</th><th>Kelas</th><th>Kamar</th><th>Jml. tagihan</th><th>Total tagihan</th><th>Potongan</th><th>Dibayar</th><th>Sisa</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('Tidak ada data sesuai filter', 'Ubah atau hapus beberapa filter untuk melihat santri lain.', '⌕')) : ''}
    <div class="finance-report-pagination"><span>${financeChargeReportTotal.toLocaleString('id-ID')} santri · Halaman ${currentPage} dari ${pageCount}</span><div><button class="button button-quiet button-small" type="button" data-charge-report-page="previous" ${financeChargeReportOffset <= 0 || financeChargeReportLoading ? 'disabled' : ''}>Sebelumnya</button> <button class="button button-quiet button-small" type="button" data-charge-report-page="next" ${financeChargeReportOffset + 50 >= financeChargeReportTotal || financeChargeReportLoading ? 'disabled' : ''}>Berikutnya</button></div></div>
  </section>`;
}

function renderFinanceCharges() {
  const student = financeStudents.find(item => item.id === selectedFinanceStudentId);
  const applicableFees = student
    ? fees.filter(fee => fee.isActive !== false && (!fee.classLevel || fee.classLevel === student.classLevel))
    : [];
  const rows = financeCharges.map(charge => {
    const remaining = Number(charge.amount_due) - Number(charge.amount_waived) - Number(charge.amount_paid);
    return `<tr><td>${escapeHtml(charge.fee_name)}</td><td>${escapeHtml(charge.academic_year)}</td><td>${escapeHtml(formatCurrency(charge.base_amount))}${Number(charge.sibling_discount_percent) ? `<span class="secondary-text">Diskon saudara ${escapeHtml(charge.sibling_discount_percent)}%</span>` : ''}</td><td>${escapeHtml(formatCurrency(charge.amount_due))}</td><td>${escapeHtml(formatCurrency(charge.amount_waived))}</td><td>${escapeHtml(formatCurrency(charge.amount_paid))}</td><td>${escapeHtml(formatCurrency(remaining))}</td><td><button class="table-action" type="button" data-charge-adjust="${escapeHtml(charge.id)}">Atur nominal</button> <button class="table-action" type="button" data-charge-payment="${escapeHtml(charge.id)}" ${remaining <= 0 ? 'disabled' : ''}>Catat bayar</button> <button class="table-action" type="button" data-charge-history="${escapeHtml(charge.id)}">Riwayat</button></td></tr>`;
  }).join('');
  return `<div class="finance-charges-page">
    <section class="panel">
      <div class="panel-header"><div><h2>Tagihan dan pembayaran santri</h2><p>Cari santri berdasarkan nama atau NIS untuk membuka dan mengelola tagihan perorangan.</p></div></div>
      <div class="panel-body">
        <label class="field finance-charge-student-search"><span>Cari santri</span><input id="finance-charge-student-search" type="search" autocomplete="off" placeholder="Ketik minimal 2 karakter nama atau NIS…"></label>
        <div id="finance-charge-student-results" class="finance-student-search-results" role="listbox"><span class="field-note">Daftar santri tidak ditampilkan sekaligus. Gunakan pencarian.</span></div>
        ${student ? `<div class="selected-finance-student"><span><strong>${escapeHtml(student.name)}</strong><small>NIS ${escapeHtml(student.nis)} · ${escapeHtml(student.classLevel || 'Kelas belum diatur')}${student.room ? ` · Kamar ${escapeHtml(student.room)}` : ''}</small></span><button class="table-action" type="button" data-clear-finance-charge-student>Ganti santri</button></div>` : ''}
      </div>
      ${student && applicableFees.length ? `<form id="finance-charge-create-form" class="panel-body form-grid" autocomplete="off">
        <input type="hidden" name="studentId" value="${escapeHtml(student.id)}">
        <label class="field"><span>Terapkan tarif ke santri ini</span><select name="feeTypeId">${applicableFees.map(fee => `<option value="${escapeHtml(fee.id)}">${escapeHtml(fee.academicYear)} · ${escapeHtml(fee.name)} · ${escapeHtml(formatCurrency(fee.amount))}</option>`).join('')}</select></label>
        <div class="form-actions"><button class="button button-primary" type="submit">Buat tagihan</button></div>
      </form>` : ''}
      ${student ? (rows ? `<div class="table-wrap"><table><thead><tr><th>Jenis biaya</th><th>Tahun</th><th>Nominal dasar</th><th>Tagihan</th><th>Potongan</th><th>Dibayar</th><th>Sisa</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('Belum ada tagihan', 'Buat tarif yang sesuai kelas lalu terapkan ke santri ini.', '◈')) : emptyState('Pilih santri', 'Hasil pencarian akan membuka tagihan dan riwayat pembayaran santri.', '◈')}
    </section>
    ${renderFinanceChargeReport()}
  </div>`;
}

function renderFinanceChargesLegacy() {
  const student = financeStudents.find(item => item.id === selectedFinanceStudentId);
  const applicableFees = student
    ? fees.filter(fee => fee.isActive !== false && (!fee.classLevel || fee.classLevel === student.classLevel))
    : [];
  const rows = financeCharges.map(charge => {
    const remaining = Number(charge.amount_due) - Number(charge.amount_waived) - Number(charge.amount_paid);
    return `<tr><td>${escapeHtml(charge.fee_name)}</td><td>${escapeHtml(charge.academic_year)}</td><td>${escapeHtml(formatCurrency(charge.base_amount))}${Number(charge.sibling_discount_percent) ? `<span class="secondary-text">Diskon saudara ${escapeHtml(charge.sibling_discount_percent)}%</span>` : ''}</td><td>${escapeHtml(formatCurrency(charge.amount_due))}</td><td>${escapeHtml(formatCurrency(charge.amount_paid))}</td><td>${escapeHtml(formatCurrency(remaining))}</td><td><button class="table-action" type="button" data-charge-adjust="${escapeHtml(charge.id)}">Atur nominal</button> <button class="table-action" type="button" data-charge-payment="${escapeHtml(charge.id)}" ${remaining <= 0 ? 'disabled' : ''}>Catat bayar</button> <button class="table-action" type="button" data-charge-history="${escapeHtml(charge.id)}">Riwayat</button></td></tr>`;
  }).join('');
  return `<section class="panel">
    <div class="panel-header"><div><h2>Tagihan santri</h2><p>Nominal khusus mewajibkan alasan dan tidak mengubah tarif atau tagihan santri lain.</p></div></div>
    <div class="panel-body"><label class="field"><span>Santri</span><select id="finance-charge-student">${financeStudentOptions()}</select></label></div>
    ${student && applicableFees.length ? `<form id="finance-charge-create-form" class="panel-body form-grid" autocomplete="off">
      <input type="hidden" name="studentId" value="${escapeHtml(student.id)}">
      <label class="field"><span>Terapkan tarif ke santri ini</span><select name="feeTypeId">${applicableFees.map(fee => `<option value="${escapeHtml(fee.id)}">${escapeHtml(fee.academicYear)} · ${escapeHtml(fee.name)} · ${escapeHtml(formatCurrency(fee.amount))}</option>`).join('')}</select></label>
      <div class="form-actions"><button class="button button-primary" type="submit">Buat tagihan</button></div>
    </form>` : ''}
    ${student ? (rows ? `<div class="table-wrap"><table><thead><tr><th>Jenis biaya</th><th>Tahun</th><th>Dasar</th><th>Tagihan</th><th>Dibayar</th><th>Sisa</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('Belum ada tagihan', 'Buat tarif dan pilih pembuatan tagihan untuk santri aktif.', '◈')) : emptyState('Pilih santri', 'Tagihan dan riwayat pembayaran santri akan ditampilkan di sini.', '◈')}
  </section>`;
}

function financeSavingsStudentSearchResults(query) {
  const normalized = query.trim().toLocaleLowerCase('id');
  if (normalized.length < 2) return '<span class="field-note">Ketik minimal 2 karakter untuk mencari nama atau NIS.</span>';
  const matches = financeStudents.filter(student => `${student.name} ${student.nis}`.toLocaleLowerCase('id').includes(normalized)).slice(0, 8);
  return matches.length
    ? matches.map(student => `<button class="finance-student-search-result" type="button" data-select-finance-savings-student="${escapeHtml(student.id)}"><strong>${escapeHtml(student.name)}</strong><span>NIS ${escapeHtml(student.nis)}${student.classLevel ? ` · ${escapeHtml(student.classLevel)}` : ''}</span></button>`).join('')
    : '<span class="field-note">Santri tidak ditemukan.</span>';
}

function renderFinanceSavings() {
  const student = financeStudents.find(item => item.id === selectedFinanceStudentId);
  const transactions = financeSavings.transactions || [];
  const rows = transactions.map(item =>
    `<tr><td>${escapeHtml(formatDisplayDate(String(item.created_at || '').slice(0, 10)))}</td><td>${escapeHtml(({ deposit: 'Setoran', withdrawal: 'Penarikan', cooperative_purchase: 'Pembelian koperasi', adjustment_credit: 'Penyesuaian kredit' })[item.transaction_type] || item.transaction_type)}</td><td>${escapeHtml(formatCurrency(item.amount))}</td><td>${escapeHtml(item.description)}</td></tr>`
  ).join('');
  return `<section class="panel">
    <div class="panel-header"><div><h2>Tabungan santri</h2><p>Saldo dihitung dari transaksi yang tercatat, bukan diubah secara langsung.</p></div></div>
    <div class="panel-body">
      <label class="field finance-charge-student-search"><span>Cari santri berdasarkan nama atau NIS</span><input id="finance-savings-student-search" type="search" autocomplete="off" placeholder="Ketik minimal 2 karakter…"></label>
      <div id="finance-savings-student-results" class="finance-student-search-results" role="listbox"><span class="field-note">Daftar santri tidak ditampilkan sekaligus. Gunakan pencarian.</span></div>
      ${student ? `<div class="selected-finance-student"><span><strong>${escapeHtml(student.name)}</strong><small>NIS ${escapeHtml(student.nis)} · ${escapeHtml(student.classLevel || 'Kelas belum diatur')}${student.room ? ` · Kamar ${escapeHtml(student.room)}` : ''}</small></span><button class="table-action" type="button" data-clear-finance-savings-student>Ganti santri</button></div>
      <div class="stat-card savings-balance-card"><div class="stat-head"><span>Saldo saat ini</span><span class="stat-icon">Rp</span></div><strong class="stat-value">${escapeHtml(formatCurrency(financeSavings.balance))}</strong></div>
      <form id="finance-savings-form" class="form-grid" autocomplete="off">
        <label class="field"><span>Jenis transaksi <b>*</b></span><select name="type"><option value="deposit">Setoran</option><option value="withdrawal">Penarikan</option></select></label>
        <label class="field"><span>Nominal rupiah <b>*</b></span><input name="amount" type="number" min="1" step="1" required></label>
        <label class="field full-width"><span>Keterangan <b>*</b></span><input name="description" maxlength="250" required></label>
        <div class="form-actions full-width"><button class="button button-primary" type="submit">Simpan transaksi</button></div>
      </form>` : ''}
    </div>
    ${student && rows ? `<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Jenis</th><th>Nominal</th><th>Keterangan</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
  </section>`;
}

function renderFinanceSavingsLegacy() {
  const student = financeStudents.find(item => item.id === selectedFinanceStudentId);
  const transactions = financeSavings.transactions || [];
  const rows = transactions.map(item =>
    `<tr><td>${escapeHtml(formatDisplayDate(String(item.created_at || '').slice(0, 10)))}</td><td>${escapeHtml(item.transaction_type)}</td><td>${escapeHtml(formatCurrency(item.amount))}</td><td>${escapeHtml(item.description)}</td></tr>`
  ).join('');
  return `<section class="panel">
    <div class="panel-header"><div><h2>Tabungan santri</h2><p>Saldo dihitung dari transaksi yang tercatat, bukan diubah secara langsung.</p></div></div>
    <div class="panel-body form-grid">
      <label class="field"><span>Santri</span><select id="finance-savings-student">${financeStudentOptions()}</select></label>
      ${student ? `<div class="stat-card"><div class="stat-head"><span>Saldo saat ini</span><span class="stat-icon">Rp</span></div><strong class="stat-value">${escapeHtml(formatCurrency(financeSavings.balance))}</strong></div>
      <form id="finance-savings-form" class="form-grid full-width">
        <label class="field"><span>Jenis transaksi <b>*</b></span><select name="type"><option value="deposit">Setoran</option><option value="withdrawal">Penarikan</option></select></label>
        <label class="field"><span>Nominal rupiah <b>*</b></span><input name="amount" type="number" min="1" step="1" required></label>
        <label class="field full-width"><span>Keterangan <b>*</b></span><input name="description" maxlength="250" required></label>
        <div class="form-actions full-width"><button class="button button-primary" type="submit">Simpan transaksi</button></div>
      </form>` : ''}
    </div>
    ${student && rows ? `<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Jenis</th><th>Nominal</th><th>Keterangan</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
  </section>`;
}

function renderFinanceCooperative() {
  return `<section class="panel">
    <div class="panel-header"><div><h2>Pembelian koperasi</h2><p>Masukkan NIS, PIN enam angka, dan harga. Pembelian ditolak bila saldo tidak cukup.</p></div></div>
    <form id="finance-purchase-form" class="panel-body form-grid" autocomplete="off">
      <label class="field"><span>NIS dari QR santri <b>*</b></span><input name="nis" maxlength="14" required></label>
      <label class="field"><span>PIN santri <b>*</b></span><input name="pin" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></label>
      <label class="field"><span>Nama barang <b>*</b></span><input name="description" maxlength="250" required></label>
      <label class="field"><span>Harga rupiah <b>*</b></span><input name="amount" type="number" min="1" step="1" required></label>
      <div class="form-actions full-width"><button class="button button-primary" type="submit">Proses pembelian</button></div>
    </form>
    <div class="panel-header"><div><h2>QR dan pengaturan PIN</h2><p>Kode aktivasi hanya ditampilkan sekali dan berlaku 12 jam.</p></div></div>
    <div class="panel-body form-grid">
      <label class="field"><span>Santri aktif</span><select id="finance-pin-student">${financeStudentOptions('')}</select></label>
      <div class="form-actions"><button class="button button-quiet" type="button" data-finance-qr>Tampilkan QR NIS</button><button class="button button-quiet" type="button" data-finance-activation>Terbitkan kode aktivasi PIN</button></div>
      <div id="finance-qr-result" class="full-width"></div>
    </div>
  </section>`;
}

function renderStudentPinSetupForm() {
  return `<section class="panel">
    <div class="panel-header"><div><h2>Aktivasi PIN santri</h2><p>Masukkan NIS dan kode sekali pakai yang diberikan petugas. Buat PIN sendiri sebanyak enam angka; tidak perlu masuk sebagai admin.</p></div></div>
    <form id="finance-pin-setup-form" class="panel-body form-grid" autocomplete="off">
      <label class="field"><span>NIS santri <b>*</b></span><input name="nis" maxlength="14" required></label>
      <label class="field"><span>Kode aktivasi <b>*</b></span><input name="activationCode" minlength="48" maxlength="48" required></label>
       <label class="field"><span>Buat PIN enam angka <b>*</b></span><input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required></label>
      ${pinSetupMessage ? `<p class="role-note full-width" role="status">${escapeHtml(pinSetupMessage)}</p>` : ''}
      <div class="form-actions full-width"><button class="button button-primary" type="submit">Aktifkan PIN</button></div>
    </form>
  </section>`;
}

function renderFinance() {
  if (!financeAuthChecked || financeAuthLoading) {
    return `${pageHeading('KEUANGAN', 'Keuangan santri', 'Memeriksa sesi aman ke database pusat.')}${financeLoading ? '<div class="role-note">Memuat data...</div>' : ''}`;
  }
  if (!financeUser) return renderLoginPage();
  if (!canManageFinance()) {
    return `${pageHeading('KEUANGAN', 'Keuangan santri', 'Akun ini tidak memiliki wewenang mengelola keuangan.')}
      <button class="button button-quiet" type="button" data-finance-logout>Keluar</button>`;
  }
  if (!financeDataLoaded && !financeLoading && !financeError) loadFinanceData();
  const tabs = [
    ['settings', 'Tarif & kebijakan'],
    ['charges', 'Tagihan & pembayaran'],
    ['savings', 'Tabungan'],
    ['cooperative', 'Koperasi']
  ];
  return `
    ${pageHeading('KEUANGAN', 'Keuangan santri', `Data tersimpan di database pusat · ${escapeHtml(financeUser.displayName || financeUser.email)}`,
      '<button class="button button-quiet button-small" type="button" data-finance-logout>Keluar</button>')}
    ${financeError ? `<div class="role-note address-warning" role="alert">${escapeHtml(financeError)} <button class="table-action" type="button" data-finance-retry>Muat ulang data</button></div>` : ''}
    ${financeLoading ? '<div class="role-note">Memuat data dari server...</div>' : ''}
    <div class="filter-tabs finance-tabs" role="tablist">${tabs.map(([id, label]) => `<button class="filter-tab ${financeTab === id ? 'active' : ''}" type="button" role="tab" aria-selected="${financeTab === id}" data-finance-tab="${id}">${label}</button>`).join('')}</div>
    ${financeTab === 'settings' ? `${renderFeesPanel()}${renderFinanceFamiliesCompact()}` : ''}
    ${financeTab === 'charges' ? renderFinanceCharges() : ''}
    ${financeTab === 'savings' ? renderFinanceSavings() : ''}
    ${financeTab === 'cooperative' ? renderFinanceCooperative() : ''}`;
}

function visibleAlumni(query = '') {
  const normalizedQuery = query.trim().toLocaleLowerCase('id');
  const base = students.filter(student => {
    if (student.status !== 'alumni') return false;
    if (alumniFilterDeceased === 'alive' && student.isDeceased) return false;
    if (alumniFilterDeceased === 'deceased' && !student.isDeceased) return false;
    if (alumniFilterGender !== 'all' && student.gender !== alumniFilterGender) return false;
    if (alumniFilterRegency && student.regency !== alumniFilterRegency) return false;
    if (alumniFilterDistrict && student.district !== alumniFilterDistrict) return false;
    if (alumniFilterVillage && student.village !== alumniFilterVillage) return false;
    if (!normalizedQuery) return true;
    return [student.name, student.nis, student.alumniContact, student.hamlet, student.village, student.district, student.regency]
      .some(value => String(value || '').toLocaleLowerCase('id').includes(normalizedQuery));
  });
  const direction = alumniSortDirection === 'desc' ? -1 : 1;
  return [...base].sort((a, b) => {
    const comparison = alumniSort === 'nis'
      ? (a.nis || '').localeCompare(b.nis || '', 'id', { numeric: true })
      : compareStudentText(a.name, b.name);
    return direction * comparison;
  });
}

function alumniTable(list) {
  const rows = list.map(student => {
    const editable = studentCanEdit(student);
    const action = editable
      ? `<button class="table-action" type="button" data-edit-student="${escapeHtml(student.id)}">Buka</button>`
      : '<span class="secondary-text">Lihat saja</span>';
    const metaItems = [
      student.alumniContact ? escapeHtml(student.alumniContact) : '',
      student.departureDate ? `Boyong ${formatDisplayDate(student.departureDate)}` : ''
    ].filter(Boolean).join(' · ');
    return `<tr>
      <td>
        <span class="student-name">${escapeHtml(student.name)}</span>
        ${metaItems ? `<span class="secondary-text">${metaItems}</span>` : ''}
      </td>
      <td class="nis-cell">${escapeHtml(student.nis || '—')}</td>
      <td>${escapeHtml(student.hamlet || '—')}</td>
      <td>${escapeHtml(student.village || '—')}</td>
      <td>${escapeHtml(student.district || '—')}</td>
      <td>${escapeHtml(student.regency || '—')}</td>
      <td>${action}</td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>Nama alumni</th><th>Nomor induk</th><th>Dusun</th><th>Desa</th><th>Kecamatan</th><th>Kabupaten</th><th></th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function renderAlumni() {
  const allAlumni = students.filter(s => s.status === 'alumni');
  const visible = visibleAlumni(alumniSearchQuery);

  // Opsi filter bertingkat dari data yang ada (berdasarkan semua alumni, bukan hanya yang lolos filter wafat)
  const regencies = [...new Set(allAlumni.map(s => s.regency).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
  const districtsForRegency = alumniFilterRegency
    ? [...new Set(allAlumni.filter(s => s.regency === alumniFilterRegency).map(s => s.district).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'))
    : [];
  const villagesForDistrict = alumniFilterDistrict
    ? [...new Set(allAlumni.filter(s => s.regency === alumniFilterRegency && s.district === alumniFilterDistrict).map(s => s.village).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'))
    : [];

  const regencyOptions = `<option value="">Semua kabupaten</option>${regencies.map(r => `<option value="${escapeHtml(r)}" ${alumniFilterRegency === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}`;
  const districtOptions = `<option value="">Semua kecamatan</option>${districtsForRegency.map(d => `<option value="${escapeHtml(d)}" ${alumniFilterDistrict === d ? 'selected' : ''}>${escapeHtml(d)}</option>`).join('')}`;
  const villageOptions = `<option value="">Semua desa</option>${villagesForDistrict.map(v => `<option value="${escapeHtml(v)}" ${alumniFilterVillage === v ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}`;

  const canImport = ['superadmin', 'secretary'].includes(activeRole);
  const canExport = canImport || activeRole === 'alumni';
  const canAdd = canAddStudent() || activeRole === 'alumni';
  const addButton = canAdd ? '<button class="button button-primary" type="button" data-add-alumni>＋ Tambah data alumni</button>' : '';
  const importTemplateButtons = canImport
    ? '<div class="table-actions-right"><label class="button button-quiet button-small" style="cursor:pointer">⬆ Import Excel<input type="file" accept=".xlsx,.xls" data-import-alumni style="display:none"></label><button class="button button-quiet button-small" type="button" data-download-alumni-template>⬇ Template</button></div>'
    : '';
  const exportButton = canExport ? '<button class="button button-quiet button-small table-export-btn" type="button" data-export-alumni>⬇ Export Excel</button>' : '';
  return `
    <div class="page-heading">
      <div>
        <p class="eyebrow">ALUMNI</p>
        <h1>Data alumni</h1>
        <p class="page-subtitle">Admin alumni dapat menambahkan alumni lama yang belum tercatat; santri baru tetap didaftarkan melalui sekretariat.</p>
      </div>
      <div class="page-actions-right">${addButton}</div>
    </div>
    <section class="panel">
      <div class="table-tools alumni-table-tools">
        <label class="search-box search-box-wide">
          <span class="search-icon">⌕</span>
          <input id="alumni-search" type="search" value="${escapeHtml(alumniSearchQuery)}" placeholder="Cari nama, nomor induk, dusun, desa, atau kontak..." aria-label="Cari data alumni">
        </label>
        <span class="secondary-text alumni-count">${visible.length} dari ${allAlumni.length} alumni</span>
        ${importTemplateButtons}
      </div>
      <div class="alumni-filter-bar">
        <label class="sort-control"><span>Status</span><select id="alumni-filter-deceased">
          <option value="alive" ${alumniFilterDeceased === 'alive' ? 'selected' : ''}>Masih hidup</option>
          <option value="deceased" ${alumniFilterDeceased === 'deceased' ? 'selected' : ''}>Sudah wafat</option>
          <option value="all" ${alumniFilterDeceased === 'all' ? 'selected' : ''}>Semua</option>
        </select></label>
        <label class="sort-control"><span>Kelamin</span><select id="alumni-filter-gender">
          <option value="all" ${alumniFilterGender === 'all' ? 'selected' : ''}>Semua</option>
          <option value="male" ${alumniFilterGender === 'male' ? 'selected' : ''}>Putra</option>
          <option value="female" ${alumniFilterGender === 'female' ? 'selected' : ''}>Putri</option>
        </select></label>
        <label class="sort-control"><span>Urutkan</span><div class="sort-control-row"><select id="alumni-sort" aria-label="Pilih kolom untuk mengurutkan daftar alumni">
          <option value="nis" ${alumniSort === 'nis' ? 'selected' : ''}>NIS / nomor induk</option>
          <option value="name" ${alumniSort === 'name' ? 'selected' : ''}>Nama</option>
        </select><button class="sort-direction-toggle" type="button" data-alumni-sort-direction aria-label="${alumniSortDirection === 'desc' ? 'Urutan menurun; ubah ke menaik' : 'Urutan menaik; ubah ke menurun'}" title="Ubah arah urutan">${alumniSortDirection === 'desc' ? '↑' : '↓'}</button></div></label>
      </div>
      <div class="alumni-filter-bar alumni-filter-bar-location">
        <label class="sort-control"><span>Kabupaten</span><select id="alumni-filter-regency">${regencyOptions}</select></label>
        <label class="sort-control" ${!alumniFilterRegency ? 'hidden' : ''}><span>Kecamatan</span><select id="alumni-filter-district">${districtOptions}</select></label>
        <label class="sort-control" ${!alumniFilterDistrict ? 'hidden' : ''}><span>Desa</span><select id="alumni-filter-village">${villageOptions}</select></label>
      </div>
      <div id="alumni-table-region">${visible.length ? alumniTable(visible) : emptyState(allAlumni.length ? 'Tidak ada hasil' : 'Belum ada alumni', allAlumni.length ? 'Coba kata pencarian atau filter lain.' : 'Tambahkan data alumni lama yang belum pernah tercatat, atau ubah status santri melalui sekretariat.', '◎')}</div>
      ${exportButton ? `<div class="table-footer-actions">${exportButton}</div>` : ''}
    </section>`;
}

function formatAuditMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') return '—';
  const entries = Object.entries(metadata);
  if (!entries.length) return '—';
  return entries.map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`).join(', ');
}

function renderAdmin() {
  if (activeRole !== 'superadmin') {
    return `${pageHeading('AKUN & AUDIT', 'Akses dibatasi', 'Hanya super admin yang dapat mengelola akun admin dan melihat log audit.')}`;
  }
  if (!adminUsersLoaded && !adminLoading && !adminError) loadAdminData();
  const roleOptions = Object.entries(ROLES).map(([value, label]) =>
    `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`
  ).join('');
  const userRows = adminUsers.map(user => {
    const isSelf = financeUser && user.id === financeUser.id;
    const statusBadge = user.is_active
      ? '<span class="status-pill status-active">Aktif</span>'
      : '<span class="status-pill status-inactive">Nonaktif</span>';
    const roleSelect = isSelf
      ? escapeHtml(ROLES[user.role] || user.role)
      : `<select class="sort-control" data-admin-role="${escapeHtml(user.id)}" aria-label="Ubah peran ${escapeHtml(user.display_name)}">${Object.entries(ROLES).map(([value, label]) =>
          `<option value="${escapeHtml(value)}" ${value === user.role ? 'selected' : ''}>${escapeHtml(label)}</option>`
        ).join('')}</select>`;
    return `<tr>
      <td><span class="student-name">${escapeHtml(user.display_name)}</span><span class="secondary-text">${escapeHtml(user.email)}</span></td>
      <td>${roleSelect}</td>
      <td>${statusBadge}</td>
      <td>
        <div class="inline-actions">
          <button class="table-action" type="button" data-admin-reset="${escapeHtml(user.id)}">Reset sandi</button>
          ${!isSelf ? `<button class="table-action" type="button" data-admin-toggle="${escapeHtml(user.id)}" data-active="${user.is_active ? 'true' : 'false'}">${user.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button><button class="table-action table-action-danger" type="button" data-admin-delete="${escapeHtml(user.id)}">Hapus akun</button>` : '<span class="secondary-text">Akun aktif Anda</span>'}
        </div>
      </td>
    </tr>`;
  }).join('');
  const auditRows = adminAuditEvents.map(event => {
    const canRevert = event.action === 'update' && event.metadata?.reversible === true;
    return `<tr>
      <td>${escapeHtml(new Date(event.created_at).toLocaleString('id-ID'))}</td>
      <td><span class="student-name">${escapeHtml(event.actor_name || 'Sistem')}</span><span class="secondary-text">${escapeHtml(event.actor_email || '')}</span></td>
      <td>${escapeHtml(event.action)}</td>
      <td>${escapeHtml(event.entity_type)}${event.entity_id ? `<span class="secondary-text">${escapeHtml(event.entity_id)}</span>` : ''}</td>
      <td class="audit-meta">${escapeHtml(formatAuditMetadata(event.metadata))}</td>
      <td>${canRevert ? `<button class="table-action table-action-danger" type="button" data-audit-revert="${event.id}">Batalkan</button>` : '—'}</td>
    </tr>`;
  }).join('');
  
  return `
    ${pageHeading('SUPER ADMIN', 'Akun admin & audit', 'Kelola akun petugas per peran dan pantau catatan aktivitas sistem.',
      '<button class="button button-quiet button-small" type="button" data-admin-refresh>Muat ulang</button>')}
    ${adminError ? `<div class="role-note address-warning" role="alert">${escapeHtml(adminError)}</div>` : ''}
    ${adminLoading ? '<div class="role-note">Memuat data admin dan log audit...</div>' : ''}
    <section class="panel">
      <div class="panel-header"><div><h2>Tambah akun admin</h2><p>Gunakan kata sandi unik minimal 16 karakter untuk setiap petugas.</p></div></div>
      <form id="admin-create-form" class="panel-body form-grid" autocomplete="off">
        <label class="field"><span>Nama tampilan <b>*</b></span><input name="displayName" required maxlength="120" placeholder="Contoh: Ust. Ahmad"></label>
        <label class="field"><span>Email admin <b>*</b></span><input name="email" type="email" required maxlength="254" autocomplete="off"></label>
        <label class="field"><span>Peran <b>*</b></span><select name="role" required>${roleOptions}</select></label>
         <label class="field"><span>Kata sandi awal (16–72 karakter) <b>*</b></span><input name="password" type="password" required minlength="16" maxlength="72" autocomplete="off"></label>
        <p id="admin-create-error" class="form-error full-width" role="alert" hidden></p>
        <div class="form-actions full-width"><button class="button button-primary" type="submit">Buat akun admin</button></div>
      </form>
    </section>
    <section class="panel admin-panel-gap">
      <div class="panel-header"><div><h2>Daftar akun admin</h2><p>${adminUsers.length} akun terdaftar.</p></div></div>
      ${adminUsers.length ? `<div class="table-wrap"><table><thead><tr><th>Petugas</th><th>Peran</th><th>Status</th><th>Aksi</th></tr></thead><tbody>${userRows}</tbody></table></div>` : emptyState('Belum ada akun admin', 'Muat ulang halaman atau tambahkan akun admin baru.', '⚙')}
    </section>
    <section class="panel admin-panel-gap">
      <div class="panel-header"><div><h2>Log audit aktivitas</h2><p>Menampilkan ${adminAuditEvents.length} catatan terbaru. Pembatalan tersedia untuk perubahan baru yang memiliki snapshot dan didukung sistem.</p></div></div>
      ${adminAuditEvents.length ? `<div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Pelaku</th><th>Aksi</th><th>Entitas</th><th>Rincian</th><th>Pembatalan</th></tr></thead><tbody>${auditRows}</tbody></table></div>` : emptyState('Belum ada log audit', 'Aktivitas login dan perubahan data akan tercatat di sini.', '▤')}
      ${adminAuditHasMore ? '<div class="panel-body"><button class="button button-quiet" type="button" data-audit-more>Muat lebih banyak</button></div>' : ''}
    </section>`;
}

function bindPageActions() {
  const search = document.getElementById('student-search');
  const dashboardStatus = document.getElementById('dashboard-region-status');
  if (dashboardStatus) dashboardStatus.addEventListener('change', () => setDashboardRegionStatus(dashboardStatus.value));
  document.querySelectorAll('[data-dashboard-retry]').forEach(button => button.addEventListener('click', () => loadDashboardStats()));
  document.querySelectorAll('[data-region-open]').forEach(button => button.addEventListener('click', () => {
    openDashboardRegion(button.dataset.regionGender, button.dataset.regionName, button.dataset.regionLevel);
  }));
  document.querySelectorAll('[data-region-back]').forEach(button => button.addEventListener('click', () => {
    const [gender, level] = button.dataset.regionBack.split(':');
    backDashboardRegion(gender, level);
  }));
  const sortSelect = document.getElementById('student-sort');
  const refreshStudentTable = query => {
    const filtered = visibleStudents(query);
    const region = document.getElementById('student-table-region');
    if (!region) return;
    region.innerHTML = filtered.length ? studentTable(filtered, { allowDelete: true }) : emptyState('Tidak ada hasil', 'Coba kata pencarian atau filter status lain.', '⌕');
    const countEl = document.querySelector('[data-student-count]');
    const total = studentFilter === 'all' ? students.length : students.filter(student => student.status === studentFilter).length;
    const label = studentFilter === 'alumni' ? 'alumni' : studentFilter === 'all' ? 'data' : 'santri';
    if (countEl) countEl.textContent = `${filtered.length} dari ${total} ${label}`;
    bindStudentActions(region);
  };
  if (search) search.addEventListener('input', () => {
    studentSearchQuery = search.value;
    refreshStudentTable(search.value);
  });
  if (sortSelect) sortSelect.addEventListener('change', () => {
    studentSort = sortSelect.value;
    refreshStudentTable(search ? search.value : '');
  });
  const studentSortDirectionButton = document.querySelector('[data-student-sort-direction]');
  if (studentSortDirectionButton) studentSortDirectionButton.addEventListener('click', () => {
    studentSortDirection = studentSortDirection === 'asc' ? 'desc' : 'asc';
    studentSortDirectionButton.textContent = studentSortDirection === 'desc' ? '↑' : '↓';
    studentSortDirectionButton.setAttribute('aria-label', studentSortDirection === 'desc' ? 'Urutan menurun; ubah ke menaik' : 'Urutan menaik; ubah ke menurun');
    refreshStudentTable(search ? search.value : '');
  });
  const refreshAlumniTable = () => {
    const filtered = visibleAlumni(alumniSearchQuery);
    const region = document.getElementById('alumni-table-region');
    if (region) {
      region.innerHTML = filtered.length
        ? alumniTable(filtered)
        : emptyState('Tidak ada hasil', 'Coba kata pencarian atau filter lain.', '⌕');
      bindStudentActions(region);
    }
    const countEl = document.querySelector('[data-alumni-count]');
    if (countEl) {
      const allAlumni = students.filter(s => s.status === 'alumni');
      countEl.textContent = `${filtered.length} dari ${allAlumni.length} alumni`;
    }
  };
  const alumniSearch = document.getElementById('alumni-search');
  if (alumniSearch) alumniSearch.addEventListener('input', () => {
    alumniSearchQuery = alumniSearch.value;
    refreshAlumniTable();
  });
  const alumniSortEl = document.getElementById('alumni-sort');
  if (alumniSortEl) alumniSortEl.addEventListener('change', () => {
    alumniSort = alumniSortEl.value;
    refreshAlumniTable();
  });
  const alumniSortDirectionButton = document.querySelector('[data-alumni-sort-direction]');
  if (alumniSortDirectionButton) alumniSortDirectionButton.addEventListener('click', () => {
    alumniSortDirection = alumniSortDirection === 'asc' ? 'desc' : 'asc';
    alumniSortDirectionButton.textContent = alumniSortDirection === 'desc' ? '↑' : '↓';
    alumniSortDirectionButton.setAttribute('aria-label', alumniSortDirection === 'desc' ? 'Urutan menurun; ubah ke menaik' : 'Urutan menaik; ubah ke menurun');
    refreshAlumniTable();
  });
  const alumniFilterDeceasedEl = document.getElementById('alumni-filter-deceased');
  if (alumniFilterDeceasedEl) alumniFilterDeceasedEl.addEventListener('change', () => {
    alumniFilterDeceased = alumniFilterDeceasedEl.value;
    refreshAlumniTable();
  });
  const alumniFilterGenderEl = document.getElementById('alumni-filter-gender');
  if (alumniFilterGenderEl) alumniFilterGenderEl.addEventListener('change', () => {
    alumniFilterGender = alumniFilterGenderEl.value;
    refreshAlumniTable();
  });
  const alumniFilterRegencyEl = document.getElementById('alumni-filter-regency');
  if (alumniFilterRegencyEl) alumniFilterRegencyEl.addEventListener('change', () => {
    alumniFilterRegency = alumniFilterRegencyEl.value;
    alumniFilterDistrict = '';
    alumniFilterVillage = '';
    render();
  });
  const alumniFilterDistrictEl = document.getElementById('alumni-filter-district');
  if (alumniFilterDistrictEl) alumniFilterDistrictEl.addEventListener('change', () => {
    alumniFilterDistrict = alumniFilterDistrictEl.value;
    alumniFilterVillage = '';
    render();
  });
  const alumniFilterVillageEl = document.getElementById('alumni-filter-village');
  if (alumniFilterVillageEl) alumniFilterVillageEl.addEventListener('change', () => {
    alumniFilterVillage = alumniFilterVillageEl.value;
    refreshAlumniTable();
  });
  const studentStatusFilterEl = document.getElementById('student-status-filter');
  if (studentStatusFilterEl) studentStatusFilterEl.addEventListener('change', () => {
    studentFilter = studentStatusFilterEl.value;
    refreshStudentTable(studentSearchQuery);
  });
  const studentGenderFilterEl = document.getElementById('student-gender-filter');
  if (studentGenderFilterEl) studentGenderFilterEl.addEventListener('change', () => {
    studentGenderFilter = studentGenderFilterEl.value;
    refreshStudentTable(studentSearchQuery);
  });
  const studentRegencyEl = document.getElementById('student-filter-regency');
  if (studentRegencyEl) studentRegencyEl.addEventListener('change', () => {
    studentFilterRegency = studentRegencyEl.value;
    studentFilterDistrict = '';
    studentFilterVillage = '';
    render();
  });
  const studentDistrictEl = document.getElementById('student-filter-district');
  if (studentDistrictEl) studentDistrictEl.addEventListener('change', () => {
    studentFilterDistrict = studentDistrictEl.value;
    studentFilterVillage = '';
    render();
  });
  const studentVillageEl = document.getElementById('student-filter-village');
  if (studentVillageEl) studentVillageEl.addEventListener('change', () => {
    studentFilterVillage = studentVillageEl.value;
    refreshStudentTable(studentSearchQuery);
  });
  document.querySelectorAll('[data-add-student]').forEach(button => button.addEventListener('click', () => openStudentModal()));
  document.querySelectorAll('[data-add-alumni]').forEach(button => button.addEventListener('click', () => openStudentModal(null, true)));
  document.querySelectorAll('[data-export-students]').forEach(button => button.addEventListener('click', () => exportStudentsExcel()));
  document.querySelectorAll('[data-download-template]').forEach(button => button.addEventListener('click', () => downloadImportTemplate()));
  document.querySelectorAll('[data-import-students]').forEach(input => input.addEventListener('change', () => { importStudentsExcel(input.files[0]); input.value = ''; }));
  document.querySelectorAll('[data-close-import-modal]').forEach(button => button.addEventListener('click', () => document.getElementById('import-result-modal')?.close()));
  document.querySelectorAll('[data-export-alumni]').forEach(button => button.addEventListener('click', () => exportAlumniExcel()));
  document.querySelectorAll('[data-download-alumni-template]').forEach(button => button.addEventListener('click', () => downloadAlumniImportTemplate()));
  document.querySelectorAll('[data-import-alumni]').forEach(input => input.addEventListener('change', () => { importAlumniExcel(input.files[0]); input.value = ''; }));
  document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.go)));
  bindStudentActions(pageContent);
  const studentGender = document.getElementById('student-gender');
  if (studentGender) studentGender.addEventListener('change', () => refreshStudentPlacementOptions());
  document.querySelectorAll('[data-delete-history]').forEach(button => button.addEventListener('click', async () => {
    if (!editingStudentId || !window.confirm('Hapus catatan riwayat ini? Data penempatan/alamat saat ini tidak berubah.')) return;
    try {
      await financeApi(`/students/${encodeURIComponent(editingStudentId)}/history/${button.dataset.deleteHistory}/${encodeURIComponent(button.dataset.historyId)}`, { method: 'DELETE' });
      if (button.dataset.deleteHistory === 'residences') await loadResidenceHistory(editingStudentId);
      else await loadPlacementHistory(editingStudentId);
    } catch (error) { window.alert(error.message); }
  }));

  const saveComment = document.querySelector('[data-save-comment]');
  if (saveComment) saveComment.addEventListener('click', saveNewComment);
  const commentClass = document.getElementById('comment-class');
  if (commentClass) commentClass.addEventListener('change', () => {
    commentClassFilter = commentClass.value;
    render();
  });
  document.querySelectorAll('[data-education-tab]').forEach(button => button.addEventListener('click', () => {
    educationTab = button.dataset.educationTab;
    render();
  }));
  const catalogForm = document.getElementById('placement-catalog-form');
  if (catalogForm) {
    const genderSelect = catalogForm.querySelector('[name="gender"]');
    if (genderSelect) genderSelect.addEventListener('change', () => { placementGender = genderSelect.value; });
    catalogForm.addEventListener('submit', async event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(catalogForm).entries());
      placementGender = data.gender;
      try {
        if (!data.className?.trim()) { window.alert('Isi nama kelas terlebih dahulu.'); return; }
        await financeApi('/class-levels', { method: 'POST', body: { gender: data.gender, name: data.className, sortOrder: data.sortOrder } });
        await loadAppData();
      } catch (error) { window.alert(error.message); }
    });
  }
  document.querySelectorAll('[data-remove-class-level]').forEach(button => button.addEventListener('click', async () => {
    if (!window.confirm('Hapus kelas ini dari daftar tetap? Penempatan santri yang sudah tercatat tidak diubah.')) return;
    try { await financeApi(`/class-levels/${encodeURIComponent(button.dataset.removeClassLevel)}`, { method: 'DELETE' }); await loadAppData(); }
    catch (error) { window.alert(error.message); }
  }));
  document.querySelectorAll('[data-edit-class-level]').forEach(button => button.addEventListener('click', async () => {
    const item = knownClassLevels.find(level => level.id === button.dataset.editClassLevel);
    if (!item) return;
    const name = window.prompt('Nama kelas', item.name);
    if (!name?.trim()) return;
    const sortOrder = window.prompt('Urutan kelas (angka lebih kecil berarti tingkat lebih awal)', String(item.sort_order));
    if (sortOrder === null) return;
    try { await financeApi(`/class-levels/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { name: name.trim(), sortOrder } }); await loadAppData(); }
    catch (error) { window.alert(error.message); }
  }));
  document.querySelectorAll('[data-remove-room]').forEach(button => button.addEventListener('click', async () => {
    if (!window.confirm('Hapus kamar ini dari daftar tetap? Penempatan santri yang sudah tercatat tidak diubah.')) return;
    try { await financeApi(`/rooms/${encodeURIComponent(button.dataset.removeRoom)}`, { method: 'DELETE' }); await loadAppData(); }
    catch (error) { window.alert(error.message); }
  }));
  document.querySelectorAll('[data-edit-room]').forEach(button => button.addEventListener('click', async () => {
    const item = knownRooms.find(room => room.id === button.dataset.editRoom);
    if (!item) return;
    const name = window.prompt('Nama kamar', item.name);
    if (!name?.trim()) return;
    try { await financeApi(`/rooms/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { name: name.trim() } }); await loadAppData(); }
    catch (error) { window.alert(error.message); }
  }));
  document.querySelectorAll('[data-add-room]').forEach(button => button.addEventListener('click', async () => {
    const form = document.getElementById('placement-catalog-form');
    const data = Object.fromEntries(new FormData(form).entries());
    placementGender = data.gender;
    if (!data.roomName?.trim()) { window.alert('Isi nama kamar terlebih dahulu.'); return; }
    try {
      await financeApi('/rooms', { method: 'POST', body: { gender: data.gender, name: data.roomName } });
      await loadAppData();
    } catch (error) { window.alert(error.message); }
  }));
  document.querySelectorAll('[data-toggle-exam-form]').forEach(button => button.addEventListener('click', () => {
    examFormOpen = !examFormOpen;
    render();
  }));
  document.querySelectorAll('[data-export-exams]').forEach(button => button.addEventListener('click', event => {
    event.stopPropagation();
    const [academicYear, semester] = String(button.dataset.exportExams || '').split('|');
    const rows = [['Tahun ajaran', 'Semester', 'Tanggal', 'Jenis ujian', 'Materi/fan', 'Kategori fan', 'Kelas', 'Rombongan']];
    exams.filter(exam => exam.isScheduled !== false && exam.academicYear === academicYear && String(exam.semester) === semester)
      .sort((a, b) => a.date.localeCompare(b.date) || a.examType.localeCompare(b.examType, 'id'))
      .forEach(exam => rows.push([exam.academicYear, exam.semester, exam.date, exam.examType, exam.subjectName, exam.category, exam.classLevel, exam.classSection]));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Jadwal ujian');
    downloadBlob(new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `jadwal-ujian-${academicYear}-semester-${semester}.xlsx`);
  }));
  document.querySelectorAll('[data-delete-exam]').forEach(button => button.addEventListener('click', async () => {
    const exam = exams.find(item => item.id === button.dataset.deleteExam);
    if (!exam) return;
    const label = `${exam.examType} · ${exam.subjectName} · ${exam.classLevel}${exam.classSection ? ` - ${exam.classSection}` : ''} · ${formatDisplayDate(exam.date)}`;
    if (!window.confirm(`Hapus ${label}? Jadwal beserta nilai dan arsip peserta ujian ini akan dihapus.`)) return;
    button.disabled = true;
    try {
      await financeApi(`/education/exams/${encodeURIComponent(exam.id)}`, { method: 'DELETE' });
      exams = exams.filter(item => item.id !== exam.id);
      scores = scores.filter(score => score.examId !== exam.id);
      render();
    } catch (error) { window.alert(error.message); button.disabled = false; }
  }));
  document.querySelectorAll('[data-toggle-fee-form]').forEach(button => button.addEventListener('click', () => {
    feeFormOpen = !feeFormOpen;
    editingFeeId = null;
    render();
  }));
  document.querySelectorAll('[data-edit-fee]').forEach(button => button.addEventListener('click', () => {
    editingFeeId = button.dataset.editFee;
    feeFormOpen = true;
    render();
  }));
  document.querySelectorAll('[data-bulk-charge-fee]').forEach(button => button.addEventListener('click', () => createChargesForAllStudents(button.dataset.bulkChargeFee)));
  const examForm = document.getElementById('exam-form');
  if (examForm) {
    examForm.addEventListener('submit', saveExam);
    examForm.addEventListener('click', event => {
      if (event.target.closest('[data-exam-classes-select-all]')) {
        examForm.querySelectorAll('[name="examClasses"]').forEach(input => { input.checked = true; });
        return;
      }
      if (event.target.closest('[data-exam-classes-clear]')) {
        examForm.querySelectorAll('[name="examClasses"]').forEach(input => { input.checked = false; });
        return;
      }
      const addButton = event.target.closest('[data-add-exam-row]');
      if (addButton) {
        const list = document.getElementById('exam-entry-list');
        list.insertAdjacentHTML('beforeend', examEntryRowMarkup(examEntrySequence++));
        bindDatePickerActions(list.lastElementChild);
        updateExamEntryRemoveButtons(list);
        return;
      }
      const removeButton = event.target.closest('[data-remove-exam-row]');
      if (removeButton) {
        const list = document.getElementById('exam-entry-list');
        if (list.querySelectorAll('[data-exam-entry]').length <= 1) return;
        removeButton.closest('[data-exam-entry]').remove();
        updateExamEntryRemoveButtons(list);
      }
    });
    updateExamEntryRemoveButtons(document.getElementById('exam-entry-list'));
  }
  const weightForm = document.getElementById('weight-form');
  if (weightForm) weightForm.addEventListener('submit', saveWeights);
  const gradebookFilterForm = document.getElementById('gradebook-filter-form');
  if (gradebookFilterForm) gradebookFilterForm.addEventListener('submit', applyGradebookFilter);
  const gradebookClass = document.getElementById('gradebook-class');
  const gradebookSection = document.getElementById('gradebook-section');
  if (gradebookClass && gradebookSection) gradebookClass.addEventListener('change', () => {
    const [year, semester] = String(gradebookFilterForm.elements.period.value || '').split('|');
    const sections = gradebookSectionsForPeriod(gradebookClass.value, year, semester);
    gradebookSection.innerHTML = gradebookSectionOptions(gradebookClass.value, '', sections);
  });
  const gradebookPeriod = gradebookFilterForm?.elements.period;
  if (gradebookPeriod && gradebookClass && gradebookSection) gradebookPeriod.addEventListener('change', () => {
    const [year, semester] = String(gradebookPeriod.value || '').split('|');
    gradebookSection.innerHTML = gradebookSectionOptions(gradebookClass.value, '', gradebookSectionsForPeriod(gradebookClass.value, year, semester));
  });
  const examClass = document.querySelector('#exam-form [name="classLevel"]');
  const examSection = document.getElementById('exam-class-section');
  if (examClass && examSection) examClass.addEventListener('change', () => {
    examSection.innerHTML = examSectionOptions(examClass.value);
  });
  document.querySelectorAll('[data-grade-student][data-grade-exam]').forEach(input =>
    input.addEventListener('change', saveGradebookCell)
  );
  document.querySelectorAll('[data-export-gradebook]').forEach(button => button.addEventListener('click', () => {
    const classExams = gradebookExams();
    const classStudents = gradebookStudents();
    const rows = [['NIS', 'Nama', ...classExams.map(exam => `${exam.date} ${exam.examType} - ${exam.subjectName}`), 'Nilai akhir', 'Peringkat']];
    const weight = gradebookWeight();
    const ranked = classStudents.map(student => ({ student, result: weightedGradeResult(student, classExams, weight) }))
      .filter(row => row.result.value !== null).sort((a, b) => b.result.value - a.result.value);
    const rankById = new Map(); let prior = null; let rank = 0;
    ranked.forEach((row, i) => { if (row.result.value !== prior) rank = i + 1; rankById.set(row.student.id, rank); prior = row.result.value; });
    classStudents.forEach(student => rows.push([student.nis, student.name, ...classExams.map(exam => gradeForStudentAndExam(student.id, exam.id)?.value ?? ''), weightedGradeResult(student, classExams, weight).value ?? '', rankById.get(student.id) ?? '']));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Nilai kelas');
    const bytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    downloadBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `nilai-${gradebookFilter.classLevel}-${gradebookFilter.academicYear}-semester-${gradebookFilter.semester}.xlsx`);
  }));
  const updatePromotionControls = () => {
    const checks = [...document.querySelectorAll('[data-promote-student]')];
    const master = document.querySelector('[data-promote-select-all]');
    if (master) {
      master.checked = checks.length > 0 && checks.every(input => selectedPromotionStudentIds.has(input.dataset.promoteStudent));
      master.indeterminate = checks.some(input => selectedPromotionStudentIds.has(input.dataset.promoteStudent)) && !master.checked;
    }
    const button = document.querySelector('[data-promote-selected]');
    if (button) button.disabled = !checks.some(input => selectedPromotionStudentIds.has(input.dataset.promoteStudent));
  };
  document.querySelectorAll('[data-promote-student]').forEach(input => input.addEventListener('change', () => {
    if (input.checked) selectedPromotionStudentIds.add(input.dataset.promoteStudent);
    else selectedPromotionStudentIds.delete(input.dataset.promoteStudent);
    updatePromotionControls();
  }));
  document.querySelectorAll('[data-promote-select-all]').forEach(input => input.addEventListener('change', () => {
    document.querySelectorAll('[data-promote-student]').forEach(studentInput => {
      studentInput.checked = input.checked;
      if (input.checked) selectedPromotionStudentIds.add(studentInput.dataset.promoteStudent);
      else selectedPromotionStudentIds.delete(studentInput.dataset.promoteStudent);
    });
    updatePromotionControls();
  }));
  const promoteSelectedButton = document.querySelector('[data-promote-selected]');
  if (promoteSelectedButton) promoteSelectedButton.addEventListener('click', async () => {
    const studentIds = [...selectedPromotionStudentIds];
    if (!studentIds.length) return;
    if (!window.confirm(`Catat kenaikan ${studentIds.length} santri untuk tahun ajaran ${gradebookFilter.academicYear}, semester ${gradebookFilter.semester}? Pada periode ini mereka tetap tercatat di kelas asal dan tidak muncul di kelas tujuan.`)) return;
    promoteSelectedButton.disabled = true;
    try {
      const result = await financeApi('/education/promote-selected', { method: 'POST', body: {
        studentIds,
        academicYear: gradebookFilter.academicYear,
        semester: gradebookFilter.semester
      } });
      selectedPromotionStudentIds = new Set();
      await loadAppData();
      await loadGradebookData(gradebookFilter);
      window.alert(`${result.promotedCount} santri berhasil dinaikkan kelasnya.`);
      render();
    } catch (error) {
      window.alert(error.message);
      updatePromotionControls();
    }
  });
  bindDatePickerActions(pageContent);
  const feeForm = document.getElementById('fee-form');
  if (feeForm) feeForm.addEventListener('submit', saveFee);
  const loginForm = document.getElementById('auth-login-form');
  if (loginForm) loginForm.addEventListener('submit', loginFinance);
  const appDataRetry = document.querySelector('[data-app-data-retry]');
  if (appDataRetry) appDataRetry.addEventListener('click', loadAppData);
  document.querySelectorAll('[data-finance-retry]').forEach(button => button.addEventListener('click', () => {
    financeError = '';
    financeDataLoaded = false;
    loadFinanceData();
  }));
  const adminCreateForm = document.getElementById('admin-create-form');
  if (adminCreateForm) adminCreateForm.addEventListener('submit', createAdminUser);
  document.querySelectorAll('[data-admin-refresh]').forEach(button => button.addEventListener('click', () => {
    adminError = '';
    adminUsersLoaded = false;
    loadAdminData();
  }));
  document.querySelectorAll('[data-admin-role]').forEach(select => select.addEventListener('change', () => {
    changeAdminUserRole(select.dataset.adminRole, select.value);
  }));
  document.querySelectorAll('[data-admin-toggle]').forEach(button => button.addEventListener('click', () => {
    toggleAdminUserActive(button.dataset.adminToggle, button.dataset.active !== 'true');
  }));
  document.querySelectorAll('[data-admin-delete]').forEach(button => button.addEventListener('click', () => {
    deleteAdminUser(button.dataset.adminDelete);
  }));
  document.querySelectorAll('[data-admin-reset]').forEach(button => button.addEventListener('click', () => {
    openResetPasswordModal(button.dataset.adminReset);
  }));
  document.querySelectorAll('[data-audit-more]').forEach(button => button.addEventListener('click', loadMoreAuditEvents));
  document.querySelectorAll('[data-audit-revert]').forEach(button => button.addEventListener('click', () => revertAuditEvent(button.dataset.auditRevert)));
  const familyForm = document.getElementById('finance-family-form');
  if (familyForm) familyForm.addEventListener('submit', saveFinanceFamily);
  bindFamilyActions();
  const chargeStudentSearch = document.getElementById('finance-charge-student-search');
  const chargeStudentResults = document.getElementById('finance-charge-student-results');
  if (chargeStudentSearch && chargeStudentResults) {
    chargeStudentSearch.addEventListener('input', () => {
      chargeStudentResults.innerHTML = financeChargeStudentSearchResults(chargeStudentSearch.value);
    });
    chargeStudentResults.addEventListener('click', event => {
      const button = event.target.closest('[data-select-finance-charge-student]');
      if (button) loadFinanceLedger(button.dataset.selectFinanceChargeStudent, 'charges');
    });
  }
  document.querySelectorAll('[data-clear-finance-charge-student]').forEach(button => button.addEventListener('click', () => {
    selectedFinanceStudentId = '';
    financeLedgerType = '';
    financeCharges = [];
    render();
  }));
  document.querySelectorAll('[data-open-charge-ledger]').forEach(button => button.addEventListener('click', () => loadFinanceLedger(button.dataset.openChargeLedger, 'charges')));
  const chargeReportFilter = document.getElementById('finance-charge-report-filter');
  if (chargeReportFilter) {
    chargeReportFilter.addEventListener('submit', event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(chargeReportFilter).entries());
      loadFinanceChargeReport(values, 0);
    });
    chargeReportFilter.elements.academicYear.addEventListener('change', () => {
      const values = Object.fromEntries(new FormData(chargeReportFilter).entries());
      values.feeTypeId = '';
      financeChargeReportFilters = { ...financeChargeReportFilters, ...values };
      render();
    });
  }
  document.querySelectorAll('[data-charge-report-page]').forEach(button => button.addEventListener('click', () => {
    const nextOffset = financeChargeReportOffset + (button.dataset.chargeReportPage === 'next' ? 50 : -50);
    loadFinanceChargeReport(financeChargeReportFilters, nextOffset);
  }));
  document.querySelectorAll('[data-reload-charge-report]').forEach(button => button.addEventListener('click', () => {
    financeChargeReportLoaded = false;
    loadFinanceChargeReport(financeChargeReportFilters, financeChargeReportOffset);
  }));
  const chargeCreateForm = document.getElementById('finance-charge-create-form');
  if (chargeCreateForm) chargeCreateForm.addEventListener('submit', createStudentCharge);
  const savingsStudentSearch = document.getElementById('finance-savings-student-search');
  const savingsStudentResults = document.getElementById('finance-savings-student-results');
  if (savingsStudentSearch && savingsStudentResults) {
    savingsStudentSearch.addEventListener('input', () => {
      savingsStudentResults.innerHTML = financeSavingsStudentSearchResults(savingsStudentSearch.value);
    });
    savingsStudentResults.addEventListener('click', event => {
      const button = event.target.closest('[data-select-finance-savings-student]');
      if (button) loadFinanceLedger(button.dataset.selectFinanceSavingsStudent, 'savings');
    });
  }
  document.querySelectorAll('[data-clear-finance-savings-student]').forEach(button => button.addEventListener('click', () => {
    selectedFinanceStudentId = '';
    financeLedgerType = '';
    financeSavings = { balance: 0, transactions: [] };
    render();
  }));
  const savingsForm = document.getElementById('finance-savings-form');
  if (savingsForm) savingsForm.addEventListener('submit', saveSavingsTransaction);
  const purchaseForm = document.getElementById('finance-purchase-form');
  if (purchaseForm) purchaseForm.addEventListener('submit', saveCooperativePurchase);
  const pinSetupForm = document.getElementById('finance-pin-setup-form');
  if (pinSetupForm) pinSetupForm.addEventListener('submit', setupStudentPin);
  document.querySelectorAll('[data-finance-tab]').forEach(button => button.addEventListener('click', () => {
    financeTab = button.dataset.financeTab;
    if (['charges', 'savings'].includes(financeTab) && selectedFinanceStudentId && financeLedgerType !== financeTab) {
      loadFinanceLedger(selectedFinanceStudentId, financeTab);
    } else {
      render();
    }
  }));
  document.querySelectorAll('[data-finance-logout]').forEach(button => button.addEventListener('click', logoutFinance));
  document.querySelectorAll('[data-charge-adjust]').forEach(button => button.addEventListener('click', () => adjustCharge(button.dataset.chargeAdjust)));
  document.querySelectorAll('[data-charge-payment]').forEach(button => button.addEventListener('click', () => recordChargePayment(button.dataset.chargePayment)));
  document.querySelectorAll('[data-charge-history]').forEach(button => button.addEventListener('click', () => showChargePayments(button.dataset.chargeHistory)));
  document.querySelectorAll('[data-finance-qr]').forEach(button => button.addEventListener('click', showStudentQr));
  document.querySelectorAll('[data-finance-activation]').forEach(button => button.addEventListener('click', issuePinActivation));
}

function updateExamEntryRemoveButtons(list) {
  const entries = list.querySelectorAll('[data-exam-entry]');
  entries.forEach(entry => {
    entry.querySelector('[data-remove-exam-row]').disabled = entries.length === 1;
  });
}

function bindStudentActions(root) {
  root.querySelectorAll('[data-edit-student]').forEach(button => button.addEventListener('click', () => {
    const student = students.find(item => item.id === button.dataset.editStudent);
    if (student) openStudentModal(student);
  }));
  root.querySelectorAll('[data-delete-student]').forEach(button => button.addEventListener('click', () => {
    deleteStudentRecord(button.dataset.deleteStudent);
  }));
}

function navigate(page) {
  if (page === 'comments') {
    activePage = 'education';
    educationTab = 'comments';
  } else {
    activePage = page;
  }
  if (!financeUser || !ALLOWED_PAGES[activeRole]?.includes(activePage)) {
    activePage = financeUser ? roleHomePage(activeRole) : 'dashboard';
    render();
    return;
  }
  render();
  if (activePage === 'dashboard' && !dashboardStatsLoading) loadDashboardStats(true);
  if (activePage === 'finance' && !financeDataLoaded && !financeLoading && !financeError) loadFinanceData();
  if (activePage === 'admin' && !adminUsersLoaded && !adminLoading && !adminError) loadAdminData();
}

function populatePlacementSuggestions() {
  const sectionList = document.getElementById('class-section-suggestions');
  const roomList = document.getElementById('room-suggestions');
  if (sectionList) {
    const sections = [...new Set([
      ...knownClassGroups.map(item => item.class_section),
      ...students.map(item => item.classSection)
    ].map(value => String(value || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
    sectionList.replaceChildren(...sections.map(value => new Option('', value)));
  }
  if (roomList) {
    const rooms = [...new Set([
      ...knownRooms.map(item => item.name),
      ...students.map(item => item.room)
    ].map(value => String(value || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
    roomList.replaceChildren(...rooms.map(value => new Option('', value)));
  }
}

function refreshStudentPlacementOptions(selectedClass = '', selectedRoom = '') {
  const gender = document.getElementById('student-gender')?.value || '';
  const classSelect = document.getElementById('class-level');
  const roomSelect = document.getElementById('student-room');
  if (!classSelect || !roomSelect) return;
  const levels = knownClassLevels.filter(item => item.is_active !== false && item.gender === gender);
  const rooms = knownRooms.filter(item => item.gender === gender);
  classSelect.innerHTML = '<option value="">Pilih tingkatan</option>' + levels.map(item => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}</option>`).join('');
  roomSelect.innerHTML = '<option value="">Pilih kamar</option>' + rooms.map(item => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}</option>`).join('');
  if (selectedClass && levels.some(item => item.name === selectedClass)) classSelect.value = selectedClass;
  else if (selectedClass) classSelect.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(selectedClass)}">${escapeHtml(selectedClass)} (data lama)</option>`), classSelect.value = selectedClass;
  if (selectedRoom && rooms.some(item => item.name === selectedRoom)) roomSelect.value = selectedRoom;
  else if (selectedRoom) { roomSelect.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(selectedRoom)}">${escapeHtml(selectedRoom)} (data lama)</option>`); roomSelect.value = selectedRoom; }
  else if (selectedRoom) roomSelect.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(selectedRoom)}">${escapeHtml(selectedRoom)} (data lama)</option>`), roomSelect.value = selectedRoom;
}

function updateAlumniFieldsVisibility() {
  const wrap = document.getElementById('alumni-fields-wrap');
  if (!wrap) return;
  const status = document.getElementById('student-status').value;
  const showAlumni = status === 'alumni' || addingAlumniRecord || activeRole === 'alumni';
  wrap.hidden = !showAlumni;
}

async function loadResidenceHistory(studentId) {
  const wrap = document.getElementById('residence-history-wrap');
  const list = document.getElementById('residence-history-list');
  if (!wrap || !list) return;
  list.innerHTML = '<div class="secondary-text">Memuat riwayat tempat tinggal...</div>';
  try {
    const result = await financeApi(`/students/${encodeURIComponent(studentId)}/history/residences`);
    const residences = result.residences || [];
    if (!residences.length) {
      list.innerHTML = '<div class="secondary-text">Belum ada riwayat alamat tercatat.</div>';
      return;
    }
    list.innerHTML = residences.map(item => {
      const address = [item.hamlet, item.village, item.district, item.regency, item.province].filter(Boolean).join(', ');
      const fromText = formatDisplayDate(apiDate(item.valid_from)) || '—';
      const untilText = item.valid_until ? formatDisplayDate(apiDate(item.valid_until)) : 'Sekarang';
      return `<div class="residence-item"><strong>${escapeHtml(address || 'Alamat tidak lengkap')}</strong><small>Berlaku: ${escapeHtml(fromText)} s.d. ${escapeHtml(untilText)}</small>${['superadmin','secretary'].includes(activeRole) ? `<button class="table-action" data-delete-history="residences" data-history-id="${escapeHtml(item.id)}">Hapus riwayat</button>` : ''}</div>`;
    }).join('');
  } catch (error) {
    list.innerHTML = `<div class="field-note address-error">${escapeHtml(error.message)}</div>`;
  }
}

async function loadPlacementHistory(studentId) {
  const wrap = document.getElementById('placement-history-wrap');
  const list = document.getElementById('placement-history-list');
  if (!wrap || !list) return;
  list.innerHTML = '<div class="secondary-text">Memuat riwayat penempatan...</div>';
  try {
    const result = await financeApi(`/students/${encodeURIComponent(studentId)}/history/placements`);
    list.innerHTML = result.placements?.length ? result.placements.map(item => {
      const oldText = [item.old_class_level, item.old_class_section, item.old_room].filter(Boolean).join(' · ') || '—';
      const newText = [item.new_class_level, item.new_class_section, item.new_room].filter(Boolean).join(' · ') || '— (alumni)';
      return `<div class="residence-item"><strong>${escapeHtml(oldText)} → ${escapeHtml(newText)}</strong><small>${escapeHtml(new Date(item.changed_at).toLocaleString('id-ID'))}</small>${['superadmin','secretary'].includes(activeRole) ? `<button class="table-action" data-delete-history="placements" data-history-id="${escapeHtml(item.id)}">Hapus riwayat</button>` : ''}</div>`;
    }).join('') : '<div class="secondary-text">Belum ada riwayat kelas atau kamar.</div>';
  } catch (error) { list.innerHTML = `<div class="field-note address-error">${escapeHtml(error.message)}</div>`; }
}

function openStudentModal(student = null, addAsAlumni = false) {
  if (student && !studentCanEdit(student)) return;
  if (!student && !canAddStudent() && !(addAsAlumni && activeRole === 'alumni')) return;
  addingAlumniRecord = Boolean(!student && addAsAlumni);
  editingStudentId = student ? student.id : null;
  studentForm.reset();
  populatePlacementSuggestions();
  refreshStudentPlacementOptions();
  resetAddressSelect('province');
  resetAddressChildren('province');
  formError.hidden = true;
  document.getElementById('nis-correction-wrap').hidden = true;
  document.getElementById('nis-correction-reason').value = '';
  document.getElementById('status-change-wrap').hidden = true;
  document.getElementById('status-change-reason').value = '';
  document.getElementById('manual-date-pair').checked = false;
  document.getElementById('entry-date-note').textContent = 'Isi tanggal Hijriah manual dengan format DD/MM/YYYY. Tanggal Masehi dapat dipilih melalui ikon kalender; hasil konversi perlu diperiksa sesuai kalender Kemenag.';
  document.getElementById('entry-date-note').className = 'field-note full-width';
  document.getElementById('student-modal-title').textContent = student
    ? (student.status === 'alumni' ? 'Ubah data alumni' : 'Ubah data santri')
    : (addingAlumniRecord ? 'Tambah data alumni' : 'Tambah santri');
  document.getElementById('student-nis').value = student ? student.nis : '';

  if (student) {
    document.getElementById('student-name').value = student.name || '';
    document.getElementById('student-nik').value = student.nik || '';
    document.getElementById('student-gender').value = student.gender || '';
    refreshStudentPlacementOptions(student.classLevel || '', student.room || '');
    document.getElementById('entry-gregorian').value = formatDisplayDate(student.entryGregorian);
    document.getElementById('entry-hijri').value = formatDisplayDate(student.entryHijri);
    document.getElementById('birth-place').value = student.birthPlace || '';
    document.getElementById('birth-date').value = formatDisplayDate(student.birthDate);
    document.getElementById('hamlet').value = student.hamlet || '';
    document.getElementById('father-name').value = student.fatherName || '';
    document.getElementById('mother-name').value = student.motherName || '';
    document.getElementById('parent-contact').value = student.parentContact || '';
    document.getElementById('class-section').value = student.classSection || '';
    document.getElementById('student-status').value = student.status || 'santri';
    document.getElementById('departure-date').value = formatDisplayDate(student.departureDate);
    document.getElementById('alumni-contact').value = student.alumniContact || '';
    document.getElementById('student-deceased').checked = Boolean(student.isDeceased);
  } else {
    document.getElementById('student-status').value = addingAlumniRecord || activeRole === 'alumni' ? 'alumni' : 'santri';
    document.getElementById('departure-date').value = '';
    document.getElementById('alumni-contact').value = '';
    document.getElementById('student-deceased').checked = false;
  }

  const alumniOnly = activeRole === 'alumni' && Boolean(student);
  document.getElementById('student-status').disabled = alumniOnly || addingAlumniRecord;
  document.getElementById('student-gender').disabled = alumniOnly;
  document.getElementById('class-level').disabled = alumniOnly;
  document.getElementById('class-section').disabled = alumniOnly;
  document.getElementById('student-room').disabled = alumniOnly;
  document.getElementById('manual-date-pair').disabled = alumniOnly;
  setDatePickerDisabled('entry-gregorian', alumniOnly);
  document.getElementById('entry-hijri').disabled = alumniOnly;

  const canVerifyKk = ['superadmin', 'secretary'].includes(activeRole);
  const kkWrap = document.getElementById('family-card-wrap');
  kkWrap.hidden = !canVerifyKk;
  if (canVerifyKk) {
    const kkStatus = student && student.familyCardStatus === 'verified' ? 'verified' : 'pending';
    document.getElementById('family-card-status').value = kkStatus;
    document.getElementById('family-card-meta').textContent = student?.familyCardVerifiedAt
      ? `KK sudah disetor (${new Date(student.familyCardVerifiedAt).toLocaleString('id-ID')}). Arsip fisik disimpan sekretaris di kantor tanpa difoto.`
      : 'KK ini akan menjadi arsip sekretaris di kantor tanpa harus difoto dan disimpan di sistem.';
  }

  const residenceWrap = document.getElementById('residence-history-wrap');
  const showResidences = Boolean(student && ['superadmin', 'secretary', 'alumni'].includes(activeRole));
  residenceWrap.hidden = !showResidences;
  if (showResidences) loadResidenceHistory(student.id);
  const placementWrap = document.getElementById('placement-history-wrap');
  placementWrap.hidden = !showResidences;
  if (showResidences) loadPlacementHistory(student.id);

  updateAlumniFieldsVisibility();
  updateNisCorrectionField();
  updateStatusChangeField();
  studentModal.showModal();
  populateAddressForm(student);
}

function setDatePickerDisabled(displayId, disabled) {
  const display = document.getElementById(displayId);
  const picker = document.getElementById(`${displayId}-picker`);
  const trigger = document.querySelector(`[data-open-date-picker="${displayId}"]`);
  if (display) display.disabled = disabled;
  if (picker) picker.disabled = disabled;
  if (trigger) trigger.disabled = disabled;
}

function updateNisCorrectionField() {
  const existing = editingStudentId ? students.find(student => student.id === editingStudentId) : null;
  const changed = existing && (
    getEntryYear(existing.entryHijri) !== getEntryYear(parseHijriDisplayDate(document.getElementById('entry-hijri').value)) ||
    existing.gender !== document.getElementById('student-gender').value
  );
  const visible = Boolean(changed && activeRole === 'superadmin');
  document.getElementById('nis-correction-wrap').hidden = !visible;
  if (!visible) document.getElementById('nis-correction-reason').value = '';
}

function updateStatusChangeField() {
  const existing = editingStudentId ? students.find(student => student.id === editingStudentId) : null;
  const changed = existing && activeRole !== 'alumni' &&
    existing.status !== document.getElementById('student-status').value;
  document.getElementById('status-change-wrap').hidden = !changed;
  if (!changed) document.getElementById('status-change-reason').value = '';
}

function getEntryYear(hijriDate) {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(hijriDate || '');
  return match ? match[1] : '';
}

function showFormError(message) {
  formError.textContent = message;
  formError.hidden = false;
}

async function saveStudent(event) {
  event.preventDefault();
  formError.hidden = true;
  const existing = editingStudentId ? students.find(student => student.id === editingStudentId) : null;
  if (editingStudentId && !existing) {
    showFormError('Data yang akan diubah tidak ditemukan. Tutup formulir dan muat ulang halaman.');
    return;
  }
  if (!existing && !canAddStudent() && !(activeRole === 'alumni' && addingAlumniRecord)) return;

  const data = Object.fromEntries(new FormData(studentForm).entries());
  const selectedRegions = {
    province: selectedAddress('province'),
    regency: selectedAddress('regency'),
    district: selectedAddress('district'),
    village: selectedAddress('village')
  };
  const missingRegion = Object.keys(selectedRegions).find(level => !selectedRegions[level]);
  if (missingRegion) {
    showFormError(`Pilih ${ADDRESS_FIELDS[missingRegion].label} dari daftar alamat.`);
    return;
  }
  data.provinceCode = selectedRegions.province.code;
  data.province = selectedRegions.province.name;
  data.regencyCode = selectedRegions.regency.code;
  data.regency = selectedRegions.regency.name;
  data.districtCode = selectedRegions.district.code;
  data.district = selectedRegions.district.name;
  data.villageCode = selectedRegions.village.code;
  data.village = selectedRegions.village.name;
  data.nik = (data.nik || '').trim();
  if (data.nik && !/^\d{16}$/.test(data.nik)) {
    showFormError('NIK harus terdiri dari 16 angka atau dikosongkan.');
    return;
  }
  if (activeRole === 'alumni' && existing) {
    data.gender = existing.gender;
    data.entryGregorian = formatDisplayDate(existing.entryGregorian);
    data.entryHijri = formatDisplayDate(existing.entryHijri);
    data.classLevel = existing.classLevel || '';
    data.classSection = existing.classSection || '';
    data.room = existing.room || '';
    data.status = existing.status;
  }
  const entryGregorian = parseDisplayDate(data.entryGregorian);
  const entryHijri = parseHijriDisplayDate(data.entryHijri);
  const birthDate = data.birthDate ? parseDisplayDate(data.birthDate) : '';
  const departureDate = data.departureDate ? parseDisplayDate(data.departureDate) : '';
  if (!entryGregorian || !entryHijri) {
    showFormError('Tanggal masuk Masehi dan Hijriah harus valid dengan format DD/MM/YYYY.');
    return;
  }
  if (data.birthDate && !birthDate) {
    showFormError('Tanggal lahir tidak valid. Gunakan format DD/MM/YYYY.');
    return;
  }
  if (data.departureDate && !departureDate) {
    showFormError('Tanggal boyong tidak valid. Gunakan format DD/MM/YYYY.');
    return;
  }
  data.entryGregorian = entryGregorian;
  data.entryHijri = entryHijri;
  data.birthDate = birthDate;
  data.departureDate = departureDate;
  const hijriYear = getEntryYear(data.entryHijri);
  if (!hijriYear) {
    showFormError('Tanggal masuk Hijriah tidak valid. Gunakan format DD/MM/YYYY.');
    return;
  }
  if (!data.gender) {
    showFormError('Pilih jenis kelamin untuk membuat nomor induk.');
    return;
  }
  if (!data.entryGregorian || !data.name.trim()) {
    showFormError('Nama dan tanggal masuk Masehi wajib diisi.');
    return;
  }

  const previousHijriYear = existing ? getEntryYear(existing.entryHijri) : '';
  const identityChanged = Boolean(existing && (previousHijriYear !== hijriYear || existing.gender !== data.gender));
  if (identityChanged && activeRole !== 'superadmin') {
    showFormError('Perubahan tahun masuk atau jenis kelamin yang memengaruhi nomor induk harus dilakukan super admin.');
    return;
  }
  const correctionReason = document.getElementById('nis-correction-reason').value.trim();
  if (identityChanged && !correctionReason) {
    showFormError('Isi alasan penerbitan nomor induk pengganti.');
    return;
  }

  const status = activeRole === 'alumni' || addingAlumniRecord ? 'alumni' : data.status;
  const statusChanged = Boolean(existing && existing.status !== status && activeRole !== 'alumni');
  const statusReason = statusChanged
    ? document.getElementById('status-change-reason').value.trim()
    : '';
  if (statusChanged && !statusReason) {
    showFormError('Isi alasan perubahan status santri/alumni.');
    return;
  }

  const student = {
    name: data.name.trim(),
    nik: data.nik || '',
    gender: data.gender,
    entryGregorian: data.entryGregorian,
    entryHijri: data.entryHijri,
    birthPlace: data.birthPlace.trim(),
    birthDate: data.birthDate,
    provinceCode: data.provinceCode,
    province: data.province,
    regencyCode: data.regencyCode,
    regency: data.regency,
    districtCode: data.districtCode,
    district: data.district,
    villageCode: data.villageCode,
    village: data.village,
    hamlet: data.hamlet.trim(),
    fatherName: data.fatherName.trim(),
    motherName: data.motherName.trim(),
    parentContact: data.parentContact.trim(),
    classLevel: data.classLevel,
    classSection: data.classSection.trim(),
    room: data.room.trim(),
    departureDate: status === 'alumni' ? data.departureDate : '',
    alumniContact: status === 'alumni' ? (data.alumniContact || '').trim() : '',
    isDeceased: status === 'alumni' ? document.getElementById('student-deceased').checked : false,
    status
  };
  if (identityChanged) student.nisCorrectionReason = correctionReason;
  if (statusChanged) student.statusReason = statusReason;
  if (['superadmin', 'secretary'].includes(activeRole)) {
    student.familyCardStatus = document.getElementById('family-card-status').value === 'verified' ? 'verified' : 'pending';
  }

  const submitButton = studentForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const result = existing
      ? await financeApi(`/students/${encodeURIComponent(existing.id)}`, { method: 'PUT', body: student })
      : await financeApi('/students', { method: 'POST', body: student });
    const savedStudent = mapApiStudent(result.student);
    students = existing
      ? students.map(item => item.id === savedStudent.id ? savedStudent : item)
      : [savedStudent, ...students];
    financeDataLoaded = false;
    addingAlumniRecord = false;
    studentModal.close();
    activePage = savedStudent.status === 'alumni' ? 'alumni' : 'students';
    render();
  } catch (error) {
    if (financeUser) showFormError(error.message);
  } finally {
    submitButton.disabled = false;
  }
}

function validAcademicYear(value) {
  const match = /^(\d{4})-(\d{4})$/.exec(value || '');
  return Boolean(match && Number(match[2]) === Number(match[1]) + 1);
}

async function saveExam(event) {
  event.preventDefault();
  if (!canManageEducation()) return;
  const form = event.currentTarget;
  const formData = new FormData(form);
  const data = Object.fromEntries(formData.entries());
  const academicYear = data.academicYear.trim();
  if (!validAcademicYear(academicYear)) {
    window.alert('Tahun ajaran harus berurutan, misalnya 1448-1449.');
    return;
  }
  const selectedClasses = formData.getAll('examClasses').map(value => {
    const [classLevel, classSection = ''] = String(value).split('|');
    return { classLevel, classSection };
  });
  if (!['1', '2'].includes(data.semester) || !selectedClasses.length) {
    window.alert('Pilih semester dan minimal satu kelas.');
    return;
  }
  const entries = [...form.querySelectorAll('[data-exam-entry]')].map(row => ({
    examType: row.querySelector('[data-exam-type]').value.trim(),
    subjectName: row.querySelector('[data-exam-subject]').value.trim(),
    category: row.querySelector('[data-exam-category]').value,
    date: parseDisplayDate(row.querySelector('[data-date-display]').value)
  }));
  const invalidEntry = entries.findIndex(entry =>
    !entry.examType || !entry.subjectName || !entry.date ||
    !['pokok', 'non-pokok'].includes(entry.category)
  );
  if (invalidEntry >= 0) {
    window.alert(`Lengkapi jenis ujian, materi/fan, kelompok fan, dan tanggal yang valid pada baris ${invalidEntry + 1}.`);
    return;
  }
  const records = selectedClasses.flatMap(({ classLevel, classSection }) => entries.map(entry => ({
    academicYear, classLevel, classSection, semester: Number(data.semester),
    examType: entry.examType, subjectName: entry.subjectName, category: entry.category, examDate: entry.date
  })));
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const result = await financeApi('/education/exams/bulk', {
      method: 'POST',
      body: { exams: records }
    });
    exams = [...result.exams.map(mapApiExam), ...exams];
    examFormOpen = false;
    render();
  } catch (error) {
    window.alert(error.message);
  } finally {
    submitButton.disabled = false;
  }
}

async function saveGradebookCell(event) {
  if (!canManageEducation()) return;
  const input = event.currentTarget;
  const exam = exams.find(item => item.id === input.dataset.gradeExam);
  const student = gradebookRoster.find(item => item.id === input.dataset.gradeStudent);
  if (!exam || !student || !gradebookExams().some(item => item.id === exam.id)) {
    window.alert('Santri atau ujian tidak sesuai dengan tabel nilai yang sedang dibuka.');
    render();
    return;
  }
  const existing = gradeForStudentAndExam(student.id, exam.id);
  if (input.value.trim() === '') {
    if (!existing) return;
    input.disabled = true;
    try {
      await financeApi(
        `/education/exams/${encodeURIComponent(exam.id)}/scores/${encodeURIComponent(student.id)}`,
        { method: 'DELETE' }
      );
      await loadGradebookData(gradebookFilter);
      render();
    } catch (error) {
      window.alert(error.message);
      input.value = existing.value;
    } finally {
      input.disabled = false;
    }
    return;
  }
  const value = Number(input.value);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    window.alert('Nilai harus berada pada rentang 0 sampai 100.');
    input.value = existing ? existing.value : '';
    return;
  }
  input.disabled = true;
  try {
    await financeApi(
      `/education/exams/${encodeURIComponent(exam.id)}/scores/${encodeURIComponent(student.id)}`,
      { method: 'PUT', body: { score: value } }
    );
    await loadGradebookData(gradebookFilter);
    render();
  } catch (error) {
    window.alert(error.message);
    input.value = existing ? existing.value : '';
  } finally {
    input.disabled = false;
  }
}

async function saveWeights(event) {
  event.preventDefault();
  if (!canManageEducation()) return;
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  const academicYear = data.academicYear.trim();
  const core = Number(data.core);
  const nonCore = Number(data.nonCore);
  if (!validAcademicYear(academicYear)) {
    window.alert('Tahun ajaran harus berurutan, misalnya 1448-1449.');
    return;
  }
  if (!Number.isFinite(core) || !Number.isFinite(nonCore) || core < 0 || nonCore < 0 || core + nonCore !== 100) {
    window.alert('Persentase fan pokok dan non-pokok harus berjumlah tepat 100%.');
    return;
  }
  try {
    const result = await financeApi('/education/fan-weights', {
      method: 'PUT',
      body: { academicYear, classLevel: data.classLevel || null, corePercent: core, nonCorePercent: nonCore }
    });
    const weight = mapApiWeight(result.weights);
    educationWeights = educationWeights.filter(item =>
      item.academicYear !== weight.academicYear ||
      (item.classLevel || '') !== (weight.classLevel || '')
    );
    educationWeights.push(weight);
    render();
  } catch (error) {
    window.alert(error.message);
  }
}

async function loadAdminData() {
  if (activeRole !== 'superadmin') return;
  adminLoading = true;
  adminError = '';
  try {
    const [usersResult, auditResult] = await Promise.all([
      financeApi('/admin/users'),
      financeApi('/admin/audit?limit=50')
    ]);
    adminUsers = usersResult.users || [];
    adminAuditEvents = auditResult.events || [];
    adminAuditHasMore = adminAuditEvents.length === 50;
    adminUsersLoaded = true;
  } catch (error) {
    adminUsersLoaded = false;
    adminError = error.message;
  } finally {
    adminLoading = false;
    if (activePage === 'admin') render();
  }
}

async function loadMoreAuditEvents() {
  if (activeRole !== 'superadmin' || !adminAuditEvents.length) return;
  const lastId = adminAuditEvents[adminAuditEvents.length - 1].id;
  try {
    const result = await financeApi(`/admin/audit?limit=50&before=${encodeURIComponent(lastId)}`);
    const nextEvents = result.events || [];
    adminAuditEvents = [...adminAuditEvents, ...nextEvents];
    adminAuditHasMore = nextEvents.length === 50;
    render();
  } catch (error) {
    adminError = error.message;
    render();
  }
}

async function revertAuditEvent(eventId) {
  if (activeRole !== 'superadmin') return;
  const event = adminAuditEvents.find(item => String(item.id) === String(eventId));
  if (!event || event.metadata?.reversible !== true) return;
  if (!window.confirm(`Batalkan perubahan ${event.action} pada ${event.entity_type}? Data hanya dibatalkan jika belum berubah lagi setelah catatan ini.`)) return;
  try {
    await financeApi(`/admin/audit/${encodeURIComponent(eventId)}/revert`, { method: 'POST', body: {} });
    adminUsersLoaded = false;
    await loadAdminData();
    if (adminError) throw new Error(adminError);
    window.alert('Perubahan berhasil dibatalkan.');
  } catch (error) {
    adminError = error.message;
    render();
  }
}

async function createAdminUser(event) {
  event.preventDefault();
  if (activeRole !== 'superadmin') return;
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());
  const errorBox = document.getElementById('admin-create-error');
  const submitButton = form.querySelector('button[type="submit"]');
  errorBox.hidden = true;
  submitButton.disabled = true;
  try {
    await financeApi('/admin/users', {
      method: 'POST',
      body: {
        displayName: data.displayName.trim(),
        email: data.email.trim(),
        role: data.role,
        password: data.password
      }
    });
    form.reset();
    adminUsersLoaded = false;
    await loadAdminData();
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
}

async function changeAdminUserRole(userId, role) {
  if (activeRole !== 'superadmin') return;
  try {
    await financeApi(`/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: { role }
    });
    adminUsersLoaded = false;
    await loadAdminData();
  } catch (error) {
    adminError = error.message;
    render();
  }
}

async function deleteStudentRecord(studentId) {
  if (!['superadmin', 'secretary'].includes(activeRole)) return;
  const student = students.find(item => item.id === studentId);
  if (!student) return;
  const confirmed = window.confirm(
    `Hapus data ${student.name} (NIS ${student.nis}) secara permanen? Data pendidikan (nilai, ujian, komentar, riwayat) dan keuangan (tagihan, pembayaran, tabungan) terkait juga akan dihapus. NIS ini dapat dipakai kembali untuk pendaftaran berikutnya. Tekan OK untuk Ya atau Batal untuk Tidak.`
  );
  if (!confirmed) return;
  try {
    await financeApi(`/students/${encodeURIComponent(studentId)}`, { method: 'DELETE' });
    financeDataLoaded = false;
    await loadAppData();
  } catch (error) {
    window.alert(`Data santri tidak dapat dihapus: ${error.message}`);
  }
}

async function toggleAdminUserActive(userId, isActive) {
  if (activeRole !== 'superadmin') return;
  try {
    await financeApi(`/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: { isActive }
    });
    adminUsersLoaded = false;
    await loadAdminData();
  } catch (error) {
    adminError = error.message;
    render();
  }
}

async function deleteAdminUser(userId) {
  if (activeRole !== 'superadmin') return;
  const user = adminUsers.find(item => item.id === userId);
  if (!user || !window.confirm(`Hapus akun ${user.display_name} (${user.email}) secara permanen? Tindakan ini tidak dapat dibatalkan.`)) return;
  try {
    await financeApi(`/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    adminUsersLoaded = false;
    await loadAdminData();
  } catch (error) {
    adminError = error.message;
    render();
  }
}

function openResetPasswordModal(userId) {
  const user = adminUsers.find(item => item.id === userId);
  if (!user || activeRole !== 'superadmin') return;
  resetTargetUser = user;
  resetPasswordForm.reset();
  resetPasswordError.hidden = true;
  document.getElementById('reset-password-target').textContent = `Akun: ${user.display_name} (${user.email})`;
  resetPasswordModal.showModal();
}

async function saveResetPassword(event) {
  event.preventDefault();
  if (!resetTargetUser || activeRole !== 'superadmin') return;
  const password = document.getElementById('reset-new-password').value;
  const submitButton = resetPasswordForm.querySelector('button[type="submit"]');
  resetPasswordError.hidden = true;
  submitButton.disabled = true;
  try {
    await financeApi(`/admin/users/${encodeURIComponent(resetTargetUser.id)}/reset-password`, {
      method: 'POST',
      body: { password }
    });
    resetPasswordModal.close();
    resetTargetUser = null;
    adminUsersLoaded = false;
    await loadAdminData();
  } catch (error) {
    resetPasswordError.textContent = error.message;
    resetPasswordError.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
}

function openPasswordModal() {
  if (!financeUser) return;
  passwordForm.reset();
  passwordFormError.hidden = true;
  passwordModal.showModal();
}

async function savePasswordChange(event) {
  event.preventDefault();
  if (!financeUser) return;
  const data = Object.fromEntries(new FormData(passwordForm).entries());
  passwordFormError.hidden = true;
  if (data.newPassword !== data.confirmPassword) {
    passwordFormError.textContent = 'Konfirmasi kata sandi baru tidak cocok.';
    passwordFormError.hidden = false;
    return;
  }
  const submitButton = passwordForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    await financeApi('/auth/change-password', {
      method: 'POST',
      body: { currentPassword: data.currentPassword, newPassword: data.newPassword }
    });
    passwordModal.close();
    clearAppSession();
    financeAuthChecked = true;
    activePage = 'dashboard';
    authNotice = 'Kata sandi berhasil diperbarui. Silakan masuk kembali dengan kata sandi baru.';
    render();
  } catch (error) {
    passwordFormError.textContent = error.message;
    passwordFormError.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
}

async function loginFinance(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());
  const error = document.getElementById('auth-login-error');
  const submitButton = form.querySelector('button[type="submit"]');
  error.hidden = true;
  authNotice = '';
  pinSetupMessage = '';
  submitButton.disabled = true;
  try {
    const result = await financeApi('/auth/login', {
      method: 'POST',
      body: { email: String(data.email || '').trim(), password: data.password }
    });
    setFinanceSession(result.user, result.csrfToken);
    financeDataLoaded = false;
    financeError = '';
    activePage = roleHomePage(result.user.role);
    await loadAppData();
    if (activePage === 'finance') await loadFinanceData();
    render();
  } catch (requestError) {
    if (error && !financeUser) {
      error.textContent = requestError.message;
      error.hidden = false;
    } else {
      financeError = requestError.message;
      render();
    }
  } finally {
    submitButton.disabled = false;
  }
}

async function logoutFinance() {
  try {
    await financeApi('/auth/logout', { method: 'POST', body: {} });
  } catch (error) {
    financeError = error.message;
    render();
    return;
  }
  clearAppSession();
  financeAuthChecked = true;
  activePage = 'dashboard';
  authNotice = 'Anda telah keluar dari sistem.';
  render();
}

async function saveFinanceFamily(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const studentIds = [...form.querySelectorAll('[data-selected-student]')].map(item => item.dataset.selectedStudent);
  if (studentIds.length < 2) {
    window.alert('Pilih minimal dua santri yang bersaudara untuk membuat keluarga.');
    return;
  }
  try {
    await financeApi('/finance/families', {
      method: 'POST',
      body: { familyName: form.elements.familyName.value.trim(), studentIds }
    });
    await reloadFinanceFamilies();
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function loadFinanceLedger(studentId, type) {
  selectedFinanceStudentId = studentId;
  financeLedgerType = type;
  financeCharges = [];
  financeSavings = { balance: 0, transactions: [] };
  if (studentId) {
    try {
      if (type === 'charges') {
        const result = await financeApi(`/finance/students/${encodeURIComponent(studentId)}/charges`);
        financeCharges = result.charges;
      } else {
        const result = await financeApi(`/finance/students/${encodeURIComponent(studentId)}/savings`);
        financeSavings = { balance: Number(result.balance), transactions: result.transactions };
      }
      financeError = '';
    } catch (error) {
      financeError = error.message;
    }
  }
  render();
}

async function loadFinanceChargeReport(filters = financeChargeReportFilters, offset = 0) {
  const requestId = ++financeChargeReportRequestId;
  financeChargeReportFilters = { ...financeChargeReportFilters, ...filters };
  financeChargeReportOffset = Math.max(0, offset);
  financeChargeReportLoading = true;
  financeChargeReportError = '';
  if (activePage === 'finance') render();
  const query = new URLSearchParams({ limit: '50', offset: String(financeChargeReportOffset) });
  Object.entries(financeChargeReportFilters).forEach(([key, value]) => {
    if (value) query.set(key, value);
  });
  try {
    const result = await financeApi(`/finance/charge-report?${query.toString()}`);
    if (requestId !== financeChargeReportRequestId) return;
    financeChargeReportRows = result.students;
    financeChargeReportTotal = result.total;
    financeChargeReportLoaded = true;
  } catch (error) {
    if (requestId !== financeChargeReportRequestId) return;
    financeChargeReportError = error.message;
    financeChargeReportLoaded = true;
  } finally {
    if (requestId === financeChargeReportRequestId) {
      financeChargeReportLoading = false;
      if (activePage === 'finance') render();
    }
  }
}

async function createStudentCharge(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await financeApi(`/finance/fees/${encodeURIComponent(data.feeTypeId)}/charges`, {
      method: 'POST',
      body: { studentId: data.studentId }
    });
    await loadFinanceLedger(data.studentId, 'charges');
    await loadFinanceChargeReport(financeChargeReportFilters, financeChargeReportOffset);
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function adjustCharge(chargeId) {
  const charge = financeCharges.find(item => item.id === chargeId);
  if (!charge) return;
  const amountText = window.prompt('Nominal tagihan baru (rupiah):', String(charge.amount_due));
  if (amountText === null) return;
  const amountDue = Number(amountText);
  const adjustmentReason = window.prompt('Alasan perubahan nominal (wajib):');
  if (adjustmentReason === null) return;
  try {
    await financeApi(`/finance/charges/${encodeURIComponent(chargeId)}`, {
      method: 'PATCH',
      body: { amountDue, adjustmentReason: adjustmentReason.trim() }
    });
    await loadFinanceLedger(selectedFinanceStudentId, 'charges');
    await loadFinanceChargeReport(financeChargeReportFilters, financeChargeReportOffset);
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function recordChargePayment(chargeId) {
  const amountText = window.prompt('Nominal pembayaran (rupiah):');
  if (amountText === null) return;
  const amount = Number(amountText);
  const note = window.prompt('Catatan pembayaran (boleh dikosongkan):') || '';
  try {
    const result = await financeApi(`/finance/charges/${encodeURIComponent(chargeId)}/payments`, {
      method: 'POST',
      body: { amount, note }
    });
    window.alert(`Pembayaran tersimpan. Nomor kuitansi: ${result.payment.receipt_number}`);
    await loadFinanceLedger(selectedFinanceStudentId, 'charges');
    await loadFinanceChargeReport(financeChargeReportFilters, financeChargeReportOffset);
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function showChargePayments(chargeId) {
  try {
    const result = await financeApi(`/finance/charges/${encodeURIComponent(chargeId)}/payments`);
    const history = result.payments.map(payment =>
      `${payment.receipt_number} · ${formatCurrency(payment.amount)} · ${new Date(payment.paid_at).toLocaleDateString('id-ID')}${payment.note ? ` · ${payment.note}` : ''}`
    ).join('\n');
    window.alert(history || 'Belum ada pembayaran untuk tagihan ini.');
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function saveSavingsTransaction(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await financeApi(`/finance/students/${encodeURIComponent(selectedFinanceStudentId)}/savings`, {
      method: 'POST',
      body: { type: data.type, amount: Number(data.amount), description: data.description.trim() }
    });
    await loadFinanceLedger(selectedFinanceStudentId, 'savings');
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function saveCooperativePurchase(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    const result = await financeApi('/finance/cooperative/purchases', {
      method: 'POST',
      body: { nis: data.nis.trim(), pin: data.pin, amount: Number(data.amount), description: data.description.trim() }
    });
    window.alert(`Pembelian berhasil untuk ${result.studentName}. Saldo tersisa ${formatCurrency(result.balance)}.`);
    const purchasedStudent = financeStudents.find(student => student.nis === data.nis.trim());
    if (purchasedStudent && purchasedStudent.id === selectedFinanceStudentId) {
      await loadFinanceLedger(purchasedStudent.id, 'savings');
    }
    event.currentTarget.reset();
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function showStudentQr() {
  const studentId = document.getElementById('finance-pin-student').value;
  if (!studentId) {
    window.alert('Pilih santri aktif terlebih dahulu.');
    return;
  }
  const result = document.getElementById('finance-qr-result');
  try {
    const response = await fetch(`/api/finance/students/${encodeURIComponent(studentId)}/qr`, {
      credentials: 'same-origin'
    });
    if (response.status === 401) {
      clearAppSession();
      financeAuthChecked = true;
      render();
      return;
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || 'Gagal memuat QR code santri.');
    }
    const blob = await response.blob();
    if (activeQrObjectUrl) URL.revokeObjectURL(activeQrObjectUrl);
    activeQrObjectUrl = URL.createObjectURL(blob);
    result.innerHTML = `<img src="${activeQrObjectUrl}" alt="QR code nomor induk santri" width="240" height="240">`;
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function issuePinActivation() {
  const studentId = document.getElementById('finance-pin-student').value;
  if (!studentId) {
    window.alert('Pilih santri aktif terlebih dahulu.');
    return;
  }
  try {
    const result = await financeApi(`/finance/students/${encodeURIComponent(studentId)}/pin-activation`, {
      method: 'POST',
      body: {}
    });
    window.alert(`${result.message}\n\nKode aktivasi: ${result.activationCode}\nBerlaku sampai: ${new Date(result.expiresAt).toLocaleString('id-ID')}`);
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function setupStudentPin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form).entries());
  const submitButton = form.querySelector('button[type="submit"]');
  financeError = '';
  pinSetupMessage = '';
  submitButton.disabled = true;
  try {
    await financeApi('/student/pin/setup', {
      method: 'POST',
      body: { nis: data.nis.trim(), activationCode: data.activationCode.trim(), pin: data.pin }
    });
    pinSetupMessage = 'PIN santri berhasil diaktifkan. Santri dapat langsung menggunakannya di koperasi.';
    form.reset();
    render();
  } catch (error) {
    financeError = error.message;
    render();
  } finally {
    submitButton.disabled = false;
  }
}

async function createChargesForAllStudents(feeId) {
  const fee = fees.find(item => item.id === feeId);
  if (!fee || !fee.isActive) return;
  const scope = fee.classLevel ? `santri aktif kelas ${fee.classLevel}` : 'semua santri aktif';
  const confirmed = window.confirm(`Buat tagihan “${fee.name}” tahun ajaran ${fee.academicYear} untuk ${scope}? Tagihan yang sudah dibuat dari jenis biaya ini tidak akan diduplikasi.`);
  if (!confirmed) return;
  try {
    const result = await financeApi(`/finance/fees/${encodeURIComponent(fee.id)}/charges/all`, {
      method: 'POST',
      body: {}
    });
    financeChargeReportLoaded = false;
    financeChargeReportRows = [];
    financeChargeReportTotal = 0;
    window.alert(`Tagihan ${fee.name} (${fee.academicYear}) selesai dibuat untuk ${result.chargesCreated} santri.${result.skippedExisting ? ` ${result.skippedExisting} santri dilewati karena tagihannya sudah ada.` : ''}`);
    render();
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function saveFee(event) {
  event.preventDefault();
  if (!canManageFinance()) return;
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  const academicYear = data.academicYear.trim();
  const name = data.name.trim();
  const amount = Number(data.amount);
  const dueDate = data.dueDate ? parseDisplayDate(data.dueDate) : '';
  if (!validAcademicYear(academicYear)) {
    window.alert('Tahun ajaran harus berurutan, misalnya 1448-1449.');
    return;
  }
  if (!name || !Number.isSafeInteger(amount) || amount < 0) {
    window.alert('Isi nama biaya dan nominal rupiah yang valid.');
    return;
  }
  if (data.dueDate && !dueDate) {
    window.alert('Tanggal jatuh tempo tidak valid. Gunakan format DD/MM/YYYY.');
    return;
  }
  const existing = fees.find(fee => fee.id === editingFeeId);
  const body = {
    academicYear,
    name,
    classLevel: data.classLevel || null,
    amount,
    dueDate: dueDate || null,
    note: data.note.trim(),
    siblingDiscountPercent: Number(data.siblingDiscountPercent),
    applyToCurrentStudents: data.applyToCurrentStudents === 'true'
  };
  try {
    if (existing) {
      await financeApi(`/finance/fees/${encodeURIComponent(existing.id)}`, {
        method: 'PATCH',
        body: { name, amount, dueDate: dueDate || null, note: data.note.trim(), siblingDiscountPercent: Number(data.siblingDiscountPercent) }
      });
    } else {
      const result = await financeApi('/finance/fees', { method: 'POST', body });
      if (result.fee.chargesCreated) {
        window.alert(`Tarif disimpan dan ${result.fee.chargesCreated} tagihan dibuat.`);
      }
    }
    feeFormOpen = false;
    editingFeeId = null;
    financeDataLoaded = false;
    await loadFinanceData();
  } catch (error) {
    financeError = error.message;
    render();
  }
}

async function saveNewComment() {
  if (!canWriteComment()) return;
  const studentId = document.getElementById('comment-student').value;
  const date = parseDisplayDate(document.getElementById('comment-date').value);
  const body = document.getElementById('comment-body').value.trim();
  if (!studentId || !date || !body) {
    window.alert('Lengkapi santri, tanggal DD/MM/YYYY yang valid, dan komentar.');
    return;
  }
  if (!students.some(student => student.id === studentId && student.status === 'santri')) {
    window.alert('Pilih santri yang masih berstatus santri.');
    return;
  }
  if (!students.some(student =>
    student.id === studentId && studentClassGroupKey(student) === commentClassFilter
  )) {
    window.alert('Pilih santri yang berada di kelas yang sedang dipilih.');
    return;
  }
  try {
    const result = await financeApi('/education/comments', {
      method: 'POST',
      body: { studentId, commentDate: date, body }
    });
    const entry = {
      id: result.comment.id,
      studentId: result.comment.student_id,
      author: financeUser.displayName,
      date: apiDate(result.comment.comment_date),
      body: result.comment.body,
      createdAt: result.comment.created_at
    };
    comments = [entry, ...comments];
    render();
  } catch (error) {
    window.alert(error.message);
  }
}

function setDatePair(source) {
  const gregorianInput = document.getElementById('entry-gregorian');
  const hijriInput = document.getElementById('entry-hijri');
  const note = document.getElementById('entry-date-note');
  if (document.getElementById('manual-date-pair').checked) {
    note.textContent = 'Mode koreksi manual aktif. Isi tanggal Hijriah manual dan pilih tanggal Masehi melalui ikon kalender sesuai kalender pondok.';
    note.className = 'field-note full-width address-warning';
    return;
  }
  if (source === 'gregorian' && gregorianInput.value) {
    const isoDate = parseDisplayDate(gregorianInput.value);
    const converted = isoDate ? gregorianToHijri(isoDate) : '';
    if (converted) {
      hijriInput.value = formatDisplayDate(converted);
      note.textContent = 'Tanggal pasangan dihitung otomatis. Hasil kalender Hijriah browser perlu diperiksa dan dapat dikoreksi manual sesuai kalender Kemenag.';
      note.className = 'field-note full-width';
    } else {
      hijriInput.value = '';
      note.textContent = 'Tanggal Masehi tidak valid atau tanggal Hijriah tidak dapat dihitung. Periksa format DD/MM/YYYY.';
      note.className = 'field-note full-width address-error';
    }
  } else if (source === 'hijri' && hijriInput.value) {
    const isoDate = parseHijriDisplayDate(hijriInput.value);
    const converted = isoDate ? hijriToGregorian(isoDate) : '';
    if (converted) {
      gregorianInput.value = formatDisplayDate(converted);
      note.textContent = 'Tanggal pasangan dihitung otomatis. Hasil kalender Hijriah browser perlu diperiksa dan dapat dikoreksi manual sesuai kalender Kemenag.';
      note.className = 'field-note full-width';
    } else {
      gregorianInput.value = '';
      note.textContent = 'Tanggal Hijriah tidak valid atau tidak ditemukan pada kalender browser. Pilih tanggal Masehi yang sesuai melalui ikon kalender.';
      note.className = 'field-note full-width address-warning';
    }
  }
}

const sidebarToggle = document.getElementById('sidebar-toggle');
const sidebarExpand = document.getElementById('sidebar-expand');
const sidebarCollapse = document.getElementById('sidebar-collapse');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');

function isMobileSidebarLayout() {
  return window.matchMedia('(max-width: 760px)').matches;
}

function syncSidebarToggleState() {
  if (!sidebarToggle) return;
  const expanded = isMobileSidebarLayout()
    ? document.body.classList.contains('sidebar-open')
    : !document.body.classList.contains('sidebar-mini');
  sidebarToggle.setAttribute('aria-expanded', String(expanded));
}

function closeMobileSidebar() {
  document.body.classList.remove('sidebar-open');
  syncSidebarToggleState();
}

syncSidebarToggleState();
window.addEventListener('resize', () => {
  if (isMobileSidebarLayout()) {
    document.body.classList.remove('sidebar-mini');
    closeMobileSidebar();
  } else {
    document.body.classList.remove('sidebar-open');
    syncSidebarToggleState();
  }
});

sidebarToggle?.addEventListener('click', () => {
  if (!isMobileSidebarLayout()) return;
  const isOpen = document.body.classList.toggle('sidebar-open');
  sidebarToggle.setAttribute('aria-expanded', String(isOpen));
});

function setDesktopSidebarMini(isMini) {
  document.body.classList.toggle('sidebar-mini', isMini);
  syncSidebarToggleState();
}

sidebarExpand?.addEventListener('click', () => setDesktopSidebarMini(false));
sidebarCollapse?.addEventListener('click', () => setDesktopSidebarMini(true));
sidebarBackdrop?.addEventListener('click', closeMobileSidebar);
document.querySelectorAll('.nav-item').forEach(button => button.addEventListener('click', () => {
  navigate(button.dataset.page);
  if (isMobileSidebarLayout()) closeMobileSidebar();
}));
document.querySelectorAll('.mobile-nav-item').forEach(button => button.addEventListener('click', () => navigate(button.dataset.page)));
document.getElementById('session-change-password').addEventListener('click', openPasswordModal);
document.getElementById('session-logout').addEventListener('click', logoutFinance);
studentForm.addEventListener('submit', saveStudent);
passwordForm.addEventListener('submit', savePasswordChange);
resetPasswordForm.addEventListener('submit', saveResetPassword);
bindDatePickerActions(studentForm);
studentModal.addEventListener('close', () => {
  addingAlumniRecord = false;
});
document.querySelectorAll('[data-close-modal]').forEach(button => button.addEventListener('click', () => studentModal.close()));
document.querySelectorAll('[data-close-password-modal]').forEach(button => button.addEventListener('click', () => passwordModal.close()));
document.querySelectorAll('[data-close-reset-modal]').forEach(button => button.addEventListener('click', () => resetPasswordModal.close()));
passwordModal.addEventListener('click', event => {
  if (event.target === passwordModal) passwordModal.close();
});
resetPasswordModal.addEventListener('click', event => {
  if (event.target === resetPasswordModal) resetPasswordModal.close();
});
document.getElementById('entry-gregorian').addEventListener('change', () => setDatePair('gregorian'));
document.getElementById('entry-hijri').addEventListener('change', () => setDatePair('hijri'));
document.getElementById('manual-date-pair').addEventListener('change', event => {
  const note = document.getElementById('entry-date-note');
  note.textContent = event.currentTarget.checked
    ? 'Mode koreksi manual aktif. Isi tanggal Hijriah manual dan pilih tanggal Masehi melalui ikon kalender sesuai kalender pondok.'
    : 'Tanggal pasangan dihitung otomatis. Hasil kalender Hijriah browser perlu diperiksa dan dapat dikoreksi manual sesuai kalender Kemenag.';
  note.className = event.currentTarget.checked ? 'field-note full-width address-warning' : 'field-note full-width';
});
document.getElementById('student-gender').addEventListener('change', updateNisCorrectionField);
document.getElementById('entry-hijri').addEventListener('change', updateNisCorrectionField);
document.getElementById('entry-gregorian').addEventListener('change', updateNisCorrectionField);
document.getElementById('student-status').addEventListener('change', () => {
  updateStatusChangeField();
  updateAlumniFieldsVisibility();
});
document.getElementById('province').addEventListener('change', () => {
  resetAddressChildren('province');
  if (document.getElementById('province').value) loadAddressOptions('regency', document.getElementById('province').value);
});
document.getElementById('regency').addEventListener('change', () => {
  resetAddressChildren('regency');
  if (document.getElementById('regency').value) loadAddressOptions('district', document.getElementById('regency').value);
});
document.getElementById('district').addEventListener('change', () => {
  resetAddressChildren('district');
  if (document.getElementById('district').value) loadAddressOptions('village', document.getElementById('district').value);
});
render();
restoreFinanceSession();
