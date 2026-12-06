import {
  buildAutomatedNoReplyEmailNotice,
  formatMexPhoneDisplay,
  formatNotifyDate,
  formatUsPhoneDisplay,
  GDL_CONTACT_PHONE,
  HOUSTON_CONTACT_PHONE,
} from './appointmentNotify.js';
import {
  isMexicoSmsConfigured,
  isUsClinic,
  sendPatientTextMessage,
  textChannelLabel,
} from './clinicMessaging.js';
import { getResendApiKey, getResendFromAddress } from './resendConfig.js';
import { isShenandoah, localeForClinic } from './clinicRegistry.js';
import { patientPrefersSmsScheduling } from './notifySettings.js';
import { patientHasSmsOptOut } from './smsOptOut.js';

/**
 * Aviso corto y diplomático cuando un paciente no asiste y la falta NO está justificada.
 * La sesión se marca como tomada (no se restaura a cartera).
 */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean)[0] || '';
}

function shortDate(dateStr, locale) {
  if (!dateStr) return '';
  try {
    return new Date(`${dateStr}T12:00:00`).toLocaleDateString(locale === 'en' ? 'en-US' : 'es-MX', {
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return dateStr;
  }
}

function contactPhoneFor(clinicName) {
  return isShenandoah(clinicName)
    ? (formatUsPhoneDisplay(HOUSTON_CONTACT_PHONE) || HOUSTON_CONTACT_PHONE)
    : (formatMexPhoneDisplay(GDL_CONTACT_PHONE) || GDL_CONTACT_PHONE);
}

export function buildNoShowNoticeContent({
  locale = 'es',
  clinicName = '',
  clinicDisplayName = '',
  patientName = '',
  date = '',
  time = '',
  equipment = '',
  cancelLimitHours = 24,
} = {}) {
  const en = locale === 'en';
  const hours = Number(cancelLimitHours) > 0 ? Number(cancelLimitHours) : 24;
  const name = firstName(patientName);
  const clinic = String(clinicDisplayName || '').trim()
    || (isShenandoah(clinicName) ? 'OxyHyperbaric' : 'OXYGENGDL');
  const phone = contactPhoneFor(clinicName);
  const dayShort = shortDate(date, locale);
  const dayLong = formatNotifyDate(date, locale);
  const timeText = String(time || '').trim();
  const service = String(equipment || '').trim();
  const greeting = en
    ? (name ? `Hi ${name},` : 'Hello,')
    : (name ? `Hola ${name},` : 'Hola,');

  const smsBody = en
    ? `Hi${name ? ` ${name}` : ''}, you did not attend your ${dayShort} (${timeText}) appointment at ${clinic}. `
      + `The session will be counted as used because it was not changed or cancelled ${hours}h in advance. `
      + `Questions: ${phone}. Reply STOP to opt out.`
    : `Hola${name ? ` ${name}` : ''}, no asististe a tu cita del ${dayShort} (${timeText}) en ${clinic}. `
      + `Se dará como sesión tomada, pues no se modificó ni canceló con ${hours} horas de anticipación. `
      + `Dudas: ${phone}. Responde STOP para dejar de recibir SMS.`;

  const subject = en
    ? `Notice about your ${dayShort} appointment`
    : `Aviso sobre tu cita del ${dayShort}`;

  const automatedNotice = buildAutomatedNoReplyEmailNotice({ clinicName, locale });

  const emailHtml = en
    ? `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
<p>${escapeHtml(greeting)}</p>
<p>We are sorry we could not see you. You did not attend your appointment on <strong>${escapeHtml(dayLong)}</strong> at <strong>${escapeHtml(timeText)}</strong>${service ? ` (${escapeHtml(service)})` : ''} at ${escapeHtml(clinic)}.</p>
<p>This session <strong>will be counted as used</strong>, because it was not changed or cancelled at least ${hours} hours in advance.</p>
<p>If you have any questions, please call <strong>${escapeHtml(phone)}</strong>.</p>
<p>Thank you for your understanding.<br/>${escapeHtml(clinic)}</p>
${automatedNotice}
</div>`
    : `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
<p>${escapeHtml(greeting)}</p>
<p>Te informamos que no asististe a tu cita del <strong>${escapeHtml(dayLong)}</strong> a las <strong>${escapeHtml(timeText)}</strong>${service ? ` (${escapeHtml(service)})` : ''} en ${escapeHtml(clinic)}.</p>
<p>Esta sesión <strong>será dada como tomada</strong>, debido a que no se modificó o canceló con ${hours} horas de anticipación.</p>
<p>Si tienes alguna duda, con gusto te atendemos al <strong>${escapeHtml(phone)}</strong>.</p>
<p>Gracias por tu comprensión.<br/>${escapeHtml(clinic)}</p>
${automatedNotice}
</div>`;

  return { subject, smsBody, emailHtml };
}

/**
 * Envía el aviso de no-show no justificado.
 * Correo: si el paciente tiene correo y la clínica tiene correo activo.
 * SMS: solo si el paciente aceptó SMS de citas y no hizo STOP.
 */
export async function sendNoShowNotice({
  appointment,
  patient = null,
  companyConfig = {},
  clinicName,
} = {}) {
  const locale = localeForClinic(clinicName);
  const email = String(patient?.email || patient?.Email || '').trim();
  const phone = String(patient?.phone || patient?.Phone || appointment?.phone || '').trim();
  const clinicEmailOn = companyConfig.notify_channel_email !== false;
  const smsAllowed = patientPrefersSmsScheduling(
    patient ? patient.prefers_sms : appointment?.prefers_sms,
    patient ? patient.prefers_sms_reminder : appointment?.prefers_sms_reminder,
    clinicName,
  );
  const smsOptOut = patientHasSmsOptOut({
    notes: patient?.notes || patient?.Notes,
    patientNotes: appointment?.notes,
  });

  const content = buildNoShowNoticeContent({
    locale,
    clinicName,
    clinicDisplayName: companyConfig.name,
    patientName: appointment?.patient,
    date: appointment?.full_date,
    time: appointment?.time,
    equipment: appointment?.equipment,
    cancelLimitHours: companyConfig.cancel_limit_hours,
  });

  const report = {
    email: 'skipped',
    sms: 'skipped',
    textChannel: textChannelLabel(clinicName, locale),
  };

  if (!email) report.email = 'no_email';
  else if (!clinicEmailOn) report.email = 'clinic_email_off';
  else {
    const resendKey = getResendApiKey();
    if (!resendKey) {
      report.email = 'missing_resend';
    } else {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: getResendFromAddress(clinicName),
          to: [email],
          subject: content.subject,
          html: content.emailHtml,
        }),
      });
      report.email = res.ok
        ? 'sent'
        : `error:${(await res.text().catch(() => '')).slice(0, 80)}`;
    }
  }

  // Sin proveedor SMS propio no enviamos: el fallback de WhatsApp usaría la plantilla de cita nueva.
  const smsProviderReady = isUsClinic(clinicName) || isMexicoSmsConfigured();

  if (!phone) report.sms = 'no_phone';
  else if (smsOptOut) report.sms = 'opted_out';
  else if (!smsAllowed) report.sms = 'not_opted_in';
  else if (!smsProviderReady) report.sms = 'sms_provider_not_configured';
  else {
    const result = await sendPatientTextMessage({
      clinicName,
      phone,
      smsBody: content.smsBody,
      notifyType: 'noshow',
      locale,
    });
    report.sms = result.ok ? 'sent' : (result.error || 'failed');
  }

  return {
    skipped: false,
    report,
    content: { subject: content.subject, smsBody: content.smsBody },
  };
}
