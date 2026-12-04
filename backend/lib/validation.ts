/**
 * backend/lib/validation.ts — Centralized Zod Request Validation Schemas
 *
 * Enforces strict server-side type checking, length limits, and field allowlisting
 * across authentication, task management, notifications, leave, and AI endpoints.
 */

import { z } from 'zod';
import { NextResponse } from 'next/server';

export function formatZodError(error: z.ZodError): NextResponse {
  const first = error.issues[0];
  const pathStr = first?.path?.length ? `${first.path.join('.')}: ` : '';
  return NextResponse.json(
    {
      success: false,
      error: `Validation failed — ${pathStr}${first?.message || 'Invalid request payload'}`,
    },
    { status: 400 }
  );
}

export const loginSchema = z.object({
  email: z.string().trim().max(200).optional(),
  employeeId: z.string().trim().max(100).optional(),
  identifier: z.string().trim().max(200).optional(),
  password: z.string().min(1, 'Password is required').max(200),
  twoFactorCode: z.string().trim().max(16).optional(),
}).refine((d) => Boolean(d.identifier || d.employeeId || d.email), {
  message: 'Employee ID or email is required',
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().max(200).optional(),
  employeeId: z.string().trim().max(100).optional(),
  identifier: z.string().trim().max(200).optional(),
}).refine((d) => Boolean(d.identifier || d.employeeId || d.email), {
  message: 'Employee ID or corporate email is required',
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().max(200).optional(),
  employeeId: z.string().trim().max(100).optional(),
  identifier: z.string().trim().max(200).optional(),
  code: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().min(4).max(32)),
  newPassword: z.string().min(6, 'Password must be at least 6 characters long').max(200),
}).refine((d) => Boolean(d.identifier || d.employeeId || d.email), {
  message: 'Employee ID or corporate email is required',
});

export const notificationPatchSchema = z.object({
  notificationId: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(200).optional(),
  markAllRead: z.boolean().optional(),
});

export const leavePostSchema = z.object({
  memberId: z.string().trim().min(1).max(200),
  leaveStartDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid start date format (YYYY-MM-DD)'),
  leaveEndDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid end date format (YYYY-MM-DD)'),
  taskDueAction: z.enum(['AUTO_EXTEND', 'FLAG_ADMIN']).optional().default('AUTO_EXTEND'),
  notes: z.string().trim().max(1000).optional(),
});

export const aiGeminiSchema = z.object({
  prompt: z.string().max(4000).optional().default(''),
  audioBase64: z.string().max(8 * 1024 * 1024).optional(),
  mimeType: z.string().max(100).optional().default('audio/webm'),
}).refine((d) => Boolean(d.prompt || d.audioBase64), {
  message: 'Either prompt text or audioBase64 is required',
});

export const aiParseSchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt is required').max(4000),
  currentUser: z.record(z.string(), z.unknown()).optional(),
});

export const auditPostSchema = z.object({
  id: z.string().max(120).optional(),
  timestamp: z.string().max(64).optional(),
  taskId: z.string().max(120).optional(),
  taskTitle: z.string().max(500).optional(),
  action: z.enum([
    'CREATED',
    'UPDATED',
    'REOPENED',
    'CANCELLED',
    'ESCALATED',
    'CARRIED_FORWARD',
    'EXPORTED',
    'LOGIN',
    'CONFIG_CHANGED',
    'DELETED',
    'APPROVAL',
    'REJECTED',
    'STATUS_CHANGE',
    'REASSIGNED',
  ]),
  fieldChanged: z.string().max(300).optional(),
  oldValue: z.string().max(1000).optional(),
  newValue: z.string().max(1000).optional(),
  notes: z.string().max(2000).optional(),
  ipAddress: z.string().max(100).optional(),
  deviceInfo: z.string().max(300).optional(),
});
