'use client';

import React, { useMemo, useState } from 'react';
import { isShenandoah } from '../lib/clinicRegistry';

const COPY = {
  es: {
    title: 'Consultar mis citas',
    subtitle: 'Solo consulta. No se puede cancelar ni mover desde aquí.',
    hint: 'Escribe tu teléfono o tu correo.',
    placeholder: 'Teléfono o correo',
    submit: 'Ver citas',
    searching: 'Buscando…',
    pending: 'Pendientes',
    taken: 'Tomadas',
    empty: 'No encontramos citas con esos datos.',
    emptyHint: 'Revisa el teléfono o correo, o llama a la clínica.',
    invalid: 'Escribe un teléfono de 10 dígitos o un correo válido.',
    tooMany: 'Demasiados intentos. Espera unos minutos e intenta de nuevo.',
    error: 'No se pudo consultar. Intenta de nuevo o llama a la clínica.',
    nonePending: 'No tienes citas pendientes.',
    noneTaken: 'No hay citas tomadas en el último año.',
    changeNote: 'Esta página es solo consulta. Para cualquier cambio o cancelación, contacta a la clínica al',
    when: 'Cuándo',
    service: 'Servicio',
    status: 'Estado',
  },
  en: {
    title: 'Look up my appointments',
    subtitle: 'View only. You cannot cancel or reschedule here.',
    hint: 'Enter your phone number or email.',
    placeholder: 'Phone or email',
    submit: 'View appointments',
    searching: 'Searching…',
    pending: 'Upcoming',
    taken: 'Used',
    empty: 'No appointments found for those details.',
    emptyHint: 'Check the phone or email, or call the clinic.',
    invalid: 'Enter a 10-digit phone number or a valid email.',
    tooMany: 'Too many tries. Wait a few minutes and try again.',
    error: 'Lookup failed. Try again or call the clinic.',
    nonePending: 'You have no upcoming appointments.',
    noneTaken: 'No used appointments in the last year.',
    changeNote: 'This page is view-only. For any change or cancellation, contact the clinic at',
    when: 'When',
    service: 'Service',
    status: 'Status',
  },
};

function AppointmentList({ rows, emptyText, locale }) {
  if (!rows.length) {
    return <p className="text-sm font-medium text-slate-500">{emptyText}</p>;
  }
  return (
    <ul className="space-y-2">
      {rows.map((row, i) => (
        <li
          key={`${row.date}-${row.time}-${row.service}-${i}`}
          className="rounded-xl border border-slate-200 bg-white px-3 py-3"
        >
          <p className="text-sm font-black text-slate-900">
            {row.dateLabel} · {row.time}
          </p>
          <p className="text-xs font-bold text-slate-600 mt-0.5">
            {row.service || (locale === 'en' ? 'Session' : 'Sesión')}
            {row.patient ? ` · ${row.patient}` : ''}
          </p>
          <p className="text-[11px] font-black uppercase tracking-wide text-slate-500 mt-1">
            {row.statusLabel}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function PatientAppointmentsLookup({
  clinicName,
  locale = 'es',
  branding = {},
}) {
  const t = COPY[locale] || COPY.es;
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const accent = branding.accent === 'blue' ? 'bg-blue-700 hover:bg-blue-800' : 'bg-emerald-700 hover:bg-emerald-800';
  const title = branding.title || (isShenandoah(clinicName) ? 'OxyHyperbaric' : 'OXYGENGDL');

  const contact = result?.contact;
  const telHref = useMemo(() => (contact?.tel ? `tel:${contact.tel}` : ''), [contact]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch('/api/public/citas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clinic: clinicName, query }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        setError(t.tooMany);
        return;
      }
      if (res.status === 400) {
        setError(t.invalid);
        return;
      }
      if (!res.ok) {
        setError(t.error);
        return;
      }
      setResult(data);
    } catch {
      setError(t.error);
    } finally {
      setLoading(false);
    }
  };

  const hasAny = result && (result.pendingCount > 0 || result.takenCount > 0);

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <div className="max-w-md mx-auto px-4 py-8">
        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500 mb-1">{title}</p>
        <h1 className="text-2xl font-black tracking-tight">{t.title}</h1>
        <p className="text-sm font-medium text-slate-600 mt-1">{t.subtitle}</p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-3">
          <label className="block text-[10px] font-black uppercase text-slate-500">{t.hint}</label>
          <input
            type="text"
            inputMode="email"
            autoComplete="tel"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.placeholder}
            className="w-full rounded-xl border-2 border-slate-200 bg-white px-3 py-3 text-base font-bold outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className={`w-full rounded-xl text-white font-black uppercase text-sm py-3 disabled:opacity-40 ${accent}`}
          >
            {loading ? t.searching : t.submit}
          </button>
        </form>

        {error ? (
          <p className="mt-4 text-sm font-bold text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
            {error}
          </p>
        ) : null}

        {result && !hasAny ? (
          <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-sm font-black">{t.empty}</p>
            <p className="text-xs font-medium text-slate-500 mt-1">{t.emptyHint}</p>
          </div>
        ) : null}

        {hasAny ? (
          <div className="mt-6 space-y-6">
            <section>
              <h2 className="text-xs font-black uppercase tracking-widest text-emerald-800 mb-2">
                {t.pending} ({result.pendingCount})
              </h2>
              <AppointmentList rows={result.pending} emptyText={t.nonePending} locale={locale} />
            </section>
            <section>
              <h2 className="text-xs font-black uppercase tracking-widest text-slate-600 mb-2">
                {t.taken} ({result.takenCount})
              </h2>
              <AppointmentList rows={result.taken} emptyText={t.noneTaken} locale={locale} />
            </section>
          </div>
        ) : null}

        <div className="mt-8 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-bold text-amber-950 leading-snug">
            {t.changeNote}{' '}
            {contact?.phoneDisplay ? (
              telHref ? (
                <a href={telHref} className="underline font-black">
                  {contact.phoneDisplay}
                </a>
              ) : (
                <span className="font-black">{contact.phoneDisplay}</span>
              )
            ) : (
              <span className="font-black">{isShenandoah(clinicName) ? '7135913379' : '33 2166 4083'}</span>
            )}
            .
          </p>
        </div>
      </div>
    </div>
  );
}
