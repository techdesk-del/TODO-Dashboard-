/**
 * app/api/ai/mom-voice/route.ts
 * POST /api/ai/mom-voice — Multimodal Voice-to-MOM Extraction Engine
 *
 * Primary: Google Gemini 2.5 Pro -> 2.5 Flash -> 2.0 Flash listening directly to audio
 *          (WebM/Opus, MP4/M4A, MP3, OGG, WAV) or transcript text.
 * Fallback: Deterministic UrbanGaon MOM Parser when transcript is available and Gemini
 *           API key is missing/invalid/rate-limited, so Voice MOM never blocks operations.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, sanitizeInput } from '@/lib/security';
import { checkRateLimit } from '@/lib/rateLimiter';
import { getTodayStr } from '@/shared/lib/dateUtils';
import type { TaskPriority } from '@/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const GEMINI_MODELS = [
  ...(process.env.GEMINI_VOICE_MODEL ? [process.env.GEMINI_VOICE_MODEL.trim()] : []),
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRIORITIES: TaskPriority[] = ['NORMAL', 'HIGH', 'URGENT'];
const MAX_AUDIO_BASE64_CHARS = 12 * 1024 * 1024; // ~9 MB raw audio

function normalizeAudioMime(raw: unknown, fileName?: string): string {
  const base = String(raw || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-wav' || base === 'audio/wave' || base === 'audio/vnd.wave') return 'audio/wav';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base.startsWith('audio/')) return base;

  const ext = String(fileName || '').toLowerCase().split('.').pop() || '';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'ogg' || ext === 'opus') return 'audio/ogg';
  if (ext === 'aac') return 'audio/aac';
  if (ext === 'flac') return 'audio/flac';
  return 'audio/webm';
}

function cleanDate(val: unknown): string {
  const s = String(val ?? '').trim().slice(0, 10);
  return DATE_RE.test(s) ? s : '';
}

function cleanStr(val: unknown, max = 500): string {
  return String(val ?? '').trim().slice(0, max);
}

interface RosterEntry {
  id: string;
  name: string;
  email: string;
  code?: string;
  department?: string;
  designation?: string;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

function parseDateFromText(text: string, todayStr: string): string {
  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  const dmy = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*(20\d{2}))?\b/i);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = MONTH_MAP[dmy[2].toLowerCase()];
    const year = dmy[3] || todayStr.slice(0, 4);
    if (month) return `${year}-${month}-${day}`;
  }

  const lower = text.toLowerCase();
  const baseDate = new Date(`${todayStr}T00:00:00Z`);
  if (/\b(tomorrow|kal)\b/.test(lower)) {
    baseDate.setUTCDate(baseDate.getUTCDate() + 1);
    return baseDate.toISOString().slice(0, 10);
  }
  if (/\b(day after tomorrow|parso)\b/.test(lower)) {
    baseDate.setUTCDate(baseDate.getUTCDate() + 2);
    return baseDate.toISOString().slice(0, 10);
  }
  return '';
}

function matchEmployeeInText(text: string, employees: RosterEntry[]): RosterEntry | undefined {
  const lower = text.toLowerCase();
  for (const emp of employees) {
    const full = emp.name.toLowerCase();
    if (full && lower.includes(full)) return emp;
    const parts = full.split(/\s+/).filter((p) => p.length >= 3);
    if (parts.length > 0 && lower.includes(parts[0])) return emp;
    if (emp.code && emp.code.length >= 2) {
      const codeRe = new RegExp(`\\b${emp.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (codeRe.test(text)) return emp;
    }
  }
  return undefined;
}

/** Deterministic fallback parser for transcript text when Gemini API is unavailable. */
function parseMomLocally(transcript: string, employees: RosterEntry[], todayStr: string) {
  const text = transcript.trim();
  let title = '';
  let subtitle = '';
  let nextMeetingDate = '';
  let nextReviewNote = '';

  const siteMatch = text.match(/(?:minutes of meeting for|mom for|meeting for|site[:\s-]+)\s*([^.,;\n]{3,60})/i);
  if (siteMatch) {
    title = siteMatch[1].trim().toUpperCase();
  }
  const subMatch = text.match(/\b([a-z]+\s+team\s+meeting|site\s+review\s+meeting|weekly\s+review\s+meeting)\b/i);
  if (subMatch) subtitle = subMatch[1].trim();

  const nextMatch = text.match(/next\s+(?:review|meeting)[^.\n]{0,80}/i);
  if (nextMatch) {
    nextMeetingDate = parseDateFromText(nextMatch[0], todayStr);
    if (/proposed|tentative/i.test(nextMatch[0])) nextReviewNote = 'proposed';
  }

  const attendeeEmails: string[] = [];
  const attMatch = text.match(/attendees?(?:\s+present)?(?:\s+were|\s*:)?\s*([^.\n]+)/i);
  if (attMatch) {
    const attClause = attMatch[1].toLowerCase();
    for (const emp of employees) {
      const first = emp.name.toLowerCase().split(/\s+/)[0];
      if (attClause.includes(emp.name.toLowerCase()) || (first.length >= 3 && attClause.includes(first))) {
        if (!attendeeEmails.includes(emp.email)) attendeeEmails.push(emp.email);
      }
    }
  }

  // Split transcript into candidate action sentences
  const sentences = text
    .split(/(?:\r?\n|(?<=[.!?])\s+|\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s*(?:action\s*item)?\s*[:,.-]\s*)/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);

  const actionItems = sentences
    .filter((s) => !/^(?:minutes of meeting|attendees|next review|next meeting)/i.test(s))
    .slice(0, 40)
    .map((sentence, idx) => {
      const isTbc = /\b(tbc|to be confirmed|unassigned)\b/i.test(sentence);
      const matchedOwner = isTbc ? undefined : matchEmployeeInText(sentence, employees);
      const dueDate = parseDateFromText(sentence, todayStr);
      const priority: TaskPriority = /\b(urgent|asap|immediately|critical)\b/i.test(sentence)
        ? 'URGENT'
        : /\b(high priority|important)\b/i.test(sentence)
          ? 'HIGH'
          : 'NORMAL';
      return {
        id: `ai-${Date.now()}-${idx + 1}`,
        description: sentence.replace(/^(?:owner\s+to\s+be\s+confirmed|to\s+be\s+confirmed|tbc)\s*[:,.-]?\s*/i, '').trim(),
        ownerEmail: matchedOwner?.email || '',
        assignedOn: todayStr,
        dueDate,
        revisedTargetDate: '',
        priority,
        status: 'Open' as const,
      };
    });

  return {
    transcript: text,
    title,
    subtitle,
    meetingDate: todayStr,
    nextMeetingDate,
    nextReviewNote,
    attendeeEmails,
    externalAttendees: '',
    discussion: '',
    decisions: [] as string[],
    actionItems,
  };
}

export async function POST(req: NextRequest) {
  try {
    const authCheck = requireAuth(req);
    if ('errorResponse' in authCheck) return authCheck.errorResponse;

    const rateErr = checkRateLimit(req, {
      windowMs: 60 * 1000,
      maxRequests: 25,
      prefix: 'ai_mom_voice',
    });
    if (rateErr) return rateErr;

    const rawBody = await req.json().catch(() => ({}));
    const audioBase64 = typeof rawBody.audioBase64 === 'string' ? rawBody.audioBase64.trim() : '';
    const fileName = cleanStr(rawBody.fileName, 200);
    const mimeType = normalizeAudioMime(rawBody.mimeType, fileName);
    const languageHint = cleanStr(rawBody.language || 'auto', 20);

    const sanitized = sanitizeInput({
      transcript: rawBody.transcript,
      employees: rawBody.employees,
    });
    const transcriptInput = cleanStr(sanitized.transcript, 15000);
    const employees: RosterEntry[] = Array.isArray(sanitized.employees)
      ? sanitized.employees
          .slice(0, 80)
          .filter((e: any) => e && typeof e === 'object' && e.name && e.email)
          .map((e: any) => ({
            id: cleanStr(e.id, 80),
            name: cleanStr(e.name, 120),
            email: cleanStr(e.email, 160).toLowerCase(),
            code: cleanStr(e.code, 12),
            department: cleanStr(e.department, 120),
            designation: cleanStr(e.designation, 120),
          }))
      : [];

    if (!audioBase64 && transcriptInput.length < 4) {
      return NextResponse.json(
        { success: false, error: 'Please record audio, upload an audio file, or provide transcript text.' },
        { status: 400 }
      );
    }

    if (audioBase64 && audioBase64.length > MAX_AUDIO_BASE64_CHARS) {
      return NextResponse.json(
        { success: false, error: 'Audio file is too large (max ~9 MB). Please keep recordings under 10 minutes or split into two clips.' },
        { status: 413 }
      );
    }

    const todayStr = getTodayStr();
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    const hasUsableKey =
      Boolean(apiKey) &&
      apiKey !== 'your-gemini-api-key' &&
      apiKey !== 'your_google_gemini_api_key_here';

    // If no key is configured at all, use local parser when transcript exists
    if (!hasUsableKey) {
      if (transcriptInput.length >= 4) {
        return NextResponse.json({
          success: true,
          modelUsed: 'Local MOM Parser (Add GEMINI_API_KEY for audio)',
          data: parseMomLocally(transcriptInput, employees, todayStr),
        });
      }
      return NextResponse.json(
        {
          success: false,
          error: 'GEMINI_API_KEY is not configured in .env.local. Add a valid Google AI Studio key (starts with AIza...) to transcribe uploaded audio files, or use Live Recording / Transcript text.',
        },
        { status: 503 }
      );
    }

    const todayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });
    const rosterText = employees
      .map(
        (e) =>
          `- email: "${e.email}", code: "${e.code || ''}", name: "${e.name}", dept: "${e.department || ''}", role: "${e.designation || ''}"`
      )
      .join('\n');

    const langInstruction =
      languageHint === 'hi-IN'
        ? 'The speaker is primarily speaking Hindi or Hinglish.'
        : languageHint === 'en-IN'
          ? 'The speaker is primarily speaking Indian English or Hinglish.'
          : 'The speaker may freely mix Hindi, Hinglish, and Indian English.';

    const systemPrompt = `You are an elite Executive Assistant & Minutes of Meeting (MOM) AI for UrbanGaon Properties Private Limited (Jaipur).
Today is ${todayName}, ${todayStr}.
${langInstruction}

${
  audioBase64
    ? 'Listen carefully to the attached audio recording. The speaker may pause, self-correct ("nahi nahi, 5 Jan kar do"), speak Hindi/Hinglish/English, or list multiple site/project action points. Transcribe accurately and structure into an official UrbanGaon MOM.'
    : 'Analyze the meeting transcript below and structure it into an official UrbanGaon MOM.'
}

COMPANY & DOMAIN GLOSSARY:
- UrbanGaon Properties Private Limited, Padasoli Site, Jaipur HQ, Khasra, 90A land conversion, FIR, JSN Security, CCTV, TBC (To Be Confirmed), ₹ lakh.

ACTIVE EMPLOYEE ROSTER (match names/phonetics/initials strictly to these emails):
${rosterText || '(No roster provided)'}

STRICT JSON OUTPUT SCHEMA (return ONLY valid raw JSON, no markdown fences):
{
  "transcript": "Clean verbatim transcript of what was spoken. Empty string if audio was silent.",
  "title": "Short uppercase-friendly site/project/meeting heading (e.g. 'PADASOLI SITE'). Empty string if not mentioned.",
  "subtitle": "Short context line (e.g. 'Construction team meeting'). Empty string if not mentioned.",
  "meetingDate": "YYYY-MM-DD (default '${todayStr}')",
  "nextMeetingDate": "YYYY-MM-DD if a next review/meeting date was mentioned, else ''",
  "nextReviewNote": "e.g. 'proposed' if tentative, else ''",
  "attendeeEmails": ["exact email strings from roster for people mentioned as present/attending"],
  "externalAttendees": "Comma-separated external names if any, else ''",
  "discussion": "Optional brief summary ONLY for general discussion points NOT covered by actionItems, else ''",
  "decisions": ["Short clear decisions if explicitly stated, else []"],
  "actionItems": [
    {
      "description": "Crisp, professional corporate English action deliverable.",
      "ownerEmail": "Exact email from roster if matched, else '' for TBC.",
      "assignedOn": "YYYY-MM-DD (default '${todayStr}')",
      "dueDate": "YYYY-MM-DD original target date if mentioned, else ''",
      "revisedTargetDate": "YYYY-MM-DD ONLY if speaker explicitly mentioned a revised/extended date, else ''",
      "priority": "URGENT | HIGH | NORMAL"
    }
  ]
}`;

    const parts: Array<Record<string, unknown>> = [];
    if (audioBase64) {
      parts.push({
        inlineData: {
          mimeType,
          data: audioBase64,
        },
      });
    }
    parts.push({
      text: audioBase64
        ? `${systemPrompt}\n\n${transcriptInput ? `Backup live transcript hint:\n${transcriptInput}` : 'Listen to the attached audio and return the structured MOM JSON.'}`
        : `${systemPrompt}\n\nMeeting Transcript:\n${transcriptInput}`,
    });

    let rawJsonText = '';
    let modelUsed = '';
    let lastError = 'AI service unavailable';
    let lastStatus = 0;

    // Try Gemini Developer API (generativelanguage.googleapis.com) first — supports both AIza... and new AQ.... keys.
    // For AQ. keys, also include Vertex AI Express (aiplatform.googleapis.com) as fallback.
    const endpointBases = apiKey.startsWith('AQ.')
      ? [
          'https://generativelanguage.googleapis.com/v1beta/models',
          'https://aiplatform.googleapis.com/v1/publishers/google/models',
        ]
      : ['https://generativelanguage.googleapis.com/v1beta/models'];

    outer: for (const base of endpointBases) {
      for (const model of GEMINI_MODELS) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45_000);
        const endpoint = `${base}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        try {
          const res = await fetch(endpoint, {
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
          });

          lastStatus = res.status;
          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            lastError = `${model}: HTTP ${res.status} ${errText.slice(0, 220)}`;
            if (errText.includes('API_KEY_INVALID') || errText.includes('API key not valid')) {
              break; // try next endpointBase if any
            }
            continue;
          }

          const data = await res.json();
          const text = data?.candidates?.[0]?.content?.parts
            ?.map((p: any) => p?.text || '')
            .join('')
            .trim();

          if (text) {
            rawJsonText = text;
            modelUsed = model;
            break outer;
          }
          lastError = `${model}: empty response`;
        } catch (err: any) {
          lastError = `${model}: ${err?.name === 'AbortError' ? 'timed out' : err?.message || 'network error'}`;
        } finally {
          clearTimeout(timer);
        }
      }
    }

    if (!rawJsonText) {
      console.error('[API/ai/mom-voice] Gemini failed:', lastError);

      // Seamless fallback to local MOM parser whenever a transcript is available!
      if (transcriptInput.length >= 4) {
        return NextResponse.json({
          success: true,
          modelUsed: 'Local MOM Parser (Gemini fallback)',
          data: parseMomLocally(transcriptInput, employees, todayStr),
        });
      }

      const isKeyError =
        lastError.includes('API_KEY_INVALID') ||
        lastError.includes('API key not valid') ||
        lastStatus === 401 ||
        lastStatus === 403;

      const userFriendlyError = isKeyError
        ? 'Your GEMINI_API_KEY was rejected by Google AI / Vertex AI. Please check your key in .env.local, or use Live Recording / Paste Transcript below.'
        : lastStatus === 429
          ? 'Gemini AI rate limit reached. Please wait a few seconds and try again.'
          : 'Could not transcribe the audio file right now. Please try a shorter clip or use Live Recording.';

      return NextResponse.json(
        { success: false, error: userFriendlyError },
        { status: isKeyError ? 503 : 502 }
      );
    }

    const cleanedJson = rawJsonText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed: any;
    try {
      parsed = JSON.parse(cleanedJson);
    } catch {
      if (transcriptInput.length >= 4) {
        return NextResponse.json({
          success: true,
          modelUsed: 'Local MOM Parser (JSON fallback)',
          data: parseMomLocally(transcriptInput, employees, todayStr),
        });
      }
      return NextResponse.json(
        { success: false, error: 'AI returned an unexpected format. Please try again.' },
        { status: 502 }
      );
    }

    const validEmails = new Set(employees.map((e) => e.email));
    const meetingDate = cleanDate(parsed.meetingDate) || todayStr;

    const attendeeEmails: string[] = Array.isArray(parsed.attendeeEmails)
      ? Array.from(
          new Set(
            parsed.attendeeEmails
              .map((e: unknown) => cleanStr(e, 160).toLowerCase())
              .filter((e: string) => validEmails.has(e))
          )
        )
      : [];

    const actionItems = Array.isArray(parsed.actionItems)
      ? parsed.actionItems
          .slice(0, 60)
          .map((item: any, idx: number) => {
            const description = cleanStr(item?.description, 1000);
            if (!description) return null;
            const rawOwner = cleanStr(item?.ownerEmail, 160).toLowerCase();
            const ownerEmail = validEmails.has(rawOwner) ? rawOwner : '';
            const priority: TaskPriority = PRIORITIES.includes(item?.priority)
              ? item.priority
              : 'NORMAL';
            return {
              id: `ai-${Date.now()}-${idx + 1}`,
              description,
              ownerEmail,
              assignedOn: cleanDate(item?.assignedOn) || meetingDate,
              dueDate: cleanDate(item?.dueDate),
              revisedTargetDate: cleanDate(item?.revisedTargetDate),
              priority,
              status: 'Open' as const,
            };
          })
          .filter(Boolean)
      : [];

    const decisions = Array.isArray(parsed.decisions)
      ? parsed.decisions.map((d: unknown) => cleanStr(d, 500)).filter(Boolean).slice(0, 30)
      : [];

    return NextResponse.json({
      success: true,
      modelUsed,
      data: {
        transcript: cleanStr(parsed.transcript, 15000),
        title: cleanStr(parsed.title, 300),
        subtitle: cleanStr(parsed.subtitle, 300),
        meetingDate,
        nextMeetingDate: cleanDate(parsed.nextMeetingDate),
        nextReviewNote: cleanStr(parsed.nextReviewNote, 60),
        attendeeEmails,
        externalAttendees: cleanStr(parsed.externalAttendees, 500),
        discussion: cleanStr(parsed.discussion, 10000),
        decisions,
        actionItems,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.error('[API/ai/mom-voice POST]', msg);
    return NextResponse.json(
      { success: false, error: 'Unable to process voice recording.' },
      { status: 500 }
    );
  }
}
