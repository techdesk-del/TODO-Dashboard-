/**
 * app/api/ai/gemini/route.ts
 * POST /api/ai/gemini — Extract task entity via Google Gemini AI (or local fallback)
 */

import { NextRequest, NextResponse } from 'next/server';
import { extractTaskWithGemini } from '@/lib/gemini';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { checkRateLimit } from '@/lib/rateLimiter';
import { aiGeminiSchema, formatZodError } from '@/lib/validation';

export async function POST(req: NextRequest) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;

    const rateLimitError = checkRateLimit(req, {
      windowMs: 60 * 1000,
      maxRequests: 20,
      prefix: 'ai_gemini',
    });
    if (rateLimitError) return rateLimitError;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = aiGeminiSchema.safeParse(sanitizeInput(rawBody));
    if (!parsed.success) return formatZodError(parsed.error);
    const { prompt, audioBase64, mimeType } = parsed.data;

    if (!prompt && !audioBase64) {
      return NextResponse.json(
        { success: false, error: 'Either prompt text or audioBase64 is required' },
        { status: 400 }
      );
    }

    const result = await extractTaskWithGemini(prompt, audioBase64, mimeType);

    return NextResponse.json({
      success: true,
      data: result,
      meta: {
        model: result.modelUsed,
        latencyMs: result.latencyMs,
        isGeminiLive: result.modelUsed.includes('Google Gemini'),
      }
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
