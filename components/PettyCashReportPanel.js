'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getClinicTimezone, normalizeClinicId } from '../lib/clinicRegistry';
import { filterExpensesByDateRange, sumExpenses } from '../lib/pettyCash';
import { downloadCsv } from '../lib/reportCsvExport';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shiftIsoDate(iso, days) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  if (![y, m, d].every(Number.isFinite)) return iso;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function todayIsoInTz(timezone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatExpenseWhen(iso, locale, timezone) {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return String(iso);
  try {
    return new Date(t).toLocaleString(locale === 'en' ? 'en-US' : 'es-MX', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(t).toLocaleString(locale === 'en' ? 'en-US' : 'es-MX');
  }
}

export default function PettyCashReportPanel({
  activeSupabase = null,
  activeClinic = '',
  locale = 'es',
  currencyStr = 'MXN',
  startDate = '',
  endDate = '',
  onStartDateChange,
  onEndDateChange,
  onPrintHtml,
  clinicSlug = 'clinica',
  companyName = '',
}) {
  const es = locale !== 'en';
  const clinicId = normalizeClinicId(activeClinic);
  const timezone = getClinicTimezone(clinicId);

  const [allExpenses, setAllExpenses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadExpenses = useCallback(async () => {
    if (!activeSupabase) return;
    setLoading(true);
    setError('');
    try {
      const { data, error: qErr } = await activeSupabase
        .from('petty_cash_expenses')
        .select('*')
        .eq('clinic', clinicId)
        .order('created_at', { ascending: false })
        .limit(2000);
      if (qErr) {
        if (/petty_cash_expenses|schema cache|does not exist/i.test(qErr.message || '')) {
          setAllExpenses([]);
          setError(es
            ? 'Falta la tabla de caja chica (petty_cash_expenses) en Supabase.'
            : 'Petty cash table (petty_cash_expenses) is missing in Supabase.');
        } else {
          throw qErr;
        }
      } else {
        setAllExpenses(data || []);
      }
    } catch (err) {
      setError(err?.message || (es ? 'No se pudieron cargar los gastos.' : 'Could not load expenses.'));
    } finally {
      setLoading(false);
    }
  }, [activeSupabase, clinicId, es]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  const normalizedRange = useMemo(() => {
    const s = startDate || todayIsoInTz(timezone);
    const e = endDate || s;
    return s <= e ? { start: s, end: e } : { start: e, end: s };
  }, [startDate, endDate, timezone]);

  const filteredExpenses = useMemo(
    () => filterExpensesByDateRange(allExpenses, normalizedRange.start, normalizedRange.end, timezone),
    [allExpenses, normalizedRange.start, normalizedRange.end, timezone],
  );

  const totalAmount = useMemo(() => sumExpenses(filteredExpenses), [filteredExpenses]);

  const applyPreset = (preset) => {
    const today = todayIsoInTz(timezone);
    if (preset === 'today') {
      onStartDateChange?.(today);
      onEndDateChange?.(today);
    } else if (preset === 'last7') {
      onStartDateChange?.(shiftIsoDate(today, -6));
      onEndDateChange?.(today);
    } else if (preset === 'thisMonth') {
      onStartDateChange?.(`${today.slice(0, 7)}-01`);
      onEndDateChange?.(today);
    } else if (preset === 'lastMonth') {
      const [y, m] = today.split('-').map(Number);
      const firstPrev = new Date(Date.UTC(y, m - 2, 1));
      const lastPrev = new Date(Date.UTC(y, m - 1, 0));
      onStartDateChange?.(firstPrev.toISOString().slice(0, 10));
      onEndDateChange?.(lastPrev.toISOString().slice(0, 10));
    }
  };

  const handleDownloadCsv = () => {
    if (!filteredExpenses.length) {
      alert(es ? 'No hay gastos en este rango para descargar.' : 'No expenses in this range to download.');
      return;
    }
    const headers = es
      ? ['Fecha y hora', 'Motivo', 'Registrado por', `Monto (${currencyStr})`]
      : ['Date & time', 'Reason', 'Recorded by', `Amount (${currencyStr})`];
    const rows = filteredExpenses.map((row) => [
      formatExpenseWhen(row.created_at, locale, timezone),
      row.reason || '',
      row.created_by || '',
      (Number(row.amount) || 0).toFixed(2),
    ]);
    rows.push([
      es ? 'TOTAL' : 'TOTAL',
      `${filteredExpenses.length} ${es ? 'gasto(s)' : 'expense(s)'}`,
      '',
      totalAmount.toFixed(2),
    ]);
    downloadCsv({
      filename: `gastos_caja_chica_${clinicSlug}_${normalizedRange.start}_${normalizedRange.end}.csv`,
      headers,
      rows,
    });
  };

  const handlePrint = () => {
    const title = es ? 'Reporte de Gastos de Caja Chica' : 'Petty Cash Expenses Report';
    const clinicLabel = companyName || activeClinic || clinicId;
    const trs = filteredExpenses.map((row) => `
      <tr>
        <td style="border:1px solid #cbd5e1;padding:6px;font-size:11px;">${escapeHtml(formatExpenseWhen(row.created_at, locale, timezone))}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;font-size:11px;">${escapeHtml(row.reason || '')}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;font-size:11px;">${escapeHtml(row.created_by || '—')}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;font-size:11px;text-align:right;font-weight:700;">$${(Number(row.amount) || 0).toFixed(2)} ${escapeHtml(currencyStr)}</td>
      </tr>
    `).join('');

    const html = `
      <div style="font-family:Arial,sans-serif;color:#0f172a;padding:12px;">
        <h2 style="margin:0 0 4px;font-size:18px;text-transform:uppercase;">${escapeHtml(title)}</h2>
        <p style="margin:0 0 12px;font-size:12px;color:#475569;">
          <strong>${escapeHtml(clinicLabel)}</strong> · ${escapeHtml(normalizedRange.start)} → ${escapeHtml(normalizedRange.end)}
        </p>
        <p style="margin:0 0 12px;font-size:13px;">
          <strong>${es ? 'Total gastado' : 'Total spent'}:</strong> $${totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${escapeHtml(currencyStr)}
          &nbsp;·&nbsp;
          <strong>${es ? 'Movimientos' : 'Entries'}:</strong> ${filteredExpenses.length}
        </p>
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr style="background:#f1f5f9;">
              <th style="border:1px solid #cbd5e1;padding:6px;font-size:11px;text-align:left;">${es ? 'Fecha y hora' : 'Date & time'}</th>
              <th style="border:1px solid #cbd5e1;padding:6px;font-size:11px;text-align:left;">${es ? 'Motivo' : 'Reason'}</th>
              <th style="border:1px solid #cbd5e1;padding:6px;font-size:11px;text-align:left;">${es ? 'Registrado por' : 'Recorded by'}</th>
              <th style="border:1px solid #cbd5e1;padding:6px;font-size:11px;text-align:right;">${es ? 'Monto' : 'Amount'}</th>
            </tr>
          </thead>
          <tbody>
            ${trs || `<tr><td colspan="4" style="border:1px solid #cbd5e1;padding:12px;text-align:center;color:#64748b;">${es ? 'Sin gastos en este rango.' : 'No expenses in this range.'}</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
    onPrintHtml?.(html, title);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="mb-4 space-y-3 shrink-0">
        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="min-w-0 flex-1">
            <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
              {es ? 'Fecha inicio' : 'Start date'}
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => onStartDateChange?.(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg font-bold text-sm outline-none text-slate-900 bg-white"
            />
          </div>
          <div className="min-w-0 flex-1">
            <label className="block text-[10px] font-black uppercase text-slate-400 mb-1">
              {es ? 'Fecha fin' : 'End date'}
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => onEndDateChange?.(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg font-bold text-sm outline-none text-slate-900 bg-white"
            />
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={loadExpenses}
              disabled={loading}
              className="bg-slate-100 text-slate-700 border border-slate-300 px-3 py-2.5 rounded-lg text-xs font-black uppercase hover:bg-slate-200 transition disabled:opacity-50"
            >
              {loading ? (es ? 'Cargando…' : 'Loading…') : (es ? 'Actualizar' : 'Refresh')}
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="bg-emerald-700 text-white px-4 py-2.5 rounded-lg text-xs font-black uppercase hover:bg-emerald-600 transition"
            >
              {es ? 'Descargar Excel' : 'Download CSV'}
            </button>
            {onPrintHtml ? (
              <button
                type="button"
                onClick={handlePrint}
                className="bg-slate-900 text-white px-4 py-2.5 rounded-lg text-xs font-black uppercase hover:bg-slate-800 transition"
              >
                {es ? 'Imprimir' : 'Print'}
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { id: 'today', label: es ? 'Hoy' : 'Today' },
            { id: 'last7', label: es ? 'Últimos 7 días' : 'Last 7 days' },
            { id: 'thisMonth', label: es ? 'Este mes' : 'This month' },
            { id: 'lastMonth', label: es ? 'Mes pasado' : 'Last month' },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className="px-3 py-1 rounded-full text-[10px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-700 shrink-0">
          {error}
        </div>
      ) : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5 shrink-0">
        <div className="bg-amber-50 border border-amber-200 p-5 rounded-2xl flex flex-col justify-center items-center shadow-sm">
          <span className="text-xs font-black text-amber-800 uppercase tracking-widest mb-1">
            {es ? `Total Gastos Caja Chica (${currencyStr})` : `Total Petty Cash (${currencyStr})`}
          </span>
          <span className="text-3xl font-black text-amber-700">
            ${totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {currencyStr}
          </span>
        </div>
        <div className="bg-slate-50 border border-slate-200 p-5 rounded-2xl flex flex-col justify-center items-center shadow-sm">
          <span className="text-xs font-black text-slate-500 uppercase tracking-widest mb-1">
            {es ? 'Gastos Registrados' : 'Recorded Expenses'}
          </span>
          <span className="text-3xl font-black text-slate-800">{filteredExpenses.length}</span>
        </div>
      </div>

      <div className="flex-1 overflow-auto border border-slate-200 rounded-xl min-h-0">
        <table className="w-full text-left border-collapse">
          <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200">
            <tr>
              <th className="p-3 text-[10px] font-black uppercase text-slate-500">
                {es ? 'Fecha y hora' : 'Date & time'}
              </th>
              <th className="p-3 text-[10px] font-black uppercase text-slate-500">
                {es ? 'Motivo' : 'Reason'}
              </th>
              <th className="p-3 text-[10px] font-black uppercase text-slate-500">
                {es ? 'Registrado por' : 'Recorded by'}
              </th>
              <th className="p-3 text-[10px] font-black uppercase text-slate-500 text-right">
                {es ? 'Monto' : 'Amount'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {loading && !filteredExpenses.length ? (
              <tr>
                <td colSpan={4} className="p-8 text-center text-xs font-bold text-slate-400 uppercase">
                  {es ? 'Cargando gastos…' : 'Loading expenses…'}
                </td>
              </tr>
            ) : !filteredExpenses.length ? (
              <tr>
                <td colSpan={4} className="p-8 text-center text-xs font-bold text-slate-400 uppercase">
                  {es ? 'No hay gastos de caja chica en este rango de fechas.' : 'No petty cash expenses in this date range.'}
                </td>
              </tr>
            ) : (
              filteredExpenses.map((row) => (
                <tr key={row.id || `${row.created_at}-${row.amount}`} className="hover:bg-slate-50">
                  <td className="p-3 text-xs font-bold text-slate-600 whitespace-nowrap">
                    {formatExpenseWhen(row.created_at, locale, timezone)}
                  </td>
                  <td className="p-3 text-xs font-bold text-slate-800">
                    {row.reason || '—'}
                  </td>
                  <td className="p-3 text-xs font-bold text-slate-500 whitespace-nowrap">
                    {row.created_by || '—'}
                  </td>
                  <td className="p-3 text-xs font-black text-amber-800 text-right whitespace-nowrap">
                    ${(Number(row.amount) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {currencyStr}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
