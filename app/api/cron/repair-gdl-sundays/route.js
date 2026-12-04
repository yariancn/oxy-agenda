import { NextResponse } from 'next/server';
import { authorizeCron } from '../../../../lib/cronAuth.js';
import { repairGdlSundayBlocks } from '../../../../lib/repairGdlSundayBlocks.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const denied = authorizeCron(request);
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({}));
    if (body.confirm !== 'repair-gdl-sundays') {
      return NextResponse.json({ ok: false, error: 'confirm_required' }, { status: 400 });
    }
    const result = await repairGdlSundayBlocks({
      pin: body.pin || '',
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ ok: false, error: error.message || 'Repair failed' }, { status: 500 });
  }
}
