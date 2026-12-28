/**
 * app/api/inventory/route.ts
 * GET  /api/inventory  — full register for custodians / admins, "My Assets" for everyone else
 * POST /api/inventory  — add a new asset (custodians / admins only)
 */

import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import { InventoryItemModel } from '@/models/InventoryItem';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { broadcastInventoryMutation } from '@/lib/events';
import {
  normalizeInventoryInput,
  normalizePerson,
  generateAssetTag,
  generateQrToken,
  ensureAssetQrTokens,
  historyEntry,
  notifyAssetAssigned,
} from '@/lib/inventoryService';
import { canManageInventory } from '@/shared/lib/modulePermissions';
import { getTodayStr } from '@/shared/lib/dateUtils';
import type { InventoryItem } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const user = authCheck.user;

    await connectDB();
    const query = canManageInventory(user) ? {} : { 'assignedTo.email': user.email.toLowerCase().trim() };
    const items = await InventoryItemModel.find(query).sort({ assetTag: 1 }).limit(5000).lean().exec();
    const data = items.map(({ _id, ...rest }: any) => rest) as InventoryItem[];
    await ensureAssetQrTokens(data);
    return NextResponse.json({ success: true, data, canManage: canManageInventory(user) });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/inventory GET]', msg);
    return NextResponse.json({ success: false, error: 'Unable to load inventory.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const user = authCheck.user;
    if (!canManageInventory(user)) {
      return NextResponse.json(
        { success: false, error: 'Only inventory custodians or administrators can add assets.' },
        { status: 403 }
      );
    }

    await connectDB();
    const body = sanitizeInput(await req.json().catch(() => ({})));
    const input = normalizeInventoryInput(body);
    if (!input.name) {
      return NextResponse.json({ success: false, error: 'Item name is required.' }, { status: 400 });
    }

    const assignedTo = normalizePerson(body.assignedTo);
    const nowIso = new Date().toISOString();
    const customTag = String(body.assetTag || '').trim().toUpperCase().slice(0, 40);

    let created: InventoryItem | null = null;
    for (let attempt = 0; attempt < 3 && !created; attempt++) {
      try {
        const doc = await InventoryItemModel.create({
          category: 'Other',
          quantity: 1,
          unit: 'pcs',
          condition: 'Good',
          ...input,
          id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          assetTag: customTag && attempt === 0 ? customTag : await generateAssetTag(),
          qrToken: generateQrToken(),
          status: assignedTo ? 'Assigned' : input.status && input.status !== 'Assigned' ? input.status : 'Available',
          assignedTo,
          assignedDate: assignedTo ? getTodayStr() : undefined,
          history: [
            historyEntry(user.name, 'Added to inventory'),
            ...(assignedTo ? [historyEntry(user.name, 'Assigned', `Issued to ${assignedTo.name}`)] : []),
          ],
          createdBy: { id: user.userId, name: user.name, email: user.email.toLowerCase() },
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        created = doc.toObject() as InventoryItem;
      } catch (err: any) {
        if (err?.code !== 11000) throw err;
        if (customTag && attempt === 0) {
          return NextResponse.json({ success: false, error: `Asset tag "${customTag}" is already in use.` }, { status: 409 });
        }
      }
    }

    if (!created) {
      return NextResponse.json({ success: false, error: 'Could not allocate an asset tag. Please try again.' }, { status: 409 });
    }

    if (created.assignedTo) notifyAssetAssigned(created, user.name);
    broadcastInventoryMutation({ action: 'CREATED', itemId: created.id });
    const { _id, ...data } = created as any;
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/inventory POST]', msg);
    return NextResponse.json({ success: false, error: 'Unable to add the asset.' }, { status: 500 });
  }
}
