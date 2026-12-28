/**
 * app/api/mom/route.ts
 * GET  /api/mom  — list Minutes of Meeting visible to the caller
 * POST /api/mom  — record a new MOM (as Draft, or publish immediately with { submit: true })
 */

import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import { MeetingMinuteModel } from '@/models/MeetingMinute';
import { MemberModel } from '@/models/Member';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { broadcastMomMutation } from '@/lib/events';
import {
  normalizeMomInput,
  validateMomForSubmit,
  generateMomNumber,
  publishMom,
  enrichMomsWithTaskStatus,
} from '@/lib/momService';
import { canViewAllMoms } from '@/shared/lib/modulePermissions';
import { getTodayStr } from '@/shared/lib/dateUtils';
import type { MeetingMinute } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const user = authCheck.user;
    const me = user.email.toLowerCase().trim();

    await connectDB();

    const query: Record<string, unknown> = canViewAllMoms(user)
      ? { $or: [{ status: { $ne: 'Draft' as const } }, { 'createdBy.email': me }] }
      : {
          $or: [
            { 'createdBy.email': me },
            {
              $and: [
                { status: { $ne: 'Draft' as const } },
                { $or: [{ 'chairperson.email': me }, { 'attendees.email': me }, { 'actionItems.owner.email': me }] },
              ],
            },
          ],
        };

    const moms = (await MeetingMinuteModel.find(query)
      .sort({ meetingDate: -1, createdAt: -1 })
      .limit(500)
      .lean()
      .exec()) as unknown as MeetingMinute[];

    const data = await enrichMomsWithTaskStatus(moms.map(({ _id, ...rest }: any) => rest));
    return NextResponse.json({ success: true, data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/mom GET]', msg);
    return NextResponse.json({ success: false, error: 'Unable to load minutes of meeting.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const user = authCheck.user;

    await connectDB();
    const body = sanitizeInput(await req.json().catch(() => ({})));
    const input = normalizeMomInput(body);

    if (!input.title) {
      return NextResponse.json({ success: false, error: 'Meeting title is required.' }, { status: 400 });
    }

    const shouldSubmit = body.submit === true;
    if (shouldSubmit) {
      const validationError = validateMomForSubmit(input);
      if (validationError) {
        return NextResponse.json({ success: false, error: validationError }, { status: 400 });
      }
    }

    const member: any = await MemberModel.findOne({ email: user.email.toLowerCase().trim() }).lean().exec().catch(() => null);
    const nowIso = new Date().toISOString();

    let created: MeetingMinute | null = null;
    for (let attempt = 0; attempt < 3 && !created; attempt++) {
      try {
        const doc = await MeetingMinuteModel.create({
          attendees: [],
          decisions: [],
          actionItems: [],
          discussion: '',
          meetingType: 'Internal',
          mode: 'In Person',
          ...input,
          meetingDate: input.meetingDate || getTodayStr(),
          id: `mom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          momNumber: await generateMomNumber(),
          status: shouldSubmit ? 'Submitted' : 'Draft',
          submittedAt: shouldSubmit ? nowIso : undefined,
          createdBy: {
            id: member?.id || user.userId,
            name: member?.name || user.name,
            email: user.email.toLowerCase().trim(),
            department: member?.department || user.department,
            designation: member?.designation,
            role: user.role,
          },
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        created = doc.toObject() as MeetingMinute;
      } catch (err: any) {
        // Retry only on a duplicate MOM number race
        if (err?.code !== 11000) throw err;
      }
    }

    if (!created) {
      return NextResponse.json({ success: false, error: 'Could not allocate a MOM number. Please try again.' }, { status: 409 });
    }

    if (shouldSubmit) {
      created = await publishMom(
        created,
        { id: member?.id || user.userId, name: member?.name || user.name, email: user.email, role: user.role },
        {
          ip: req.headers.get('x-forwarded-for') || '127.0.0.1',
          device: req.headers.get('user-agent') || 'Browser',
          isResubmission: false,
        }
      );
    }

    broadcastMomMutation({ action: 'CREATED', momId: created.id, status: created.status });
    const { _id, ...data } = created as any;
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/mom POST]', msg);
    return NextResponse.json({ success: false, error: 'Unable to save the minutes of meeting.' }, { status: 500 });
  }
}
