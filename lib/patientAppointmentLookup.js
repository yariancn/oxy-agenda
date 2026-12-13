import { digitsMatch } from './appointmentConfirmation.js';
import { digitsOnly, normalizeEmail, normalizeStr } from './ensurePatient.js';
import { formatClinicPhoneForPatient } from './appointmentManage.js';
import { GDL_CONTACT_PHONE, HOUSTON_CONTACT_PHONE } from './appointmentNotify.js';
import { isShenandoah } from './clinicRegistry.js';

export const LOOKUP_PENDING_STATUSES = [
  'Agendado',
  'Llegó',
  'En Sesión',
  'Pendiente cancelación',
];

export const LOOKUP_TAKEN_STATUSES = [
  'Finalizado',
  'No Asistió',
];

const PENDING_SET = new Set(LOOKUP_PENDING_STATUSES);
const TAKEN_SET = new Set(LOOKUP_TAKEN_STATUSES);

export function parseAppointmentLookupQuery(raw) {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, error: 'empty' };

  const email = normalizeEmail(text);
  if (email.includes('@') && /@.+\./.test(email) && email.length >= 6) {
    return { ok: true, kind: 'email', email };
  }

  const last10 = digitsOnly(text).slice(-10);
  if (last10.length === 10) {
    return { ok: true, kind: 'phone', last10 };
  }

  return { ok: false, error: 'invalid' };
}

export function lookupStatusBucket(status) {
  const s = String(status || '');
  if (PENDING_SET.has(s)) return 'pending';
  if (TAKEN_SET.has(s)) return 'taken';
  return null;
}

export function lookupStatusLabel(status, locale = 'es') {
  const es = locale !== 'en';
  const map = {
    Agendado: es ? 'Pendiente' : 'Upcoming',
    'Llegó': es ? 'En clínica' : 'Checked in',
    'En Sesión': es ? 'En sesión' : 'In session',
    'Pendiente cancelación': es ? 'Pendiente (solicitud de cambio)' : 'Pending clinic review',
    Finalizado: es ? 'Tomada' : 'Completed',
    'No Asistió': es ? 'Tomada (no asistió)' : 'Counted (no-show)',
  };
  return map[status] || (es ? 'Pendiente' : 'Upcoming');
}

export function formatLookupDate(iso, locale = 'es') {
  if (!iso) return '—';
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString(locale === 'en' ? 'en-US' : 'es-MX', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

function patientNameOf(row) {
  return String(row?.patient || row?.Name || row?.name || row?.Nombre || '').trim();
}

function patientPhoneOf(row) {
  return String(row?.phone || row?.Phone || '').trim();
}

function patientEmailOf(row) {
  return normalizeEmail(row?.email || row?.Email || '');
}

export function firstDisplayName(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean)[0] || '';
}

export function publicLookupAppointment(row, locale = 'es') {
  const status = String(row?.check_in_status || 'Agendado');
  return {
    date: row.full_date || '',
    dateLabel: formatLookupDate(row.full_date, locale),
    time: String(row.time || '').trim(),
    service: String(row.equipment || '').trim(),
    status,
    statusLabel: lookupStatusLabel(status, locale),
    patient: firstDisplayName(row.patient),
  };
}

export function sortLookupAppointments(rows, bucket) {
  const copy = [...(rows || [])];
  copy.sort((a, b) => {
    const ka = `${a.full_date || ''} ${a.time || ''}`;
    const kb = `${b.full_date || ''} ${b.time || ''}`;
    return bucket === 'taken' ? kb.localeCompare(ka) : ka.localeCompare(kb);
  });
  return copy;
}

export function groupLookupAppointments(appointments = [], locale = 'es') {
  const pending = [];
  const taken = [];
  for (const row of appointments || []) {
    const bucket = lookupStatusBucket(row.check_in_status);
    if (bucket === 'pending') pending.push(row);
    else if (bucket === 'taken') taken.push(row);
  }
  return {
    pending: sortLookupAppointments(pending, 'pending').map((row) => publicLookupAppointment(row, locale)),
    taken: sortLookupAppointments(taken, 'taken').map((row) => publicLookupAppointment(row, locale)),
  };
}

export function appointmentMatchesLookup(row, { last10 = '', email = '', patientIds = new Set(), nameKeys = new Set() } = {}) {
  if (!row) return false;
  const pid = row.patient_id != null && row.patient_id !== '' ? String(row.patient_id) : '';
  const nameKey = normalizeStr(row.patient);
  if (last10) {
    if (digitsMatch(row.phone || row.Phone, last10)) return true;
    if (pid && patientIds.has(pid)) return true;
    // Citas viejas a veces no traen teléfono: usa el expediente encontrado por ese número.
    return Boolean(nameKey && nameKeys.has(nameKey));
  }
  if (email) {
    if (patientEmailOf(row) === email) return true;
    if (pid && patientIds.has(pid)) return true;
    return Boolean(nameKey && nameKeys.has(nameKey));
  }
  return false;
}

export function clinicContactForLookup(companyConfig = {}, clinicName = '') {
  const raw = String(companyConfig.phone || '').trim()
    || (isShenandoah(clinicName) ? HOUSTON_CONTACT_PHONE : GDL_CONTACT_PHONE);
  const display = formatClinicPhoneForPatient(raw, clinicName) || raw;
  const last10 = digitsOnly(raw).slice(-10);
  const tel = last10.length === 10
    ? (isShenandoah(clinicName) ? `+1${last10}` : `+52${last10}`)
    : '';
  return {
    name: String(companyConfig.name || '').trim() || (isShenandoah(clinicName) ? 'OxyHyperbaric' : 'OXYGENGDL'),
    phoneDisplay: display,
    tel,
  };
}

export function matchPatientsForLookup(patients = [], { last10 = '', email = '' } = {}) {
  return (patients || []).filter((p) => {
    if (email && patientEmailOf(p) === email) return true;
    if (last10 && digitsMatch(patientPhoneOf(p), last10)) return true;
    return false;
  });
}

export function lookupKeysFromPatients(patients = []) {
  const patientIds = new Set();
  const nameKeys = new Set();
  for (const p of patients) {
    if (p?.id != null && p.id !== '') patientIds.add(String(p.id));
    const nameKey = normalizeStr(patientNameOf(p));
    if (nameKey) nameKeys.add(nameKey);
  }
  return { patientIds, nameKeys };
}

export { patientNameOf, patientPhoneOf, patientEmailOf };
