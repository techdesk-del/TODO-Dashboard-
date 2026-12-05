import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { syncOfficialRosterToDB } from '@/lib/rosterSync';
import connectDB from '@/lib/db';
import { MemberModel } from '@/models/Member';
import { UserModel } from '@/models/User';
import { OFFICIAL_ROSTER } from '@/shared/lib/rosterData';
import { getAuthenticatedUser } from '@/lib/security';

export async function GET(req: NextRequest) {
  return handleSync(req);
}

export async function POST(req: NextRequest) {
  return handleSync(req);
}

function constantTimeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function handleSync(req: NextRequest) {
  try {
    const authUser = getAuthenticatedUser(req);
    const isSuperAdmin = Boolean(authUser && (authUser.role === 'SUPER_ADMIN' || authUser.isFounder));

    const headerSecret = req.headers.get('x-sync-secret') || '';
    const expectedSecret = (process.env.GIT_SYNC_SECRET || process.env.JWT_SECRET || '').trim();
    const hasValidSyncSecret = Boolean(expectedSecret && headerSecret && constantTimeMatch(headerSecret, expectedSecret));

    if (!isSuperAdmin && !hasValidSyncSecret) {
      return NextResponse.json({ success: false, error: 'Unauthorized sync request' }, { status: 401 });
    }

    console.log('[Git-Sync] Triggering real-time database and roster synchronization...');
    await connectDB();
    await syncOfficialRosterToDB();

    // Explicitly guarantee Aakash Das (mem-12) email is techdesk@urbangaon.com
    await MemberModel.updateOne(
      { $or: [{ id: 'mem-12' }, { email: 'aakash.das@urbangaon.com' }] },
      { $set: { email: 'techdesk@urbangaon.com' } }
    ).exec();

    await UserModel.updateMany(
      { $or: [{ id: 'mem-12' }, { email: 'aakash.das@urbangaon.com' }] },
      { $set: { email: 'techdesk@urbangaon.com' } }
    ).exec();

    // Only backfill mem-1 defaults if missing — never overwrite custom saved name or designation
    await MemberModel.updateOne(
      { id: 'mem-1', $or: [{ designation: { $exists: false } }, { designation: '' }] },
      { $set: { designation: 'Founder' } }
    ).exec();

    await UserModel.updateMany(
      { id: 'mem-1', $or: [{ designation: { $exists: false } }, { designation: '' }] },
      { $set: { designation: 'Founder' } }
    ).exec();

    const membersCount = await MemberModel.countDocuments();

    return NextResponse.json({
      success: true,
      message: 'MongoDB Atlas and official employee roster synchronized in real time.',
      rosterCount: OFFICIAL_ROSTER.length,
      databaseCount: membersCount,
      timestamp: new Date().toISOString(),
    });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Sync failed';
    console.error('[Git-Sync Error]:', errorMsg);
    return NextResponse.json({ success: false, error: errorMsg }, { status: 500 });
  }
}

