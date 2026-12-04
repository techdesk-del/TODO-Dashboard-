/**
 * app/api/auth/forgot-password/route.ts
 * POST /api/auth/forgot-password — Request self-service password reset code via corporate email
 */

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import { UserModel } from '@/models/User';
import { MemberModel } from '@/models/Member';
import { hashPassword } from '@/lib/auth';
import { findOfficialEmployeeByEmail, syncOfficialRosterToDB } from '@/lib/rosterSync';
import { OFFICIAL_ROSTER } from '@/shared/lib/rosterData';
import { sendPasswordResetEmail } from '@/lib/email';
import { checkRateLimit } from '@/lib/rateLimiter';
import { sanitizeInput } from '@/lib/security';
import { forgotPasswordSchema, formatZodError } from '@/lib/validation';

export async function POST(req: NextRequest) {
  try {
    const rateLimitError = checkRateLimit(req, {
      windowMs: 10 * 60 * 1000, // 10 minutes
      maxRequests: 5,           // 5 requests per 10 mins
      prefix: 'auth_forgot'
    });
    if (rateLimitError) return rateLimitError;

    await connectDB();
    // Ensure roster is initialized
    syncOfficialRosterToDB().catch(() => { });

    const rawBody = await req.json().catch(() => ({}));
    const parsed = forgotPasswordSchema.safeParse(sanitizeInput(rawBody));
    if (!parsed.success) return formatZodError(parsed.error);
    const { email, employeeId, identifier } = parsed.data;

    const rawIdentifier = String(identifier || employeeId || email || '').trim();
    if (!rawIdentifier) {
      return NextResponse.json(
        { success: false, error: 'Employee ID or corporate email is required.' },
        { status: 400 }
      );
    }

    let cleanEmail = rawIdentifier.toLowerCase();
    if (!rawIdentifier.includes('@')) {
      const idRegex = new RegExp(`^${rawIdentifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      const matchedMember = await MemberModel.findOne({
        $or: [{ employeeId: idRegex }, { id: idRegex }],
      }).lean().exec();
      if (matchedMember?.email) {
        cleanEmail = matchedMember.email.toLowerCase().trim();
      } else {
        const matchedUser = await UserModel.findOne({ id: idRegex }).lean().exec();
        if (matchedUser?.email) {
          cleanEmail = matchedUser.email.toLowerCase().trim();
        } else {
          const matchedRoster = OFFICIAL_ROSTER.find(
            (e) => e.id.toLowerCase() === rawIdentifier.toLowerCase()
          );
          if (matchedRoster?.email) {
            cleanEmail = matchedRoster.email.toLowerCase().trim();
          } else {
            return NextResponse.json(
              { success: false, error: `Employee ID "${rawIdentifier}" not found in corporate roster.` },
              { status: 404 }
            );
          }
        }
      }
    }
    const officialEmp = findOfficialEmployeeByEmail(cleanEmail);

    let user = await UserModel.findOne(
      officialEmp
        ? { $or: [{ id: officialEmp.id }, { email: officialEmp.email.toLowerCase() }, { email: cleanEmail }] }
        : { email: cleanEmail }
    );

    // Auto-provision if user exists in official roster or Member directory but not yet in UserModel
    if (!user) {
      if (officialEmp) {
        const defaultHash = await hashPassword('password123');
        user = await UserModel.create({
          id: officialEmp.id,
          name: officialEmp.name,
          email: officialEmp.email.toLowerCase(),
          passwordHash: defaultHash,
          role: officialEmp.role,
          department: officialEmp.department,
          designation: officialEmp.designation,
          avatar: officialEmp.avatar,
          isTwoFactorEnabled: false,
          hasCustomPassword: false,
          createdAt: new Date().toISOString(),
        });
      } else {
        const member = await MemberModel.findOne({ email: cleanEmail });
        if (member) {
          const defaultHash = await hashPassword('password123');
          user = await UserModel.create({
            id: member.id,
            name: member.name,
            email: member.email.toLowerCase(),
            passwordHash: defaultHash,
            role: member.role,
            department: member.department,
            designation: member.designation,
            avatar: member.avatar,
            isTwoFactorEnabled: false,
            hasCustomPassword: false,
            createdAt: new Date().toISOString(),
          });
        } else {
          return NextResponse.json(
            { success: false, error: 'Employee not found in corporate roster. Please check email address.' },
            { status: 404 }
          );
        }
      }
    }

    // Generate cryptographically secure 6-digit verification code & expiring one-time link (Flowchart 4)
    const resetCode = crypto.randomInt(100000, 1000000).toString();
    const expiresMinutes = 15;
    const expiresDate = new Date(Date.now() + expiresMinutes * 60 * 1000);

    // Save token directly on this exact existing employee account
    await UserModel.collection.updateOne(
      { _id: user._id },
      {
        $set: {
          resetPasswordToken: resetCode,
          resetPasswordExpires: expiresDate,
        },
      }
    );

    // Dispatch email to target address requested for testing / notification
    const targetDispatchEmail = cleanEmail.includes('@') ? cleanEmail : user.email;

    // Flowchart 4: Construct expiring one-time reset link pointing strictly to live production server
    const baseUrl = 'https://64.247.186.26';
    const resetLink = `${baseUrl}/?resetCode=${resetCode}&email=${encodeURIComponent(targetDispatchEmail)}`;

    const emailResult = await sendPasswordResetEmail({
      toEmail: targetDispatchEmail,
      toName: user.name,
      resetCode,
      resetLink,
      expiresMinutes,
    });

    console.log(`[Auth/ForgotPassword] ✓ Dispatched expiring reset link to ${targetDispatchEmail} for ${user.name} (${user.id})`);

    return NextResponse.json({
      success: true,
      message: `If an account exists for ${targetDispatchEmail}, a verification code has been dispatched.`,
      email: cleanEmail,
      expiresMinutes,
      isTestAccount: emailResult.isTestAccount,
      previewUrl: emailResult.previewUrl,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to dispatch verification code.';
    console.error('[Auth/ForgotPassword] Error:', err);
    if (msg.includes('SSL') || msg.includes('tlsv1 alert internal error') || msg.includes('0A000438') || msg.includes('alert number 80')) {
      return NextResponse.json(
        { success: false, error: 'MongoDB Atlas connection rejected: Your Vercel deployment IP is not whitelisted. Please add 0.0.0.0/0 in MongoDB Atlas Network Access.' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500 }
    );
  }
}
