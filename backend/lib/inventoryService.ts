/**
 * backend/lib/inventoryService.ts — Internal Inventory domain service
 * Field whitelisting, asset tag allocation, change history and assignment notifications.
 */

import crypto from 'crypto';
import { InventoryItemModel } from '@/models/InventoryItem';
import { normalizePerson } from '@/lib/momService';
import { createInAppNotification, sendModuleEmail } from '@/lib/moduleNotify';
import type {
  InventoryItem,
  InventoryCategory,
  InventoryCondition,
  InventoryStatus,
  InventoryHistoryEntry,
} from '@/types';

export const INVENTORY_CATEGORIES: InventoryCategory[] = [
  'IT & Electronics',
  'Furniture',
  'Office Equipment',
  'Vehicles',
  'Tools & Machinery',
  'Stationery & Consumables',
  'Software & Licenses',
  'Other',
];
const CONDITIONS: InventoryCondition[] = ['New', 'Good', 'Fair', 'Needs Repair', 'Damaged'];
const STATUSES: InventoryStatus[] = ['Available', 'Assigned', 'Under Maintenance', 'Retired', 'Lost'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const str = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);
const optDate = (v: unknown) => (DATE_RE.test(str(v, 10)) ? str(v, 10) : undefined);

/** Human-readable labels for change-history diffs. */
const TRACKED_FIELDS: Array<[keyof InventoryItem, string]> = [
  ['name', 'Name'],
  ['category', 'Category'],
  ['location', 'Location'],
  ['condition', 'Condition'],
  ['status', 'Status'],
  ['quantity', 'Quantity'],
  ['serialNumber', 'Serial No.'],
  ['purchaseCost', 'Purchase Cost'],
];

export function normalizeInventoryInput(body: any): Partial<InventoryItem> {
  const out: Partial<InventoryItem> = {};
  if ('name' in body) out.name = str(body.name, 200);
  if ('category' in body) out.category = INVENTORY_CATEGORIES.includes(body.category) ? body.category : 'Other';
  if ('brand' in body) out.brand = str(body.brand, 120);
  if ('model' in body) out.model = str(body.model, 120);
  if ('serialNumber' in body) out.serialNumber = str(body.serialNumber, 120);
  if ('quantity' in body) {
    const q = Math.floor(Number(body.quantity));
    out.quantity = Number.isFinite(q) && q >= 0 ? Math.min(q, 1_000_000) : 1;
  }
  if ('unit' in body) out.unit = str(body.unit, 30) || 'pcs';
  if ('location' in body) out.location = str(body.location, 200);
  if ('department' in body) out.department = str(body.department, 120);
  if ('condition' in body) out.condition = CONDITIONS.includes(body.condition) ? body.condition : 'Good';
  if ('status' in body && STATUSES.includes(body.status)) out.status = body.status;
  if ('purchaseDate' in body) out.purchaseDate = optDate(body.purchaseDate);
  if ('purchaseCost' in body) {
    const c = Number(body.purchaseCost);
    out.purchaseCost = body.purchaseCost === '' || body.purchaseCost === null || !Number.isFinite(c) || c < 0 ? undefined : Math.round(c * 100) / 100;
  }
  if ('vendor' in body) out.vendor = str(body.vendor, 200);
  if ('invoiceNumber' in body) out.invoiceNumber = str(body.invoiceNumber, 120);
  if ('warrantyExpiry' in body) out.warrantyExpiry = optDate(body.warrantyExpiry);
  if ('notes' in body) out.notes = str(body.notes, 3000);
  return out;
}

export function describeChanges(before: Partial<InventoryItem>, after: Partial<InventoryItem>): string {
  const parts: string[] = [];
  for (const [key, label] of TRACKED_FIELDS) {
    if (!(key in after)) continue;
    const a = before[key] ?? '';
    const b = after[key] ?? '';
    if (String(a) !== String(b)) parts.push(`${label}: ${a || '—'} → ${b || '—'}`);
  }
  return parts.join('; ');
}

export function historyEntry(by: string, action: string, details?: string): InventoryHistoryEntry {
  return { at: new Date().toISOString(), by, action, details: details ? details.slice(0, 1000) : undefined };
}

export const QR_TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Generates a cryptographically random, URL-safe QR token (16 chars, 96-bit entropy).
 * Keeps physical QR stickers compact & scannable while preventing sequential IDOR enumeration.
 */
export function generateQrToken(): string {
  return crypto.randomBytes(12).toString('base64url');
}

/**
 * Lazily backfills persistent qrToken for any legacy inventory items created before QR support.
 * Uses conditional atomic updates so concurrent requests never overwrite an existing token.
 */
export async function ensureAssetQrTokens(items: InventoryItem[]): Promise<InventoryItem[]> {
  const missing = items.filter((item) => !item.qrToken);
  if (missing.length === 0) return items;

  await Promise.all(
    missing.map(async (item) => {
      const candidate = generateQrToken();
      try {
        const res = await InventoryItemModel.updateOne(
          { id: item.id, $or: [{ qrToken: { $exists: false } }, { qrToken: null }, { qrToken: '' }] },
          { $set: { qrToken: candidate } }
        ).exec();
        if (res.modifiedCount > 0) {
          item.qrToken = candidate;
        } else {
          // Another concurrent request backfilled it first — read the persisted token
          const fresh = await InventoryItemModel.findOne({ id: item.id }).select({ qrToken: 1 }).lean().exec();
          if (fresh?.qrToken) item.qrToken = fresh.qrToken;
        }
      } catch (err) {
        console.warn(`[Inventory] QR token backfill skipped for ${item.assetTag}:`, err);
      }
    })
  );

  return items;
}

export async function generateAssetTag(): Promise<string> {
  const prefix = 'UG-AST-';
  const latest = await InventoryItemModel.find({ assetTag: { $regex: `^${prefix}\\d+$` } })
    .select({ assetTag: 1 })
    .sort({ assetTag: -1 })
    .limit(1)
    .lean()
    .exec();
  const lastSeq = latest.length ? parseInt(String(latest[0].assetTag).slice(prefix.length), 10) || 0 : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
}

export { normalizePerson };

export function notifyAssetAssigned(item: InventoryItem, assignedBy: string): void {
  const assignee = item.assignedTo;
  if (!assignee?.email) return;
  void (async () => {
    const recipient = { email: assignee.email.toLowerCase(), name: assignee.name };
    await createInAppNotification({
      recipient,
      type: 'ASSET_ASSIGNED',
      refId: item.id,
      title: `Company asset assigned: ${item.name}`,
      message: `${assignedBy} assigned ${item.assetTag} (${item.name}) to you. Please take care of it and report any issue in the app.`,
    });
    await sendModuleEmail({
      to: recipient,
      subject: `Company Asset Assigned: ${item.name} (${item.assetTag})`,
      headerSubtitle: 'Internal Inventory | Asset Assignment',
      intro: `The following company asset has been issued to you. You are responsible for its safe use and return. You can view all assets issued to you under "Internal Inventory" in the TODO app.`,
      rows: [
        ['Asset Tag', item.assetTag],
        ['Item', item.name],
        ['Category', item.category],
        ['Brand / Model', [item.brand, item.model].filter(Boolean).join(' ')],
        ['Serial No.', item.serialNumber || ''],
        ['Quantity', `${item.quantity} ${item.unit || ''}`.trim()],
        ['Condition', item.condition],
        ['Issued By', assignedBy],
        ['Issued On', item.assignedDate || ''],
      ],
      accent: '#0f766e',
    });
  })().catch((err) => console.warn('[Inventory] Assignment notification failed:', err));
}
