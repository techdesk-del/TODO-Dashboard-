/**
 * shared/lib/ceoVoiceParser.ts
 * Enterprise-grade real-time NLP parser for CEO Voice Task Assignment.
 * Supports Indian English, Hinglish, phonetic name matching, Levenshtein fuzzy matching,
 * department fallback matching, relative dates (today/tomorrow/parso/in N days/weekdays),
 * natural times (morning/evening/4 baje/4:30 PM), and priority detection.
 */

import type { TaskPriority, TeamMember } from '@/types';
import { extractDateFromText } from '@/shared/lib/bulkTaskParser';
import { getTodayStr, getTomorrowStr } from '@/shared/lib/dateUtils';
import { isStrictCeo, getCanonicalDepartment, getCanonicalProject } from '@/shared/lib/rosterData';

export interface CeoVoiceParseResult {
  rawTranscript: string;
  title: string;
  matchedMembers: TeamMember[];
  department: string;
  project: string;
  scheduledDate: string;
  time: string;
  priority: TaskPriority;
  confidence: number;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function addDaysToToday(days: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${target.getFullYear()}-${pad2(target.getMonth() + 1)}-${pad2(target.getDate())}`;
}

function getNextWeekdayDate(dayName: string): string | null {
  const targetIdx = WEEKDAYS.indexOf(dayName.toLowerCase());
  if (targetIdx === -1) return null;
  const now = new Date();
  const currentIdx = now.getDay();
  let diff = targetIdx - currentIdx;
  if (diff <= 0) diff += 7;
  return addDaysToToday(diff);
}

/**
 * Indian-English phonetic normalizer so Web Speech variations match accurately:
 * e.g., "Akash" / "Akaash" -> "akas", "Vishwendra" / "Vishvendra" -> "wiswendra",
 * "Yudhishthir" / "Yudhister" -> "yudister", "Ayaj" / "Ayaz" -> "ayaj".
 */
function phoneticNormalize(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/bh/g, 'b')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/v/g, 'w')
    .replace(/z/g, 'j')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/([a-z])\1+/g, '$1');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[b.length];
}

function extractVoiceDate(text: string): string {
  const lower = text.toLowerCase();

  // 1. Explicit calendar date (e.g., "12th December", "15 Dec 2026", "12/12/2026")
  const explicit = extractDateFromText(text);
  if (explicit) return explicit;

  // 2. Hinglish & natural relative dates
  if (/\b(day after tomorrow|parso|parson)\b/.test(lower)) {
    return addDaysToToday(2);
  }
  if (/\b(tomorrow|kal)\b/.test(lower)) {
    return getTomorrowStr();
  }
  if (/\b(today|aaj)\b/.test(lower)) {
    return getTodayStr();
  }

  // "in 3 days", "after 2 days", "3 din mein"
  const inDaysMatch = lower.match(/\b(?:in|after)\s+(\d{1,2})\s+days?\b|\b(\d{1,2})\s+din\s+(?:mein|me|baad)\b/);
  if (inDaysMatch) {
    const n = parseInt(inDaysMatch[1] || inDaysMatch[2], 10);
    if (n >= 0 && n <= 365) return addDaysToToday(n);
  }

  if (/\b(next week|agle hafte|agale hafte)\b/.test(lower)) {
    return addDaysToToday(7);
  }

  // 3. Weekday ("Monday", "next Friday", "this Thursday")
  const weekdayMatch = lower.match(/\b(?:this\s+|next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
  if (weekdayMatch) {
    const wd = getNextWeekdayDate(weekdayMatch[1]);
    if (wd) return wd;
  }

  return getTodayStr();
}

function extractVoiceTime(text: string): string {
  const lower = text.toLowerCase();

  // 12-hour format e.g. "11:30 AM", "4 pm", "5.30 p.m."
  const ampm = text.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (ampm) {
    const h = parseInt(ampm[1], 10);
    const min = ampm[2] ? parseInt(ampm[2], 10) : 0;
    const mer = ampm[3].toLowerCase().startsWith('p') ? 'PM' : 'AM';
    if (h >= 1 && h <= 12 && min >= 0 && min <= 59) {
      return `${pad2(h)}:${pad2(min)} ${mer}`;
    }
  }

  // Hinglish "4 baje", "11:30 baje"
  const baje = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*baje\b/);
  if (baje) {
    const h = parseInt(baje[1], 10);
    const min = baje[2] ? parseInt(baje[2], 10) : 0;
    if (h >= 1 && h <= 12 && min >= 0 && min <= 59) {
      const isMorning = /\b(subah|morning)\b/.test(lower);
      const mer = isMorning ? 'AM' : (h >= 8 && h <= 11 ? 'AM' : 'PM');
      return `${pad2(h)}:${pad2(min)} ${mer}`;
    }
  }

  // 24-hour format e.g. "at 16:30"
  const h24 = text.match(/\b(?:at|by)\s*(\d{1,2}):(\d{2})\b/i);
  if (h24) {
    const h = parseInt(h24[1], 10);
    const min = parseInt(h24[2], 10);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      const mer = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${pad2(h12)}:${pad2(min)} ${mer}`;
    }
  }

  // Natural time-of-day keywords
  if (/\b(morning|subah)\b/.test(lower)) return '10:00 AM';
  if (/\b(noon|dopahar|lunch)\b/.test(lower)) return '12:00 PM';
  if (/\b(afternoon)\b/.test(lower)) return '02:30 PM';
  if (/\b(evening|sham|shaam|eod|end of day)\b/.test(lower)) return '05:30 PM';

  return '05:00 PM';
}

function extractVoicePriority(text: string): TaskPriority {
  const lower = text.toLowerCase();
  if (/\b(urgent|asap|immediately|critical|emergency|top priority|very urgent|turant|abhi|zaroori|jaruri)\b/.test(lower)) {
    return 'URGENT';
  }
  if (/\b(low priority|normal priority|regular|normal)\b/.test(lower)) {
    return 'NORMAL';
  }
  if (/\b(high priority|high|important|priority)\b/.test(lower)) {
    return 'HIGH';
  }
  return 'HIGH';
}

const DEPT_KEYWORDS: Array<{ dept: string; patterns: RegExp }> = [
  { dept: 'AI & IT', patterns: /\b(ai\s*&?\s*it|it\s+team|it\s+department|tech\s+team|software\s+team)\b/i },
  { dept: 'Legal', patterns: /\b(legal\s+team|legal\s+department|legal)\b/i },
  { dept: 'Civil', patterns: /\b(civil\s+team|civil\s+department|site\s+team)\b/i },
  { dept: 'Purchase', patterns: /\b(purchase\s+team|purchase\s+department|procurement)\b/i },
  { dept: 'Accounts', patterns: /\b(accounts\s+team|accounts\s+department|finance\s+team)\b/i },
  { dept: 'Sales', patterns: /\b(sales\s+team|sales\s+department)\b/i },
  { dept: 'Talent', patterns: /\b(hr\s+team|talent\s+team|hr\s+department)\b/i },
  { dept: 'Front Desk', patterns: /\b(front\s+desk|reception)\b/i },
];

/**
 * Matches one or more employees mentioned in the CEO's spoken command using:
 * 1. Exact full name
 * 2. Word-boundary first / distinctive last name
 * 3. Indian phonetic + Levenshtein fuzzy matching (handles Web Speech misspellings)
 * 4. Department fallback (if Sir mentions a department directly)
 */
function matchEmployeesInTranscript(transcript: string, employees: TeamMember[]): {
  matched: TeamMember[];
  matchedPhrases: string[];
  explicitDepartment?: string;
} {
  const eligible = employees.filter((m) => m && !isStrictCeo(m));
  const lower = transcript.toLowerCase();
  const matched: TeamMember[] = [];
  const matchedIds = new Set<string>();
  const matchedPhrases: string[] = [];

  const honorificStopwords = new Set([
    'mr', 'ms', 'mrs', 'dr', 'sir', 'ji', 'singh', 'kumar', 'sharma',
    'task', 'assign', 'give', 'tell', 'with', 'deadline', 'tomorrow', 'today',
    'urgent', 'high', 'normal', 'priority', 'department', 'team', 'from', 'for',
  ]);

  // Pass 1: Full name exact substring match
  for (const emp of eligible) {
    const cleanFull = emp.name.replace(/^(mr\.?|ms\.?|mrs\.?|dr\.?)\s+/i, '').trim();
    const fullLower = cleanFull.toLowerCase();
    if (fullLower.length >= 3 && lower.includes(fullLower)) {
      if (!matchedIds.has(emp.id)) {
        matched.push(emp);
        matchedIds.add(emp.id);
        matchedPhrases.push(cleanFull);
      }
    }
  }

  // Pass 2: First name or distinctive last name exact word-boundary match
  for (const emp of eligible) {
    if (matchedIds.has(emp.id)) continue;
    const cleanFull = emp.name.replace(/^(mr\.?|ms\.?|mrs\.?|dr\.?)\s+/i, '').trim();
    const parts = cleanFull.split(/\s+/).filter((p) => p.length >= 3 && !honorificStopwords.has(p.toLowerCase()));
    if (parts.length === 0) continue;

    const firstName = parts[0];
    const firstRe = new RegExp(`\\b${firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (firstRe.test(transcript)) {
      matched.push(emp);
      matchedIds.add(emp.id);
      matchedPhrases.push(firstName);
      continue;
    }

    if (parts.length > 1) {
      const lastName = parts[parts.length - 1];
      if (lastName.length >= 4 && !honorificStopwords.has(lastName.toLowerCase())) {
        const lastRe = new RegExp(`\\b${lastName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (lastRe.test(transcript)) {
          matched.push(emp);
          matchedIds.add(emp.id);
          matchedPhrases.push(lastName);
        }
      }
    }
  }

  // Pass 3: Phonetic + Levenshtein fuzzy match across single & paired spoken words
  const spokenWords = transcript
    .split(/[\s,.;:!?]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 4 && !honorificStopwords.has(w.toLowerCase()));

  // Also build joined pairs (e.g. "Shyam Sunder" -> "shyamsunder")
  const candidateTokens: Array<{ raw: string; phonetic: string }> = [];
  for (let i = 0; i < spokenWords.length; i++) {
    candidateTokens.push({ raw: spokenWords[i], phonetic: phoneticNormalize(spokenWords[i]) });
    if (i + 1 < spokenWords.length) {
      const joined = `${spokenWords[i]} ${spokenWords[i + 1]}`;
      candidateTokens.push({ raw: joined, phonetic: phoneticNormalize(joined) });
    }
  }

  for (const emp of eligible) {
    if (matchedIds.has(emp.id)) continue;
    const cleanFull = emp.name.replace(/^(mr\.?|ms\.?|mrs\.?|dr\.?)\s+/i, '').trim();
    const firstPart = cleanFull.split(/\s+/)[0] || '';
    const empFirstPhonetic = phoneticNormalize(firstPart);
    const empFullPhonetic = phoneticNormalize(cleanFull);
    if (empFirstPhonetic.length < 4) continue;

    for (const tok of candidateTokens) {
      if (tok.phonetic.length < 4) continue;
      const maxDist = empFirstPhonetic.length >= 7 ? 2 : 1;
      const distFirst = levenshtein(tok.phonetic, empFirstPhonetic);
      const distFull = levenshtein(tok.phonetic, empFullPhonetic);
      const isPrefixMatch =
        tok.phonetic.length >= 5 &&
        empFirstPhonetic.startsWith(tok.phonetic.slice(0, 5));

      if (distFirst <= maxDist || distFull <= 2 || isPrefixMatch) {
        matched.push(emp);
        matchedIds.add(emp.id);
        matchedPhrases.push(tok.raw);
        break;
      }
    }
  }

  // Check explicit department mention
  let explicitDepartment: string | undefined;
  for (const item of DEPT_KEYWORDS) {
    if (item.patterns.test(transcript)) {
      explicitDepartment = item.dept;
      break;
    }
  }

  // Pass 4: If no employee name matched, but Sir mentioned a department (e.g. "Legal team"), suggest first active member in that dept
  if (matched.length === 0 && explicitDepartment) {
    const deptMember = eligible.find(
      (m) => getCanonicalDepartment(m).toLowerCase() === explicitDepartment!.toLowerCase()
    );
    if (deptMember) {
      matched.push(deptMember);
    }
  }

  return { matched, matchedPhrases, explicitDepartment };
}

function extractCleanTaskTitle(transcript: string, matchedPhrases: string[]): string {
  let text = transcript.trim();

  // Remove leading spoken command phrases (English + Hinglish)
  text = text.replace(
    /^(?:hey\s+ai\s*,?\s*)?(?:i\s+want\s+to\s+|please\s+|kindly\s+|can\s+you\s+|mujhe\s+)?(?:assign|give|create|add|schedule|delegate|send|tell|ask)\s+(?:this\s+|a\s+|new\s+)?(?:task|deliverable|work)?\s*/i,
    ''
  );

  // Remove matched employee name clauses
  for (const phrase of matchedPhrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(
      new RegExp(`\\b(?:to|for|assign\\s+to)?\\s*(?:mr\\.?|ms\\.?|mrs\\.?|dr\\.?)?\\s*${escaped}(?:\\s+(?:ji|sir|ma'?am|ko|team))?\\b`, 'gi'),
      ' '
    );
  }

  // Remove deadline, date, time, priority, and Hinglish filler tails
  text = text
    .replace(/\b(?:with\s+(?:a\s+)?deadline|deadline\s*(?:is|of)?|due\s*(?:date|on|by)?|by|before|on)\s+(?:today|tomorrow|day\s+after\s+tomorrow|kal|aaj|parso|next\s+week|(?:this\s+|next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|in\s+\d{1,2}\s+days?|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s+\d{2,4})?|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|20\d{2}-\d{1,2}-\d{1,2})\b/gi, ' ')
    .replace(/\b(?:at|by)\s+\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\b/gi, ' ')
    .replace(/\b\d{1,2}(?::\d{2})?\s*baje(?:\s+tak)?\b/gi, ' ')
    .replace(/\b(?:with\s+)?(?:very\s+)?(?:urgent|high|normal|low|top)\s+priority\b/gi, ' ')
    .replace(/\b(?:priority\s+(?:is\s+)?(?:urgent|high|normal|low)|urgent|asap|immediately)\b/gi, ' ')
    .replace(/\b(?:assign\s+kar\s+do|kar\s+do|karna\s+hai|dena\s+hai|bhej\s+do|task\s+de\s+do|ke\s+liye)\b/gi, ' ')
    .replace(/\b(?:regarding|for\s+the\s+task|that|to\s+do)\b/gi, ' ')
    .replace(/^\s*(?:to|for|and|with|about|ko|-|:|,)\s+/i, '')
    .replace(/\s+(?:to|for|and|with|by|on|at|ko|tak)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text || text.length < 3) {
    text = transcript.trim();
  }

  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Main CEO Voice Command Parser (supports primary transcript + optional alternative speech hypotheses).
 */
export function parseCeoVoiceCommand(
  transcript: string,
  activeMembers: TeamMember[],
  alternatives: string[] = []
): CeoVoiceParseResult {
  const cleanTranscript = (transcript || '').trim();
  let employeeMatch = matchEmployeesInTranscript(cleanTranscript, activeMembers);

  // If primary transcript didn't match an employee, check top speech-recognition alternatives!
  if (employeeMatch.matched.length === 0 && alternatives.length > 0) {
    for (const alt of alternatives) {
      const altMatch = matchEmployeesInTranscript(alt, activeMembers);
      if (altMatch.matched.length > 0) {
        employeeMatch = altMatch;
        break;
      }
    }
  }

  const scheduledDate = extractVoiceDate(cleanTranscript);
  const time = extractVoiceTime(cleanTranscript);
  const priority = extractVoicePriority(cleanTranscript);
  const title = extractCleanTaskTitle(cleanTranscript, employeeMatch.matchedPhrases);

  const primaryMember = employeeMatch.matched[0];
  const department =
    employeeMatch.explicitDepartment ||
    (primaryMember ? getCanonicalDepartment(primaryMember) : '');
  const project = department ? getCanonicalProject(department) : 'General Operations';

  const confidence = employeeMatch.matched.length > 0 && title.length >= 4 ? 0.97 : 0.78;

  return {
    rawTranscript: cleanTranscript,
    title,
    matchedMembers: employeeMatch.matched,
    department,
    project,
    scheduledDate,
    time,
    priority,
    confidence,
  };
}
