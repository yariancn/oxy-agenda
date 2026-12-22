import { NextResponse } from 'next/server';
import { authorizeCron } from '../../../../lib/cronAuth.js';
import { runReminderSweep } from '../../../../lib/dailyCron.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Barrido frecuente de recordatorios (12h antes). Requiere CRON_SECRET (Bearer o ?secret=). */
export async function GET(request) {
  const denied = authorizeCron(request);
  if (denied) return denied;
  try {
    const result = await runReminderSweep();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error?.message || 'Reminder sweep failed' }, { status: 500 });
  }
}
