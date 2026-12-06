#!/usr/bin/env node
/**
 * Prueba real del aviso de "No Asistió" (falta no justificada).
 * Usa la misma función que la app (`sendNoShowNotice`).
 *
 * Vista previa (no envía):
 *   node scripts/send-noshow-test.mjs
 *
 * Envío real (SMS y/o correo), con credenciales de producción:
 *   node --env-file=.env.vercel.gdl scripts/send-noshow-test.mjs --send --phone 3328332686 --email yarianc@yahoo.com
 *
 * Opcional: --clinic Oxygengdl|Shenandoah  --name "Paciente Prueba"  --date 2026-12-07  --time "10:00 AM"  --equipment "Cámara 1"
 */
import { buildNoShowNoticeContent, sendNoShowNotice } from '../lib/noShowNotify.js';

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const clinic = String(arg('clinic', 'Oxygengdl'));
const phone = String(arg('phone', ''));
const email = String(arg('email', ''));
const send = arg('send', false) === true;
const patientName = String(arg('name', 'Paciente Prueba'));
const date = String(arg('date', '2026-12-07'));
const time = String(arg('time', '10:00 AM'));
const equipment = String(arg('equipment', 'Cámara 1'));

const locale = clinic.toLowerCase().includes('shenandoah') ? 'en' : 'es';
const preview = buildNoShowNoticeContent({
  locale,
  clinicName: clinic,
  patientName,
  date,
  time,
  equipment,
});

console.log('--- Asunto (correo) ---');
console.log(preview.subject);
console.log('--- Texto SMS exacto ---');
console.log(preview.smsBody);
console.log(`(${preview.smsBody.length} caracteres)`);

if (!send) {
  console.log('\nVista previa. Agrega --send --phone ... para enviar de verdad.');
  process.exit(0);
}

if (!phone && !email) {
  console.error('Falta --phone o --email para enviar.');
  process.exit(1);
}

const result = await sendNoShowNotice({
  appointment: {
    id: 'test',
    patient: patientName,
    phone,
    full_date: date,
    time,
    equipment,
    check_in_status: 'No Asistió',
    notes: '',
  },
  // Paciente de prueba: opt-in SMS activo para que el envío de prueba llegue.
  patient: {
    name: patientName,
    phone,
    email,
    prefers_sms: true,
    notes: '',
  },
  companyConfig: { name: clinic === 'Oxygengdl' ? 'OXYGENGDL' : undefined },
  clinicName: clinic,
});

console.log('--- Resultado ---');
console.log(JSON.stringify(result.report, null, 2));
