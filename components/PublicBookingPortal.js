'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildDaySlots, countAvailableSlots } from '../lib/publicBookingSlots';
import { isClinicOpenOnDate } from '../lib/clinicWeeklySchedule';
import { PUBLIC_SESSION } from '../lib/sessionPresets';
import { PUBLIC_BOOKING_COPY, PUBLIC_SLOT_STATUS } from '../lib/i18n';
import {
  getPromoFromUrl,
  getServiceFromUrl,
  matchServiceFromList,
  normalizePromoCode,
  resolvePromoter,
} from '../lib/promoters';
import {
  notifyHadFailure,
  sendAppointmentNotification,
  summarizeNotifyReport,
} from '../lib/appointmentNotify';
import { resolveEffectiveNotifyType } from '../lib/emailTemplates';
import {
  getSessionInstructionsLabel,
  getSessionInstructionsUrl,
  isAutoNotifyEnabled,
  resolveNotifyChannelsForPatient,
  resolveSessionInstructions,
} from '../lib/notifySettings';
import { notifyStaffNewBooking } from '../lib/staffBookingAlert';
import { getLegalLinks } from '../lib/legalLinks';
import { formatClinicPhone } from '../lib/clinicText';
import { useAgendaLiveSync } from '../lib/useAgendaLiveSync';
import AppointmentSavingOverlay from './AppointmentSavingOverlay';

export default function PublicBookingPortal({
  clinicName,
  portalTag,
  locale = 'es',
  branding,
}) {
  const t = PUBLIC_BOOKING_COPY[locale] || PUBLIC_BOOKING_COPY.es;
  const legalLinks = getLegalLinks(clinicName);
  const [isEmbed, setIsEmbed] = useState(false);

  useEffect(() => {
    document.documentElement.lang = locale === 'en' ? 'en' : 'es';
  }, [locale]);

  useEffect(() => {
    try {
      setIsEmbed(new URLSearchParams(window.location.search).get('embed') === '1');
    } catch {
      setIsEmbed(false);
    }
  }, []);

  useEffect(() => {
    if (clinicName !== 'Shenandoah') return undefined;
    let pending = null;
    try {
      const params = new URLSearchParams(window.location.search);
      const packed = params.get('oxy_funnel');
      if (packed) {
        const b64 = packed.replace(/-/g, '+').replace(/_/g, '/');
        const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
        pending = JSON.parse(decodeURIComponent(escape(atob(b64 + pad))));
      }
    } catch {
      pending = null;
    }
    if (!pending) {
      try {
        pending = JSON.parse(sessionStorage.getItem('oxy_funnel_pending') || '');
      } catch {
        pending = null;
      }
    }
    if (!pending?.email && !pending?.phone) return undefined;
    funnelPendingRef.current = pending;
    try {
      sessionStorage.setItem('oxy_funnel_pending', JSON.stringify(pending));
    } catch {
      /* ignore */
    }

    // Prefill contact fields from the funnel lead when empty.
    setFormData((prev) => ({
      ...prev,
      name: prev.name || pending.name || '',
      phone: prev.phone || pending.phone || '',
      email: prev.email || pending.email || '',
    }));

    const sendAbandon = () => {
      if (funnelBookedRef.current || funnelAbandonSentRef.current) return;
      const lead = funnelPendingRef.current;
      if (!lead) return;
      funnelAbandonSentRef.current = true;
      const body = JSON.stringify(lead);
      try {
        if (navigator.sendBeacon) {
          navigator.sendBeacon(
            '/api/public/funnel-lead-abandon',
            new Blob([body], { type: 'application/json' }),
          );
          return;
        }
      } catch {
        /* fall through */
      }
      fetch('/api/public/funnel-lead-abandon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {});
    };

    window.addEventListener('pagehide', sendAbandon);
    return () => window.removeEventListener('pagehide', sendAbandon);
  }, [clinicName]);
  const [step, setStep] = useState(1);
  const [selectedService, setSelectedService] = useState(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedTime, setSelectedTime] = useState('');
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    email: '',
    lada: branding.defaultLada,
    notes: '',
    promoterCode: '',
    smsConsent: false,
  });
  const [promoterList, setPromoterList] = useState([]);
  const [promoFromLink, setPromoFromLink] = useState(false);
  const [dbServices, setDbServices] = useState([]);
  const [dbAppointments, setDbAppointments] = useState([]);
  const [dbBlockedSlots, setDbBlockedSlots] = useState([]);
  const [dbConfig, setDbConfig] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const serviceFromLinkApplied = useRef(false);
  const funnelBookedRef = useRef(false);
  const funnelAbandonSentRef = useRef(false);
  const funnelPendingRef = useRef(null);

  const activePromoter = useMemo(
    () => resolvePromoter(formData.promoterCode, promoterList),
    [formData.promoterCode, promoterList],
  );

  const accentStyles = {
    emerald: {
      ring: 'ring-emerald-500',
      border: 'border-emerald-500',
      bg: 'bg-emerald-600',
      text: 'text-emerald-400',
      hover: 'hover:border-emerald-500',
    },
    teal: {
      ring: 'ring-teal-500',
      border: 'border-teal-500',
      bg: 'bg-teal-600',
      text: 'text-teal-400',
      hover: 'hover:border-teal-500',
    },
    blue: {
      ring: 'ring-blue-500',
      border: 'border-blue-500',
      bg: 'bg-blue-600',
      text: 'text-blue-400',
      hover: 'hover:border-blue-500',
    },
  };
  const accent = accentStyles[branding.accent] || accentStyles.emerald;
  const accentRing = accent.ring;
  const accentBorder = accent.border;
  const accentBg = accent.bg;
  const accentText = accent.text;
  const accentHover = accent.hover;

  const loadPortalData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await fetch(`/api/public/portal?clinic=${encodeURIComponent(clinicName)}`, {
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Load failed');

      setDbServices((payload.services || []).sort((a, b) => a.name.length - b.name.length));
      setDbAppointments(payload.appointments || []);
      setDbBlockedSlots(payload.blockedSlots || []);
      setDbConfig(payload.companyConfig || {
        start_time: '08:00',
        end_time: '20:00',
        interval_mins: 30,
        booking_limit_hours: 2,
      });
      const promoters = (payload.promoters || []).map((row) => ({
        code: normalizePromoCode(row.code),
        name: String(row.name || '').trim(),
      }));
      setPromoterList(promoters);
      const promo = getPromoFromUrl();
      if (promo) {
        setPromoFromLink(true);
        setFormData((prev) => ({ ...prev, promoterCode: promo }));
      }
    } catch (err) {
      console.error(err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [clinicName]);

  useEffect(() => {
    loadPortalData();
  }, [loadPortalData]);

  useAgendaLiveSync({
    enabled: step < 4,
    clinic: clinicName,
    endpoint: '/api/public/live-sync',
    onChange: async () => {
      await loadPortalData({ silent: true });
    },
  });

  useEffect(() => {
    if (serviceFromLinkApplied.current || !dbServices.length || isLoading) return;
    const serviceName = getServiceFromUrl();
    if (!serviceName) return;
    const match = matchServiceFromList(dbServices, serviceName);
    if (match) {
      serviceFromLinkApplied.current = true;
      setSelectedService(match);
      setStep(2);
    }
  }, [dbServices, isLoading]);

  const dateOptions = useMemo(() => {
    const dates = [];
    const start = new Date(
      new Date().toLocaleString('en-US', { timeZone: branding.timezone }),
    );
    for (let i = 0; i < 14; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const fullDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString(locale === 'en' ? 'en-US' : 'es-MX', {
        weekday: 'long',
        day: '2-digit',
        month: 'short',
      });
      const closed = dbConfig ? !isClinicOpenOnDate(dbConfig, fullDate) : false;
      dates.push({
        fullDate,
        label: closed
          ? `${label} (${locale === 'en' ? 'Closed' : 'Cerrado'})`
          : label,
        closed,
      });
    }
    return dates;
  }, [branding.timezone, locale, dbConfig]);

  const selectedDayClosed = useMemo(
    () => (dbConfig ? !isClinicOpenOnDate(dbConfig, selectedDate) : false),
    [dbConfig, selectedDate],
  );

  const daySlots = useMemo(() => {
    if (!selectedService) return [];
    return buildDaySlots({
      dbConfig,
      selectedDate,
      equipmentName: selectedService.name,
      service: selectedService,
      dbAppointments,
      dbBlockedSlots,
      timezone: branding.timezone,
      duration: selectedService.duration || PUBLIC_SESSION.duration,
      buffer: selectedService.buffer ?? PUBLIC_SESSION.buffer,
    });
  }, [dbConfig, selectedDate, selectedService, dbAppointments, dbBlockedSlots, branding.timezone]);

  const availableCount = countAvailableSlots(daySlots);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const response = await fetch('/api/public/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clinicName,
          portalTag,
          locale,
          formData: {
            ...formData,
            promoterCode: normalizePromoCode(formData.promoterCode),
          },
          selectedService,
          selectedDate,
          selectedTime,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (result.error === 'PHONE_LENGTH') {
          alert(t.phoneError);
          return;
        }
        if (result.error === 'SLOT_UNAVAILABLE') {
          alert(t.slotUnavailable);
          return;
        }
        if (result.error === 'PATIENT_BLOCKED') {
          alert(t.patientBlocked || (locale === 'en'
            ? 'This phone number cannot book online. Please contact the clinic.'
            : 'Este número no puede agendar en línea. Contacta a la clínica.'));
          return;
        }
        throw new Error(result.error || t.genericError);
      }

      const notifyType = resolveEffectiveNotifyType({
        isNewPatient: result.patient.isNew,
        patientName: result.patient.displayName,
        equipment: selectedService.name,
        appointments: dbAppointments,
      });

      const includeFirstSessionNotes = notifyType === 'first';

      // Always notify on public book; email is required whenever the guest provided one.
      try {
        const bookingEmail = (formData.email || result.patient.email || '').trim();
        const patientNotifyPrefs = {
          prefers_email: true,
          prefers_sms: formData.smsConsent === true,
          prefers_sms_reminder: true,
          clinicName,
        };
        const notifyChannels = resolveNotifyChannelsForPatient(
          dbConfig || {},
          notifyType,
          patientNotifyPrefs,
        );
        const clinicEmailOn = dbConfig?.notify_channel_email !== false;
        const sendEmail = Boolean(bookingEmail) && clinicEmailOn;
        const sendSms = notifyChannels.sendSms;
        if (sendEmail || sendSms || isAutoNotifyEnabled(dbConfig || {}, notifyType)) {
          const notifyData = await sendAppointmentNotification({
            patientName: result.patient.displayName,
            phone: result.patient.phone,
            email: bookingEmail,
            date: selectedDate,
            time: selectedTime,
            equipment: selectedService.name,
            clinicName,
            clinicDisplayName: dbConfig?.name || branding.title,
            instructions: resolveSessionInstructions(dbConfig || {}, locale, {
              equipment: selectedService.name,
              services: dbServices,
              isFirstSession: includeFirstSessionNotes,
            }),
            instructionsLabel: getSessionInstructionsLabel(dbConfig || {}, locale),
            sessionInstructionsUrl: getSessionInstructionsUrl(dbConfig || {}, clinicName),
            address: dbConfig?.address || '',
            mapsUrl: dbConfig?.maps_url || '',
            clinicPhone: dbConfig?.phone || '',
            ticketMessage: dbConfig?.ticket_message || '',
            locale,
            durationMins: Number(selectedService?.duration) || 60,
            bufferMins: Number(selectedService?.buffer ?? 30),
            notifyEnabled: true,
            notifyType,
            emailTemplates: dbConfig || {},
            appointmentId: result.appointment?.id || '',
            cancelLimitHours: Number(dbConfig?.cancel_limit_hours) || 24,
            sendEmail,
            sendSms,
            prefers_email: true,
            prefers_sms: patientNotifyPrefs.prefers_sms,
          });
          if (notifyHadFailure(notifyData.report)) {
            console.warn('Booking notify partial failure', notifyData.report);
          }
        }
      } catch (notifyError) {
        console.warn('Booking notify failed', notifyError);
      }

      if (dbConfig?.notify_staff_on_booking === true) {
        try {
          const isFirstSession = notifyType === 'first';
          await notifyStaffNewBooking({
            companyConfig: dbConfig,
            clinicName,
            clinicDisplayName: dbConfig?.name || branding.title,
            patientName: result.patient.displayName,
            patientPhone: result.patient.phone || formData.phone || '',
            patientEmail: (formData.email || result.patient.email || '').trim(),
            date: selectedDate,
            time: selectedTime,
            equipment: selectedService.name,
            locale,
            source: activePromoter.code ? 'promoter' : 'public',
            promoterCode: activePromoter.code || '',
            isFirstSession,
          });
        } catch (staffErr) {
          console.warn('Staff alert failed', staffErr);
        }
      }

      funnelBookedRef.current = true;
      try { sessionStorage.removeItem('oxy_funnel_pending'); } catch { /* ignore */ }

      try {
        await fetch('/api/public/funnel-lead-booked', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: (formData.email || result.patient?.email || '').trim(),
            phone: result.patient?.phone || formData.phone || '',
            name: (formData.name || result.patient?.displayName || '').trim(),
            source: 'oxy-agenda-booking',
          }),
        });
      } catch {
        /* non-blocking */
      }

      if (result.appointment?.id && notifyType === 'first') {
        try {
          await fetch('/api/public/queue-confirmation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              clinic: clinicName,
              appointmentId: result.appointment.id,
            }),
          });
        } catch {
          /* cron remains fallback */
        }
      }

      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              type: 'oxy_funnel_booked',
              source: 'oxy-agenda',
              date: selectedDate,
              time: selectedTime,
              equipment: selectedService?.name || '',
            },
            '*',
          );
        }
      } catch {
        /* ignore */
      }

      setStep(4);
      try {
        if (typeof window !== 'undefined' && typeof window.fbq === 'function') {
          window.fbq('track', 'Schedule', {
            content_name: selectedService?.name || 'Appointment',
            content_category: 'wellness',
          });
        }
        if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
          window.parent.postMessage(
            { type: 'oxy_funnel_booked', source: 'oxy-agenda' },
            '*',
          );
        }
      } catch (pixelErr) {
        console.warn('Meta Schedule / parent postMessage failed', pixelErr);
      }
    } catch (error) {
      alert(error.message || t.genericError);
    } finally {
      setIsSubmitting(false);
    }
  };

  const promoterDisplayName = activePromoter.name
    || (activePromoter.code ? t.promoterUnknown : null);

  const clinicContactPhone = formatClinicPhone(dbConfig?.phone || '');
  const clinicContactTel = useMemo(() => {
    const digits = String(clinicContactPhone || '').replace(/\D/g, '');
    const last10 = digits.slice(-10);
    if (last10.length !== 10) return '';
    return locale === 'en' ? `tel:+1${last10}` : `tel:+52${last10}`;
  }, [clinicContactPhone, locale]);

  const accentLink = branding.accent === 'blue'
    ? 'text-blue-700'
    : branding.accent === 'teal'
      ? 'text-teal-700'
      : 'text-emerald-700';

  const contactAvailabilityNote = clinicContactPhone ? (
    <div className="mt-6 p-4 rounded-xl border border-slate-200 bg-slate-50 text-center">
      <p className="text-xs font-bold text-slate-600 leading-relaxed">
        {t.contactNoSlotPrefix}{' '}
        <span className="text-slate-500">{t.contactNoSlotAction}</span>
      </p>
      {clinicContactTel ? (
        <a
          href={clinicContactTel}
          className={`inline-block mt-2 text-base font-black ${accentLink} hover:underline`}
        >
          {clinicContactPhone}
        </a>
      ) : (
        <p className={`mt-2 text-base font-black ${accentLink}`}>{clinicContactPhone}</p>
      )}
    </div>
  ) : null;

  return (
    <div className={`${isEmbed ? 'min-h-0 bg-transparent' : 'min-h-screen bg-slate-100'} font-sans text-slate-900 flex flex-col`}>
      {activePromoter.code && !isEmbed && (
        <div className="bg-gradient-to-r from-amber-500 via-amber-500 to-orange-600 text-white px-4 py-4 shadow-md">
          <p className="text-[10px] font-black uppercase tracking-widest text-amber-100">
            {t.promoterPageLabel}
          </p>
          <p className="text-xs font-bold uppercase text-amber-50/90 mt-0.5">{t.promoterWith}</p>
          <h2 className="text-2xl sm:text-3xl font-black leading-tight mt-1">
            {promoterDisplayName}
          </h2>
          <p className="text-[11px] font-bold mt-2 text-amber-100">
            {t.promoterCode}: {activePromoter.code}
            {!activePromoter.recognized && (
              <span className="ml-2 opacity-80">({t.promoterPending})</span>
            )}
          </p>
        </div>
      )}

      <header className={`bg-slate-900 text-white p-4 flex items-center justify-between shadow-lg gap-2 ${isEmbed ? 'rounded-t-2xl' : ''}`}>
        <div className="flex items-center gap-3 min-w-0">
          {!isEmbed && (
            <img
              src="/1c3300f3-f5e7-4682-b627-257e868ed467.jpg"
              className="h-10 w-auto bg-white rounded p-1 shrink-0"
              alt=""
            />
          )}
          <div className="min-w-0">
            <h1 className="text-sm font-black uppercase tracking-widest truncate">
              {isEmbed ? (locale === 'en' ? 'Pick your time' : 'Elige tu horario') : branding.title}
            </h1>
            <p className={`text-[9px] font-bold uppercase ${accentText}`}>
              {isEmbed
                ? (locale === 'en' ? 'Available openings · book here' : 'Espacios disponibles · reserva aquí')
                : branding.subtitle}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!isEmbed && (
            <a
              href={locale === 'en' ? '/citas/us' : '/citas/mx'}
              className="text-[10px] font-black uppercase border border-slate-700 px-3 py-1 rounded text-white hover:bg-slate-800"
            >
              {t.lookupCitas}
            </a>
          )}
          {step > 1 && step < 4 && (
            <button
              type="button"
              onClick={() => setStep(step - 1)}
              className="text-[10px] font-black uppercase border border-slate-700 px-3 py-1 rounded"
            >
              {t.back}
            </button>
          )}
        </div>
      </header>

      <main className={`flex-1 p-4 md:p-8 flex justify-center ${isEmbed ? 'p-3 md:p-4 bg-transparent' : ''}`}>
        <div className={`max-w-2xl w-full bg-white rounded-3xl shadow-xl border border-slate-200 overflow-hidden h-fit ${isEmbed ? 'shadow-md rounded-2xl' : ''}`}>
          {isLoading && step < 4 && (
            <p className="p-8 text-center text-sm font-bold text-slate-400 uppercase">{t.loading}</p>
          )}

          <div className="p-6 md:p-10">
            {step === 1 && !isLoading && (
              <div className="space-y-4">
                <h2 className="text-2xl font-black text-slate-800 uppercase text-center mb-2">
                  {t.step1Title}
                </h2>
                {activePromoter.code && (
                  <p className="text-center text-sm font-bold text-amber-700 mb-4">
                    {t.bookingWith(promoterDisplayName)}
                  </p>
                )}
                {dbServices.length === 0 ? (
                  <p className="text-center text-sm font-bold text-slate-500 uppercase py-6">
                    {t.noServices}
                  </p>
                ) : (
                  dbServices.map((srv) => (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => {
                      setSelectedService(srv);
                      setStep(2);
                    }}
                    className={`w-full bg-white border-2 border-slate-200 rounded-2xl p-5 flex justify-between items-center transition hover:border-2 ${
                      branding.accent === 'blue' ? 'hover:border-blue-500' : accentHover
                    }`}
                  >
                    <span className="font-black text-slate-800 uppercase text-left">{srv.name}</span>
                    <span className="bg-slate-100 p-2 rounded-full shrink-0">▶</span>
                  </button>
                  ))
                )}
                {contactAvailabilityNote}
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <h2 className="text-xl font-black text-slate-800 uppercase border-b pb-4">
                  {t.step2Title}
                </h2>
                {selectedService && (
                  <p className="text-xs font-bold text-slate-500 uppercase">
                    {selectedService.name}
                  </p>
                )}

                <div className="flex gap-3 overflow-x-auto pb-2">
                  {dateOptions.map((d) => (
                    <button
                      key={d.fullDate}
                      type="button"
                      onClick={() => {
                        setSelectedDate(d.fullDate);
                        setSelectedTime('');
                      }}
                      className={`shrink-0 w-32 p-4 rounded-2xl border-2 transition text-left ${
                        selectedDate === d.fullDate
                          ? `${accentBorder} bg-slate-50 ring-2 ${accentRing}`
                          : 'border-slate-200'
                      }`}
                    >
                      <p className="text-xs font-black uppercase text-slate-600 leading-tight">
                        {d.label}
                      </p>
                    </button>
                  ))}
                </div>

                {selectedDate && (
                  <>
                    <div className="flex flex-wrap gap-2 text-[9px] font-black uppercase">
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        {t.slotLegendAvailable}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-slate-500 border border-slate-200">
                        <span className="w-2 h-2 rounded-full bg-slate-400" />
                        {t.slotLegendOccupied}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 text-red-700 border border-red-100">
                        <span className="w-2 h-2 rounded-full bg-red-400" />
                        {t.slotLegendBlocked}
                      </span>
                    </div>

                    <p className="text-xs font-bold text-slate-600">{t.availableCount(availableCount)}</p>

                    <div className="grid grid-cols-3 md:grid-cols-4 gap-2">
                      {daySlots.map((slot) => {
                        const statusLabels = PUBLIC_SLOT_STATUS[locale] || PUBLIC_SLOT_STATUS.es;
                        if (slot.status === 'available') {
                          return (
                            <button
                              key={slot.time}
                              type="button"
                              onClick={() => {
                                setSelectedTime(slot.time);
                                setStep(3);
                              }}
                              className="p-3 rounded-xl border-2 border-emerald-200 bg-emerald-50 font-black text-xs uppercase text-emerald-900 hover:border-emerald-500 hover:bg-emerald-100 transition"
                            >
                              {slot.time}
                            </button>
                          );
                        }
                        return (
                          <div
                            key={slot.time}
                            className="p-3 rounded-xl border border-slate-200 bg-slate-50 font-bold text-xs uppercase text-slate-400 text-center cursor-not-allowed"
                            title={statusLabels[slot.status] || slot.status}
                          >
                            <span className="block opacity-60 line-through decoration-slate-400">
                              {slot.time}
                            </span>
                            <span className="block text-[8px] font-black mt-0.5 normal-case">
                              {statusLabels[slot.status] || '—'}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {availableCount === 0 && (
                      <p className="text-center text-slate-500 font-bold text-sm py-2">{selectedDayClosed ? t.dayClosed : t.noSlotsDay}</p>
                    )}
                  </>
                )}
                {contactAvailabilityNote}
              </div>
            )}

            {step === 3 && (
              <form onSubmit={handleSubmit} className="space-y-5">
                <h2 className="text-xl font-black text-slate-800 uppercase border-b pb-4">
                  {t.step3Title}
                </h2>

                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-sm space-y-1">
                  <p className="text-[10px] font-black uppercase text-slate-400">{t.step3Summary}</p>
                  <p className="font-bold text-slate-800">{selectedService?.name}</p>
                  <p className="font-bold text-slate-600">
                    {selectedDate} · {selectedTime}
                  </p>
                  {activePromoter.code && (
                    <p className="font-bold text-amber-700 text-xs uppercase pt-1">
                      {t.promoterWith}: {promoterDisplayName} ({activePromoter.code})
                    </p>
                  )}
                </div>

                <input
                  required
                  placeholder={t.name}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full p-4 border-2 rounded-xl font-bold uppercase outline-none focus:border-blue-500"
                />
                <div className="flex gap-2">
                  <input
                    required
                    placeholder={branding.defaultLada}
                    value={formData.lada}
                    onChange={(e) => setFormData({ ...formData, lada: e.target.value })}
                    className="w-20 p-4 border-2 bg-slate-50 rounded-xl font-black text-center outline-none focus:border-blue-500"
                  />
                  <input
                    required
                    type="tel"
                    maxLength={10}
                    placeholder={t.phone}
                    value={formData.phone}
                    onChange={(e) =>
                      setFormData({ ...formData, phone: e.target.value.replace(/\D/g, '') })
                    }
                    className="flex-1 p-4 border-2 rounded-xl font-bold outline-none focus:border-blue-500"
                  />
                </div>
                <input
                  required
                  type="email"
                  placeholder={t.email}
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full p-4 border-2 rounded-xl font-bold outline-none focus:border-blue-500"
                />

                {!promoFromLink && (
                  <div>
                    <label className="block text-[10px] font-black uppercase text-slate-500 mb-1 ml-1">
                      {t.promoterOptional}
                    </label>
                    <input
                      placeholder="ANA01"
                      value={formData.promoterCode}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          promoterCode: e.target.value.toUpperCase(),
                        })
                      }
                      className="w-full p-3 border-2 rounded-xl font-bold uppercase outline-none focus:border-amber-500 tracking-wider"
                    />
                    <p className="text-[9px] text-slate-400 font-bold mt-1 ml-1">{t.promoterOptionalHint}</p>
                  </div>
                )}

                <section className="rounded-2xl border-2 border-amber-200 bg-amber-50/80 p-4 space-y-2">
                  <label className="block text-sm font-black uppercase text-amber-900">
                    {t.commentsTitle}
                  </label>
                  <p className="text-xs font-semibold text-amber-800/90 leading-relaxed">{t.commentsHint}</p>
                  <textarea
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    placeholder={t.commentsPlaceholder}
                    rows={4}
                    className="w-full p-4 border-2 border-amber-200 rounded-xl font-medium text-slate-800 outline-none focus:border-amber-500 bg-white resize-y min-h-[100px]"
                  />
                </section>

                {locale === 'en' && (
                  <section className="rounded-2xl border-2 border-slate-200 bg-white p-4 space-y-3">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.smsConsent === true}
                        onChange={(e) => setFormData({ ...formData, smsConsent: e.target.checked })}
                        className="w-4 h-4 mt-1 shrink-0"
                      />
                      <span className="text-[11px] font-semibold text-slate-700 leading-relaxed">
                        {t.smsConsentLabel}
                      </span>
                    </label>
                    <p className="text-[10px] font-bold text-slate-400 uppercase pl-7">{t.smsConsentHint}</p>
                    <p className="text-[10px] font-semibold text-slate-500 pl-7">
                      <a href={legalLinks.privacy} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">{t.privacyLink}</a>
                      {' · '}
                      <a href={legalLinks.terms} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">{t.termsLink}</a>
                      {' · '}
                      <a href={legalLinks.sms} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">{t.smsTermsLink}</a>
                    </p>
                  </section>
                )}

                {locale === 'es' && (
                  <p className="text-[10px] font-semibold text-slate-500 text-center">
                    <a href={legalLinks.privacy} target="_blank" rel="noopener noreferrer" className="text-emerald-700 underline">{t.privacyLink}</a>
                    {' · '}
                    <a href={legalLinks.terms} target="_blank" rel="noopener noreferrer" className="text-emerald-700 underline">{t.termsLink}</a>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className={`w-full ${accentBg} text-white font-black py-5 rounded-2xl uppercase shadow-xl disabled:opacity-60`}
                >
                  {isSubmitting ? t.processing : t.confirm}
                </button>
                <p className="text-[10px] text-center font-bold text-slate-400 uppercase">{t.phoneRule}</p>
              </form>
            )}

            {step === 4 && (
              <div className="text-center py-10">
                <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center text-4xl mx-auto mb-6">
                  ✓
                </div>
                <h2 className="text-3xl font-black text-slate-800 uppercase">{t.doneTitle}</h2>
                <p className="text-sm font-bold text-slate-500 mt-4">{t.doneBody}</p>
                {formData.notes.trim() && (
                  <p className="text-xs text-slate-400 mt-3 max-w-sm mx-auto">{t.notesSaved}</p>
                )}
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="mt-8 text-xs font-black text-blue-600 uppercase underline"
                >
                  {t.bookAnother}
                </button>
              </div>
            )}
          </div>
        </div>
      </main>

      {locale === 'en' && !isEmbed && (
        <footer className="border-t border-slate-200 bg-white px-4 py-6 text-center text-[10px] font-semibold text-slate-500 leading-relaxed max-w-2xl mx-auto w-full">
          <p className="font-black uppercase text-slate-700 tracking-wide">
            REGENOXY LLC d/b/a OxyHyperbaric · Shenandoah, TX
          </p>
          <p className="mt-2">
            Optional SMS opt-in: unchecked box on the booking form (step 3) for appointment confirmations only.
            Message frequency varies. Msg &amp; data rates may apply. Reply STOP to opt out, HELP for help.
          </p>
          <p className="mt-2">
            <a href="https://oxyhyperbaric.com/" className="text-blue-600 underline">oxyhyperbaric.com</a>
            {' · '}
            <a href={legalLinks.privacy} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">{t.privacyLink}</a>
            {' · '}
            <a href={legalLinks.terms} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">{t.termsLink}</a>
            {' · '}
            <a href={legalLinks.sms} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">{t.smsTermsLink}</a>
          </p>
        </footer>
      )}

      <AppointmentSavingOverlay
        open={isSubmitting}
        phase="creating"
        title={t.creatingTitle}
        detail={t.creatingHint}
      />
    </div>
  );
}
