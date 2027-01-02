/**
 * backend/lib/momService.ts — Minutes of Meeting domain service
 *
 * Responsibilities:
 *  - Input normalization & validation (whitelisted fields only)
 *  - Sequential MOM numbering (MOM-YYYY-NNNN)
 *  - Publishing: converts action items into tracked deliverables (tasks) and
 *    notifies attendees, action owners and the MD — replacing verbal follow-ups.
 *  - Review notifications back to the MOM author
 *  - Live enrichment of action items with their linked task status
 */

import { MeetingMinuteModel } from '@/models/MeetingMinute';
import { TaskModel } from '@/models/Task';
import { MemberModel } from '@/models/Member';
import { AuditLogModel } from '@/models/AuditLog';
import { broadcastTaskMutation } from '@/lib/events';
import { scheduleMemberStatsSync } from '@/lib/memberStatsSync';
import { getTodayStr } from '@/shared/lib/dateUtils';
import { isStrictCeo } from '@/shared/lib/rosterData';
import {
  createInAppNotification,
  sendModuleEmail,
  uniqueRecipients,
  escapeHtml,
  type Recipient,
} from '@/lib/moduleNotify';
import type {
  MeetingMinute,
  MomActionItem,
  PersonRef,
  TaskPriority,
  MomMeetingType,
  MomMode,
  Role,
} from '@/types';

const MEETING_TYPES: MomMeetingType[] = ['Internal', 'Client', 'Vendor', 'Review', 'Site Visit', 'Other'];
const MODES: MomMode[] = ['In Person', 'Virtual', 'Phone Call'];
const PRIORITIES: TaskPriority[] = ['URGENT', 'HIGH', 'NORMAL'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

const str = (v: unknown, max = 500) => String(v ?? '').trim().slice(0, max);
const optDate = (v: unknown) => (DATE_RE.test(str(v, 10)) ? str(v, 10) : undefined);
const optTime = (v: unknown) => (TIME_RE.test(str(v, 5)) ? str(v, 5) : undefined);

export function normalizePerson(raw: any): PersonRef | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const name = str(raw.name, 120);
  if (!name) return undefined;
  return {
    id: str(raw.id, 80),
    name,
    email: str(raw.email, 160).toLowerCase(),
    department: str(raw.department, 120) || undefined,
    designation: str(raw.designation, 160) || undefined,
  };
}

function normalizeActionItems(raw: unknown, existing: MomActionItem[] = []): MomActionItem[] {
  if (!Array.isArray(raw)) return existing;
  const existingById = new Map(existing.map((a) => [a.id, a]));
  return raw
    .slice(0, 100)
    .map((item: any) => {
      const description = str(item?.description, 1000);
      if (!description) return null;
      const id = str(item?.id, 80) || `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const prev = existingById.get(id);
      const status = ['Open', 'In Progress', 'Done'].includes(item?.status) ? item.status : prev?.status || 'Open';
      const ownerCodeRaw = str(item?.ownerCode, 16).toUpperCase();
      return {
        id,
        description,
        owner: normalizePerson(item?.owner),
        ownerCode: ownerCodeRaw || undefined,
        assignedOn: optDate(item?.assignedOn),
        dueDate: optDate(item?.dueDate),
        revisedTargetDate: optDate(item?.revisedTargetDate),
        priority: PRIORITIES.includes(item?.priority) ? item.priority : 'NORMAL',
        status,
        // taskId is server-owned: never accept it from the client
        taskId: prev?.taskId,
      } as MomActionItem;
    })
    .filter(Boolean) as MomActionItem[];
}

/** Whitelists and normalizes the editable MOM fields from a request body. */
export function normalizeMomInput(body: any, existing?: Partial<MeetingMinute>): Partial<MeetingMinute> {
  const out: Partial<MeetingMinute> = {};
  if ('title' in body) out.title = str(body.title, 300);
  if ('subtitle' in body) out.subtitle = str(body.subtitle, 300);
  if ('companyName' in body) out.companyName = str(body.companyName, 200) || 'URBANGAON PROPERTIES PRIVATE LIMITED';
  if ('meetingDate' in body) out.meetingDate = optDate(body.meetingDate) || existing?.meetingDate || getTodayStr();
  if ('lastReviewedOn' in body) out.lastReviewedOn = optDate(body.lastReviewedOn);
  if ('startTime' in body) out.startTime = optTime(body.startTime);
  if ('endTime' in body) out.endTime = optTime(body.endTime);
  if ('meetingType' in body) out.meetingType = MEETING_TYPES.includes(body.meetingType) ? body.meetingType : 'Internal';
  if ('mode' in body) out.mode = MODES.includes(body.mode) ? body.mode : 'In Person';
  if ('location' in body) out.location = str(body.location, 200);
  if ('department' in body) out.department = str(body.department, 120);
  if ('chairperson' in body) out.chairperson = normalizePerson(body.chairperson);
  if ('attendees' in body) {
    out.attendees = (Array.isArray(body.attendees) ? body.attendees : [])
      .slice(0, 100)
      .map(normalizePerson)
      .filter(Boolean) as PersonRef[];
  }
  if ('externalAttendees' in body) out.externalAttendees = str(body.externalAttendees, 1000);
  if ('agenda' in body) out.agenda = str(body.agenda, 5000);
  if ('discussion' in body) out.discussion = str(body.discussion, 20000);
  if ('decisions' in body) {
    out.decisions = (Array.isArray(body.decisions) ? body.decisions : [])
      .map((d: unknown) => str(d, 1000))
      .filter(Boolean)
      .slice(0, 100);
  }
  if ('actionItems' in body) out.actionItems = normalizeActionItems(body.actionItems, existing?.actionItems || []);
  if ('nextMeetingDate' in body) out.nextMeetingDate = optDate(body.nextMeetingDate);
  if ('nextReviewNote' in body) out.nextReviewNote = str(body.nextReviewNote, 80);
  if ('preparedBy' in body) out.preparedBy = str(body.preparedBy, 200);
  return out;
}

export function validateMomForSubmit(mom: Partial<MeetingMinute>): string | null {
  if (!mom.title || !mom.title.trim()) return 'Site / Meeting title is required.';
  if (!mom.meetingDate) return 'MOM date is required.';
  const hasDiscussion = Boolean(mom.discussion && mom.discussion.trim().length >= 5);
  const hasActions = Boolean(mom.actionItems && mom.actionItems.length > 0);
  if (!hasDiscussion && !hasActions) {
    return 'Please add at least one Action Tracker item or a Discussion Summary before submitting.';
  }
  return null;
}

export async function generateMomNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `MOM-${year}-`;
  const latest = await MeetingMinuteModel.find({ momNumber: { $regex: `^${prefix}` } })
    .select({ momNumber: 1 })
    .sort({ momNumber: -1 })
    .limit(1)
    .lean()
    .exec();
  const lastSeq = latest.length ? parseInt(String(latest[0].momNumber).slice(prefix.length), 10) || 0 : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
}

async function findMdRecipient(): Promise<Recipient> {
  try {
    const members = await MemberModel.find({ status: { $ne: 'DEACTIVATED' } }).lean().exec();
    const ceo = (members as any[]).find((m) => isStrictCeo(m));
    if (ceo?.email) return { email: String(ceo.email).toLowerCase(), name: ceo.name || 'Mr. Sukh Sagar' };
  } catch {
    /* fall through */
  }
  return { email: 'ceo@urbangaon.com', name: 'Mr. Sukh Sagar' };
}

/**
 * Creates a tracked deliverable for every action item that has an owner and no linked task yet.
 * Returns the updated action items (with taskId populated).
 */
async function createTasksForActionItems(
  mom: MeetingMinute,
  actor: { id: string; name: string; email: string; role: string },
  meta: { ip: string; device: string }
): Promise<MomActionItem[]> {
  const today = getTodayStr();
  const updated: MomActionItem[] = [];

  for (const item of mom.actionItems || []) {
    if (item.taskId || !item.owner?.email || isStrictCeo(item.owner)) {
      updated.push(item);
      continue;
    }

    const taskId = `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const targetDate = item.revisedTargetDate || item.dueDate;
    const dueDate = targetDate && targetDate >= today ? targetDate : today;
    const scheduledDate = item.assignedOn || mom.meetingDate || today;
    const department = item.owner.department || mom.department || 'General';
    const nowIso = new Date().toISOString();

    try {
      const taskPayload = {
        id: taskId,
        title: `[${mom.momNumber}] ${item.description}`.slice(0, 500),
        description: `Action item from Minutes of Meeting "${mom.title}" held on ${mom.meetingDate}.`,
        scheduledDate,
        dueDate,
        time: '06:00 PM',
        priority: item.priority || 'NORMAL',
        status: 'In Progress',
        project: 'General Operations',
        location: mom.location || 'Jaipur',
        department,
        creator: { id: actor.id, name: actor.name, email: actor.email, role: actor.role },
        assignees: [
          {
            id: item.owner.id || `mem-${Math.random().toString(36).slice(2, 7)}`,
            name: item.owner.name,
            email: item.owner.email,
            department,
            designation: item.owner.designation || 'Specialist',
            avatar: item.owner.name.slice(0, 2).toUpperCase(),
            status: 'In Progress',
          },
        ],
        notes: `Source: ${mom.momNumber} • Meeting: ${mom.title} (${mom.meetingDate})`,
        inputMethod: 'Type',
        requiresCeoApproval: true,
        isJustAdded: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const saved = await TaskModel.findOneAndUpdate({ id: taskId }, { $set: taskPayload }, { upsert: true, new: true, lean: true });

      AuditLogModel.create({
        id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: nowIso,
        taskId,
        taskTitle: taskPayload.title,
        action: 'CREATED',
        fieldChanged: 'Task Created (MOM Action Item)',
        oldValue: 'None',
        newValue: `Assignee: ${item.owner.name} | Priority: ${taskPayload.priority} | Due: ${dueDate}`,
        actor: actor.name,
        actorRole: (['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'EMPLOYEE'].includes(actor.role) ? actor.role : 'EMPLOYEE') as Role,
        ipAddress: meta.ip,
        deviceInfo: meta.device,
        notes: `Auto-created from ${mom.momNumber} (${mom.title}).`,
      }).catch(() => {});

      broadcastTaskMutation({ action: 'CREATED', taskId, taskTitle: taskPayload.title, task: saved || taskPayload });
      updated.push({ ...item, taskId });
    } catch (err) {
      console.warn('[MOM] Failed to create task for action item:', err);
      updated.push(item);
    }
  }

  scheduleMemberStatsSync();
  return updated;
}

function actionItemsTableHtml(items: MomActionItem[], fallbackAssignedOn?: string): string {
  if (!items.length) return '';
  const rows = items
    .map(
      (a, i) =>
        `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#f8fafc'};">
          <td style="padding:8px;border-top:1px solid #cbd5e1;font-size:12px;color:#334155;text-align:center;font-weight:700;">${i + 1}</td>
          <td style="padding:8px;border-top:1px solid #cbd5e1;font-size:12px;color:#0b4f7a;font-weight:800;white-space:nowrap;text-align:center;">${escapeHtml(a.ownerCode || a.owner?.name || 'TBC')}</td>
          <td style="padding:8px;border-top:1px solid #cbd5e1;font-size:13px;color:#0f172a;">${escapeHtml(a.description)}</td>
          <td style="padding:8px;border-top:1px solid #cbd5e1;font-size:12px;color:#334155;white-space:nowrap;text-align:center;">${escapeHtml(a.assignedOn || fallbackAssignedOn || '—')}</td>
          <td style="padding:8px;border-top:1px solid #cbd5e1;font-size:12px;color:#334155;white-space:nowrap;text-align:center;">${escapeHtml(a.dueDate || '—')}</td>
          <td style="padding:8px;border-top:1px solid #cbd5e1;font-size:12px;color:#334155;white-space:nowrap;text-align:center;">${escapeHtml(a.revisedTargetDate || '—')}</td>
        </tr>`
    )
    .join('');
  return `<div style="font-size:12px;font-weight:800;color:#0b4f7a;text-transform:uppercase;letter-spacing:0.04em;margin:18px 0 8px;">ACTION TRACKER</div>
  <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #cbd5e1;border-collapse:collapse;">
    <tr style="background:#0b4f7a;color:#ffffff;">
      <th rowspan="2" style="padding:8px;font-size:11px;text-align:center;border:1px solid #0b4f7a;">S.No</th>
      <th rowspan="2" style="padding:8px;font-size:11px;text-align:center;border:1px solid #0b4f7a;">WHO</th>
      <th rowspan="2" style="padding:8px;font-size:11px;text-align:left;border:1px solid #0b4f7a;">WHAT</th>
      <th colspan="3" style="padding:6px 8px;font-size:11px;text-align:center;border:1px solid #0b4f7a;">WHEN</th>
    </tr>
    <tr style="background:#dceaf5;color:#0b4f7a;">
      <th style="padding:6px 8px;font-size:11px;text-align:center;border:1px solid #cbd5e1;">Assigned on</th>
      <th style="padding:6px 8px;font-size:11px;text-align:center;border:1px solid #cbd5e1;">Original target</th>
      <th style="padding:6px 8px;font-size:11px;text-align:center;border:1px solid #cbd5e1;">Revised target</th>
    </tr>
    ${rows}
  </table>`;
}

function listHtml(title: string, items: string[]): string {
  if (!items.length) return '';
  return `<div style="font-size:12px;font-weight:800;color:#1e40af;text-transform:uppercase;letter-spacing:0.04em;margin:18px 0 8px;">${escapeHtml(title)}</div>
  <ul style="margin:0;padding-left:20px;color:#334155;font-size:13px;line-height:1.6;">${items.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>`;
}

/**
 * Publishes a MOM: creates linked tasks for action items, then notifies participants and the MD.
 * Returns the persisted MOM after task linking.
 */
export async function publishMom(
  mom: MeetingMinute,
  actor: { id: string; name: string; email: string; role: string },
  meta: { ip: string; device: string; isResubmission: boolean }
): Promise<MeetingMinute> {
  const actionItems = await createTasksForActionItems(mom, actor, meta);
  const saved = (await MeetingMinuteModel.findOneAndUpdate(
    { id: mom.id },
    { $set: { actionItems, updatedAt: new Date().toISOString() } },
    { new: true, lean: true }
  )) as MeetingMinute | null;
  const finalMom = saved || { ...mom, actionItems };

  // Fire-and-forget notifications (never block the API response)
  void (async () => {
    const md = await findMdRecipient();
    const summaryRows: Array<[string, string]> = [
      ['MOM No.', finalMom.momNumber],
      ['Meeting', finalMom.title],
      ['Date', `${finalMom.meetingDate}${finalMom.startTime ? ` • ${finalMom.startTime}${finalMom.endTime ? `–${finalMom.endTime}` : ''}` : ''}`],
      ['Type / Mode', `${finalMom.meetingType} • ${finalMom.mode}`],
      ['Location', finalMom.location || ''],
      ['Recorded By', finalMom.createdBy?.name || actor.name],
    ];
    const discussionHtml = finalMom.discussion
      ? `<div style="font-size:12px;font-weight:800;color:#1e40af;text-transform:uppercase;letter-spacing:0.04em;margin:18px 0 8px;">Discussion Summary</div>
         <div style="white-space:pre-wrap;color:#334155;font-size:13px;line-height:1.6;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">${escapeHtml(finalMom.discussion)}</div>`
      : '';
    const fullBody = discussionHtml + listHtml('Decisions', finalMom.decisions || []) + actionItemsTableHtml(finalMom.actionItems || [], finalMom.meetingDate);
    const verb = meta.isResubmission ? 'updated and resubmitted' : 'published';

    // 1. MD — review request
    if (md.email !== actor.email.toLowerCase()) {
      await createInAppNotification({
        recipient: md,
        type: 'MOM_PUBLISHED',
        refId: finalMom.id,
        title: `MOM for review: "${finalMom.title}"`,
        message: `${actor.name} ${verb} ${finalMom.momNumber} (${finalMom.meetingDate}) with ${finalMom.actionItems.length} action item(s).`,
      });
      await sendModuleEmail({
        to: md,
        subject: `MOM for Review: ${finalMom.title} (${finalMom.momNumber})`,
        headerSubtitle: 'Minutes of Meeting | Review Requested',
        intro: `${actor.name} has ${verb} the minutes of the meeting below. You can review and approve it directly in the TODO app under "Minutes of Meeting".`,
        rows: summaryRows,
        bodyHtml: fullBody,
        accent: '#d97706',
      });
    }

    // 2. Action owners — their own action items
    const ownerMap = new Map<string, { recipient: Recipient; items: MomActionItem[] }>();
    for (const item of finalMom.actionItems || []) {
      const email = String(item.owner?.email || '').toLowerCase();
      if (!email || email === actor.email.toLowerCase() || email === md.email) continue;
      const entry = ownerMap.get(email) || { recipient: { email, name: item.owner!.name }, items: [] };
      entry.items.push(item);
      ownerMap.set(email, entry);
    }
    for (const { recipient, items } of ownerMap.values()) {
      await createInAppNotification({
        recipient,
        type: 'MOM_ACTION_ITEM',
        refId: finalMom.id,
        title: `${items.length} action item(s) from "${finalMom.title}"`,
        message: items.map((i) => `• ${i.description}${i.dueDate ? ` (due ${i.dueDate})` : ''}`).join('\n'),
      });
      await sendModuleEmail({
        to: recipient,
        subject: `Action Items for You: ${finalMom.title} (${finalMom.momNumber})`,
        headerSubtitle: 'Minutes of Meeting | Your Action Items',
        intro: `The following action items from the meeting have been assigned to you and added to your task list. No separate call or follow-up is needed — please update progress in the app.`,
        rows: summaryRows,
        bodyHtml: actionItemsTableHtml(items, finalMom.meetingDate) + discussionHtml,
      });
    }

    // 3. Remaining attendees / chair — MOM copy
    const others = uniqueRecipients(
      [finalMom.chairperson, ...(finalMom.attendees || [])],
      actor.email
    ).filter((r) => r.email !== md.email && !ownerMap.has(r.email));
    for (const recipient of others) {
      await createInAppNotification({
        recipient,
        type: 'MOM_PUBLISHED',
        refId: finalMom.id,
        title: `MOM shared: "${finalMom.title}"`,
        message: `${actor.name} ${verb} ${finalMom.momNumber} for the meeting on ${finalMom.meetingDate}.`,
      });
      await sendModuleEmail({
        to: recipient,
        subject: `Minutes of Meeting: ${finalMom.title} (${finalMom.momNumber})`,
        headerSubtitle: 'Minutes of Meeting',
        intro: `Please find the minutes of the meeting you attended below.`,
        rows: summaryRows,
        bodyHtml: fullBody,
      });
    }
  })().catch((err) => console.warn('[MOM] Notification dispatch failed:', err));

  return finalMom;
}

export function notifyMomReviewed(mom: MeetingMinute, reviewerName: string): void {
  const author = mom.createdBy;
  if (!author?.email) return;
  const approved = mom.status === 'Reviewed';
  void (async () => {
    const recipient = { email: author.email.toLowerCase(), name: author.name };
    await createInAppNotification({
      recipient,
      type: 'MOM_REVIEWED',
      refId: mom.id,
      title: approved ? `MOM reviewed: "${mom.title}"` : `Revision requested: "${mom.title}"`,
      message: `${reviewerName} ${approved ? 'reviewed' : 'requested changes to'} ${mom.momNumber}.${mom.ceoRemarks ? ` Remarks: "${mom.ceoRemarks}"` : ''}`,
    });
    await sendModuleEmail({
      to: recipient,
      subject: `${approved ? 'MOM Reviewed' : 'MOM Revision Requested'}: ${mom.title} (${mom.momNumber})`,
      headerSubtitle: approved ? 'Minutes of Meeting | Reviewed' : 'Minutes of Meeting | Revision Requested',
      intro: approved
        ? `${reviewerName} has reviewed your minutes of meeting.`
        : `${reviewerName} has requested changes to your minutes of meeting. Please update and resubmit it from the app.`,
      rows: [
        ['MOM No.', mom.momNumber],
        ['Meeting', mom.title],
        ['Date', mom.meetingDate],
        ['Remarks', mom.ceoRemarks || ''],
      ],
      accent: approved ? '#16a34a' : '#dc2626',
    });
  })().catch((err) => console.warn('[MOM] Review notification failed:', err));
}

/** Adds live `taskStatus` to each action item from the linked tasks (read-only enrichment). */
export async function enrichMomsWithTaskStatus(moms: MeetingMinute[]): Promise<MeetingMinute[]> {
  const taskIds = moms.flatMap((m) => (m.actionItems || []).map((a) => a.taskId).filter(Boolean)) as string[];
  if (!taskIds.length) return moms;
  const tasks = await TaskModel.find({ id: { $in: taskIds } }).select({ id: 1, status: 1 }).lean().exec();
  const statusById = new Map((tasks as any[]).map((t) => [t.id, t.status]));
  return moms.map((m) => ({
    ...m,
    actionItems: (m.actionItems || []).map((a) =>
      a.taskId ? { ...a, taskStatus: statusById.get(a.taskId) ?? 'Cancelled' } : a
    ),
  }));
}
