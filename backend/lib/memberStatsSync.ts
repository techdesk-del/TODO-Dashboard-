/**
 * backend/lib/memberStatsSync.ts
 * Real-time Member KPI Synchronizer for MongoDB Atlas (`members` collection).
 *
 * Keeps `totalTasks`, `completedTasks`, `activeTasks`, `overdueTasks`, `velocity`,
 * and `updatedAt` in `members` 100% synchronized with live `tasks` on every task
 * create, update, status change, reassignment, or deletion — without touching
 * any profile/role/designation/status fields.
 */

import connectDB from '@/lib/db';
import { TaskModel } from '@/models/Task';
import { MemberModel } from '@/models/Member';
import { getTodayStr } from '@/shared/lib/dateUtils';
import { computeMultiAssigneeStatus } from '@/shared/lib/multiAssignee';
import { broadcastMemberMutation } from '@/lib/events';

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncRunning = false;
let syncQueued = false;

/**
 * Recomputes exact live metrics for all members from `tasks` and persists
 * ONLY changed metric fields via a single `MemberModel.bulkWrite`.
 */
export async function syncMemberTaskMetricsToDB(): Promise<{ updatedCount: number }> {
  if (syncRunning) {
    syncQueued = true;
    return { updatedCount: 0 };
  }

  syncRunning = true;
  try {
    await connectDB();
    const todayStr = getTodayStr();
    const nowIso = new Date().toISOString();

    const [allTasks, allMembers] = await Promise.all([
      TaskModel.find({ status: { $ne: 'Cancelled' } }).lean().exec(),
      MemberModel.find({}).lean().exec(),
    ]);

    const bulkOps: any[] = [];

    for (const member of allMembers as any[]) {
      const mId = String(member.id || '').trim();
      const mEmpId = String(member.employeeId || '').trim();
      const mEmail = String(member.email || '').toLowerCase().trim();
      const mName = String(member.name || '').toLowerCase().trim();

      const memberTasks = (allTasks as any[]).filter((t) =>
        Array.isArray(t.assignees) &&
        t.assignees.some((a: any) => {
          const aId = String(a?.id || '').trim();
          const aEmail = String(a?.email || '').toLowerCase().trim();
          const aName = String(a?.name || '').toLowerCase().trim();
          return (
            (mId && aId && aId === mId) ||
            (mEmpId && aId && aId === mEmpId) ||
            (mEmail && aEmail && aEmail === mEmail) ||
            (mName && aName && aName === mName)
          );
        })
      );

      let completedTasks = 0;
      let overdueTasks = 0;

      for (const t of memberTasks) {
        const matchedAssignee = (t.assignees || []).find((a: any) => {
          const aId = String(a?.id || '').trim();
          const aEmail = String(a?.email || '').toLowerCase().trim();
          const aName = String(a?.name || '').toLowerCase().trim();
          return (
            (mId && aId && aId === mId) ||
            (mEmpId && aId && aId === mEmpId) ||
            (mEmail && aEmail && aEmail === mEmail) ||
            (mName && aName && aName === mName)
          );
        });

        const isDone =
          t.status === 'Done' ||
          matchedAssignee?.status === 'Done' ||
          computeMultiAssigneeStatus(t).status === 'Done';

        if (isDone) {
          completedTasks++;
        } else {
          const effectiveDeadline =
            (t.dueDate && String(t.dueDate).trim()) ||
            (t.scheduledDate && String(t.scheduledDate).trim()) ||
            '';
          if (t.isOverdue || (effectiveDeadline && effectiveDeadline < todayStr)) {
            overdueTasks++;
          }
        }
      }

      const totalTasks = memberTasks.length;
      const activeTasks = totalTasks - completedTasks;
      const velocity =
        totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 1000) / 10 : 100;

      const changed =
        member.totalTasks !== totalTasks ||
        member.completedTasks !== completedTasks ||
        member.activeTasks !== activeTasks ||
        member.overdueTasks !== overdueTasks ||
        member.velocity !== velocity;

      if (changed) {
        bulkOps.push({
          updateOne: {
            filter: { _id: member._id },
            update: {
              $set: {
                totalTasks,
                completedTasks,
                activeTasks,
                overdueTasks,
                velocity,
                updatedAt: nowIso,
              },
            },
          },
        });
      }
    }

    if (bulkOps.length > 0) {
      await MemberModel.bulkWrite(bulkOps, { ordered: false });
      broadcastMemberMutation({ action: 'UPDATED', memberId: 'all' });
    }

    return { updatedCount: bulkOps.length };
  } catch (err) {
    console.warn('[MemberStatsSync] Warning:', err);
    return { updatedCount: 0 };
  } finally {
    syncRunning = false;
    if (syncQueued) {
      syncQueued = false;
      scheduleMemberStatsSync(300);
    }
  }
}

/**
 * Debounced non-blocking scheduler so batch mutations trigger a single clean sync.
 */
export function scheduleMemberStatsSync(delayMs = 250): void {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncMemberTaskMetricsToDB();
  }, delayMs);
}
