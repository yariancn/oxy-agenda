import { CLINIC_OXYGENDGL, CLINIC_SHENANDOAH, isClinicEnabled } from './clinicRegistry.js';
import { getSupabaseAdmin } from './supabaseAdmin.js';
import { runLabsMobileBalanceAlert } from './labsMobileBalanceAlert.js';
import { runAppointmentConfirmationCron } from './appointmentConfirmation.js';
import { runAppointmentReminderCron } from './appointmentReminder.js';
import {
  isFirstDayOfMonthInTimezone,
  runMonthlySalesReportGdl,
  runWeeklySalesReportGdl,
} from './weeklySalesReport.js';

const CRON_TIMEZONE = 'America/Mexico_City';

export function isMondayInTimezone(timeZone = CRON_TIMEZONE, date = new Date()) {
  const dayName = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(date);
  return dayName === 'Monday';
}

async function runRemindersForClinic(clinicName, { exactWindow = false } = {}) {
  const supabase = getSupabaseAdmin(clinicName);
  const { data: config } = await supabase
    .from('company_config')
    .select('*')
    .eq('clinic', clinicName)
    .maybeSingle();

  return runAppointmentReminderCron({
    supabase,
    clinicName,
    companyConfig: config || {},
    exactWindow,
  });
}

/**
 * Barrido frecuente de recordatorios (cada ~30 min, disparado por scheduler externo):
 * avisa cuando faltan <= 12h (GDL). Solo sedes activas.
 */
export async function runReminderSweep() {
  const clinics = [CLINIC_OXYGENDGL, CLINIC_SHENANDOAH].filter(isClinicEnabled);
  const reminders = {};
  for (const clinicName of clinics) {
    reminders[clinicName] = await runRemindersForClinic(clinicName, { exactWindow: true });
  }
  return { reminders };
}

/** Con REMINDER_SCHEDULER_EXTERNAL=1 el cron diario deja los recordatorios al barrido frecuente. */
function externalReminderSchedulerOn() {
  return String(process.env.REMINDER_SCHEDULER_EXTERNAL || '').trim() === '1';
}

async function safeTask(name, fn) {
  try {
    return { ok: true, result: await fn() };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

export async function runLabsMobileCronTask() {
  return runLabsMobileBalanceAlert();
}

export async function runAppointmentCronTasks() {
  // Houston/Shenandoah esta deshabilitada: solo se procesan las sedes activas (GDL).
  const clinics = [CLINIC_OXYGENDGL, CLINIC_SHENANDOAH].filter(isClinicEnabled);

  const confirmation = {};
  const reminders = {};
  for (const clinicName of clinics) {
    confirmation[clinicName] = await runAppointmentConfirmationCron({
      supabase: getSupabaseAdmin(clinicName),
      clinicName,
    });
  }
  for (const clinicName of clinics) {
    reminders[clinicName] = externalReminderSchedulerOn()
      ? { ok: true, skipped: true, reason: 'handled_by_frequent_sweep' }
      : await runRemindersForClinic(clinicName);
  }

  return { confirmation, reminders };
}

/**
 * Daily cron (Hobby-safe): reports + confirmation/reminders.
 * Within-window bookings still early-send via /api/notify and queue-confirmation.
 */
export async function runDailyCron({
  forceWeeklyReport = false,
  skipWeeklyReport = false,
  forceMonthlyReport = false,
  skipMonthlyReport = false,
} = {}) {
  const ranAt = new Date().toISOString();
  const tasks = {};

  // Reports first on schedule days — appointment SMS can eat the 60s Hobby budget.
  const shouldRunWeekly = !skipWeeklyReport && (forceWeeklyReport || isMondayInTimezone());
  if (shouldRunWeekly) {
    tasks.weeklySalesReport = await safeTask('weeklySalesReport', runWeeklySalesReportGdl);
  } else {
    tasks.weeklySalesReport = { ok: true, skipped: true, reason: 'not_monday' };
  }

  const shouldRunMonthly = !skipMonthlyReport
    && (forceMonthlyReport || isFirstDayOfMonthInTimezone());
  if (shouldRunMonthly) {
    tasks.monthlySalesReport = await safeTask('monthlySalesReport', runMonthlySalesReportGdl);
  } else {
    tasks.monthlySalesReport = { ok: true, skipped: true, reason: 'not_first_of_month' };
  }

  tasks.labsMobileBalance = await safeTask('labsMobileBalance', runLabsMobileCronTask);

  tasks.appointments = await safeTask('appointments', runAppointmentCronTasks);

  const failed = Object.entries(tasks).filter(([, v]) => v?.ok === false);
  return {
    ok: failed.length === 0,
    ranAt,
    timezone: CRON_TIMEZONE,
    isMonday: isMondayInTimezone(),
    isFirstOfMonth: isFirstDayOfMonthInTimezone(),
    tasks,
    failedTasks: failed.map(([name]) => name),
  };
}
