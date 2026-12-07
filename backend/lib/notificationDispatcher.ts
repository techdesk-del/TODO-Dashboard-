/**
 * lib/notificationDispatcher.ts — Flowchart 20: Notification Dispatch Flow
 *
 * Implements the centralized communication engine across all 7 operational events:
 * 1. Task assigned -> Send instant in-app and email to assignee
 * 2. Task escalated -> Send instant in-app and email to senior and manager
 * 3. Task reopened -> Send instant in-app and email to all assignees
 * 4. Reason approved or rejected -> Send instant in-app and email to assignee
 * 5. Daily reminder -> Send morning pending-task digest
 * 6. Weekly digest -> Send weekly summary to Directors
 * 7. Chronic delay -> Send escalating alert to reporting manager
 *
 * Centralized Reliability Guarantee:
 * - Logs all records in email_logs and notifications table
 * - If delivery fails: Retries up to 3 times, then marks failed & adds to Admin failure summary
 * - If delivery succeeds: Marks delivered
 */

import connectDB from './db';
import { InAppNotificationModel } from '@/models/InAppNotification';
import { EmailLogModel } from '@/models/EmailLog';
import { AuditLogModel } from '@/models/AuditLog';
import { MemberModel } from '@/models/Member';
import { TaskModel } from '@/models/Task';
import { PurgedMemberModel } from '@/models/PurgedMember';
import { broadcastNotificationMutation } from '@/lib/events';
import { findOfficialEmployeeByEmail } from '@/shared/lib/rosterData';
import {
  sendTaskAssignedEmail,
  sendTaskCompletionRequestEmail,
  sendTaskOnHoldEmail,
  sendTaskEscalatedEmail,
  sendTaskReopenedEmail,
  sendTaskCancelledEmail,
  sendReasonDecisionEmail,
  sendOverdueAutoFlagEmail,
  sendMorningDigestEmail,
  sendWeeklyDigestEmail,
  sendConfigRollbackEmail,
  sendStaffLeaveAlertEmail,
  sendStaffReturnFromLeaveEmail
} from './email';
import type { NotificationEventType, InAppNotification, EmailLog } from '@/types';

export interface DispatchNotificationEvent {
  eventType: NotificationEventType;
  recipients: Array<{ email: string; name: string }>;
  title: string;
  message: string;
  taskId?: string;
  taskTitle?: string;
  metadata?: Record<string, any>;
}

export interface DispatchResult {
  inAppCreatedCount: number;
  emailResults: Array<{
    recipientEmail: string;
    status: 'DELIVERED' | 'FAILED';
    attempts: number;
    error?: string;
  }>;
}

export async function dispatchNotificationFlow(
  event: DispatchNotificationEvent
): Promise<DispatchResult> {
  await connectDB();

  const nowIso = new Date().toISOString();
  let inAppCreatedCount = 0;
  const emailResults: DispatchResult['emailResults'] = [];

  // Synchronize recipients strictly with live active Login Panel directory (MemberModel)
  // Any legacy/disabled alias email (e.g. rekha.pareek@urbangaon.com, kanchan.jain@urbangaon.com, etc.)
  // is automatically resolved to the employee's current active Login Panel email, and deactivated/purged accounts are skipped.
  const [liveMembers, purgedRecords] = await Promise.all([
    MemberModel.find({}).lean().exec().catch(() => []),
    PurgedMemberModel.find({}).lean().exec().catch(() => []),
  ]);

  const purgedIds = new Set(purgedRecords.map((p: any) => String(p.id || '').trim()));
  const purgedEmails = new Set(purgedRecords.map((p: any) => String(p.email || '').toLowerCase().trim()));

  const resolvedRecipientsMap = new Map<string, { email: string; name: string }>();

  for (const rawRec of event.recipients) {
    const rawEmail = String(rawRec.email || '').toLowerCase().trim();
    const rawName = String(rawRec.name || '').trim();
    if (!rawEmail || !rawEmail.includes('@')) continue;
    if (purgedEmails.has(rawEmail)) continue;

    // 1. Direct match by live email in MemberModel
    let matchedMember: any = liveMembers.find(
      (m: any) => m && m.email && String(m.email).toLowerCase().trim() === rawEmail
    );

    // 2. If not found by direct email, check if rawEmail is an old alias in OFFICIAL_ROSTER or match by name
    if (!matchedMember) {
      const rosterEmp = findOfficialEmployeeByEmail(rawEmail);
      if (rosterEmp) {
        matchedMember = liveMembers.find(
          (m: any) =>
            m &&
            (m.id === rosterEmp.id ||
              m.employeeId === rosterEmp.id ||
              String(m.name || '').toLowerCase().trim() === rosterEmp.name.toLowerCase().trim() ||
              String(m.email || '').toLowerCase().trim() === rosterEmp.email.toLowerCase().trim())
        );
      }
    }

    // 3. Fallback match by exact recipient name in liveMembers
    if (!matchedMember && rawName) {
      const cleanRawName = rawName.replace(/\s*\(.*\)$/, '').toLowerCase().trim();
      matchedMember = liveMembers.find(
        (m: any) => m && String(m.name || '').toLowerCase().trim() === cleanRawName
      );
    }

    if (matchedMember) {
      const memberStatus = String(matchedMember.status || 'ACTIVE').toUpperCase().trim();
      const isDeactivated =
        matchedMember.isDeactivated === true ||
        memberStatus === 'DEACTIVATED' ||
        memberStatus === 'REMOVED' ||
        memberStatus === 'TERMINATED' ||
        memberStatus === 'EXITED' ||
        purgedIds.has(String(matchedMember.id || '').trim());

      if (isDeactivated) {
        continue; // Never send notifications to deactivated or purged accounts
      }

      // Pause all emails & in-app notifications while employee is ON_LEAVE
      const isLeaveMetaEvent = event.eventType === 'STAFF_LEAVE_ALERT' || event.eventType === 'STAFF_RETURN_FROM_LEAVE';
      if (memberStatus === 'ON_LEAVE' && !isLeaveMetaEvent) {
        continue;
      }

      const activeLoginEmail = String(matchedMember.email || '').toLowerCase().trim();
      const activeLoginName = String(matchedMember.name || rawName || 'Team Member').trim();
      if (activeLoginEmail && activeLoginEmail.includes('@') && !purgedEmails.has(activeLoginEmail)) {
        resolvedRecipientsMap.set(activeLoginEmail, {
          email: activeLoginEmail,
          name: activeLoginName,
        });
      }
    } else {
      // If not in MemberModel, check if it maps to an official roster entry with a newer canonical email
      const rosterEmp = findOfficialEmployeeByEmail(rawEmail);
      const canonicalEmail = rosterEmp ? rosterEmp.email.toLowerCase().trim() : rawEmail;
      const canonicalName = rosterEmp ? rosterEmp.name : (rawName || 'Team Member');
      if (!purgedEmails.has(canonicalEmail) && (!rosterEmp || !purgedIds.has(rosterEmp.id))) {
        resolvedRecipientsMap.set(canonicalEmail, {
          email: canonicalEmail,
          name: canonicalName,
        });
      }
    }
  }

  const synchronizedRecipients = Array.from(resolvedRecipientsMap.values());

  // 1. Log in notifications table (In-App Notifications) for each synchronized recipient
  for (const recipient of synchronizedRecipients) {
    if (!recipient.email || !recipient.email.includes('@')) continue;

    try {
      const notifDoc = await InAppNotificationModel.create({
        id: `notif-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        recipientEmail: recipient.email.toLowerCase(),
        recipientName: recipient.name,
        title: event.title,
        message: event.message,
        type: event.eventType,
        taskId: event.taskId,
        read: false,
        createdAt: nowIso,
      });
      broadcastNotificationMutation({
        action: 'CREATED',
        recipientEmail: recipient.email.toLowerCase(),
        notificationId: notifDoc.id,
        notification: notifDoc.toObject ? notifDoc.toObject() : notifDoc,
      });
      inAppCreatedCount++;
    } catch (err) {
      console.warn('[NotificationDispatcher] Failed to write in-app notification:', err);
    }
  }

  // 2. Process Email Dispatch with 3x Retry Loop per Flowchart 20
  for (const recipient of synchronizedRecipients) {
    if (!recipient.email || !recipient.email.includes('@')) continue;

    const emailLogId = `elog-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    // Create initial email_log record
    const emailLog = await EmailLogModel.create({
      id: emailLogId,
      recipientEmail: recipient.email.toLowerCase(),
      recipientName: recipient.name,
      eventType: event.eventType,
      subject: event.title,
      status: 'PENDING',
      attempts: 0,
      taskId: event.taskId,
      addedToAdminSummary: false,
      createdAt: nowIso,
    });

    let sentSuccessfully = false;
    let attempts = 0;
    let lastError = '';

    // Flowchart 20 Retry Loop: "Delivery failed? Yes -> Retry up to 3 times then mark failed"
    for (let attempt = 1; attempt <= 3; attempt++) {
      attempts = attempt;
      try {
        let sendRes: { success: boolean; error?: string } = { success: false };

        switch (event.eventType) {
          case 'TASK_ASSIGNED':
            sendRes = await sendTaskAssignedEmail({
              toEmail: recipient.email,
              toName: recipient.name,
              taskId: (event.taskId && event.taskId !== 'N/A') ? event.taskId : '',
              taskTitle: event.taskTitle || event.title,
              scheduledDate: event.metadata?.scheduledDate || '',
              time: event.metadata?.time || '',
              priority: event.metadata?.priority || 'NORMAL',
              department: event.metadata?.department || 'General',
              assignedBy: event.metadata?.assignedBy || 'Management',
            });
            break;

          case 'TASK_COMPLETION_REQUESTED': {
            let liveTask: any = null;
            if (event.taskId && event.taskId !== 'N/A') {
              liveTask = await TaskModel.findOne({ id: event.taskId }).lean().exec().catch(() => null);
            }
            const resolvedAssignees = event.metadata?.assignees
              || (Array.isArray(liveTask?.assignees) ? liveTask.assignees.map((a: any) => a.name).filter(Boolean).join(', ') : '');
            sendRes = await sendTaskCompletionRequestEmail({
              recipientEmail: recipient.email,
              recipientName: recipient.name,
              taskId: (event.taskId && event.taskId !== 'N/A') ? event.taskId : '',
              taskTitle: event.taskTitle || liveTask?.title || event.title,
              submittedBy: event.metadata?.submittedBy || liveTask?.ceoApprovalRequestedBy || 'Team Member',
              submittedByEmail: event.metadata?.submittedByEmail || '',
              submittedByDepartment: event.metadata?.submittedByDepartment || liveTask?.department || '',
              scheduledDate: event.metadata?.scheduledDate || liveTask?.scheduledDate || '',
              dueDate: event.metadata?.dueDate || liveTask?.dueDate || liveTask?.scheduledDate || '',
              priority: event.metadata?.priority || liveTask?.priority || 'NORMAL',
              department: event.metadata?.department || liveTask?.department || 'General',
              project: event.metadata?.project || liveTask?.project || '',
              assignees: resolvedAssignees,
              notes: event.metadata?.notes || liveTask?.notes || '',
              baseUrl: event.metadata?.baseUrl,
            });
            break;
          }

          case 'TASK_ON_HOLD':
            sendRes = await sendTaskOnHoldEmail({
              managerEmail: recipient.email,
              managerName: recipient.name,
              taskTitle: event.taskTitle || event.title,
              taskId: event.taskId || 'N/A',
              putOnHoldBy: event.metadata?.putOnHoldBy || 'Team Member',
              holdReason: event.metadata?.holdReason || event.message,
              department: event.metadata?.department,
              priority: event.metadata?.priority,
              scheduledDate: event.metadata?.scheduledDate,
            });
            break;

          case 'TASK_ESCALATED':
            sendRes = await sendTaskEscalatedEmail({
              seniorEmail: recipient.email,
              seniorName: recipient.name,
              taskTitle: event.taskTitle || event.title,
              taskId: event.taskId || 'N/A',
              escalatedBy: event.metadata?.escalatedBy || 'Staff',
              reason: event.metadata?.escalationReason || event.message,
            });
            break;

          case 'TASK_REOPENED':
            sendRes = await sendTaskReopenedEmail({
              assigneeEmails: [recipient.email],
              taskTitle: event.taskTitle || event.title,
              reopenedBy: event.metadata?.reopenedBy || 'Management',
              reason: event.metadata?.reopenReason || event.message,
            });
            break;

          case 'TASK_CANCELLED':
            sendRes = await sendTaskCancelledEmail({
              recipientEmail: recipient.email,
              recipientName: recipient.name,
              taskId: event.taskId || 'N/A',
              taskTitle: event.taskTitle || event.title,
              cancelledBy: event.metadata?.cancelledBy || event.metadata?.assignedBy || 'Management',
              cancellationReason: event.metadata?.cancellationReason || event.message,
              department: event.metadata?.department,
              priority: event.metadata?.priority,
              baseUrl: event.metadata?.baseUrl,
            });
            break;

          case 'REASON_STATUS_CHANGED':
            sendRes = await sendReasonDecisionEmail({
              employeeEmail: recipient.email,
              employeeName: recipient.name,
              taskTitle: event.taskTitle || event.title,
              decision: event.metadata?.decision || 'APPROVED',
              managerName: event.metadata?.managerName || 'Management',
              remarks: event.metadata?.remarks || event.metadata?.notes,
            });
            break;

          case 'DAILY_REMINDER':
            sendRes = await sendMorningDigestEmail({
              toEmail: recipient.email,
              toName: recipient.name,
              overdueTasks: event.metadata?.overdueTasks || [],
              todayTasks: event.metadata?.todayTasks || [],
              upcomingTasks: event.metadata?.upcomingTasks || [],
              dateString: event.metadata?.dateString || new Date().toLocaleDateString('en-GB'),
              baseUrl: event.metadata?.baseUrl,
            });
            break;

          case 'WEEKLY_DIGEST':
            sendRes = await sendWeeklyDigestEmail({
              directorEmail: recipient.email,
              directorName: recipient.name,
              totalCompanyTasks: event.metadata?.totalCompanyTasks || 0,
              completedTasks: event.metadata?.completedTasks || 0,
              overdueTasks: event.metadata?.overdueTasks || 0,
              escalatedTasks: event.metadata?.escalatedTasks || 0,
              timelyRatio: event.metadata?.timelyRatio || '100%',
            });
            break;

          case 'CHRONIC_DELAY':
            sendRes = await sendOverdueAutoFlagEmail({
              toEmail: recipient.email,
              toName: recipient.name,
              managerEmail: event.metadata?.managerEmail,
              managerName: event.metadata?.managerName,
              taskId: event.taskId || 'N/A',
              taskTitle: event.taskTitle || event.title,
              scheduledDate: event.metadata?.scheduledDate || '',
              daysOverdue: event.metadata?.daysOverdue || 3,
              hasReason: event.metadata?.hasReason || false,
              delayReason: event.metadata?.delayReason,
              isEscalated: true,
            });
            break;

          case 'CONFIG_ROLLBACK':
            sendRes = await sendConfigRollbackEmail({
              adminEmail: recipient.email,
              adminName: recipient.name,
              restoredVersion: event.metadata?.restoredVersion || 'Previous Stable Baseline',
              previousVersion: event.metadata?.previousVersion || 'Unknown',
              triggeredBy: event.metadata?.triggeredBy || 'Super Admin',
              problemReason: event.metadata?.problemReason || event.message,
              baseUrl: event.metadata?.baseUrl,
            });
            break;


          case 'STAFF_LEAVE_ALERT':
            sendRes = await sendStaffLeaveAlertEmail({
              toEmail: recipient.email,
              toName: recipient.name,
              employeeName: event.metadata?.employeeName || 'Team Member',
              employeeEmail: event.metadata?.employeeEmail || recipient.email,
              employeeId: event.metadata?.employeeId || 'EMP',
              department: event.metadata?.department || 'Operations',
              designation: event.metadata?.designation || 'Specialist',
              managerName: event.metadata?.managerName || 'Reporting Manager',
              leaveStartDate: event.metadata?.leaveStartDate || '',
              leaveEndDate: event.metadata?.leaveEndDate || '',
              leaveDaysCount: event.metadata?.leaveDaysCount || 1,
              taskDueAction: event.metadata?.taskDueAction || 'AUTO_EXTEND',
              leaveNotes: event.metadata?.notes || 'Authorized staff leave',
              authorizedBy: event.metadata?.authorizedBy || 'Admin HR',
              authorizedRole: event.metadata?.authorizedRole || 'ADMIN',
              totalActiveTasksCount: event.metadata?.totalActiveTasksCount ?? 0,
              affectedTasks: event.metadata?.affectedTasks || [],
              otherActiveTasks: event.metadata?.otherActiveTasks || [],
              baseUrl: event.metadata?.baseUrl,
            });
            break;

          case 'STAFF_RETURN_FROM_LEAVE':
            sendRes = await sendStaffReturnFromLeaveEmail({
              toEmail: recipient.email,
              toName: recipient.name,
              employeeName: event.metadata?.employeeName || 'Team Member',
              employeeEmail: event.metadata?.employeeEmail || recipient.email,
              employeeId: event.metadata?.employeeId || 'EMP',
              department: event.metadata?.department || 'Operations',
              designation: event.metadata?.designation || 'Specialist',
              leaveStartDate: event.metadata?.leaveStartDate || 'N/A',
              leaveEndDate: event.metadata?.leaveEndDate || 'N/A',
              restoredBy: event.metadata?.restoredBy || 'Admin HR',
              activeTasksCount: event.metadata?.activeTasksCount ?? 0,
              baseUrl: event.metadata?.baseUrl,
            });
            break;

          default:
            sendRes = { success: true };
            break;
        }

        if (sendRes.success) {
          sentSuccessfully = true;
          break;
        } else {
          lastError = sendRes.error || 'SMTP dispatch rejected';
        }
      } catch (err: any) {
        lastError = err?.message || 'SMTP exception';
      }

      // Small backoff before retry (50ms)
      if (attempt < 3) {
        await new Promise(r => setTimeout(r, 50));
      }
    }

    if (sentSuccessfully) {
      // Flowchart 20 Node: "Delivery failed? No -> Mark delivered -> End"
      emailLog.status = 'DELIVERED';
      emailLog.attempts = attempts;
      emailLog.deliveredAt = new Date().toISOString();
      await emailLog.save();

      emailResults.push({
        recipientEmail: recipient.email,
        status: 'DELIVERED',
        attempts,
      });
    } else {
      // Flowchart 20 Node: "Delivery failed? Yes -> Retry up to 3 times then mark failed -> Add to Admin failure summary -> End"
      emailLog.status = 'FAILED';
      emailLog.attempts = 3;
      emailLog.lastError = lastError;
      emailLog.addedToAdminSummary = true;
      await emailLog.save();

      // Log immutable audit entry for Admin failure summary
      await AuditLogModel.create({
        id: `audit-notif-fail-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        timestamp: new Date().toISOString(),
        action: 'CONFIG_CHANGED',
        fieldChanged: 'Email Delivery Failure',
        oldValue: `Pending Dispatch to ${recipient.email}`,
        newValue: `FAILED after 3 retries: ${lastError}`,
        actor: 'Notification Dispatch Engine',
        actorRole: 'SUPER_ADMIN',
        ipAddress: '127.0.0.1',
        deviceInfo: 'Notification Reliability Daemon',
        notes: `Event: ${event.eventType}. Deliverable: #${event.taskId || 'N/A'}. Added to Admin failure summary.`,
      }).catch(err => console.warn('[Audit Log Error]', err));

      emailResults.push({
        recipientEmail: recipient.email,
        status: 'FAILED',
        attempts: 3,
        error: lastError,
      });
    }
  }

  return {
    inAppCreatedCount,
    emailResults,
  };
}
