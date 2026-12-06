import { NextResponse } from 'next/server';
import { isAssessmentService } from '../../../../lib/assessmentService.js';
import { normalizeClinicId, selectCompanyConfigForClinic } from '../../../../lib/clinicRegistry.js';
import { sendNoShowNotice } from '../../../../lib/noShowNotify.js';
import { readStaffSessionFromRequest } from '../../../../lib/staffSession.js';
import { getSupabaseAdmin } from '../../../../lib/supabaseAdmin.js';

/**
 * Aviso al paciente cuando una cita pasa a "No Asistió" (falta NO justificada).
 * No aplica a valoraciones ni a "Falta Justificada".
 */
export async function POST(request) {
  try {
    const user = readStaffSessionFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const clinicName = normalizeClinicId(body.clinic);
    const appointmentId = body.appointmentId;
    if (!appointmentId) {
      return NextResponse.json({ error: 'appointmentId required' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin(clinicName);
    const { data: appointment, error: apptErr } = await supabase
      .from('appointments')
      .select('id, patient, patient_id, phone, time, full_date, equipment, check_in_status, notes')
      .eq('id', appointmentId)
      .maybeSingle();
    if (apptErr) return NextResponse.json({ error: apptErr.message }, { status: 500 });
    if (!appointment) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (appointment.check_in_status !== 'No Asistió') {
      return NextResponse.json({ ok: true, skipped: true, reason: 'not_no_show' });
    }
    if (isAssessmentService(appointment.equipment)) {
      return NextResponse.json({ ok: true, skipped: true, reason: 'assessment' });
    }

    let patient = null;
    if (appointment.patient_id) {
      const { data } = await supabase
        .from('patients')
        .select('*')
        .eq('id', appointment.patient_id)
        .maybeSingle();
      patient = data || null;
    }

    const configRes = await selectCompanyConfigForClinic(supabase, clinicName);
    const result = await sendNoShowNotice({
      appointment,
      patient,
      companyConfig: configRes?.data || {},
      clinicName,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
}
