/**
 * app/api/tasks/[id]/route.ts
 * PATCH  /api/tasks/:id  — partial update (status, assignees, reasons, etc.)
 * DELETE /api/tasks/:id  — soft delete (set status = 'Cancelled')
 */

import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import { TaskModel } from '@/models/Task';
import { getTodayStr } from '@/shared/lib/dateUtils';
import { AuditLogModel } from '@/models/AuditLog';
import { InAppNotificationModel } from '@/models/InAppNotification';
import { MemberModel } from '@/models/Member';
import { dispatchNotificationFlow } from '@/lib/notificationDispatcher';
import { broadcastTaskMutation, broadcastNotificationMutation, markTaskDeleted } from '@/lib/events';
import { scheduleMemberStatsSync } from '@/lib/memberStatsSync';

import { computeMultiAssigneeStatus } from '@/shared/lib/multiAssignee';
import { isStrictCeo, isCeoUser } from '@/shared/lib/rosterData';
import { requireAuth, sanitizeInput } from '@/lib/security';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type RouteContext = { params: Promise<{ id: string }> };

/* ── PATCH /api/tasks/:id ────────────────────────────────────────── */
export async function PATCH(req: NextRequest, ctx: RouteContext) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const authUser = authCheck.user;

    await connectDB();
    const rawParams = ctx?.params;
    const resolvedParams = rawParams instanceof Promise ? await rawParams : (rawParams || {});
    const id = resolvedParams.id;
    const rawBody = await req.json().catch(() => ({}));
    const body = sanitizeInput(rawBody);

    if (!id) {
      return NextResponse.json({ success: false, error: 'Task ID is required' }, { status: 400 });
    }

    // Never allow overriding the task's id or immutable Mongo fields through a PATCH
    delete body.id;
    delete body.taskId;
    delete body._id;
    delete body.__v;

    let existingTask = await TaskModel.findOne({ id }).lean();
    if (!existingTask) {
      if (body.fullTask && body.fullTask.title) {
        const toInsert = {
          ...body.fullTask,
          id,
          scheduledDate: body.fullTask.scheduledDate || new Date().toISOString().slice(0, 10),
          time: body.fullTask.time || '05:00 PM',
          priority: body.fullTask.priority || 'NORMAL',
          status: body.fullTask.status || 'Not Started',
          department: body.fullTask.department || 'General',
          creator: body.fullTask.creator || {
            id: 'mem-ops-admin',
            name: 'Operations Admin',
            email: 'ops@urbangaon.com',
            role: 'ADMIN',
            avatar: 'OA',
          },
          createdAt: body.fullTask.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        delete toInsert.actor;
        delete toInsert.actorRole;
        delete toInsert.fullTask;
        const created = await TaskModel.create(toInsert);
        existingTask = created.toObject();
      } else {
        return NextResponse.json({ success: false, error: `Task '${id}' not found` }, { status: 404 });
      }
    }

    // Flowchart 8: Multi-Assignee Overall Status & Progress calculation
    const hasAssignees = (body.assignees && Array.isArray(body.assignees)) || (existingTask.assignees && existingTask.assignees.length > 0);
    if (body.status === 'On Hold' && !body.assignees && existingTask.assignees && Array.isArray(existingTask.assignees)) {
      body.assignees = existingTask.assignees.map((a: any) =>
        a.status !== 'Done' && a.status !== 'Cancelled' ? { ...a, status: 'On Hold' } : a
      );
      body.pendingCeoApproval = false;
    } else if (
      body.status &&
      body.status !== 'On Hold' &&
      existingTask.status === 'On Hold'
    ) {
      if (body.holdReason === undefined) {
        body.holdReason = '';
      }
      if (!body.assignees && existingTask.assignees && Array.isArray(existingTask.assignees)) {
        body.assignees = existingTask.assignees.map((a: any) =>
          a.status === 'On Hold' ? { ...a, status: body.status } : a
        );
      }
    }
    if ((body.status === 'In Progress' || body.status === 'Not Started') && !body.assignees && existingTask.assignees && Array.isArray(existingTask.assignees)) {
      body.assignees = existingTask.assignees.map((a: any) =>
        a.status === 'Done' || a.status === 'On Hold' ? { ...a, status: body.status, completedAt: undefined } : a
      );
      body.pendingCeoApproval = false;
    }
    const effDl = (body.dueDate && typeof body.dueDate === 'string' && body.dueDate.trim().length > 0)
      ? body.dueDate.trim()
      : (typeof body.scheduledDate === 'string' ? body.scheduledDate.trim() : '');
    if (effDl) {
      if (!body.dueDate) {
        body.dueDate = effDl;
      }
      const todayIso = getTodayStr();
      // If task deadline is today or in future, it is strictly not overdue
      if (effDl >= todayIso) {
        body.isOverdue = false;
        body.isPendingNoReason = false;
        body.overdueDays = 0;
      } else if (body.status !== 'Done' && existingTask.status !== 'Done' && body.status !== 'Cancelled') {
        body.isOverdue = true;
      }
    }
    if (hasAssignees && !body.status) {
      const mergedForCompute = {
        ...existingTask,
        ...body,
      };
      const comp = computeMultiAssigneeStatus(mergedForCompute);
      body.status = comp.status;
      body.progressPercent = comp.progressPercent;
    }

    // Extract metadata for audit logging and sanitize body for TaskModel
    const actorInput = body.actor;
    const actorRoleInput = body.actorRole;
    const auditActionInput = body.auditAction;
    const auditNotesInput = body.auditNotes;
    delete body.actor;
    delete body.actorRole;
    delete body.auditAction;
    delete body.auditNotes;
    delete body.fullTask;

    // Derive caller identity and role strictly from verified JWT (prevent header spoofing & mass assignment)
    const actorRole = authUser.role;
    const actorEmail = authUser.email.toLowerCase().trim();
    const actorId = authUser.userId;
    const callerName = authUser.name;
    const isCallerCeo = authUser.isFounder || isCeoUser({ id: actorId, name: callerName, email: actorEmail, role: actorRole });
    const isCallerAdminOrCeo = actorRole === 'ADMIN' || actorRole === 'SUPER_ADMIN' || isCallerCeo;

    if (!isCallerAdminOrCeo) {
      delete body.ceoApprovedAt;
      delete body.ceoApprovedBy;
      delete body.editedByAdmin;
      delete body.creator;
      delete body.requiresCeoApproval;
    }

    if (actorRole === 'ADMIN' || actorRole === 'SUPER_ADMIN') {
      body.editedByAdmin = true;
    }

    delete body.actorEmail;
    delete body.actorId;

    // Authorization: Only Admin, Super Admin, and CEO can cancel tasks
    if (body.status === 'Cancelled' && existingTask.status !== 'Cancelled' && !isCallerAdminOrCeo) {
      return NextResponse.json({ success: false, error: 'Access Denied: Only Admin, Super Admin, and CEO have permission to cancel deliverables.' }, { status: 403 });
    }

    // Executive Governance Rule: Final Approval to Sukh Sagar Sir before completing any deliverable
    if (body.status === 'Done') {
      if (!isCallerCeo && existingTask.status !== 'Done') {
        body.status = 'Review';
        body.pendingCeoApproval = true;
        body.ceoApprovalRequestedAt = new Date().toISOString();
        body.ceoApprovalRequestedBy = callerName || 'Staff Member';
      } else {
        body.status = 'Done';
        body.pendingCeoApproval = false;
        body.progressPercent = 100;
        body.isOverdue = false;
        body.isPendingNoReason = false;
        body.overdueDays = 0;
        if (!body.ceoApprovedAt) body.ceoApprovedAt = new Date().toISOString();
        if (!body.ceoApprovedBy) body.ceoApprovedBy = callerName || 'Mr. Sukh Sagar Singh Bhati (CEO)';
        if (body.assignees && Array.isArray(body.assignees)) {
          body.assignees = body.assignees.map((a: any) => ({
            ...a,
            status: 'Done',
            completedAt: a.completedAt || new Date().toISOString()
          }));
        }
      }
    }

    const updated = await TaskModel.findOneAndUpdate(
      { id },
      { $set: { ...body, updatedAt: new Date().toISOString() } },
      { new: true, lean: true }
    );

    if (!updated) {
      return NextResponse.json({ success: false, error: `Task '${id}' not found` }, { status: 404 });
    }

    // Flowchart 8 Step 13: "Audit log records each change"
    const actorName = typeof actorInput === 'string'
      ? actorInput
      : (typeof actorInput === 'object' && actorInput?.name)
        ? actorInput.name
        : req.headers.get('x-user-name') || 'Team Member';

    const auditAction = auditActionInput || (body.status && body.status !== existingTask.status ? 'STATUS_CHANGE' : 'UPDATED');

    await AuditLogModel.create({
      id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      taskId: id,
      taskTitle: (updated as { title?: string }).title || id,
      action: auditAction,
      fieldChanged: Object.keys(body).join(', '),
      oldValue: `Status: ${existingTask.status}`,
      newValue: `Status: ${updated.status}`,
      actor: actorName,
      actorRole: actorRole,
      ipAddress: req.headers.get('x-forwarded-for') || '127.0.0.1',
      deviceInfo: req.headers.get('user-agent') || 'Task Operations Engine',
      notes: auditNotesInput || `Updated deliverable under Multi-Assignee lifecycle. Status: ${updated.status}`,
    }).catch(err => console.debug('[API/tasks/[id] AuditLog]', err));

    // Notify Reporting Manager(s) by email & in-app whenever a task (or assignee) is put On Hold
    const prevAssignees = Array.isArray(existingTask.assignees) ? existingTask.assignees : [];
    const nextAssignees = Array.isArray((updated as any).assignees) ? (updated as any).assignees : [];
    const newlyHeldAssignees = nextAssignees.filter((nextA: any) => {
      if (nextA?.status !== 'On Hold') return false;
      const prevA = prevAssignees.find(
        (p: any) =>
          (p.id && nextA.id && p.id === nextA.id) ||
          (p.email && nextA.email && String(p.email).toLowerCase() === String(nextA.email).toLowerCase())
      );
      return !prevA || prevA.status !== 'On Hold';
    });
    const taskJustPutOnHold = updated.status === 'On Hold' && existingTask.status !== 'On Hold';

    if (taskJustPutOnHold || newlyHeldAssignees.length > 0) {
      void (async () => {
        try {
          const allMembers = await MemberModel.find({}).lean().exec();
          const managerRecipients = new Map<string, { email: string; name: string }>();

          const addReportingManagerFor = (empId?: string, empEmail?: string, empName?: string) => {
            const cleanEmail = String(empEmail || '').toLowerCase().trim();
            const cleanName = String(empName || '').toLowerCase().trim();
            const memberDoc: any = allMembers.find(
              (m: any) =>
                (empId && m.id === empId) ||
                (cleanEmail && m.email && String(m.email).toLowerCase().trim() === cleanEmail) ||
                (cleanName && m.name && String(m.name).toLowerCase().trim() === cleanName)
            );
            if (!memberDoc) return;

            let mgrDoc: any = null;
            if (memberDoc.managerId) {
              mgrDoc = allMembers.find((m: any) => m.id === memberDoc.managerId);
            }
            if (!mgrDoc && memberDoc.managerEmail) {
              const mgrEmailLower = String(memberDoc.managerEmail).toLowerCase().trim();
              mgrDoc = allMembers.find((m: any) => m.email && String(m.email).toLowerCase().trim() === mgrEmailLower);
            }
            if (!mgrDoc && memberDoc.manager) {
              const mgrNameLower = String(memberDoc.manager).toLowerCase().trim();
              mgrDoc = allMembers.find((m: any) => m.name && String(m.name).toLowerCase().trim() === mgrNameLower);
            }

            const resolvedMgrEmail = String(mgrDoc?.email || memberDoc.managerEmail || '').toLowerCase().trim();
            const resolvedMgrName = String(mgrDoc?.name || memberDoc.manager || 'Reporting Manager').trim();
            if (resolvedMgrEmail && resolvedMgrEmail.includes('@') && resolvedMgrEmail !== actorEmail) {
              managerRecipients.set(resolvedMgrEmail, { email: resolvedMgrEmail, name: resolvedMgrName });
            }
          };

          // 1. Reporting manager of the person who put the task On Hold
          addReportingManagerFor(actorId, actorEmail, actorName);

          // 2. Reporting manager(s) of newly held assignees (or all assignees if whole task put On Hold)
          const relevantAssignees = newlyHeldAssignees.length > 0 ? newlyHeldAssignees : nextAssignees;
          for (const a of relevantAssignees) {
            addReportingManagerFor(a.id, a.email, a.name);
          }

          if (managerRecipients.size > 0) {
            const holdReasonText =
              String((updated as any).holdReason || body.holdReason || '').trim() ||
              String(newlyHeldAssignees[0]?.remarks || '').trim() ||
              'No reason provided';
            const taskTitleStr = String((updated as any).title || id);

            await dispatchNotificationFlow({
              eventType: 'TASK_ON_HOLD',
              recipients: Array.from(managerRecipients.values()),
              title: `Task Put On Hold: "${taskTitleStr}"`,
              message: `${actorName} put "${taskTitleStr}" on hold. Reason: "${holdReasonText}"`,
              taskId: id,
              taskTitle: taskTitleStr,
              metadata: {
                putOnHoldBy: actorName,
                holdReason: holdReasonText,
                department: (updated as any).department,
                priority: (updated as any).priority,
                scheduledDate: (updated as any).dueDate || (updated as any).scheduledDate,
              },
            });
          }
        } catch (err) {
          console.warn('[API/tasks PATCH On-Hold Manager Notification] Error:', err);
        }
      })();
    }

    // Broadcast instant real-time update to all connected devices worldwide
    broadcastTaskMutation({
      action: 'UPDATED',
      taskId: id,
      taskTitle: (updated as { title?: string }).title || id,
      task: updated,
    });
    broadcastNotificationMutation({ action: 'REFRESH' });
    scheduleMemberStatsSync();

    return NextResponse.json({ success: true, data: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/tasks PATCH]', msg);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

/* ── DELETE /api/tasks/:id ───────────────────────────────────────── */
export async function DELETE(req: NextRequest, ctx: RouteContext) {
  try {
    const authCheck = requireAuth(req, ['SUPER_ADMIN', 'ADMIN']);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const authUser = authCheck.user;

    await connectDB();
    const rawParams = ctx?.params;
    const resolvedParams = rawParams instanceof Promise ? await rawParams : (rawParams || {});
    const id = resolvedParams.id;

    if (!id) {
      return NextResponse.json({ success: false, error: 'Task ID is required' }, { status: 400 });
    }

    const { searchParams } = new URL(req.url);
    const soft = searchParams.get('soft') === 'true';

    let deletedOrUpdated;
    if (soft) {
      // Soft delete — mark as Cancelled
      deletedOrUpdated = await TaskModel.findOneAndUpdate(
        { id },
        {
          $set: {
            status: 'Cancelled',
            cancellationReason: 'Deleted via API',
            updatedAt: new Date().toISOString(),
          },
        },
        { new: true, lean: true }
      );
    } else {
      // Hard delete — permanently remove task record from MongoDB
      deletedOrUpdated = await TaskModel.findOneAndDelete({ id }).lean();
    }

    if (!deletedOrUpdated) {
      return NextResponse.json({ success: false, error: `Task '${id}' not found` }, { status: 404 });
    }

    // Immediately mark as deleted in in-memory tombstone to eliminate replication race condition
    markTaskDeleted(id);
    await InAppNotificationModel.deleteMany({ taskId: id }).catch(() => { });
    broadcastNotificationMutation({ action: 'REFRESH' });

    const taskTitle = (deletedOrUpdated as { title?: string }).title || id;

    const callerEmail = authUser.email;
    const callerName = authUser.name;
    const callerRole = authUser.role;

    // Persist server-side audit entry so cross-device sync catches the deletion across serverless instances
    await AuditLogModel.create({
      id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      taskId: id,
      taskTitle: taskTitle,
      action: 'DELETED',
      fieldChanged: 'Task Deleted',
      oldValue: taskTitle,
      newValue: 'DELETED',
      actor: callerName,
      actorRole: callerRole,
      ipAddress: req.headers.get('x-forwarded-for') || '127.0.0.1',
      deviceInfo: req.headers.get('user-agent') || 'Browser Device',
      notes: soft ? 'Task soft-deleted' : `Task permanently deleted by ${callerName}`,
    }).catch(err => console.error('[API/tasks DELETE audit log error]', err));

    // Broadcast instant real-time deletion to all connected devices worldwide
    broadcastTaskMutation({ action: 'DELETED', taskId: id, taskTitle });
    scheduleMemberStatsSync();

    return NextResponse.json({
      success: true,
      message: soft ? `Task '${id}' soft-deleted` : `Task '${id}' permanently deleted`,
      data: deletedOrUpdated,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/tasks DELETE]', msg);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
