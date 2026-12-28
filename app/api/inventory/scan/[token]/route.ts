/**
 * app/api/inventory/scan/[token]/route.ts
 * GET /api/inventory/scan/:token — Mobile QR Scan Asset Passport API
 *
 * Publicly readable by physical QR code token (16-char cryptographic token) so any phone camera
 * can immediately inspect an asset without hitting a login wall.
 * Privacy-tiered response:
 *  - Public scan: Operational identity, specs, location, status, condition, and current custodian name/dept.
 *  - Signed-in assignee: Adds their email & recent history.
 *  - Signed-in inventory custodian / admin / CEO: Adds financial details (cost, vendor, invoice, purchase date) & full audit history.
 */

import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import { InventoryItemModel } from '@/models/InventoryItem';
import { getAuthenticatedUser, withSecurityHeaders } from '@/lib/security';
import { checkRateLimit } from '@/lib/rateLimiter';
import { QR_TOKEN_RE } from '@/lib/inventoryService';
import { canManageInventory } from '@/shared/lib/modulePermissions';
import type { InventoryItem, ScannedInventoryAsset } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type RouteContext = { params: Promise<{ token: string }> };

export async function GET(req: NextRequest, ctx: RouteContext) {
  try {
    const rateLimited = checkRateLimit(req, {
      windowMs: 60_000,
      maxRequests: 60,
      prefix: 'inventory-qr-scan',
    });
    if (rateLimited) return withSecurityHeaders(rateLimited);

    const { token: rawToken } = await ctx.params;
    const token = String(rawToken || '').trim();

    if (!QR_TOKEN_RE.test(token)) {
      return withSecurityHeaders(
        NextResponse.json(
          { success: false, error: 'Invalid asset QR code.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        )
      );
    }

    await connectDB();
    const item = (await InventoryItemModel.findOne({ qrToken: token }).lean().exec()) as InventoryItem | null;

    if (!item) {
      return withSecurityHeaders(
        NextResponse.json(
          { success: false, error: 'Asset not found. This QR tag may have been retired or removed.' },
          { status: 404, headers: { 'Cache-Control': 'no-store' } }
        )
      );
    }

    const user = getAuthenticatedUser(req);
    const isManager = canManageInventory(user);
    const isAssignee = Boolean(
      user &&
        item.assignedTo?.email &&
        user.email.toLowerCase().trim() === item.assignedTo.email.toLowerCase().trim()
    );

    const accessLevel: 'manager' | 'assignee' | 'public' = isManager
      ? 'manager'
      : isAssignee
        ? 'assignee'
        : 'public';

    const data: ScannedInventoryAsset = {
      id: item.id,
      assetTag: item.assetTag,
      qrToken: item.qrToken || token,
      name: item.name,
      category: item.category,
      brand: item.brand || undefined,
      model: item.model || undefined,
      serialNumber: item.serialNumber || undefined,
      quantity: item.quantity,
      unit: item.unit || 'pcs',
      location: item.location || undefined,
      department: item.department || undefined,
      condition: item.condition,
      status: item.status,
      assignedTo: item.assignedTo
        ? {
            name: item.assignedTo.name,
            ...(isManager || isAssignee ? { email: item.assignedTo.email } : {}),
            department: item.assignedTo.department,
            designation: item.assignedTo.designation,
          }
        : undefined,
      assignedDate: item.assignedDate || undefined,
      warrantyExpiry: item.warrantyExpiry || undefined,
      notes: item.notes || undefined,
      updatedAt: item.updatedAt,
      ...(isManager
        ? {
            purchaseDate: item.purchaseDate || undefined,
            purchaseCost: item.purchaseCost,
            vendor: item.vendor || undefined,
            invoiceNumber: item.invoiceNumber || undefined,
            createdAt: item.createdAt,
            createdByName: item.createdBy?.name || undefined,
          }
        : {}),
      ...(isManager || isAssignee
        ? {
            history: (item.history || []).slice(-25),
          }
        : {}),
    };

    return withSecurityHeaders(
      NextResponse.json(
        { success: true, data, accessLevel },
        {
          status: 200,
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
          },
        }
      )
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/inventory/scan GET]', msg);
    return withSecurityHeaders(
      NextResponse.json(
        { success: false, error: 'Unable to load asset details. Please try scanning again.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } }
      )
    );
  }
}
