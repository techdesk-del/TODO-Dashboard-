/**
 * app/api/mom/[id]/route.ts
 * PATCH  /api/mom/:id  — { op: 'update' | 'review' | 'action_status', ... }
 * DELETE /api/mom/:id  — delete a MOM (author for drafts; CEO / Super Admin for any)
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
  publishMom,
  notifyMomReviewed,
  enrichMomsWithTaskStatus,
} from '@/lib/momService';
import {
  canViewAllMoms,
  canReviewMom,
  isSamePerson,
  isMomParticipant,
} from '@/shared/lib/modulePermissions';
import type { MeetingMinute } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type RouteContext = { params: Promise<{ id: string }> };

const forbidden = (error: string) => NextResponse.json({ success: false, error }, { status: 403 });
const strip = (doc: any) => {
  if (!doc) return doc;
  const { _id, ...rest } = doc;
  return rest;
};

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const user = authCheck.user;
    const { id } = await ctx.params;

    await connectDB();
    const body = sanitizeInput(await req.json().catch(() => ({})));
    const existing = (await MeetingMinuteModel.findOne({ id }).lean().exec()) as MeetingMinute | null;
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Minutes of meeting not found.' }, { status: 404 });
    }

    const isAuthor = isSamePerson(user, existing.createdBy);
    const isAdmin = canViewAllMoms(user);
    const isReviewer = canReviewMom(user);
    const nowIso = new Date().toISOString();
    const op = String(body.op || 'update');
    let updated: MeetingMinute | null = null;

    if (op === 'update') {
      if (!isAuthor && !isAdmin) return forbidden('Only the author can edit these minutes.');
      if (existing.status === 'Reviewed' && !isAdmin) {
        return forbidden('These minutes have already been reviewed and are locked for editing.');
      }

      const changes = normalizeMomInput(body, existing);
      const merged = { ...existing, ...changes } as MeetingMinute;
      const shouldSubmit = body.submit === true;

      if (shouldSubmit) {
        const validationError = validateMomForSubmit(merged);
        if (validationError) return NextResponse.json({ success: false, error: validationError }, { status: 400 });
      }

      const wasPublished = existing.status !== 'Draft';
      const nextStatus = shouldSubmit ? 'Submitted' : existing.status;
      updated = (await MeetingMinuteModel.findOneAndUpdate(
        { id },
        {
          $set: {
            ...changes,
            status: nextStatus,
            ...(shouldSubmit ? { submittedAt: nowIso } : {}),
            updatedAt: nowIso,
          },
        },
        { new: true, lean: true }
      )) as MeetingMinute | null;

      // Publishing (first submit, resubmit after revision, or new action items on a live MOM)
      const hasUnlinkedItems = (updated?.actionItems || []).some((a) => !a.taskId && a.owner?.email);
      if (updated && (shouldSubmit || (wasPublished && hasUnlinkedItems))) {
        const member: any = await MemberModel.findOne({ email: user.email.toLowerCase() }).lean().exec().catch(() => null);
        updated = await publishMom(
          updated,
          { id: member?.id || user.userId, name: member?.name || user.name, email: user.email, role: user.role },
          {
            ip: req.headers.get('x-forwarded-for') || '127.0.0.1',
            device: req.headers.get('user-agent') || 'Browser',
            isResubmission: wasPublished,
          }
        );
      }
    } else if (op === 'review') {
      if (!isReviewer) return forbidden('Only the Managing Director can review minutes of meeting.');
      if (existing.status === 'Draft') {
        return NextResponse.json({ success: false, error: 'Draft minutes cannot be reviewed until they are submitted.' }, { status: 400 });
      }
      const decision = body.decision === 'Needs Revision' ? 'Needs Revision' : 'Reviewed';
      const remarks = String(body.remarks || '').trim().slice(0, 3000);
      if (decision === 'Needs Revision' && !remarks) {
        return NextResponse.json({ success: false, error: 'Please add remarks explaining what needs to be revised.' }, { status: 400 });
      }
      updated = (await MeetingMinuteModel.findOneAndUpdate(
        { id },
        { $set: { status: decision, ceoRemarks: remarks, reviewedBy: user.name, reviewedAt: nowIso, updatedAt: nowIso } },
        { new: true, lean: true }
      )) as MeetingMinute | null;
      if (updated) notifyMomReviewed(updated, user.name);
    } else if (op === 'action_status') {
      const actionId = String(body.actionId || '');
      const status = ['Open', 'In Progress', 'Done'].includes(body.status) ? body.status : null;
      const item = (existing.actionItems || []).find((a) => a.id === actionId);
      if (!item || !status) {
        return NextResponse.json({ success: false, error: 'Invalid action item or status.' }, { status: 400 });
      }
      if (!isAuthor && !isAdmin && !isReviewer && !isSamePerson(user, item.owner)) {
        return forbidden('Only the action owner or the MOM author can update this action item.');
      }
      updated = (await MeetingMinuteModel.findOneAndUpdate(
        { id, 'actionItems.id': actionId },
        { $set: { 'actionItems.$.status': status, updatedAt: nowIso } },
        { new: true, lean: true }
      )) as MeetingMinute | null;
    } else {
      return NextResponse.json({ success: false, error: `Unsupported operation '${op}'.` }, { status: 400 });
    }

    if (!updated) {
      return NextResponse.json({ success: false, error: 'Minutes of meeting not found.' }, { status: 404 });
    }

    broadcastMomMutation({ action: 'UPDATED', momId: id, status: updated.status });
    const [enriched] = await enrichMomsWithTaskStatus([strip(updated)]);
    return NextResponse.json({ success: true, data: enriched });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/mom PATCH]', msg);
    return NextResponse.json({ success: false, error: 'Unable to update the minutes of meeting.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const user = authCheck.user;
    const { id } = await ctx.params;

    await connectDB();
    const existing = (await MeetingMinuteModel.findOne({ id }).lean().exec()) as MeetingMinute | null;
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Minutes of meeting not found.' }, { status: 404 });
    }

    const isAuthor = isSamePerson(user, existing.createdBy);
    const isAdmin = canViewAllMoms(user);
    if (!isAdmin && !(isAuthor && existing.status === 'Draft')) {
      return forbidden(
        isMomParticipant(user, existing)
          ? 'Submitted minutes can only be deleted by the CEO or Super Admin.'
          : 'You do not have permission to delete these minutes.'
      );
    }

    await MeetingMinuteModel.deleteOne({ id });
    broadcastMomMutation({ action: 'DELETED', momId: id });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/mom DELETE]', msg);
    return NextResponse.json({ success: false, error: 'Unable to delete the minutes of meeting.' }, { status: 500 });
  }
}
