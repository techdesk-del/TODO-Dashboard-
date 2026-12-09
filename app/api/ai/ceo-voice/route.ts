/**
 * app/api/ai/ceo-voice/route.ts
 * POST /api/ai/ceo-voice — Multimodal Executive Voice-to-Task AI Engine.
 * Accepts raw recorded audio (audioBase64 + mimeType) and/or text transcript,
 * passes directly to Google Gemini 2.0 Flash so slow, fast, accented, or Hinglish
 * speech is transcribed and distilled into a crisp executive task with high accuracy.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { checkRateLimit } from '@/lib/rateLimiter';
import { getTodayStr } from '@/shared/lib/dateUtils';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const authCheck = requireAuth(req, ['SUPER_ADMIN', 'ADMIN']);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;

    const rateErr = checkRateLimit(req, {
      windowMs: 60 * 1000,
      maxRequests: 40,
      prefix: 'ai_ceo_voice',
    });
    if (rateErr) return rateErr;

    const rawBody = await req.json().catch(() => ({}));
    // Keep audioBase64 untouched before sanitizing text fields
    const audioBase64 = typeof rawBody.audioBase64 === 'string' ? rawBody.audioBase64 : '';
    const mimeType = typeof rawBody.mimeType === 'string' && rawBody.mimeType.startsWith('audio/')
      ? rawBody.mimeType.split(';')[0]
      : 'audio/webm';
    const body = sanitizeInput({
      transcript: rawBody.transcript,
      employees: rawBody.employees,
    });
    const transcript = String(body.transcript || '').trim();
    const employees: Array<{ id: string; name: string; department?: string; designation?: string }> =
      Array.isArray(body.employees) ? body.employees.slice(0, 60) : [];

    if (!audioBase64 && (!transcript || transcript.length < 4)) {
      return NextResponse.json({ success: false, fallback: true });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'your-gemini-api-key' || apiKey === 'your_google_gemini_api_key_here') {
      return NextResponse.json({ success: true, fallback: true });
    }

    const todayStr = getTodayStr();
    const todayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });
    const rosterLines = employees
      .map((e) => `- id: "${e.id}", name: "${e.name}", dept: "${e.department || ''}", role: "${e.designation || ''}"`)
      .join('\n');

    const systemPrompt = `You are an elite Executive Assistant AI for Mr. Sukh Sagar, Founder/CEO of UrbanGaon.
Today is ${todayName}, ${todayStr}.

${audioBase64 ? 'Listen carefully to the attached audio recording of the CEO speaking (may be Indian English, Hindi, or Hinglish; may be spoken slowly or very fast). Use the audio as the primary source of truth.' : 'Analyze the CEO spoken command below.'}

STRICT OUTPUT RULES:
1. "transcript": Clean, accurate transcription of what the CEO actually said (corrected for Indian names & corporate terms from the roster).
2. "title": A crisp, professional, action-oriented task title (5 to 12 words max). NEVER include filler words ("please assign the task to...", "get this done before...", "I am providing...", "IMP", employee names, or deadlines) in the title. Example: "Unipole design from NS Company & coordinate with executive".
3. "notes": Any extra context, phone numbers, instructions, or remarks (e.g. "Phone number to be provided separately."). Return "" if none.
4. "assigneeIds": Match employee(s) strictly from the roster below by exact or phonetic/fuzzy name similarity (e.g., "Yudhishthir Tiwari" -> Yudhister Tiwari, "Akash" -> Aakash Das, "Shyam Sunder" -> Shyamsunder Varma). Return array of matching "id" strings.
5. "scheduledDate": Exact YYYY-MM-DD deadline.
   - "before end of this week" / "this weekend" = Saturday of the current week.
   - "tomorrow" / "kal" = next calendar day.
   - "day after tomorrow" / "parso" = +2 days.
   - If unspecified, use "${todayStr}".
6. "time": Format "HH:MM AM" or "HH:MM PM" (default "05:00 PM").
7. "priority": One of "URGENT", "HIGH", "NORMAL".

Active Employee Roster:
${rosterLines}

Return ONLY valid JSON with keys: transcript, title, notes, assigneeIds, scheduledDate, time, priority.`;

    const parts: Array<Record<string, unknown>> = [];
    if (audioBase64 && audioBase64.length < 6 * 1024 * 1024) {
      parts.push({
        inlineData: {
          mimeType,
          data: audioBase64,
        },
      });
    }
    parts.push({
      text: transcript
        ? `${systemPrompt}\n\nBrowser Live Speech Hint (may contain minor typos — prefer audio if provided):\n"${transcript}"`
        : systemPrompt,
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), audioBase64 ? 9000 : 4000);

    try {
      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json',
            },
          }),
        }
      );

      clearTimeout(timeout);

      if (!geminiRes.ok) {
        return NextResponse.json({ success: true, fallback: true });
      }

      const geminiJson = await geminiRes.json();
      const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const cleanedJson = rawText.replace(/^```json\s*|\s*```$/g, '').trim();
      const parsed = JSON.parse(cleanedJson);

      if (!parsed || typeof parsed.title !== 'string' || !parsed.title.trim()) {
        return NextResponse.json({ success: true, fallback: true });
      }

      const validIds = new Set(employees.map((e) => e.id));
      const matchedIds = Array.isArray(parsed.assigneeIds)
        ? parsed.assigneeIds.filter((id: unknown) => typeof id === 'string' && validIds.has(id))
        : [];

      const safePriority = ['URGENT', 'HIGH', 'NORMAL'].includes(parsed.priority)
        ? parsed.priority
        : 'HIGH';

      const safeDate =
        typeof parsed.scheduledDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.scheduledDate)
          ? parsed.scheduledDate
          : todayStr;

      return NextResponse.json({
        success: true,
        fallback: false,
        usedAudio: Boolean(audioBase64),
        data: {
          transcript: typeof parsed.transcript === 'string' && parsed.transcript.trim() ? parsed.transcript.trim() : transcript,
          title: parsed.title.trim(),
          notes: typeof parsed.notes === 'string' ? parsed.notes.trim() : '',
          assigneeIds: matchedIds,
          scheduledDate: safeDate,
          time: typeof parsed.time === 'string' && parsed.time.trim() ? parsed.time.trim() : '05:00 PM',
          priority: safePriority,
        },
      });
    } catch {
      clearTimeout(timeout);
      return NextResponse.json({ success: true, fallback: true });
    }
  } catch (err: unknown) {
    console.warn('[API/ai/ceo-voice] Error:', err);
    return NextResponse.json({ success: true, fallback: true });
  }
}
