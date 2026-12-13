'use client';

import PatientAppointmentsLookup from '../../../components/PatientAppointmentsLookup';

export default function CitasMX() {
  return (
    <PatientAppointmentsLookup
      clinicName="Oxygengdl"
      locale="es"
      branding={{ title: 'OXYGENGDL', accent: 'emerald' }}
    />
  );
}
