import { NextRequest, NextResponse } from 'next/server';
import { parseSpeechOrTextCommand } from '@/shared/lib/aiParser';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { checkRateLimit } from '@/lib/rateLimiter';
import { aiParseSchema, formatZodError } from '@/lib/validation';

export async function POST(request: NextRequest) {
  try {
    const authCheck = requireAuth(request);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;

    const rateLimitError = checkRateLimit(request, {
      windowMs: 60 * 1000,
      maxRequests: 30,
      prefix: 'ai_parse',
    });
    if (rateLimitError) return rateLimitError;

    const rawBody = await request.json().catch(() => ({}));
    const parsedBody = aiParseSchema.safeParse(sanitizeInput(rawBody));
    if (!parsedBody.success) return formatZodError(parsedBody.error);
    const { prompt, currentUser } = parsedBody.data;
    if (!prompt) {
      return NextResponse.json({ success: false, error: 'Prompt is required' }, { status: 400 });
    }

    const parsed = parseSpeechOrTextCommand(prompt, currentUser as any);
    return NextResponse.json({
      success: true,
      extracted: parsed,
      meta: {
        model: 'OpenAI Whisper + Structured LLM Parser',
        latencyMs: parsed.latencyMs,
        under180ms: parsed.latencyMs < 180
      }
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 });
  }
}
