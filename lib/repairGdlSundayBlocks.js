import { CLINIC_OXYGENDGL, LEGACY_GDL_CLINIC } from './clinicRegistry.js';
import { getSupabaseAdmin } from './supabaseAdmin.js';
import { WEEKDAY_KEYS, buildDefaultWeeklySchedule } from './clinicWeeklySchedule.js';

const GDL_CLINIC_IDS = [CLINIC_OXYGENDGL, LEGACY_GDL_CLINIC];

function addDaysIso(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function listSundaysInclusive(startIso, endIso) {
  const dates = [];
  let cursor = startIso;
  while (cursor <= endIso) {
    const [y, m, d] = cursor.split('-').map(Number);
    if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0) dates.push(cursor);
    cursor = addDaysIso(cursor, 1);
  }
  return dates;
}

function reopenWeeklySchedule(raw) {
  if (!raw || typeof raw !== 'object') return { changed: false, next: raw };
  const next = { ...raw };
  let changed = false;
  for (const key of WEEKDAY_KEYS) {
    const day = next[key];
    if (day && typeof day === 'object' && day.open === false) {
      next[key] = { ...day, open: true };
      changed = true;
    }
  }
  return { changed, next };
}

/**
 * Unblock the whole GDL agenda, then block only Sundays from start through end.
 * Optionally restore a staff PIN and clear login lockouts.
 */
export async function repairGdlSundayBlocks({
  startDate = '2026-12-13',
  endDate = '2027-01-31',
  pin = '',
} = {}) {
  const supabase = getSupabaseAdmin(CLINIC_OXYGENDGL);
  const sundays = listSundaysInclusive(startDate, endDate);
  const summary = {
    sundays,
    deletedBlocks: 0,
    insertedBlocks: 0,
    companySchedulesReopened: 0,
    servicesReopened: 0,
    pinUpdatedStaff: 0,
    masterPinUpdated: false,
    lockoutsCleared: 0,
  };

  const existing = await supabase.from('blocked_slots').select('id');
  if (existing.error) throw new Error(existing.error.message);
  const ids = (existing.data || []).map((row) => row.id);
  if (ids.length) {
    const del = await supabase.from('blocked_slots').delete().in('id', ids);
    if (del.error) throw new Error(del.error.message);
    summary.deletedBlocks = ids.length;
  }

  const rows = sundays.map((date) => ({
    date,
    end_date: date,
    start_time: '00:00',
    end_time: '23:59',
    equipment: null,
    reason: 'Domingo cerrado',
    is_global: true,
    clinic: CLINIC_OXYGENDGL,
  }));
  if (rows.length) {
    let ins = await supabase.from('blocked_slots').insert(rows).select('id');
    if (ins.error && /end_date|column/i.test(ins.error.message || '')) {
      ins = await supabase.from('blocked_slots').insert(rows.map(({ end_date, ...rest }) => rest)).select('id');
    }
    if (ins.error) throw new Error(ins.error.message);
    summary.insertedBlocks = ins.data?.length || rows.length;
  }

  const openSchedule = buildDefaultWeeklySchedule({
    start_time: '07:00',
    end_time: '20:00',
    closeSunday: false,
  });
  for (const clinic of GDL_CLINIC_IDS) {
    const upd = await supabase.from('company_config').update({ weekly_schedule: openSchedule }).eq('clinic', clinic);
    if (!upd.error) summary.companySchedulesReopened += 1;
  }

  const services = await supabase.from('services').select('id, clinic, weekly_schedule');
  if (!services.error) {
    for (const service of services.data || []) {
      if (service.clinic && !GDL_CLINIC_IDS.includes(service.clinic)) continue;
      const { changed, next } = reopenWeeklySchedule(service.weekly_schedule);
      if (!changed) continue;
      const upd = await supabase.from('services').update({ weekly_schedule: next }).eq('id', service.id);
      if (!upd.error) summary.servicesReopened += 1;
    }
  }

  const normalizedPin = String(pin || '').trim();
  if (normalizedPin) {
    const staff = await supabase.from('users_staff').select('id, name, email, is_active');
    if (!staff.error) {
      const matches = (staff.data || []).filter((row) => /yarian/i.test(String(row.name || row.email || '')));
      for (const row of matches) {
        const upd = await supabase.from('users_staff').update({
          pin: normalizedPin,
          is_active: true,
        }).eq('id', row.id);
        if (!upd.error) summary.pinUpdatedStaff += 1;
      }
    }
    for (const clinic of GDL_CLINIC_IDS) {
      const upd = await supabase.from('company_config').update({ master_pin: normalizedPin }).eq('clinic', clinic);
      if (!upd.error) summary.masterPinUpdated = true;
    }
  }

  const locks = await supabase.from('staff_login_attempts').select('email_key');
  if (!locks.error && locks.data?.length) {
    const cleared = await supabase.from('staff_login_attempts').delete().in(
      'email_key',
      locks.data.map((row) => row.email_key),
    );
    if (!cleared.error) summary.lockoutsCleared = locks.data.length;
  }

  return { ok: true, ...summary };
}
