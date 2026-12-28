/**
 * app/api/inventory/[id]/route.ts
 * PATCH  /api/inventory/:id — { op: 'update' | 'assign' | 'return', ... } (custodians / admins)
 * DELETE /api/inventory/:id — permanent removal (CEO / Super Admin only)
 */

import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import { InventoryItemModel } from '@/models/InventoryItem';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { broadcastInventoryMutation } from '@/lib/events';
import {
  normalizeInventoryInput,
  normalizePerson,
  describeChanges,
  historyEntry,
  notifyAssetAssigned,
} from '@/lib/inventoryService';
import { canManageInventory, canDeleteInventory } from '@/shared/lib/modulePermissions';
import { getTodayStr } from '@/shared/lib/dateUtils';
import type { InventoryItem } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const user = authCheck.user;
    if (!canManageInventory(user)) {
      return NextResponse.json({ success: false, error: 'Only inventory custodians or administrators can update assets.' }, { status: 403 });
    }

    const { id } = await ctx.params;
    await connectDB();
    const body = sanitizeInput(await req.json().catch(() => ({})));
    const existing = (await InventoryItemModel.findOne({ id }).lean().exec()) as InventoryItem | null;
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Asset not found.' }, { status: 404 });
    }

    const op = String(body.op || 'update');
    const nowIso = new Date().toISOString();
    const set: Record<string, unknown> = { updatedAt: nowIso };
    const unset: Record<string, ''> = {};
    let entry;
    let notifyAssignment = false;

    if (op === 'update') {
      const changes = normalizeInventoryInput(body);
      // Assignment status is controlled only via assign/return
      if (changes.status === 'Assigned' && !existing.assignedTo) delete changes.status;
      if (existing.assignedTo && changes.status && changes.status !== 'Assigned') delete changes.status;
      Object.assign(set, changes);
      const diff = describeChanges(existing, changes);
      entry = historyEntry(user.name, 'Updated', diff || 'Details updated');
    } else if (op === 'assign') {
      const assignee = normalizePerson(body.assignedTo);
      if (!assignee || !assignee.email) {
        return NextResponse.json({ success: false, error: 'Please select an employee to assign this asset to.' }, { status: 400 });
      }
      if (existing.status === 'Retired' || existing.status === 'Lost') {
        return NextResponse.json({ success: false, error: `A ${existing.status.toLowerCase()} asset cannot be assigned.` }, { status: 400 });
      }
      const note = String(body.notes || '').trim().slice(0, 500);
      Object.assign(set, { assignedTo: assignee, assignedDate: getTodayStr(), status: 'Assigned' });
      entry = historyEntry(
        user.name,
        existing.assignedTo ? 'Reassigned' : 'Assigned',
        `${existing.assignedTo ? `From ${existing.assignedTo.name} to ` : 'Issued to '}${assignee.name}${note ? ` — ${note}` : ''}`
      );
      notifyAssignment = true;
    } else if (op === 'return') {
      if (!existing.assignedTo) {
        return NextResponse.json({ success: false, error: 'This asset is not currently assigned.' }, { status: 400 });
      }
      const requested = body.condition ? normalizeInventoryInput({ condition: body.condition }).condition : undefined;
      const condition = requested || existing.condition;
      const note = String(body.notes || '').trim().slice(0, 500);
      Object.assign(set, {
        status: condition === 'Needs Repair' || condition === 'Damaged' ? 'Under Maintenance' : 'Available',
        condition,
      });
      unset.assignedTo = '';
      unset.assignedDate = '';
      entry = historyEntry(user.name, 'Returned', `Returned by ${existing.assignedTo.name} • Condition: ${condition}${note ? ` — ${note}` : ''}`);
    } else {
      return NextResponse.json({ success: false, error: `Unsupported operation '${op}'.` }, { status: 400 });
    }

    const updated = (await InventoryItemModel.findOneAndUpdate(
      { id },
      {
        $set: set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        $push: { history: { $each: [entry], $slice: -200 } },
      },
      { new: true, lean: true }
    )) as InventoryItem | null;

    if (!updated) {
      return NextResponse.json({ success: false, error: 'Asset not found.' }, { status: 404 });
    }

    if (notifyAssignment) notifyAssetAssigned(updated, user.name);
    broadcastInventoryMutation({ action: 'UPDATED', itemId: id });
    const { _id, ...data } = updated as any;
    return NextResponse.json({ success: true, data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/inventory PATCH]', msg);
    return NextResponse.json({ success: false, error: 'Unable to update the asset.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const user = authCheck.user;
    if (!canDeleteInventory(user)) {
      return NextResponse.json(
        { success: false, error: 'Only the CEO or Super Admin can permanently delete assets. Please mark the asset as Retired instead.' },
        { status: 403 }
      );
    }

    const { id } = await ctx.params;
    await connectDB();
    const result = await InventoryItemModel.deleteOne({ id });
    if (!result.deletedCount) {
      return NextResponse.json({ success: false, error: 'Asset not found.' }, { status: 404 });
    }
    broadcastInventoryMutation({ action: 'DELETED', itemId: id });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/inventory DELETE]', msg);
    return NextResponse.json({ success: false, error: 'Unable to delete the asset.' }, { status: 500 });
  }
}
