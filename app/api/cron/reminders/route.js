import { NextResponse } from 'next/server';
import { authorizeCron } from '../../../../lib/cronAuth.js';
import { runReminderSweep } from '../../../../lib/dailyCron.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Recordatorios 12h antes. Sin efectos dobles: se puede llamar cada hora o cada 30 min. */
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
