/**
 * app/api/notifications/route.ts — In-App Notifications API (Flowchart 20)
 * GET: Fetch unread and recent in-app notifications for employee
 * PATCH: Mark notification as read (or all as read)
 */

import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import { InAppNotificationModel } from '@/models/InAppNotification';
import { broadcastNotificationMutation } from '@/lib/events';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { notificationPatchSchema, formatZodError } from '@/lib/validation';

export async function GET(req: NextRequest) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const authUser = authCheck.user;

    await connectDB();
    const { searchParams } = new URL(req.url);
    const requestedEmail = searchParams.get('email');
    const isAdminOrFounder = authUser.role === 'SUPER_ADMIN' || authUser.role === 'ADMIN' || authUser.isFounder;
    const targetEmail = (requestedEmail && isAdminOrFounder)
      ? requestedEmail.trim().toLowerCase()
      : authUser.email.trim().toLowerCase();

    if (requestedEmail && !isAdminOrFounder && requestedEmail.trim().toLowerCase() !== authUser.email.trim().toLowerCase()) {
      return NextResponse.json({ success: false, error: 'Forbidden: Cannot access another user\'s notifications.' }, { status: 403 });
    }

    const cleanEmail = targetEmail;

    // Fetch recent 40 notifications
    const notifications = await InAppNotificationModel.find({
      recipientEmail: cleanEmail,
    })
      .sort({ createdAt: -1 })
      .limit(40)
      .lean()
      .exec();

    const unreadCount = await InAppNotificationModel.countDocuments({
      recipientEmail: cleanEmail,
      read: false,
    });

    return NextResponse.json({
      success: true,
      data: notifications,
      unreadCount,
    });
  } catch (error: any) {
    console.error('[API /api/notifications GET Error]', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch notifications' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;
    const authUser = authCheck.user;

    await connectDB();
    const rawBody = await req.json().catch(() => ({}));
    const parsed = notificationPatchSchema.safeParse(sanitizeInput(rawBody));
    if (!parsed.success) return formatZodError(parsed.error);
    const { notificationId, email, markAllRead } = parsed.data;
    const isAdminOrFounder = authUser.role === 'SUPER_ADMIN' || authUser.role === 'ADMIN' || authUser.isFounder;
    const callerEmail = authUser.email.trim().toLowerCase();

    if (markAllRead && email) {
      const targetEmail = String(email).trim().toLowerCase();
      if (!isAdminOrFounder && targetEmail !== callerEmail) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cannot modify another user\'s notifications.' }, { status: 403 });
      }
      await InAppNotificationModel.updateMany(
        { recipientEmail: targetEmail, read: false },
        { $set: { read: true } }
      );
      broadcastNotificationMutation({
        action: 'READ_ALL',
        recipientEmail: targetEmail,
      });
      return NextResponse.json({ success: true, message: 'All notifications marked as read' });
    }

    if (notificationId && typeof notificationId === 'string') {
      const filter = isAdminOrFounder
        ? { id: notificationId }
        : { id: notificationId, recipientEmail: callerEmail };
      const res = await InAppNotificationModel.updateOne(
        filter,
        { $set: { read: true } }
      );
      if (res.matchedCount === 0 && !isAdminOrFounder) {
        return NextResponse.json({ success: false, error: 'Notification not found or forbidden.' }, { status: 403 });
      }
      broadcastNotificationMutation({
        action: 'READ',
        notificationId,
      });
      return NextResponse.json({ success: true, message: 'Notification marked as read' });
    }

    return NextResponse.json({ success: false, error: 'Invalid payload' }, { status: 400 });
  } catch (error: any) {
    console.error('[API /api/notifications PATCH Error]', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update notification' },
      { status: 500 }
    );
  }
}
