import { NextResponse } from 'next/server';
import {
  getClinicTimezone,
  isClinicEnabled,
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

const APPT_COLS = ['id', 'patient', 'patient_id', 'phone', 'Phone', 'email', 'Email', 'full_date', 'time', 'equipment', 'check_in_status'];

async function findPatients(supabase, { last10, email }) {
  // No filtrar por ilike del número: en GDL el teléfono suele ir con espacios
  // ("33 3596 6454") y eso no coincide con "3335966454".
  const { data, error } = await selectWithColumnFallback(
    (cols) => supabase.from('patients').select(cols).limit(4000),
    ['id', 'Name', 'name', 'Nombre', 'Phone', 'phone', 'Email', 'email'],
  );
  if (error) throw error;
  return matchPatientsForLookup(data || [], { last10, email });
}

async function findAppointments(supabase, { last10, email, fromDate, keys }) {
  const { data, error } = await selectWithColumnFallback(
    (cols) => supabase
      .from('appointments')
      .select(cols)
      .gte('full_date', fromDate)
      .order('full_date', { ascending: false })
      .limit(4000),
    APPT_COLS,
  );
  if (error) throw error;
  return (data || []).filter((row) => appointmentMatchesLookup(row, {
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
    if (!isClinicEnabled(clinicName)) {
      return NextResponse.json({ error: 'invalid_clinic' }, { status: 400 });
    }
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
