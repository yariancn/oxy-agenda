'use client';

import PatientAppointmentsLookup from '../../../components/PatientAppointmentsLookup';

export default function CitasUS() {
  return (
    <PatientAppointmentsLookup
      clinicName="Shenandoah"
      locale="en"
      branding={{ title: 'OxyHyperbaric', accent: 'blue' }}
    />
  );
}
