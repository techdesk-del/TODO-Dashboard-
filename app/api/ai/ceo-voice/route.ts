/**
 * app/api/ai/ceo-voice/route.ts
 * POST /api/ai/ceo-voice — ChatGPT/Claude-grade Multimodal Executive Voice-to-Task AI Engine.
 * Uses Google Gemini 2.5 Flash (with automatic fallback to 2.0-flash / 1.5-flash) to listen
 * directly to the recorded audio (English, Hindi, Hinglish, slow or fast) and return:
 * - Accurate verbatim transcript
 * - Crisp, professional corporate task title (zero conversational filler)
 * - Extracted notes/phone numbers
 * - Matched employee ID(s) from the live roster
 * - Exact YYYY-MM-DD deadline, time, and priority
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { checkRateLimit } from '@/lib/rateLimiter';
import { getTodayStr } from '@/shared/lib/dateUtils';

export const dynamic = 'force-dynamic';

// Priority waterfall: Advanced flagship Gemini 2.5 Pro first, automatic fallback to 2.5 Flash -> 2.0 Flash
const GEMINI_MODELS = [
  ...(process.env.GEMINI_VOICE_MODEL ? [process.env.GEMINI_VOICE_MODEL.trim()] : []),
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
];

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
    const audioBase64 = typeof rawBody.audioBase64 === 'string' ? rawBody.audioBase64 : '';
    const mimeType = typeof rawBody.mimeType === 'string' && rawBody.mimeType.startsWith('audio/')
      ? rawBody.mimeType.split(';')[0]
      : 'audio/webm';
    const languageHint = typeof rawBody.language === 'string' ? rawBody.language : 'en-IN';
    const body = sanitizeInput({
      transcript: rawBody.transcript,
      employees: rawBody.employees,
    });
    const transcript = String(body.transcript || '').trim();
    const employees: Array<{ id: string; name: string; department?: string; designation?: string }> =
      Array.isArray(body.employees) ? body.employees.slice(0, 60) : [];

    if (!audioBase64 && (!transcript || transcript.length < 3)) {
      return NextResponse.json({ success: false, fallback: true, error: 'No audio or text provided.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'your-gemini-api-key' || apiKey === 'your_google_gemini_api_key_here') {
      return NextResponse.json({ success: true, fallback: true, reason: 'GEMINI_API_KEY_NOT_CONFIGURED' });
    }

    const todayStr = getTodayStr();
    const todayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });
    const rosterLines = employees
      .map((e) => `- id: "${e.id}", name: "${e.name}", dept: "${e.department || ''}", role: "${e.designation || ''}"`)
      .join('\n');

    const systemPrompt = `You are an elite Executive Voice Assistant AI for Mr. Sukh Sagar, Founder & CEO of UrbanGaon.
Today is ${todayName}, ${todayStr}.
Preferred speech language hint: ${languageHint === 'hi-IN' ? 'Hindi / Hinglish (write the final task title and notes in clean professional English)' : 'Indian English / Hinglish'}.

${audioBase64
  ? 'Listen carefully to the attached audio recording of the CEO speaking. Whether he speaks slowly, fast, pauses, or mixes Hindi & English, transcribe EVERY word accurately with special care for Indian names from the roster below.'
  : 'Analyze the CEO directive text below.'}

STRICT JSON OUTPUT RULES:
1. "transcript": Accurate, clean transcription of what the CEO actually said (correcting Indian names & company terms using the roster below). If the audio was silent or unintelligible, return "".
2. "title": A crisp, professional, action-oriented English task title (5 to 12 words max). NEVER include filler words ("please assign the task to...", "get this done before...", "I am providing...", "IMP", employee names, or deadlines) in the title. Example: "Unipole design from NS Company & coordinate with executive".
3. "notes": Any extra context, phone numbers, instructions, or remarks (e.g. "Phone number to be shared separately."). Return "" if none.
4. "assigneeIds": Match employee(s) strictly from the roster below by exact or phonetic/fuzzy name similarity (e.g., "Yudhishthir Tiwari" -> Yudhister Tiwari, "Akash" -> Aakash Das, "Shyam Sunder" -> Shyamsunder Varma, "Vishwendra" -> Vishvendra Singh). Return array of matching "id" strings.
5. "scheduledDate": Exact YYYY-MM-DD deadline.
   - "before end of this week" / "this weekend" = Saturday of the current week.
   - "tomorrow" / "kal" = next calendar day.
   - "day after tomorrow" / "parso" = +2 days.
   - If unspecified, use "${todayStr}".
6. "time": Format "HH:MM AM" or "HH:MM PM" (default "05:00 PM").
7. "priority": One of "URGENT", "HIGH", "NORMAL".

Active Employee Roster:
${rosterLines}

Return ONLY raw valid JSON (no markdown fences) with keys: transcript, title, notes, assigneeIds, scheduledDate, time, priority.`;

    const parts: Array<Record<string, unknown>> = [];
    if (audioBase64 && audioBase64.length < 8 * 1024 * 1024) {
      parts.push({
        inlineData: {
          mimeType,
          data: audioBase64,
        },
      });
    }
    parts.push({
      text: transcript
        ? `${systemPrompt}\n\nUser Text:\n"${transcript}"`
        : systemPrompt,
    });

    const endpointBases = apiKey.startsWith('AQ.')
      ? [
          'https://generativelanguage.googleapis.com/v1beta/models',
          'https://aiplatform.googleapis.com/v1/publishers/google/models',
        ]
      : ['https://generativelanguage.googleapis.com/v1beta/models'];
    let lastStatus = 0;
    for (const base of endpointBases) {
      for (const model of GEMINI_MODELS) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), audioBase64 ? 22000 : 10000);
        const endpointUrl = `${base}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      try {
        const geminiRes = await fetch(
          endpointUrl,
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
        lastStatus = geminiRes.status;

        if (!geminiRes.ok) {
          console.warn(`[API/ai/ceo-voice] Model ${model} returned HTTP ${geminiRes.status}, trying next...`);
          continue;
        }

        const geminiJson = await geminiRes.json();
        const rawText = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const cleanedJson = rawText.replace(/^```json\s*|\s*```$/g, '').trim();
        if (!cleanedJson) continue;

        const parsed = JSON.parse(cleanedJson);
        if (!parsed || typeof parsed.title !== 'string') continue;

        const cleanTranscript = typeof parsed.transcript === 'string' ? parsed.transcript.trim() : transcript;
        const cleanTitle = parsed.title.trim();

        if (!cleanTranscript && !cleanTitle) {
          return NextResponse.json({
            success: false,
            fallback: false,
            error: 'No speech detected in the recording. Please speak closer to the microphone and try again.',
          });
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
          modelUsed: model,
          usedAudio: Boolean(audioBase64),
          data: {
            transcript: cleanTranscript,
            title: cleanTitle || cleanTranscript,
            notes: typeof parsed.notes === 'string' ? parsed.notes.trim() : '',
            assigneeIds: matchedIds,
            scheduledDate: safeDate,
            time: typeof parsed.time === 'string' && parsed.time.trim() ? parsed.time.trim() : '05:00 PM',
            priority: safePriority,
          },
        });
      } catch (modelErr) {
        clearTimeout(timeout);
        console.warn(`[API/ai/ceo-voice] Model ${model} failed:`, modelErr);
      }
      }
    }

    return NextResponse.json({
      success: true,
      fallback: true,
      authError: lastStatus === 401 || lastStatus === 403,
      reason: lastStatus === 401 || lastStatus === 403
        ? 'INVALID_GEMINI_API_KEY'
        : `ALL_GEMINI_MODELS_FAILED_${lastStatus}`,
    });
  } catch (err: unknown) {
    console.warn('[API/ai/ceo-voice] Error:', err);
    return NextResponse.json({ success: true, fallback: true });
  }
}
