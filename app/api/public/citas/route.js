import { NextResponse } from 'next/server';
import {
  getClinicTimezone,
  localeForClinic,
  normalizeClinicId,
  selectCompanyConfigForClinic,
} from '../../../../lib/clinicRegistry.js';
import { selectWithColumnFallback } from '../../../../lib/supabaseSelectSafe.js';
import { getSupabaseAdmin } from '../../../../lib/supabaseAdmin.js';
import {
  appointmentMatchesLookup,
  clinicContactForLookup,
  groupLookupAppointments,
  lookupKeysFromPatients,
  matchPatientsForLookup,
  parseAppointmentLookupQuery,
} from '../../../../lib/patientAppointmentLookup.js';

const WINDOW_MS = 10 * 60 * 1000;
const MAX_LOOKUPS = 8;
const hits = new Map();

function clientIp(request) {
  return String(
    request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || 'unknown',
  ).split(',')[0].trim();
}

function rateLimitOk(ip) {
  const now = Date.now();
  const rec = hits.get(ip);
  if (!rec || rec.reset < now) {
    hits.set(ip, { count: 1, reset: now + WINDOW_MS });
    return true;
  }
  if (rec.count >= MAX_LOOKUPS) return false;
  rec.count += 1;
  return true;
}

function monthsAgoIso(timezone, months = 14) {
  const now = new Date();
  const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}

const APPT_COLS = ['id', 'patient', 'patient_id', 'phone', 'email', 'full_date', 'time', 'equipment', 'check_in_status'];

async function findPatients(supabase, { last10, email }) {
  const found = [];
  const seen = new Set();
  const pushRows = (rows) => {
    for (const row of rows || []) {
      const id = row?.id != null ? String(row.id) : '';
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      found.push(row);
    }
  };

  if (email) {
    for (const col of ['Email', 'email']) {
      const { data, error } = await supabase.from('patients').select('*').ilike(col, email).limit(20);
      if (error && /column|schema cache/i.test(error.message || '')) continue;
      if (error) throw error;
      pushRows(data);
    }
  }

  if (last10) {
    for (const col of ['Phone', 'phone']) {
      const { data, error } = await supabase.from('patients').select('*').ilike(col, `%${last10}%`).limit(30);
      if (error && /column|schema cache/i.test(error.message || '')) continue;
      if (error) throw error;
      pushRows(data);
    }
  }

  return matchPatientsForLookup(found, { last10, email });
}

async function findAppointments(supabase, { last10, email, fromDate, keys }) {
  const found = [];
  const seen = new Set();
  const pushRows = (rows) => {
    for (const row of rows || []) {
      const id = row?.id != null ? String(row.id) : '';
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      found.push(row);
    }
  };

  const base = (cols) => supabase.from('appointments').select(cols).gte('full_date', fromDate).limit(400);

  if (last10) {
    const { data, error } = await selectWithColumnFallback(
      (cols) => base(cols).ilike('phone', `%${last10}%`),
      APPT_COLS,
    );
    if (error) throw error;
    pushRows(data);
  }

  if (email) {
    const { data, error } = await selectWithColumnFallback(
      (cols) => base(cols).ilike('email', email),
      APPT_COLS,
    );
    if (error && !/column|schema cache/i.test(error.message || '')) throw error;
    if (!error) pushRows(data);
  }

  const ids = [...keys.patientIds].slice(0, 20);
  if (ids.length) {
    const { data, error } = await selectWithColumnFallback(
      (cols) => base(cols).in('patient_id', ids),
      APPT_COLS,
    );
    if (error && !/column|schema cache/i.test(error.message || '')) throw error;
    if (!error) pushRows(data);
  }

  return found.filter((row) => appointmentMatchesLookup(row, {
    last10,
    email,
    patientIds: keys.patientIds,
    nameKeys: keys.nameKeys,
  }));
}

export async function POST(request) {
  try {
    if (!rateLimitOk(clientIp(request))) {
      return NextResponse.json({ error: 'too_many' }, { status: 429 });
    }

    const body = await request.json().catch(() => ({}));
    const clinicName = normalizeClinicId(body.clinic);
    const parsed = parseAppointmentLookupQuery(body.query);
    if (!parsed.ok) {
      return NextResponse.json({ error: 'invalid_query' }, { status: 400 });
    }

    const locale = localeForClinic(clinicName);
    const timezone = getClinicTimezone(clinicName);
    const supabase = getSupabaseAdmin(clinicName);
    const fromDate = monthsAgoIso(timezone, 14);

    const last10 = parsed.kind === 'phone' ? parsed.last10 : '';
    const email = parsed.kind === 'email' ? parsed.email : '';

    const [configRes, patients] = await Promise.all([
      selectCompanyConfigForClinic(supabase, clinicName),
      findPatients(supabase, { last10, email }),
    ]);
    const keys = lookupKeysFromPatients(patients);
    const appointments = await findAppointments(supabase, { last10, email, fromDate, keys });
    const grouped = groupLookupAppointments(appointments, locale);
    const contact = clinicContactForLookup(configRes.data || {}, clinicName);

    return NextResponse.json({
      ok: true,
      clinic: clinicName,
      contact,
      pendingCount: grouped.pending.length,
      takenCount: grouped.taken.length,
      ...grouped,
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'lookup_failed' }, { status: 500 });
  }
}
