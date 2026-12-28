/**
 * shared/lib/modulePermissions.ts
 * Isomorphic (client + server) RBAC rules for the MOM and Internal Inventory modules.
 *
 * MOM
 *  - Every signed-in employee can record a MOM.
 *  - CEO / Super Admin (isCeoUser) can see every MOM; others see MOMs they created,
 *    chaired, attended, or own an action item in.
 *  - Only the Founder / MD (isStrictCeo) can mark a MOM as Reviewed or request revision.
 *
 * Inventory
 *  - Custodians (Pratap Ji – Accounts, Shyam Ji – Legal), CEO / Super Admin and ADMIN
 *    roles can add, edit, assign and return assets and see the full register.
 *  - Everyone else sees only the assets assigned to them ("My Assets").
 *  - Permanent deletion is limited to CEO / Super Admin; custodians retire assets instead.
 */

import { isCeoUser, isStrictCeo } from './rosterData';

type UserLike = {
  id?: string;
  userId?: string;
  email?: string;
  name?: string;
  role?: string;
  designation?: string;
} | null | undefined;

/** Official inventory custodians appointed by the MD. */
export const INVENTORY_CUSTODIAN_EMAILS = new Set([
  'accounts@urbangaon.com',
  'pratap@urbangaon.com',
  'pratap.accounts@urbangaon.com',
  'legal@urbangaon.com',
  'shyamsunder.varma@urbangaon.com',
  'shyamsunder@urbangaon.com',
]);

function normalize(user: UserLike) {
  return {
    id: String(user?.id || user?.userId || '').trim(),
    email: String(user?.email || '').toLowerCase().trim(),
    name: String(user?.name || '').trim(),
    role: String(user?.role || '').toUpperCase().trim(),
    designation: String(user?.designation || '').trim(),
  };
}

export function isInventoryCustodian(user: UserLike): boolean {
  if (!user) return false;
  const u = normalize(user);
  return INVENTORY_CUSTODIAN_EMAILS.has(u.email);
}

export function canManageInventory(user: UserLike): boolean {
  if (!user) return false;
  const u = normalize(user);
  return (
    isCeoUser(u) ||
    u.role === 'SUPER_ADMIN' ||
    u.role === 'ADMIN' ||
    isInventoryCustodian(user)
  );
}

export function canDeleteInventory(user: UserLike): boolean {
  if (!user) return false;
  const u = normalize(user);
  return isCeoUser(u) || u.role === 'SUPER_ADMIN';
}

export function canViewAllMoms(user: UserLike): boolean {
  if (!user) return false;
  const u = normalize(user);
  return isCeoUser(u) || u.role === 'SUPER_ADMIN';
}

export function canReviewMom(user: UserLike): boolean {
  if (!user) return false;
  return isStrictCeo(normalize(user));
}

/** True when the user matches a person reference by id or email. */
export function isSamePerson(
  user: UserLike,
  ref?: { id?: string; email?: string } | null
): boolean {
  if (!user || !ref) return false;
  const u = normalize(user);
  const refEmail = String(ref.email || '').toLowerCase().trim();
  const refId = String(ref.id || '').trim();
  return Boolean((u.email && refEmail && u.email === refEmail) || (u.id && refId && u.id === refId));
}

/** True when the user created, chaired, attended, or owns an action item in the MOM. */
export function isMomParticipant(
  user: UserLike,
  mom: {
    createdBy?: { id?: string; email?: string };
    chairperson?: { id?: string; email?: string };
    attendees?: Array<{ id?: string; email?: string }>;
    actionItems?: Array<{ owner?: { id?: string; email?: string } }>;
  }
): boolean {
  if (!user) return false;
  if (isSamePerson(user, mom.createdBy) || isSamePerson(user, mom.chairperson)) return true;
  if ((mom.attendees || []).some((a) => isSamePerson(user, a))) return true;
  return (mom.actionItems || []).some((ai) => isSamePerson(user, ai.owner));
}
