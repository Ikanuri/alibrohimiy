'use strict';

// Fitur tambahan: pembatalan per kolom, arsip, data ganda, koorda, kartu santri, dan surat.
// Dimuat sebelum app.js. Hanya mendefinisikan fungsi; variabel app.js dipakai saat fungsi dijalankan.

const featureById = id => document.getElementById(id);

// ─── Dialog umum ─────────────────────────────────────────────────────────────

let featureModalSubmit = null;

function openFeatureModal({ eyebrow = '', title, body, submitLabel = '', danger = false, onSubmit = null }) {
  featureById('feature-modal-eyebrow').textContent = eyebrow;
  featureById('feature-modal-title').textContent = title;
  featureById('feature-modal-body').innerHTML = body;
  featureById('feature-modal-error').hidden = true;
  const submit = featureById('feature-modal-submit');
  submit.hidden = !onSubmit;
  submit.textContent = submitLabel;
  submit.className = `button ${danger ? 'button-danger' : 'button-primary'}`;
  submit.disabled = false;
  featureModalSubmit = onSubmit;
  if (!featureById('feature-modal').open) featureById('feature-modal').showModal();
}

function closeFeatureModal() {
  featureById('feature-modal').close();
}

async function submitFeatureModal(event) {
  event.preventDefault();
  if (!featureModalSubmit) return;
  const submit = featureById('feature-modal-submit');
  const error = featureById('feature-modal-error');
  error.hidden = true;
  submit.disabled = true;
  try {
    await featureModalSubmit(event.target);
  } catch (caught) {
    error.textContent = caught.message;
    error.hidden = false;
  } finally {
    submit.disabled = false;
  }
}

async function featureAction(work) {
  try {
    await work();
  } catch (error) {
    window.alert(error.message);
  }
}

// ─── Gambar ──────────────────────────────────────────────────────────────────

async function shrinkImage(file, maxWidth, maxHeight) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Gambar tidak dapat dibaca. Gunakan berkas JPG atau PNG.');
  }
  const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => (blob ? resolve(blob) : reject(new Error('Gambar tidak dapat diproses.'))), 'image/jpeg', 0.9
  ));
}

async function uploadImage(path, blob) {
  const formData = new FormData();
  formData.append('file', blob, 'gambar.jpg');
  const response = await fetch(`/api${path}`, {
    method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': financeCsrfToken }, body: formData
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Gagal mengunggah gambar (${response.status}).`);
  return payload;
}

// ─── Log audit dan pembatalan ────────────────────────────────────────────────

const AUDIT_ACTIONS = {
  add_member: 'Tambah anggota', archive: 'Arsipkan', bulk_create_charges: 'Buat tagihan massal', change_password: 'Ganti sandi',
  cooperative_purchase: 'Belanja koperasi', create: 'Tambah', delete: 'Hapus', delete_history: 'Hapus riwayat', import: 'Impor Excel',
  issue_pin_activation: 'Terbitkan aktivasi PIN', login: 'Masuk', logout: 'Keluar', promote_class: 'Naik kelas massal',
  promote_selected_students: 'Naik kelas (dipilih)', remove_from_schedule: 'Hapus ujian', remove_member: 'Keluarkan anggota',
  rename: 'Ganti nama', replace_member: 'Ganti anggota', reset_password: 'Reset sandi', restore: 'Pulihkan dari arsip',
  revert: 'Pembatalan', set_student_pin: 'Atur PIN', update: 'Ubah', update_family_card_verification: 'Periksa KK',
  update_image: 'Ganti gambar', update_members: 'Atur anggota', update_photo: 'Ganti foto', update_regions: 'Atur wilayah'
};
const AUDIT_ENTITIES = {
  app_user: 'Akun admin', card_template: 'Template kartu', class_group: 'Rombongan kelas', class_level: 'Tingkatan kelas', exam: 'Ujian',
  exam_score: 'Nilai', fan_weights: 'Bobot fan', fee_type: 'Tarif', finance_policy: 'Tahun pelajaran', koorda: 'Koorda',
  letter_template: 'Template surat', payment: 'Pembayaran', room: 'Kamar', savings_transaction: 'Tabungan', student: 'Santri/alumni',
  student_charge: 'Tagihan', student_family: 'Keluarga', student_placements: 'Riwayat kelas/kamar', student_residences: 'Riwayat alamat',
  teacher_comment: 'Komentar'
};
const AUDIT_TABLES = {
  students: 'santri/alumni', student_residences: 'riwayat alamat', student_placement_history: 'riwayat kelas/kamar',
  student_promotions: 'catatan naik kelas', class_groups: 'rombongan kelas', class_levels: 'tingkatan kelas', rooms: 'kamar',
  fan_weights: 'bobot fan', exams: 'ujian', exam_participants: 'peserta ujian', exam_scores: 'nilai', teacher_comments: 'komentar',
  finance_policies: 'tahun pelajaran', fee_types: 'tarif', student_families: 'keluarga', student_family_members: 'anggota keluarga',
  student_charges: 'tagihan', payments: 'pembayaran', savings_transactions: 'transaksi tabungan', app_users: 'akun admin',
  koorda: 'koorda', koorda_regions: 'wilayah koorda', koorda_members: 'anggota koorda', card_templates: 'template kartu',
  letter_templates: 'template surat'
};
const AUDIT_COLUMNS = {
  academic_end: 'Akhir tahun pelajaran', academic_start: 'Awal tahun pelajaran', adjustment_reason: 'Alasan penyesuaian',
  alumni_contact: 'Kontak alumni', amount: 'Nominal', amount_due: 'Nominal tagihan', amount_waived: 'Potongan', archived_at: 'Diarsipkan',
  background_file: 'Gambar latar', birth_date: 'Tanggal lahir', birth_place: 'Tempat lahir', body: 'Isi', category: 'Kategori',
  class_level: 'Kelas', class_section: 'Rombongan', core_percent: 'Bobot pokok', current_address: 'Alamat sekarang',
  current_district: 'Kecamatan sekarang', current_province: 'Provinsi sekarang', current_regency: 'Kabupaten sekarang',
  current_village: 'Desa sekarang', departure_date: 'Tanggal boyong', departure_is_estimate: 'Tanggal boyong perkiraan',
  display_name: 'Nama tampilan', district: 'Kecamatan', due_date: 'Jatuh tempo', entry_gregorian: 'Tanggal masuk', entry_hijri: 'Tanggal masuk Hijriah',
  exam_date: 'Tanggal ujian', exam_type: 'Jenis ujian', family_card_note: 'Catatan KK', family_card_status: 'Status KK', family_name: 'Nama keluarga',
  father_name: 'Nama ayah', gender: 'Jenis kelamin', hamlet: 'Dusun', is_active: 'Aktif', is_deceased: 'Sudah wafat', koorda_id: 'Koorda',
  layout: 'Tata letak', letterhead_file: 'Kop surat', manual_override: 'Nominal khusus', mother_name: 'Nama ibu', name: 'Nama', nik: 'NIK',
  nis: 'No. Induk', non_core_percent: 'Bobot non-pokok', note: 'Catatan', paper: 'Kertas', parent_contact: 'Kontak orang tua', photo_file: 'Foto',
  province: 'Provinsi', regency: 'Kabupaten', role: 'Peran', room: 'Kamar', score: 'Nilai', sibling_discount_percent: 'Diskon saudara (%)',
  signatures: 'Tanda tangan', sort_order: 'Urutan', status: 'Status', subject_name: 'Materi', village: 'Desa', voided_at: 'Dibatalkan'
};
// Kolom teknis yang selalu ikut kolom lain; tidak perlu ditampilkan.
const AUDIT_HIDDEN_COLUMNS = new Set([
  'province_code', 'regency_code', 'district_code', 'village_code', 'current_province_code', 'current_regency_code', 'current_district_code',
  'current_village_code', 'archived_by', 'voided_by', 'family_card_verified_at', 'family_card_verified_by', 'sibling_discount_eligible'
]);
const AUDIT_VALUES = {
  male: 'Putra', female: 'Putri', santri: 'Santri', alumni: 'Alumni', pending: 'Belum disetor', verified: 'Sudah disetor', needs_correction: 'Perlu diperbaiki'
};

let auditSearchQuery = '';
let archivedStudents = [];

function auditValue(column, value) {
  if (value === null || value === undefined || value === '') return '(kosong)';
  if (['is_active', 'is_deceased', 'departure_is_estimate', 'manual_override'].includes(column)) return Number(value) ? 'Ya' : 'Tidak';
  if (['photo_file', 'background_file', 'letterhead_file'].includes(column)) return '(ada gambar)';
  if (['archived_at', 'voided_at'].includes(column)) return 'Ya';
  if (['layout', 'signatures'].includes(column)) return '(isi lama)';
  if (column === 'koorda_id') return koordaData?.koorda.find(item => item.id === value)?.name || 'koorda lain';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return formatDisplayDate(value) || String(value);
  if (column === 'role') return ROLES[value] || String(value);
  return AUDIT_VALUES[value] || String(value);
}

function auditColumnRows(columns) {
  const visible = columns.filter(item => !AUDIT_HIDDEN_COLUMNS.has(item.column) && String(item.from ?? '') !== String(item.to ?? ''));
  return visible.length ? visible : columns.slice(0, 1);
}

function auditRowName(change) {
  const row = change.row || {};
  return row.name || row.family_name || row.display_name || row.receipt_number || row.student_name_snapshot || row.body || row.description || '';
}

function auditChangesHtml(event) {
  if (!event.changes.length) {
    if (event.change_count) return `${event.change_count} data berubah`;
    const metadata = Object.entries(event.metadata || {}).filter(([, value]) => value !== false && value !== null && value !== '');
    return metadata.length ? escapeHtml(formatAuditMetadata(Object.fromEntries(metadata))) : 'Tidak ada isian yang berubah';
  }
  const lines = event.changes.slice(0, 5).map(change => {
    const table = escapeHtml(AUDIT_TABLES[change.table] || change.table);
    if (change.type !== 'update') {
      const name = String(auditRowName(change)).slice(0, 80);
      return `<div>${change.type === 'insert' ? 'Ditambahkan' : 'Dihapus'}: ${table}${name ? ` <b>${escapeHtml(name)}</b>` : ''}</div>`;
    }
    const columns = Object.entries(change.columns).map(([column, value]) => ({ column, ...value }));
    return auditColumnRows(columns).map(item =>
      `<div>${escapeHtml(AUDIT_COLUMNS[item.column] || item.column)}: <s>${escapeHtml(auditValue(item.column, item.from))}</s> → <b>${escapeHtml(auditValue(item.column, item.to))}</b></div>`
    ).join('');
  });
  if (event.change_count > 5) lines.push(`<div>… dan ${event.change_count - 5} data lain</div>`);
  return lines.join('');
}

function auditTitle(event) {
  const target = event.student_name || '';
  return `${AUDIT_ACTIONS[event.action] || event.action} · ${AUDIT_ENTITIES[event.entity_type] || event.entity_type}${target ? ` · ${target}` : ''}`;
}

function renderAuditPanel() {
  const rows = adminAuditEvents.map(event => {
    const batchCount = Number(event.batch_count) || 0;
    let action = '—';
    if (event.reverted_by) action = '<span class="secondary-text">Sudah dibatalkan</span>';
    else if (event.can_revert) {
      action = `<button class="table-action table-action-danger" type="button" data-audit-revert="${event.id}">Batalkan</button>`
        + (batchCount > 1 ? `<button class="table-action table-action-danger" type="button" data-audit-revert="${event.id}" data-batch="1">Batalkan seluruh impor (${batchCount})</button>` : '');
    }
    return `<tr>
      <td>${escapeHtml(new Date(event.created_at).toLocaleString('id-ID'))}</td>
      <td><span class="student-name">${escapeHtml(event.actor_name || 'Sistem')}</span><span class="secondary-text">${escapeHtml(event.actor_email || '')}</span></td>
      <td>${escapeHtml(AUDIT_ACTIONS[event.action] || event.action)}</td>
      <td>${escapeHtml(AUDIT_ENTITIES[event.entity_type] || event.entity_type)}${event.student_name ? `<span class="secondary-text">${escapeHtml(event.student_name)} · ${escapeHtml(event.student_nis)}</span>` : ''}</td>
      <td class="audit-meta">${auditChangesHtml(event)}</td>
      <td><div class="inline-actions">${action}</div></td>
    </tr>`;
  }).join('');
  const archivedRows = archivedStudents.map(student => `<tr>
      <td><span class="student-name">${escapeHtml(student.name)}</span><span class="secondary-text">${student.status === 'alumni' ? 'Alumni' : 'Santri'}</span></td>
      <td class="nis-cell">${escapeHtml(student.nis)}</td>
      <td>${escapeHtml(new Date(student.archived_at).toLocaleString('id-ID'))}</td>
      <td>${escapeHtml(student.archived_by_name || '—')}</td>
      <td><button class="table-action" type="button" data-restore-student="${escapeHtml(student.id)}">Pulihkan</button></td>
    </tr>`).join('');
  return `
    <section class="panel admin-panel-gap">
      <div class="panel-header"><div><h2>Arsip santri dan alumni</h2><p>Data yang dihapus petugas disimpan di sini beserta tagihan, tabungan, dan nilainya.</p></div></div>
      ${archivedStudents.length ? `<div class="table-wrap"><table><thead><tr><th>Nama</th><th>Nomor induk</th><th>Diarsipkan</th><th>Oleh</th><th></th></tr></thead><tbody>${archivedRows}</tbody></table></div>` : emptyState('Arsip kosong', 'Belum ada data yang dihapus.', '▤')}
    </section>
    <section class="panel admin-panel-gap">
      <div class="panel-header"><div><h2>Log audit aktivitas</h2><p>Membatalkan satu perubahan hanya mengembalikan isian yang diubah saat itu. Perubahan lain yang lebih baru tetap.</p></div></div>
      <form id="audit-search-form" class="table-tools">
        <label class="search-box"><span class="search-icon">⌕</span><input name="q" type="search" value="${escapeHtml(auditSearchQuery)}" placeholder="Cari nama santri, nomor induk, atau nama petugas..." aria-label="Cari log audit"></label>
        <button class="button button-quiet button-small" type="submit">Cari</button>
      </form>
      ${adminAuditEvents.length ? `<div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Pelaku</th><th>Aksi</th><th>Data</th><th>Rincian</th><th>Pembatalan</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('Tidak ada catatan', 'Belum ada aktivitas yang cocok.', '▤')}
      ${adminAuditHasMore ? '<div class="panel-body"><button class="button button-quiet" type="button" data-audit-more>Muat lebih banyak</button></div>' : ''}
    </section>`;
}

async function reloadAfterRevert() {
  financeDataLoaded = false;
  adminUsersLoaded = false;
  koordaData = null;
  documentsLoaded = false;
  await loadAppData();
  await loadAdminData();
}

function openRevertModal(eventId, wholeBatch) {
  const event = adminAuditEvents.find(item => String(item.id) === String(eventId));
  if (!event) return;
  const send = async (decisions = {}, acknowledge = false) => {
    try {
      await financeApi(`/admin/audit/${encodeURIComponent(eventId)}/revert`, {
        method: 'POST', body: { batch: wholeBatch, decisions, acknowledge }
      });
    } catch (error) {
      if (error.status === 409 && (error.details?.conflicts || error.details?.warnings)) {
        openRevertConflictModal(event, error.details, send, decisions);
        return;
      }
      throw error;
    }
    closeFeatureModal();
    await reloadAfterRevert();
  };
  openFeatureModal({
    eyebrow: 'BATALKAN PERUBAHAN',
    title: wholeBatch ? `Batalkan seluruh impor (${event.batch_count} data)` : auditTitle(event),
    body: `<p>${escapeHtml(new Date(event.created_at).toLocaleString('id-ID'))} oleh ${escapeHtml(event.actor_name || 'Sistem')}</p>
      <div class="audit-meta">${wholeBatch ? 'Semua data yang ditambahkan oleh impor ini akan dipindahkan ke arsip.' : auditChangesHtml(event)}</div>
      <p class="secondary-text section-spaced">Pembatalan ini juga tercatat, jadi bisa dibatalkan lagi.</p>`,
    submitLabel: 'Batalkan perubahan',
    danger: true,
    onSubmit: () => send()
  });
}

function openRevertConflictModal(event, { conflicts = [], warnings = [] }, send, previousDecisions) {
  const conflictHtml = conflicts.map((conflict, index) => `
    <fieldset class="revert-conflict">
      <legend>${escapeHtml(conflict.label)}</legend>
      <div class="table-wrap"><table><thead><tr><th>Isian</th><th>Sebelum</th><th>Sesudah</th><th>Sekarang</th></tr></thead><tbody>
        ${conflict.columns.filter(item => !AUDIT_HIDDEN_COLUMNS.has(item.column)).map(item => `<tr>
          <td>${escapeHtml(AUDIT_COLUMNS[item.column] || item.column)}</td>
          <td>${escapeHtml(auditValue(item.column, item.from))}</td>
          <td>${escapeHtml(auditValue(item.column, item.to))}</td>
          <td><b>${escapeHtml(auditValue(item.column, item.now))}</b></td></tr>`).join('')}
      </tbody></table></div>
      <label class="date-manual-toggle"><input type="radio" name="conflict-${index}" value="keep" checked><span>Biarkan nilai sekarang</span></label>
      <label class="date-manual-toggle"><input type="radio" name="conflict-${index}" value="restore"><span>Kembalikan ke nilai sebelum</span></label>
    </fieldset>`).join('');
  openFeatureModal({
    eyebrow: 'PERIKSA DULU',
    title: auditTitle(event),
    body: `${warnings.map(text => `<div class="role-note address-warning">${escapeHtml(text)}</div>`).join('')}
      ${conflicts.length ? `<p>Isian berikut sudah diubah lagi sesudah catatan ini. Pilih nilai yang dipakai.</p>${conflictHtml}` : ''}`,
    submitLabel: 'Lanjutkan pembatalan',
    danger: true,
    onSubmit: form => {
      const decisions = { ...previousDecisions };
      conflicts.forEach((conflict, index) => { decisions[conflict.id] = form.elements[`conflict-${index}`].value; });
      return send(decisions, true);
    }
  });
}

// ─── Data ganda ──────────────────────────────────────────────────────────────

function duplicateListHtml(duplicates) {
  return `<ul class="duplicate-list">${duplicates.map(item => `<li><b>${escapeHtml(item.name)}</b> · ${escapeHtml(item.nis)} · ${item.status === 'alumni' ? 'Alumni' : 'Santri'}${Number(item.is_archived) ? ' (di arsip)' : ''}
    <span class="secondary-text">Lahir ${escapeHtml(formatDisplayDate(item.birth_date) || '—')} · Ayah ${escapeHtml(item.father_name || '—')} · Desa ${escapeHtml(item.village || '—')}</span></li>`).join('')}</ul>`;
}

/** Mengembalikan true bila pengguna memilih tetap menyimpan; pilihan "Buka" menutup formulir. */
function askDuplicate(duplicates) {
  return new Promise(resolve => {
    const openable = duplicates.filter(item => students.some(student => student.id === item.id));
    openFeatureModal({
      eyebrow: 'MUNGKIN DATA GANDA',
      title: 'Orang ini mungkin sudah tercatat',
      body: `${duplicateListHtml(duplicates)}
        <div class="inline-actions">${openable.map(item => `<button class="button button-quiet button-small" type="button" data-open-duplicate="${escapeHtml(item.id)}">Buka data ${escapeHtml(item.nis)}</button>`).join('')}</div>`,
      submitLabel: 'Tetap simpan sebagai orang berbeda',
      onSubmit: () => { resolve(true); closeFeatureModal(); }
    });
    featureById('feature-modal').addEventListener('close', () => resolve(false), { once: true });
  });
}

/** Impor santri maupun alumni. Baris yang mirip baru disimpan setelah dikonfirmasi. */
async function importExcelFile(file, confirmRows = []) {
  if (!file) return;
  const modal = featureById('import-result-modal');
  const body = featureById('import-result-body');
  body.innerHTML = '<p class="secondary-text">Sedang memproses file...</p>';
  if (!modal.open) modal.showModal();
  try {
    const formData = new FormData();
    formData.append('file', file);
    if (confirmRows.length) formData.append('confirmRows', confirmRows.join(','));
    const response = await fetch('/api/students/import', {
      method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': financeCsrfToken }, body: formData
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Gagal import (${response.status}).`);
    if (!Array.isArray(payload.results)) {
      throw new Error('Respons server tidak berisi daftar hasil impor. Periksa apakah backend PHP yang terbaru sudah berjalan, lalu coba lagi.');
    }
    const duplicates = payload.results.filter(item => item.status === 'duplicate');
    const rows = payload.results.map(item => {
      const pill = { ok: ['status-active', 'Berhasil'], duplicate: ['status-alumni', 'Mirip'] }[item.status] || ['status-inactive', 'Gagal'];
      const note = item.status === 'duplicate'
        ? `<label><input type="checkbox" data-confirm-row="${item.row}"> Tetap simpan</label>${duplicateListHtml(item.possibleDuplicates)}`
        : escapeHtml(item.message || '—');
      return `<tr><td>${item.row}</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.nis || '—')}</td><td><span class="status-pill ${pill[0]}">${pill[1]}</span></td><td>${note}</td></tr>`;
    }).join('');
    body.innerHTML = `
      <p><strong>${payload.successCount}</strong> data ditambahkan, <strong>${duplicates.length}</strong> mirip data yang sudah ada (belum disimpan), <strong>${payload.errorCount}</strong> baris gagal.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Baris</th><th>Nama</th><th>No. Induk</th><th>Status</th><th>Keterangan</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      ${duplicates.length ? '<div class="inline-actions section-spaced"><button class="button button-quiet button-small" type="button" data-import-check-all>Centang semua yang mirip</button><button class="button button-primary button-small" type="button" data-import-confirm>Simpan yang dicentang</button></div>' : ''}`;
    body.querySelector('[data-import-check-all]')?.addEventListener('click', () => {
      body.querySelectorAll('[data-confirm-row]').forEach(input => { input.checked = true; });
    });
    body.querySelector('[data-import-confirm]')?.addEventListener('click', () => {
      const chosen = [...body.querySelectorAll('[data-confirm-row]:checked')].map(input => input.dataset.confirmRow);
      if (chosen.length) importExcelFile(file, chosen);
      else window.alert('Centang dulu baris yang ingin disimpan.');
    });
    if (payload.successCount > 0) await loadAppData();
  } catch (error) {
    body.innerHTML = `<p class="address-warning">${escapeHtml(error.message)}</p>`;
  }
}

// ─── Formulir santri: alamat sekarang dan foto ───────────────────────────────

const CURRENT_ADDRESS_LEVELS = ['province', 'regency', 'district', 'village'];
let currentAddressToken = 0;
let studentPhotoAction = null; // { blob } untuk ganti, { remove: true } untuk hapus

const currentAddressSelect = level => featureById(`current-${level}`);

function resetCurrentAddress(fromLevel) {
  CURRENT_ADDRESS_LEVELS.slice(CURRENT_ADDRESS_LEVELS.indexOf(fromLevel)).forEach(level => {
    currentAddressSelect(level).replaceChildren(new Option('—', ''));
    currentAddressSelect(level).disabled = true;
  });
}

async function loadCurrentAddressLevel(level, parentCode, selected = {}, token = currentAddressToken) {
  const select = currentAddressSelect(level);
  select.replaceChildren(new Option('Memuat...', ''));
  let items = [];
  try {
    items = (await getAddressList(level, parentCode)).items;
  } catch (error) {
    if (token === currentAddressToken) featureById('current-address-status').textContent = error.message;
  }
  if (token !== currentAddressToken) return null;
  select.replaceChildren(new Option('(tidak diisi)', ''), ...items.map(item => new Option(item.name, item.code)));
  const match = matchAddressItem(items, selected.code, selected.name);
  if (match) select.value = match.code;
  else if (selected.name) {
    // Nama dari impor Excel yang tidak ada di daftar tetap dipertahankan.
    select.add(new Option(selected.name, selected.code || 'lama'));
    select.value = selected.code || 'lama';
  }
  select.disabled = false;
  return match;
}

async function populateCurrentAddress(student) {
  const token = ++currentAddressToken;
  featureById('current-address-status').textContent = 'Kosongkan jika belum diketahui; koorda memakai alamat asal sebagai perkiraan.';
  featureById('current-address').value = student?.currentAddress || '';
  resetCurrentAddress('province');
  // Isi dulu nilai tersimpan, supaya menyimpan sebelum daftar selesai dimuat tidak menghapus alamat.
  CURRENT_ADDRESS_LEVELS.forEach(level => {
    const name = student?.[currentField(level)];
    if (name) currentAddressSelect(level).replaceChildren(new Option(name, student[`${currentField(level)}Code`] || 'lama'));
  });
  let parentCode = null;
  for (const level of CURRENT_ADDRESS_LEVELS) {
    const match = await loadCurrentAddressLevel(level, parentCode, {
      code: student?.[`${currentField(level)}Code`], name: student?.[currentField(level)]
    }, token);
    if (!match) return;
    parentCode = match.code;
  }
}

function currentField(level) {
  return `current${level[0].toUpperCase()}${level.slice(1)}`;
}

function currentAddressValues() {
  const values = { currentAddress: featureById('current-address').value.trim() };
  CURRENT_ADDRESS_LEVELS.forEach(level => {
    const option = currentAddressSelect(level).selectedOptions[0];
    const filled = Boolean(option?.value);
    values[currentField(level)] = filled ? option.text : '';
    values[`${currentField(level)}Code`] = filled && option.value !== 'lama' ? option.value : '';
  });
  return values;
}

function changeCurrentAddress(level) {
  const next = CURRENT_ADDRESS_LEVELS[CURRENT_ADDRESS_LEVELS.indexOf(level) + 1];
  if (!next) return;
  const token = ++currentAddressToken;
  resetCurrentAddress(next);
  const code = currentAddressSelect(level).value;
  if (code && code !== 'lama') loadCurrentAddressLevel(next, code, {}, token);
}

function studentPhotoUrl(student) {
  return `/api/students/${encodeURIComponent(student.id)}/photo?v=${encodeURIComponent(student.photoVersion)}`;
}

function setStudentPhotoPreview(url) {
  featureById('student-photo-preview').innerHTML = url ? `<img src="${escapeHtml(url)}" alt="Foto santri">` : '<span class="secondary-text">Belum ada foto</span>';
  featureById('student-photo-remove').hidden = !url;
}

function prepareStudentExtras(student) {
  studentPhotoAction = null;
  featureById('student-photo-wrap').hidden = !['superadmin', 'secretary'].includes(activeRole);
  featureById('student-photo-input').value = '';
  setStudentPhotoPreview(student?.hasPhoto ? studentPhotoUrl(student) : '');
  featureById('departure-is-estimate').checked = Boolean(student?.departureIsEstimate);
  populateCurrentAddress(student);
}

async function chooseStudentPhoto(file) {
  if (!file) return;
  const blob = await shrinkImage(file, 600, 800);
  studentPhotoAction = { blob };
  setStudentPhotoPreview(URL.createObjectURL(blob));
}

/** Dipanggil sesudah data tersimpan. Mengembalikan data santri terbaru. */
async function saveStudentPhoto(student) {
  if (!studentPhotoAction) return student;
  const path = `/students/${encodeURIComponent(student.id)}/photo`;
  try {
    const result = studentPhotoAction.blob
      ? await uploadImage(path, studentPhotoAction.blob)
      : (student.hasPhoto ? await financeApi(path, { method: 'DELETE' }) : null);
    return result ? mapApiStudent(result.student) : student;
  } catch (error) {
    window.alert(`Data sudah tersimpan, tetapi fotonya gagal disimpan: ${error.message}`);
    return student;
  } finally {
    studentPhotoAction = null;
  }
}

// ─── Koorda ──────────────────────────────────────────────────────────────────

let alumniTab = 'list';
let alumniFilterKoorda = '';
let koordaData = null;
let koordaLoading = false;
let koordaError = '';
let koordaOpenRegions = new Set();
let koordaCheckedRegions = new Set();
let koordaCheckedMembers = new Set();
let koordaViewing = '';

const canManageKoorda = () => ['superadmin', 'alumni'].includes(activeRole);

function resetFeatureState() {
  auditSearchQuery = '';
  archivedStudents = [];
  alumniTab = 'list';
  alumniFilterKoorda = '';
  koordaData = null;
  koordaError = '';
  koordaOpenRegions = new Set();
  koordaCheckedRegions = new Set();
  koordaCheckedMembers = new Set();
  koordaViewing = '';
  cardTemplates = [];
  letterTemplates = [];
  documentsLoaded = false;
  documentsError = '';
  cardDraft = null;
  letterDraft = null;
  cardSelectedIds = new Set();
  letterStudentId = '';
  letterValues = {};
}

async function loadKoorda() {
  if (koordaLoading || !canManageKoorda()) return;
  koordaLoading = true;
  koordaError = '';
  try {
    koordaData = await financeApi('/koorda');
  } catch (error) {
    koordaError = error.message;
  } finally {
    koordaLoading = false;
    if (activePage === 'alumni') render();
  }
}

function koordaMatches(student, wanted) {
  if (!wanted || !koordaData) return true;
  return (koordaData.assignments[student.id]?.koordaId || 'none') === wanted;
}

function koordaOptions(selected, first) {
  return `${first}${(koordaData?.koorda || []).map(item => `<option value="${escapeHtml(item.id)}" ${item.id === selected ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}`;
}

function koordaFilterControl() {
  if (!canManageKoorda() || !koordaData) return '';
  return `<label class="sort-control"><span>Koorda</span><select id="alumni-filter-koorda">${koordaOptions(alumniFilterKoorda, '<option value="">Semua koorda</option>')}<option value="none" ${alumniFilterKoorda === 'none' ? 'selected' : ''}>Belum masuk koorda</option></select></label>`;
}

function alumniTabs() {
  if (!canManageKoorda()) return '';
  return `<div class="education-tabs" role="tablist" aria-label="Bagian alumni">
    <button class="education-tab ${alumniTab === 'list' ? 'active' : ''}" type="button" data-alumni-tab="list">Data alumni</button>
    <button class="education-tab ${alumniTab === 'koorda' ? 'active' : ''}" type="button" data-alumni-tab="koorda">Daftar koorda</button>
  </div>`;
}

function koordaRegionRows() {
  const byKey = new Map(koordaData.regions.map(region => [region.key, region]));
  const names = new Map(koordaData.koorda.map(item => [item.id, item.name]));
  const parentsOf = key => key.split('/').map((_part, index, parts) => parts.slice(0, index).join('/')).filter(Boolean);
  return koordaData.regions
    .filter(region => parentsOf(region.key).every(parent => koordaOpenRegions.has(parent)))
    .map(region => {
      const depth = region.village ? 2 : region.district ? 1 : 0;
      const isOpen = koordaOpenRegions.has(region.key);
      const hasChildren = koordaData.regions.some(item => item.key.startsWith(`${region.key}/`));
      const inheritedFrom = parentsOf(region.key).reverse().find(parent => byKey.get(parent)?.koordaId);
      const koorda = region.koordaId
        ? `<b>${escapeHtml(names.get(region.koordaId))}</b>`
        : inheritedFrom ? `<span class="secondary-text">ikut ${escapeHtml(names.get(byKey.get(inheritedFrom).koordaId))}</span>` : '—';
      return `<tr>
        <td class="region-depth-${depth}">
          ${hasChildren ? `<button class="region-toggle" type="button" data-region-toggle="${escapeHtml(region.key)}" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Tutup' : 'Buka'} rincian">${isOpen ? '▾' : '▸'}</button>` : '<span class="region-toggle"></span>'}
          <label><input type="checkbox" data-region-check="${escapeHtml(region.key)}" ${koordaCheckedRegions.has(region.key) ? 'checked' : ''}> ${escapeHtml(region.village || region.district || region.regency)}</label>
        </td>
        <td>${region.count}</td><td>${koorda}</td></tr>`;
    }).join('');
}

function renderKoordaPage() {
  if (!koordaData) {
    if (!koordaLoading && !koordaError) loadKoorda();
    return koordaError
      ? `<div class="role-note address-warning" role="alert">${escapeHtml(koordaError)} <button class="table-action" type="button" data-koorda-retry>Coba lagi</button></div>`
      : '<div class="role-note">Memuat daftar koorda...</div>';
  }
  const counts = new Map();
  const estimates = new Map();
  Object.values(koordaData.assignments).forEach(item => {
    const key = item.koordaId || 'none';
    counts.set(key, (counts.get(key) || 0) + 1);
    if (item.isEstimate) estimates.set(key, (estimates.get(key) || 0) + 1);
  });
  const row = (id, name, manage) => `<tr ${koordaViewing === id ? 'class="row-selected"' : ''}>
    <td>${name}</td><td>${counts.get(id) || 0}</td><td>${estimates.get(id) || 0}</td>
    <td><div class="inline-actions">
      <button class="table-action" type="button" data-koorda-view="${escapeHtml(id)}">Lihat anggota</button>
      <button class="table-action" type="button" data-koorda-export="${escapeHtml(id)}">Ekspor</button>
      ${manage ? `<button class="table-action" type="button" data-koorda-rename="${escapeHtml(id)}">Ubah nama</button><button class="table-action table-action-danger" type="button" data-koorda-delete="${escapeHtml(id)}">Hapus</button>` : ''}
    </div></td></tr>`;
  const viewingName = koordaViewing === 'none' ? 'Belum masuk koorda' : koordaData.koorda.find(item => item.id === koordaViewing)?.name;
  const members = viewingName ? students.filter(student => student.status === 'alumni' && koordaMatches(student, koordaViewing)) : [];
  const memberRows = members.map(student => {
    const assignment = koordaData.assignments[student.id];
    const prefix = assignment?.isEstimate === false ? 'current' : '';
    const pick = level => student[prefix ? currentField(level) : level];
    return `<tr><td><label><input type="checkbox" data-member-check="${escapeHtml(student.id)}" ${koordaCheckedMembers.has(student.id) ? 'checked' : ''}> ${escapeHtml(student.name)}</label></td>
      <td class="nis-cell">${escapeHtml(student.nis)}</td>
      <td>${escapeHtml([pick('village'), pick('district'), pick('regency')].filter(Boolean).join(', ') || '—')}</td>
      <td>${prefix ? 'Alamat sekarang' : 'Alamat asal (perkiraan)'}</td>
      <td>${assignment?.source === 'manual' ? 'Dipindah manual' : assignment?.source === 'region' ? 'Otomatis' : '—'}</td></tr>`;
  }).join('');
  const target = koordaOptions('', '<option value="">Pilih koorda...</option>');
  return `
    <section class="panel">
      <div class="panel-header"><div><h2>Daftar koorda</h2><p>Jumlah alumni dihitung otomatis dari pembagian wilayah di bawah.</p></div>
        <button class="button button-quiet button-small" type="button" data-koorda-export="all">⬇ Ekspor semua</button></div>
      <form id="koorda-create-form" class="table-tools"><label class="search-box"><input name="name" required maxlength="120" placeholder="Nama koorda baru, misalnya Pragaan Barat" aria-label="Nama koorda baru"></label>
        <button class="button button-primary button-small" type="submit">Tambah koorda</button></form>
      <div class="table-wrap"><table><thead><tr><th>Koorda</th><th>Jumlah alumni</th><th>Alamat perkiraan</th><th></th></tr></thead><tbody>
        ${koordaData.koorda.map(item => row(item.id, `<b>${escapeHtml(item.name)}</b>`, true)).join('')}
        ${row('none', 'Belum masuk koorda', false)}
      </tbody></table></div>
    </section>
    ${viewingName ? `<section class="panel admin-panel-gap" id="koorda-members">
      <div class="panel-header"><div><h2>Anggota: ${escapeHtml(viewingName)}</h2><p>${members.length} alumni. Pindahkan orang tertentu jika tidak mengikuti wilayahnya.</p></div></div>
      ${members.length ? `<div class="table-tools"><select data-member-target aria-label="Koorda tujuan">${target}<option value="auto">Ikuti wilayah (otomatis)</option></select>
        <button class="button button-primary button-small" type="button" data-members-move>Pindahkan yang dicentang</button></div>
        <div class="table-wrap table-scroll"><table><thead><tr><th>Nama</th><th>Nomor induk</th><th>Alamat</th><th>Sumber alamat</th><th>Cara masuk</th></tr></thead><tbody>${memberRows}</tbody></table></div>` : emptyState('Belum ada anggota', 'Masukkan wilayah ke koorda ini lewat tabel pembagian wilayah.', '◎')}
    </section>` : ''}
    <section class="panel admin-panel-gap">
      <div class="panel-header"><div><h2>Pembagian wilayah</h2><p>Centang kabupaten, kecamatan, atau desa, lalu masukkan ke koorda. Pengaturan yang paling rinci yang dipakai: desa mengalahkan kecamatan, kecamatan mengalahkan kabupaten.</p></div></div>
      ${koordaData.regions.length ? `<div class="table-tools"><select data-region-target aria-label="Koorda tujuan wilayah">${target}<option value="clear">Kosongkan (ikut wilayah di atasnya)</option></select>
        <button class="button button-primary button-small" type="button" data-regions-move>Masukkan yang dicentang</button></div>
        <div class="table-wrap"><table><thead><tr><th>Wilayah</th><th>Alumni</th><th>Koorda</th></tr></thead><tbody>${koordaRegionRows()}</tbody></table></div>` : emptyState('Belum ada wilayah', 'Wilayah muncul dari alamat alumni yang sudah tercatat.', '◎')}
    </section>`;
}

async function saveKoorda(path, method, body) {
  await financeApi(path, { method, body });
  koordaData = null;
  await loadKoorda();
}

// ─── Kartu santri dan surat ──────────────────────────────────────────────────

let documentsTab = 'cards';
let documentsLoaded = false;
let documentsLoading = false;
let documentsError = '';
let cardTemplates = [];
let letterTemplates = [];
let cardDraft = null;
let cardFilter = { gender: 'all', classLevel: '', room: '', q: '' };
let cardSelectedIds = new Set();
let cardPaper = 'A4';
let letterDraft = null;
let letterStudentId = '';
let letterValues = {};

const PAPERS = { A4: { width: 210, height: 297 }, folio: { width: 215, height: 330 } };
const CARD_FIELDS = { photo: 'Foto', name: 'Nama', nis: 'No. Induk', birth: 'Tetala', father: 'Nama ayah', mother: 'Nama ibu', address: 'Alamat', qr: 'QR' };
const CARD_DEFAULT_LAYOUT = {
  widthMm: 85.6, heightMm: 54,
  photo: { visible: true, x: 72, y: 22, widthMm: 21, heightMm: 28 },
  name: { visible: true, x: 5, y: 28, fontPt: 11, bold: true, color: '#000000' },
  nis: { visible: true, x: 5, y: 39, fontPt: 9, bold: false, color: '#000000' },
  birth: { visible: true, x: 5, y: 50, fontPt: 8, bold: false, color: '#000000', label: 'Tetala:' },
  father: { visible: true, x: 5, y: 60, fontPt: 8, bold: false, color: '#000000', label: 'Ayah:' },
  mother: { visible: true, x: 5, y: 70, fontPt: 8, bold: false, color: '#000000', label: 'Ibu:' },
  address: { visible: true, x: 5, y: 78, fontPt: 8, bold: false, color: '#000000', label: 'Alamat:', widthPct: 66 },
  qr: { visible: true, x: 75, y: 75, sizeMm: 12 }
};
const LETTER_FIELDS = {
  nama: 'Nama', nis: 'No. Induk', kelas: 'Kelas', kamar: 'Kamar', alamat: 'Alamat', tempat_lahir: 'Tempat lahir', tanggal_lahir: 'Tanggal lahir',
  nama_ayah: 'Nama ayah', nama_ibu: 'Nama ibu', kontak_orang_tua: 'Kontak orang tua', tanggal_hari_ini: 'Tanggal hari ini'
};

const newCardDraft = () => ({ id: '', name: '', background_version: null, layout: structuredClone(CARD_DEFAULT_LAYOUT) });
/** Template yang disimpan sebelum ada isian baru: isian itu disembunyikan agar desain lama tidak berubah. */
function completeCardTemplate(template) {
  for (const [key, field] of Object.entries(CARD_DEFAULT_LAYOUT)) {
    if (typeof field === 'object') template.layout[key] ??= { ...field, visible: false };
  }
  return template;
}

const newLetterDraft = () => ({
  id: '', name: '', paper: 'A4', letterhead_version: null, signatures: [{ role: 'Ketua Pengurus', name: '' }],
  body: '# SURAT KETERANGAN\n# Nomor: {nomor_surat}\n\nYang bertanda tangan di bawah ini menerangkan bahwa:\n\nNama: {nama}\nNo. Induk: {nis}\nKelas: {kelas}\nAlamat: {alamat}\n\nadalah benar santri Pondok Pesantren Al-Ibrohimiy.\nSurat ini dibuat untuk keperluan {keperluan}.\n\nSumenep, {tanggal_hari_ini}'
});

async function loadDocuments() {
  if (documentsLoading) return;
  documentsLoading = true;
  documentsError = '';
  try {
    const [cards, letters] = await Promise.all([financeApi('/card-templates'), financeApi('/letter-templates')]);
    cardTemplates = cards.templates.map(completeCardTemplate);
    letterTemplates = letters.templates;
    documentsLoaded = true;
    cardDraft = structuredClone(cardTemplates.find(item => item.id === cardDraft?.id) || cardTemplates[0] || newCardDraft());
    letterDraft = structuredClone(letterTemplates.find(item => item.id === letterDraft?.id) || letterTemplates[0] || newLetterDraft());
  } catch (error) {
    documentsError = error.message;
  } finally {
    documentsLoading = false;
    if (activePage === 'documents') render();
  }
}

function renderDocuments() {
  if (!documentsLoaded && !documentsLoading && !documentsError) loadDocuments();
  const heading = pageHeading('SEKRETARIAT', 'Kartu dan surat', 'Atur template sendiri, lalu cetak dari browser.');
  if (documentsError) return `${heading}<div class="role-note address-warning" role="alert">${escapeHtml(documentsError)} <button class="table-action" type="button" data-documents-retry>Coba lagi</button></div>`;
  if (!documentsLoaded) return `${heading}<div class="role-note">Memuat template...</div>`;
  return `${heading}
    <div class="education-tabs" role="tablist" aria-label="Bagian kartu dan surat">
      <button class="education-tab ${documentsTab === 'cards' ? 'active' : ''}" type="button" data-documents-tab="cards">Kartu santri</button>
      <button class="education-tab ${documentsTab === 'letters' ? 'active' : ''}" type="button" data-documents-tab="letters">Surat</button>
    </div>
    ${documentsTab === 'cards' ? renderCardsTab() : renderLettersTab()}`;
}

function cardHtml(template, student, { editable = false } = {}) {
  const layout = template.layout;
  const position = field => `left:${Number(field.x)}%;top:${Number(field.y)}%;`;
  const attributes = key => (editable ? `data-card-field="${key}" tabindex="0" role="button" aria-label="Geser ${CARD_FIELDS[key]}"` : '');
  const text = (key, value) => {
    const field = layout[key];
    const content = field.label ? `${field.label} ${value}` : value;
    return field.visible ? `<div class="card-field card-text" ${attributes(key)} style="${position(field)}font-size:${Number(field.fontPt)}pt;font-weight:${field.bold ? 700 : 400};color:${escapeHtml(field.color)};max-width:${Math.min(100 - Number(field.x), Number(field.widthPct ?? 100))}%">${escapeHtml(content)}</div>` : '';
  };
  const photoSize = `width:${Number(layout.photo.widthMm)}mm;height:${Number(layout.photo.heightMm)}mm;`;
  let photo = '';
  if (layout.photo.visible && student.hasPhoto) {
    photo = `<img class="card-field card-photo" ${attributes('photo')} draggable="false" style="${position(layout.photo)}${photoSize}" src="${escapeHtml(studentPhotoUrl(student))}" alt="">`;
  } else if (layout.photo.visible && editable) {
    photo = `<div class="card-field card-photo-empty" ${attributes('photo')} style="${position(layout.photo)}${photoSize}">FOTO</div>`;
  }
  const qrSize = `width:${Number(layout.qr.sizeMm)}mm;height:${Number(layout.qr.sizeMm)}mm;`;
  const qr = !layout.qr.visible ? '' : student.id
    ? `<img class="card-field" ${attributes('qr')} draggable="false" style="${position(layout.qr)}${qrSize}" src="/api/finance/students/${encodeURIComponent(student.id)}/qr" alt="">`
    : `<div class="card-field card-photo-empty" ${attributes('qr')} style="${position(layout.qr)}${qrSize}">QR</div>`;
  return `<div class="id-card" style="width:${Number(layout.widthMm)}mm;height:${Number(layout.heightMm)}mm">
    ${template.background_version ? `<img class="card-background" draggable="false" src="/api/card-templates/${encodeURIComponent(template.id)}/image?v=${encodeURIComponent(template.background_version)}" alt="">` : ''}
    ${photo}${text('name', student.name)}${text('nis', student.nis)}
    ${text('birth', [student.birthPlace, longDate(student.birthDate)].filter(Boolean).join(', ') || '-')}
    ${text('address', [student.hamlet, student.village, student.district, student.regency].filter(Boolean).join(', ') || '-')}
    ${text('father', student.fatherName || '-')}${text('mother', student.motherName || '-')}${qr}
  </div>`;
}

function cardStudents() {
  const query = cardFilter.q.trim().toLocaleLowerCase('id');
  return students.filter(student => student.status === 'santri'
    && (cardFilter.gender === 'all' || student.gender === cardFilter.gender)
    && (!cardFilter.classLevel || student.classLevel === cardFilter.classLevel)
    && (!cardFilter.room || student.room === cardFilter.room)
    && (!query || `${student.name} ${student.nis}`.toLocaleLowerCase('id').includes(query)))
    .sort((a, b) => compareStudentText(a.name, b.name));
}

function cardStudentRows() {
  return cardStudents().map(student => `<tr><td><label><input type="checkbox" data-card-student="${escapeHtml(student.id)}" ${cardSelectedIds.has(student.id) ? 'checked' : ''}> ${escapeHtml(student.name)}</label></td>
    <td class="nis-cell">${escapeHtml(student.nis)}</td><td>${escapeHtml(studentClass(student))}</td><td>${student.hasPhoto ? 'Ada' : 'Belum ada'}</td></tr>`).join('');
}

function cardPreviewStudent() {
  const chosen = students.find(student => cardSelectedIds.has(student.id)) || cardStudents()[0];
  return chosen || { id: '', name: 'Nama Santri', nis: '14480001', hasPhoto: false, birthPlace: 'Sumenep', birthDate: '2010-01-01', fatherName: 'Nama Ayah', motherName: 'Nama Ibu', hamlet: 'Dusun', village: 'Desa', district: 'Kecamatan', regency: 'Kabupaten' };
}

function renderCardsTab() {
  const layout = cardDraft.layout;
  const number = (path, label, value, min, max, step = 0.5) =>
    `<label class="card-number"><span>${label}</span><input type="number" data-card-input="${path}" value="${Number(value)}" min="${min}" max="${max}" step="${step}"></label>`;
  const fieldRows = Object.entries(CARD_FIELDS).map(([key, label]) => {
    const field = layout[key];
    const size = key === 'photo'
      ? number('photo.widthMm', 'Lebar (mm)', field.widthMm, 8, 80) + number('photo.heightMm', 'Tinggi (mm)', field.heightMm, 8, 80)
      : key === 'qr' ? number('qr.sizeMm', 'Ukuran (mm)', field.sizeMm, 8, 60)
        : `${number(`${key}.fontPt`, 'Huruf (pt)', field.fontPt, 4, 40)}<label class="card-number"><span>Warna</span><input type="color" data-card-input="${key}.color" value="${escapeHtml(field.color)}"></label><label class="card-check"><input type="checkbox" data-card-input="${key}.bold" ${field.bold ? 'checked' : ''}> Tebal</label>${'label' in field ? `<label class="card-number"><span>Label</span><input type="text" maxlength="20" data-card-input="${key}.label" value="${escapeHtml(field.label)}"></label>` : ''}${'widthPct' in field ? number(`${key}.widthPct`, 'Lebar teks (%)', field.widthPct, 10, 100, 1) : ''}`;
    return `<div class="card-field-row"><label class="card-check"><input type="checkbox" data-card-input="${key}.visible" ${field.visible ? 'checked' : ''}> <b>${label}</b></label>${size}</div>`;
  }).join('');
  const options = values => values.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
  const santri = students.filter(student => student.status === 'santri');
  const unique = key => [...new Set(santri.map(student => student[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  return `
    <section class="panel">
      <div class="panel-header"><div><h2>Template kartu</h2><p>Geser setiap isian dan foto langsung pada kartu. Tombol panah juga bisa dipakai.</p></div></div>
      <div class="panel-body card-editor">
        <div class="card-preview" id="card-preview">${cardHtml(cardDraft, cardPreviewStudent(), { editable: true })}</div>
        <div class="card-settings">
          <label class="field"><span>Template</span><select data-card-template><option value="" ${cardDraft.id ? '' : 'selected'}>+ Template baru</option>${cardTemplates.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === cardDraft.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label>
          <label class="field"><span>Nama template <b>*</b></span><input data-card-name maxlength="120" value="${escapeHtml(cardDraft.name)}" placeholder="Contoh: Kartu santri 2026"></label>
          <div class="card-field-row">${number('widthMm', 'Lebar kartu (mm)', layout.widthMm, 30, 200, 0.1)}${number('heightMm', 'Tinggi kartu (mm)', layout.heightMm, 30, 200, 0.1)}</div>
          ${fieldRows}
          <div class="inline-actions">
            <button class="button button-primary button-small" type="button" data-card-save>Simpan template</button><span class="saved-note" id="card-saved" role="status"></span>
            ${cardDraft.id ? `<label class="button button-quiet button-small">Unggah gambar latar<input type="file" accept="image/jpeg,image/png" data-card-background hidden></label>
              ${cardDraft.background_version ? '<button class="button button-quiet button-small" type="button" data-card-background-remove>Hapus latar</button>' : ''}
              <button class="button button-quiet button-small" type="button" data-card-delete>Hapus template</button>` : '<span class="secondary-text">Simpan dulu untuk mengunggah gambar latar.</span>'}
          </div>
        </div>
      </div>
    </section>
    <section class="panel admin-panel-gap">
      <div class="panel-header"><div><h2>Cetak kartu</h2><p>Di dialog cetak, pilih skala 100% dan ukuran kertas yang sama. Santri tanpa foto tetap bisa dicetak.</p></div></div>
      <div class="alumni-filter-bar">
        <label class="sort-control"><span>Cari</span><input type="search" data-card-filter="q" value="${escapeHtml(cardFilter.q)}" placeholder="Nama atau nomor induk"></label>
        <label class="sort-control"><span>Kelamin</span><select data-card-filter="gender"><option value="all">Semua</option><option value="male">Putra</option><option value="female">Putri</option></select></label>
        <label class="sort-control"><span>Kelas</span><select data-card-filter="classLevel"><option value="">Semua</option>${options(unique('classLevel'))}</select></label>
        <label class="sort-control"><span>Kamar</span><select data-card-filter="room"><option value="">Semua</option>${options(unique('room'))}</select></label>
        <label class="sort-control"><span>Kertas</span><select data-card-paper><option value="A4">A4</option><option value="folio">Folio (215 × 330 mm)</option></select></label>
      </div>
      <div class="table-tools"><button class="button button-quiet button-small" type="button" data-card-select-all>Pilih semua yang tampil</button>
        <button class="button button-quiet button-small" type="button" data-card-select-none>Kosongkan pilihan</button>
        <button class="button button-primary button-small" type="button" data-card-print>Cetak <span data-card-count>${cardSelectedIds.size}</span> kartu</button></div>
      <div class="table-wrap table-scroll"><table><thead><tr><th>Nama</th><th>Nomor induk</th><th>Kelas</th><th>Foto</th></tr></thead><tbody id="card-student-rows">${cardStudentRows()}</tbody></table></div>
    </section>`;
}

function afterRenderDocuments() {
  document.querySelectorAll('select[data-card-filter]').forEach(select => { select.value = cardFilter[select.dataset.cardFilter]; });
  const paper = document.querySelector('[data-card-paper]');
  if (paper) paper.value = cardPaper;
}

function refreshCardPreview() {
  const preview = featureById('card-preview');
  if (preview) preview.innerHTML = cardHtml(cardDraft, cardPreviewStudent(), { editable: true });
}

function refreshCardStudents() {
  featureById('card-student-rows').innerHTML = cardStudentRows();
  document.querySelector('[data-card-count]').textContent = cardSelectedIds.size;
}

function setCardInput(input) {
  const path = input.dataset.cardInput.split('.');
  const key = path.pop();
  const target = path.reduce((value, part) => value[part], cardDraft.layout);
  if (input.type === 'checkbox') target[key] = input.checked;
  else if (input.type === 'color' || input.type === 'text') target[key] = input.value;
  else if (input.value !== '' && input.validity.valid) target[key] = Number(input.value);
  else return;
  refreshCardPreview();
}

const clampPercent = value => Math.round(Math.min(98, Math.max(0, value)) * 100) / 100;

function startCardDrag(event) {
  const element = event.target.closest('[data-card-field]');
  if (!element) return;
  event.preventDefault();
  element.focus();
  const card = element.closest('.id-card').getBoundingClientRect();
  const field = cardDraft.layout[element.dataset.cardField];
  const start = { pointerX: event.clientX, pointerY: event.clientY, x: field.x, y: field.y };
  const move = moved => {
    field.x = clampPercent(start.x + (moved.clientX - start.pointerX) / card.width * 100);
    field.y = clampPercent(start.y + (moved.clientY - start.pointerY) / card.height * 100);
    element.style.left = `${field.x}%`;
    element.style.top = `${field.y}%`;
  };
  const stop = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', stop);
    document.removeEventListener('pointercancel', stop);
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', stop);
  document.addEventListener('pointercancel', stop);
}

function nudgeCardField(event) {
  const key = event.target.closest?.('[data-card-field]')?.dataset.cardField;
  const step = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, -0.5], ArrowDown: [0, 0.5] }[event.key];
  if (!key || !step) return;
  event.preventDefault();
  const field = cardDraft.layout[key];
  field.x = clampPercent(field.x + step[0]);
  field.y = clampPercent(field.y + step[1]);
  refreshCardPreview();
  document.querySelector(`[data-card-field="${key}"]`)?.focus();
}

async function saveTemplate(path, draft, body) {
  const result = await financeApi(draft.id ? `${path}/${encodeURIComponent(draft.id)}` : path, { method: draft.id ? 'PUT' : 'POST', body });
  return result.template;
}

function showSaved(id) {
  const note = featureById(id);
  if (note) note.textContent = '✓ Template tersimpan';
}

/** Mencetak lewat dialog browser setelah semua gambar selesai dimuat. */
async function printHtml(html, paper, marginMm) {
  const area = featureById('print-area');
  const style = document.createElement('style');
  style.textContent = `@page { size: ${PAPERS[paper].width}mm ${PAPERS[paper].height}mm; margin: ${marginMm}mm; }`;
  area.innerHTML = html;
  const failed = [];
  await Promise.all([...area.querySelectorAll('img')].map(image => image.decode().catch(() => failed.push(image))));
  if (failed.length && !window.confirm(`${failed.length} gambar gagal dimuat. Tetap cetak?`)) {
    area.innerHTML = '';
    return;
  }
  document.head.append(style);
  window.addEventListener('afterprint', () => { area.innerHTML = ''; style.remove(); }, { once: true });
  window.print();
}

function cardSheets(template, list, paperName) {
  const margin = 8;
  const gap = 1;
  const paper = PAPERS[paperName];
  const fit = (space, size) => Math.max(1, Math.floor((space - 2 * margin + gap) / (size + gap)));
  const columns = fit(paper.width, template.layout.widthMm);
  const perSheet = columns * fit(paper.height, template.layout.heightMm);
  const sheets = [];
  for (let index = 0; index < list.length; index += perSheet) {
    sheets.push(`<div class="card-sheet" style="grid-template-columns:repeat(${columns}, ${Number(template.layout.widthMm)}mm);gap:${gap}mm">${list.slice(index, index + perSheet).map(student => cardHtml(template, student)).join('')}</div>`);
  }
  return sheets.join('');
}

// Surat

function letterPlaceholders(body) {
  return [...new Set([...body.matchAll(/\{(\w+)\}/g)].map(match => match[1]))];
}

function letterStudentValues(student) {
  return {
    nama: student.name, nis: student.nis, kelas: student.classLevel ? studentClass(student) : '-', kamar: student.room || '-',
    alamat: [student.hamlet, student.village, student.district, student.regency].filter(Boolean).join(', ') || '-',
    tempat_lahir: student.birthPlace || '-', tanggal_lahir: longDate(student.birthDate) || '-',
    nama_ayah: student.fatherName || '-', nama_ibu: student.motherName || '-', kontak_orang_tua: student.parentContact || '-',
    tanggal_hari_ini: longDate(todayIsoDate())
  };
}

function longDate(isoDate) {
  return isoDate ? new Date(`${isoDate}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
}

function letterHtml(template, values) {
  const fill = line => escapeHtml(line).replace(/\{(\w+)\}/g, (original, key) => (Object.hasOwn(values, key) && values[key] ? escapeHtml(values[key]) : original));
  const body = template.body.split('\n').map(line => (line.startsWith('# ')
    ? `<p class="letter-title">${fill(line.slice(2))}</p>`
    : `<p>${fill(line) || '&nbsp;'}</p>`)).join('');
  const signatures = template.signatures.filter(item => item.role || item.name);
  return `<div class="letter">
    ${template.letterhead_version ? `<img class="letterhead" src="/api/letter-templates/${encodeURIComponent(template.id)}/image?v=${encodeURIComponent(template.letterhead_version)}" alt="">` : ''}
    <div class="letter-body">${body}</div>
    <div class="letter-signatures">${signatures.map(item => `<div><p>${escapeHtml(item.role)}</p><p class="letter-sign-name">${escapeHtml(item.name) || '&nbsp;'}</p></div>`).join('')}</div>
  </div>`;
}

function currentLetterValues() {
  const student = students.find(item => item.id === letterStudentId);
  return { ...letterValues, ...(student ? letterStudentValues(student) : {}) };
}

/** Kotak isian untuk kata dalam kurung kurawal yang tidak dikenal otomatis. */
function letterExtraFields() {
  return letterPlaceholders(letterDraft.body).filter(key => !Object.hasOwn(LETTER_FIELDS, key)).map(key =>
    `<label class="field"><span>${escapeHtml(key.replaceAll('_', ' '))}</span><input data-letter-value="${escapeHtml(key)}" value="${escapeHtml(letterValues[key] || '')}"></label>`
  ).join('');
}

const MAX_SIGNATURES = 8;

function letterSignatureRows() {
  return letterDraft.signatures.map((item, index) => `<div class="card-field-row">
    <input data-signature="${index}.role" maxlength="120" value="${escapeHtml(item.role)}" placeholder="Jabatan" aria-label="Jabatan ${index + 1}">
    <input data-signature="${index}.name" maxlength="120" value="${escapeHtml(item.name)}" placeholder="Nama (boleh kosong)" aria-label="Nama ${index + 1}">
    <button class="button button-quiet button-small signature-remove" type="button" data-signature-remove="${index}" aria-label="Hapus tanda tangan ${index + 1}">Hapus</button></div>`).join('');
}

function refreshSignatures() {
  featureById('letter-signature-rows').innerHTML = letterSignatureRows();
  document.querySelector('[data-signature-add]').disabled = letterDraft.signatures.length >= MAX_SIGNATURES;
  refreshLetterPreview();
}

function renderLettersTab() {
  const student = students.find(item => item.id === letterStudentId);
  return `
    <section class="panel">
      <div class="panel-header"><div><h2>Template surat</h2><p>Kata dalam kurung kurawal diganti otomatis. Nama lain, misalnya {keperluan}, akan ditanyakan saat surat dibuat.</p></div></div>
      <div class="panel-body form-grid">
        <label class="field"><span>Template</span><select data-letter-template><option value="" ${letterDraft.id ? '' : 'selected'}>+ Template baru</option>${letterTemplates.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === letterDraft.id ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Nama template <b>*</b></span><input data-letter-input="name" maxlength="120" value="${escapeHtml(letterDraft.name)}" placeholder="Contoh: Surat keterangan santri"></label>
        <label class="field"><span>Kertas</span><select data-letter-input="paper"><option value="A4" ${letterDraft.paper === 'A4' ? 'selected' : ''}>A4</option><option value="folio" ${letterDraft.paper === 'folio' ? 'selected' : ''}>Folio (215 × 330 mm)</option></select></label>
        <label class="field full-width"><span>Isi surat <b>*</b></span><textarea data-letter-input="body" rows="16" maxlength="15000">${escapeHtml(letterDraft.body)}</textarea>
          <small>Otomatis: ${Object.keys(LETTER_FIELDS).map(key => `{${key}}`).join(' ')}. Baris yang diawali "# " ditulis tebal di tengah.</small></label>
        <div class="field full-width"><span>Tanda tangan</span><div id="letter-signature-rows">${letterSignatureRows()}</div>
          <div><button class="button button-quiet button-small" type="button" data-signature-add ${letterDraft.signatures.length >= MAX_SIGNATURES ? 'disabled' : ''}>＋ Tambah tanda tangan</button></div></div>
        <div class="inline-actions full-width">
          <button class="button button-primary button-small" type="button" data-letter-save>Simpan template</button><span class="saved-note" id="letter-saved" role="status"></span>
          ${letterDraft.id ? `<button class="button button-quiet button-small" type="button" data-letter-copy>Salin jadi template baru</button>
            <label class="button button-quiet button-small">Unggah kop surat<input type="file" accept="image/jpeg,image/png" data-letterhead hidden></label>
            ${letterDraft.letterhead_version ? '<button class="button button-quiet button-small" type="button" data-letterhead-remove>Hapus kop</button>' : ''}
            <button class="button button-quiet button-small" type="button" data-letter-delete>Hapus template</button>` : '<span class="secondary-text">Simpan dulu untuk mengunggah kop surat.</span>'}
        </div>
      </div>
    </section>
    <section class="panel admin-panel-gap">
      <div class="panel-header"><div><h2>Buat surat</h2><p>Surat yang dicetak tidak disimpan di aplikasi.</p></div></div>
      <div class="panel-body form-grid">
        <label class="field full-width"><span>Santri atau alumni <b>*</b></span><input data-letter-student list="letter-student-list" value="${student ? escapeHtml(`${student.name} · ${student.nis}`) : ''}" placeholder="Ketik nama atau nomor induk"></label>
        <datalist id="letter-student-list">${students.map(item => `<option value="${escapeHtml(`${item.name} · ${item.nis}`)}"></option>`).join('')}</datalist>
        <div class="form-grid full-width" id="letter-extra">${letterExtraFields()}</div>
        <div class="full-width letter-preview" id="letter-preview">${letterHtml(letterDraft, currentLetterValues())}</div>
        <div class="form-actions full-width"><button class="button button-primary" type="button" data-letter-print>Cetak surat</button></div>
      </div>
    </section>`;
}

function refreshLetterPreview() {
  const preview = featureById('letter-preview');
  if (preview) preview.innerHTML = letterHtml(letterDraft, currentLetterValues());
}

async function printLetter() {
  if (!students.some(item => item.id === letterStudentId)) throw new Error('Pilih santri atau alumni dari daftar.');
  const values = currentLetterValues();
  const missing = letterPlaceholders(letterDraft.body).filter(key => !values[key]);
  if (missing.length) throw new Error(`Isi dulu: ${missing.map(key => key.replaceAll('_', ' ')).join(', ')}.`);
  await printHtml(letterHtml(letterDraft, values), letterDraft.paper, 20);
}

// ─── Penghubung peristiwa ────────────────────────────────────────────────────

const FEATURE_CLICKS = {
  'data-close-feature-modal': () => closeFeatureModal(),
  'data-audit-revert': element => openRevertModal(element.dataset.auditRevert, element.dataset.batch === '1'),
  'data-audit-more': () => loadMoreAuditEvents(),
  'data-restore-student': async element => {
    await financeApi(`/admin/archived-students/${encodeURIComponent(element.dataset.restoreStudent)}/restore`, { method: 'POST', body: {} });
    await reloadAfterRevert();
  },
  'data-open-duplicate': element => {
    const student = students.find(item => item.id === element.dataset.openDuplicate);
    closeFeatureModal();
    studentModal.close();
    if (student) openStudentModal(student);
  },
  'data-photo-remove': () => { studentPhotoAction = { remove: true }; setStudentPhotoPreview(''); },
  'data-alumni-tab': element => { alumniTab = element.dataset.alumniTab; render(); },
  'data-koorda-retry': () => { koordaError = ''; render(); },
  'data-koorda-view': element => {
    koordaViewing = element.dataset.koordaView;
    koordaCheckedMembers = new Set();
    render();
    featureById('koorda-members')?.scrollIntoView({ block: 'start' });
  },
  'data-koorda-export': async element => {
    const response = await fetch(`/api/koorda/export?koordaId=${encodeURIComponent(element.dataset.koordaExport)}`, { credentials: 'same-origin' });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Ekspor gagal.');
    downloadBlob(await response.blob(), `koorda-${todayIsoDate()}.xlsx`);
  },
  'data-koorda-rename': async element => {
    const koorda = koordaData.koorda.find(item => item.id === element.dataset.koordaRename);
    const name = window.prompt('Nama koorda:', koorda.name);
    if (name && name.trim() !== koorda.name) await saveKoorda(`/koorda/${encodeURIComponent(koorda.id)}`, 'PATCH', { name });
  },
  'data-koorda-delete': async element => {
    const koorda = koordaData.koorda.find(item => item.id === element.dataset.koordaDelete);
    if (!window.confirm(`Hapus koorda ${koorda.name}? Data alumni tidak ikut terhapus, tetapi pembagian wilayahnya kosong lagi.`)) return;
    if (koordaViewing === koorda.id) koordaViewing = '';
    if (alumniFilterKoorda === koorda.id) alumniFilterKoorda = '';
    await saveKoorda(`/koorda/${encodeURIComponent(koorda.id)}`, 'DELETE');
  },
  'data-region-toggle': element => {
    const key = element.dataset.regionToggle;
    if (!koordaOpenRegions.delete(key)) koordaOpenRegions.add(key);
    render();
  },
  'data-regions-move': async () => {
    const target = document.querySelector('[data-region-target]').value;
    const regions = koordaData.regions.filter(region => koordaCheckedRegions.has(region.key))
      .map(({ regency, district, village }) => ({ regency, district, village }));
    if (!regions.length || !target) throw new Error('Centang wilayah dan pilih koorda tujuannya.');
    koordaCheckedRegions = new Set();
    await saveKoorda('/koorda/regions', 'PUT', { regions, koordaId: target === 'clear' ? null : target });
  },
  'data-members-move': async () => {
    const target = document.querySelector('[data-member-target]').value;
    if (!koordaCheckedMembers.size || !target) throw new Error('Centang alumni dan pilih koorda tujuannya.');
    const studentIds = [...koordaCheckedMembers];
    koordaCheckedMembers = new Set();
    await saveKoorda('/koorda/members', 'PUT', { studentIds, koordaId: target === 'auto' ? null : target });
  },
  'data-documents-retry': () => { documentsError = ''; render(); },
  'data-documents-tab': element => { documentsTab = element.dataset.documentsTab; render(); },
  'data-card-save': async () => {
    cardDraft = await saveTemplate('/card-templates', cardDraft, { name: cardDraft.name, layout: cardDraft.layout });
    await loadDocuments();
    showSaved('card-saved');
  },
  'data-card-background-remove': async () => {
    const result = await financeApi(`/card-templates/${encodeURIComponent(cardDraft.id)}/image`, { method: 'DELETE' });
    cardDraft.background_version = result.template.background_version;
    render();
  },
  'data-card-delete': async () => {
    if (!window.confirm(`Hapus template ${cardDraft.name}?`)) return;
    await financeApi(`/card-templates/${encodeURIComponent(cardDraft.id)}`, { method: 'DELETE' });
    cardDraft = null;
    await loadDocuments();
  },
  'data-card-select-all': () => { cardStudents().forEach(student => cardSelectedIds.add(student.id)); refreshCardStudents(); },
  'data-card-select-none': () => { cardSelectedIds = new Set(); refreshCardStudents(); },
  'data-card-print': async () => {
    const chosen = students.filter(student => student.status === 'santri' && cardSelectedIds.has(student.id)).sort((a, b) => compareStudentText(a.name, b.name));
    if (!chosen.length) throw new Error('Pilih minimal satu santri.');
    await printHtml(cardSheets(cardDraft, chosen, cardPaper), cardPaper, 8);
  },
  'data-letter-save': async () => {
    const { name, paper, body, signatures } = letterDraft;
    letterDraft = await saveTemplate('/letter-templates', letterDraft, { name, paper, body, signatures });
    await loadDocuments();
    showSaved('letter-saved');
  },
  'data-signature-add': () => {
    if (letterDraft.signatures.length >= MAX_SIGNATURES) return;
    letterDraft.signatures.push({ role: '', name: '' });
    refreshSignatures();
    document.querySelector(`[data-signature="${letterDraft.signatures.length - 1}.role"]`).focus();
  },
  'data-signature-remove': element => { letterDraft.signatures.splice(Number(element.dataset.signatureRemove), 1); refreshSignatures(); },
  'data-letter-copy': () => { letterDraft = { ...letterDraft, id: '', name: `${letterDraft.name} (salinan)`, letterhead_version: null }; render(); },
  'data-letterhead-remove': async () => {
    const result = await financeApi(`/letter-templates/${encodeURIComponent(letterDraft.id)}/image`, { method: 'DELETE' });
    letterDraft.letterhead_version = result.template.letterhead_version;
    render();
  },
  'data-letter-delete': async () => {
    if (!window.confirm(`Hapus template ${letterDraft.name}?`)) return;
    await financeApi(`/letter-templates/${encodeURIComponent(letterDraft.id)}`, { method: 'DELETE' });
    letterDraft = null;
    await loadDocuments();
  },
  'data-letter-print': () => printLetter()
};

const FEATURE_CHANGES = {
  'data-photo-input': element => chooseStudentPhoto(element.files[0]),
  'data-current-level': element => changeCurrentAddress(element.dataset.currentLevel),
  'id=alumni-filter-koorda': element => { alumniFilterKoorda = element.value; render(); },
  'data-region-check': element => { koordaCheckedRegions[element.checked ? 'add' : 'delete'](element.dataset.regionCheck); },
  'data-member-check': element => { koordaCheckedMembers[element.checked ? 'add' : 'delete'](element.dataset.memberCheck); },
  'data-card-template': element => { cardDraft = structuredClone(cardTemplates.find(item => item.id === element.value) || newCardDraft()); render(); },
  'data-card-background': async element => {
    if (!element.files[0]) return;
    const result = await uploadImage(`/card-templates/${encodeURIComponent(cardDraft.id)}/image`, await shrinkImage(element.files[0], 2400, 2400));
    cardDraft.background_version = result.template.background_version;
    render();
  },
  'data-card-student': element => {
    cardSelectedIds[element.checked ? 'add' : 'delete'](element.dataset.cardStudent);
    document.querySelector('[data-card-count]').textContent = cardSelectedIds.size;
    refreshCardPreview();
  },
  'data-card-paper': element => { cardPaper = element.value; },
  'data-letter-template': element => { letterDraft = structuredClone(letterTemplates.find(item => item.id === element.value) || newLetterDraft()); render(); },
  'data-letterhead': async element => {
    if (!element.files[0]) return;
    const result = await uploadImage(`/letter-templates/${encodeURIComponent(letterDraft.id)}/image`, await shrinkImage(element.files[0], 2400, 2400));
    letterDraft.letterhead_version = result.template.letterhead_version;
    render();
  }
};

const FEATURE_INPUTS = {
  'data-card-name': element => { cardDraft.name = element.value; },
  'data-card-input': element => setCardInput(element),
  'data-card-filter': element => { cardFilter[element.dataset.cardFilter] = element.value; refreshCardStudents(); },
  'data-letter-input': element => {
    letterDraft[element.dataset.letterInput] = element.value;
    if (element.dataset.letterInput === 'body') featureById('letter-extra').innerHTML = letterExtraFields();
    refreshLetterPreview();
  },
  'data-signature': element => {
    const [index, key] = element.dataset.signature.split('.');
    letterDraft.signatures[index][key] = element.value;
    refreshLetterPreview();
  },
  'data-letter-value': element => { letterValues[element.dataset.letterValue] = element.value; refreshLetterPreview(); },
  'data-letter-student': element => {
    letterStudentId = students.find(item => `${item.name} · ${item.nis}` === element.value)?.id || '';
    refreshLetterPreview();
  }
};

function delegateFeature(type, handlers) {
  document.addEventListener(type, event => {
    for (const [attribute, handler] of Object.entries(handlers)) {
      const element = event.target.closest?.(`[${attribute}]`);
      if (element) {
        featureAction(async () => handler(element));
        return;
      }
    }
  });
}

delegateFeature('click', FEATURE_CLICKS);
delegateFeature('change', FEATURE_CHANGES);
delegateFeature('input', FEATURE_INPUTS);
document.addEventListener('pointerdown', startCardDrag);
document.addEventListener('keydown', nudgeCardField);
document.addEventListener('submit', event => {
  if (event.target.id === 'feature-modal-form') submitFeatureModal(event);
  if (event.target.id === 'koorda-create-form') {
    event.preventDefault();
    featureAction(() => saveKoorda('/koorda', 'POST', { name: event.target.elements.name.value }));
  }
  if (event.target.id === 'audit-search-form') {
    event.preventDefault();
    auditSearchQuery = event.target.elements.q.value.trim();
    loadAdminData();
  }
});

// Nomor versi di bagian bawah halaman, supaya diketahui versi mana yang terpasang.
fetch('/health')
  .then(response => response.json())
  .then(({ version }) => { if (version) featureById('app-version').textContent = `· v${version}`; })
  .catch(() => {});
