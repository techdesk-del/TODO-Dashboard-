/**
 * shared/lib/ceoVoiceParser.ts
 * Enterprise-grade real-time NLP parser & executive distiller for CEO Voice Task Assignment.
 * Distills natural/rambling Indian-English & Hinglish voice commands into:
 * - Crisp, professional Task Title (stripped of filler, names, deadlines & meta-chatter)
 * - Structured Notes / Instructions (extracted phone numbers & contextual remarks)
 * - Matched Employee(s) via exact + Indian phonetic + Levenshtein fuzzy matching
 * - Auto-synced Department & Project
 * - Accurate Deadlines (including "before end of this week", "end of month", weekdays, dates)
 * - Time & Priority
 */

import type { TaskPriority, TeamMember } from '@/types';
import { extractDateFromText } from '@/shared/lib/bulkTaskParser';
import { getTodayStr, getTomorrowStr } from '@/shared/lib/dateUtils';
import { isStrictCeo, getCanonicalDepartment, getCanonicalProject } from '@/shared/lib/rosterData';

export interface CeoVoiceParseResult {
  rawTranscript: string;
  title: string;
  notes: string;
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

function formatYMD(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDaysToToday(days: number): string {
  const now = new Date();
  return formatYMD(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

function getEndOfThisWeekDate(): string {
  // Indian corporate working week ends on Saturday (day 6)
  const now = new Date();
  const day = now.getDay(); // 0=Sun..6=Sat
  const daysUntilSaturday = day === 0 ? 6 : 6 - day;
  return addDaysToToday(daysUntilSaturday);
}

function getEndOfNextWeekDate(): string {
  const now = new Date();
  const day = now.getDay();
  const daysUntilNextSaturday = (day === 0 ? 6 : 6 - day) + 7;
  return addDaysToToday(daysUntilNextSaturday);
}

function getEndOfThisMonthDate(): string {
  const now = new Date();
  return formatYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0));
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

  // 2. Natural week / month end deadlines
  if (/\b(end of next week|next weekend)\b/.test(lower)) {
    return getEndOfNextWeekDate();
  }
  if (/\b(end of (?:this |the )?week|this weekend|by weekend|is hafte ke end|is week)\b/.test(lower)) {
    return getEndOfThisWeekDate();
  }
  if (/\b(end of (?:this |the )?month|month end|mahine ke end)\b/.test(lower)) {
    return getEndOfThisMonthDate();
  }

  // 3. Relative days (English + Hinglish)
  if (/\b(day after tomorrow|parso|parson)\b/.test(lower)) {
    return addDaysToToday(2);
  }
  if (/\b(tomorrow|kal)\b/.test(lower)) {
    return getTomorrowStr();
  }
  if (/\b(today|aaj)\b/.test(lower)) {
    return getTodayStr();
  }

  const inDaysMatch = lower.match(/\b(?:in|after|within)\s+(\d{1,2})\s+days?\b|\b(\d{1,2})\s+din\s+(?:mein|me|baad)\b/);
  if (inDaysMatch) {
    const n = parseInt(inDaysMatch[1] || inDaysMatch[2], 10);
    if (n >= 0 && n <= 365) return addDaysToToday(n);
  }

  if (/\b(next week|agle hafte|agale hafte)\b/.test(lower)) {
    return addDaysToToday(7);
  }

  // 4. Weekday ("Monday", "next Friday", "this Thursday")
  const weekdayMatch = lower.match(/\b(?:this\s+|next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
  if (weekdayMatch) {
    const wd = getNextWeekdayDate(weekdayMatch[1]);
    if (wd) return wd;
  }

  return getTodayStr();
}

function extractVoiceTime(text: string): string {
  const lower = text.toLowerCase();

  const ampm = text.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (ampm) {
    const h = parseInt(ampm[1], 10);
    const min = ampm[2] ? parseInt(ampm[2], 10) : 0;
    const mer = ampm[3].toLowerCase().startsWith('p') ? 'PM' : 'AM';
    if (h >= 1 && h <= 12 && min >= 0 && min <= 59) {
      return `${pad2(h)}:${pad2(min)} ${mer}`;
    }
  }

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
  if (/\b(high priority|high|important|imp|priority)\b/.test(lower)) {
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
 * Matches employee(s) in the transcript AND collects ALL spoken name tokens
 * (e.g. both "yudhishthir" and "Tiwari") so nothing of the employee's name leaks into the title.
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
  const matchedPhrases = new Set<string>();

  const stopwords = new Set([
    'mr', 'ms', 'mrs', 'dr', 'sir', 'ji', 'singh', 'kumar', 'sharma',
    'task', 'assign', 'give', 'tell', 'with', 'deadline', 'tomorrow', 'today',
    'urgent', 'high', 'normal', 'priority', 'department', 'team', 'from', 'for',
    'please', 'company', 'design', 'phone', 'number', 'before', 'this', 'week',
  ]);

  const spokenWords = transcript
    .split(/[\s,.;:!?]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);

  // Helper: also capture any adjacent spoken token that phonetically matches the employee's first or last name
  const collectSpokenNameTokens = (emp: TeamMember) => {
    const cleanFull = emp.name.replace(/^(mr\.?|ms\.?|mrs\.?|dr\.?)\s+/i, '').trim();
    const empParts = cleanFull.split(/\s+/).filter((p) => p.length >= 3);
    for (const part of empParts) {
      matchedPhrases.add(part);
      const partPhon = phoneticNormalize(part);
      if (partPhon.length < 4) continue;
      for (const word of spokenWords) {
        if (stopwords.has(word.toLowerCase())) continue;
        const wPhon = phoneticNormalize(word);
        if (wPhon.length < 4) continue;
        const maxD = partPhon.length >= 7 ? 3 : 2;
        if (
          levenshtein(wPhon, partPhon) <= maxD ||
          (wPhon.length >= 5 && partPhon.startsWith(wPhon.slice(0, 5))) ||
          (partPhon.length >= 5 && wPhon.startsWith(partPhon.slice(0, 5)))
        ) {
          matchedPhrases.add(word);
        }
      }
    }
    matchedPhrases.add(cleanFull);
  };

  // Pass 1: Full name exact substring match
  for (const emp of eligible) {
    const cleanFull = emp.name.replace(/^(mr\.?|ms\.?|mrs\.?|dr\.?)\s+/i, '').trim();
    if (cleanFull.length >= 3 && lower.includes(cleanFull.toLowerCase())) {
      if (!matchedIds.has(emp.id)) {
        matched.push(emp);
        matchedIds.add(emp.id);
        collectSpokenNameTokens(emp);
      }
    }
  }

  // Pass 2: First name or distinctive last name word-boundary match
  for (const emp of eligible) {
    if (matchedIds.has(emp.id)) continue;
    const cleanFull = emp.name.replace(/^(mr\.?|ms\.?|mrs\.?|dr\.?)\s+/i, '').trim();
    const parts = cleanFull.split(/\s+/).filter((p) => p.length >= 3 && !stopwords.has(p.toLowerCase()));
    if (parts.length === 0) continue;

    const firstRe = new RegExp(`\\b${parts[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (firstRe.test(transcript)) {
      matched.push(emp);
      matchedIds.add(emp.id);
      collectSpokenNameTokens(emp);
      continue;
    }

    if (parts.length > 1) {
      const lastName = parts[parts.length - 1];
      if (lastName.length >= 4 && !stopwords.has(lastName.toLowerCase())) {
        const lastRe = new RegExp(`\\b${lastName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (lastRe.test(transcript)) {
          matched.push(emp);
          matchedIds.add(emp.id);
          collectSpokenNameTokens(emp);
        }
      }
    }
  }

  // Pass 3: Phonetic + Levenshtein fuzzy match
  const candidateTokens: Array<{ raw: string; phonetic: string }> = [];
  for (let i = 0; i < spokenWords.length; i++) {
    if (!stopwords.has(spokenWords[i].toLowerCase()) && spokenWords[i].length >= 4) {
      candidateTokens.push({ raw: spokenWords[i], phonetic: phoneticNormalize(spokenWords[i]) });
    }
    if (i + 1 < spokenWords.length) {
      const joined = `${spokenWords[i]} ${spokenWords[i + 1]}`;
      candidateTokens.push({ raw: joined, phonetic: phoneticNormalize(joined) });
    }
  }

  for (const emp of eligible) {
    if (matchedIds.has(emp.id)) continue;
    const cleanFull = emp.name.replace(/^(mr\.?|ms\.?|mrs\.?|dr\.?)\s+/i, '').trim();
    const firstPart = cleanFull.split(/\s+/)[0] || '';
    const empFirstPhon = phoneticNormalize(firstPart);
    const empFullPhon = phoneticNormalize(cleanFull);
    if (empFirstPhon.length < 4) continue;

    for (const tok of candidateTokens) {
      if (tok.phonetic.length < 4) continue;
      const maxDist = empFirstPhon.length >= 7 ? 2 : 1;
      if (
        levenshtein(tok.phonetic, empFirstPhon) <= maxDist ||
        levenshtein(tok.phonetic, empFullPhon) <= 2 ||
        (tok.phonetic.length >= 5 && empFirstPhon.startsWith(tok.phonetic.slice(0, 5)))
      ) {
        matched.push(emp);
        matchedIds.add(emp.id);
        collectSpokenNameTokens(emp);
        matchedPhrases.add(tok.raw);
        break;
      }
    }
  }

  let explicitDepartment: string | undefined;
  for (const item of DEPT_KEYWORDS) {
    if (item.patterns.test(transcript)) {
      explicitDepartment = item.dept;
      break;
    }
  }

  if (matched.length === 0 && explicitDepartment) {
    const deptMember = eligible.find(
      (m) => getCanonicalDepartment(m).toLowerCase() === explicitDepartment!.toLowerCase()
    );
    if (deptMember) matched.push(deptMember);
  }

  return {
    matched,
    matchedPhrases: Array.from(matchedPhrases).sort((a, b) => b.length - a.length),
    explicitDepartment,
  };
}

/**
 * Distills a crisp, executive task title AND extracts secondary notes/context
 * (like phone numbers or conversational instructions) out of the title.
 */
function distillExecutiveTitleAndNotes(transcript: string, matchedPhrases: string[]): {
  title: string;
  notes: string;
} {
  let text = transcript.trim();
  const noteParts: string[] = [];

  // 1. Extract any spoken phone numbers into notes
  const phoneMatches = text.match(/(?:\+?\d[\d\s-]{8,13}\d)/g);
  if (phoneMatches) {
    noteParts.push(`Contact: ${phoneMatches.map((p) => p.trim()).join(', ')}`);
  }

  // 2. Extract meta-instructions ("I am providing the phone number for the same", "I'll share details", etc.) into notes
  const metaPatterns: Array<{ re: RegExp; noteLabel?: string }> = [
    {
      re: /\b(?:i\s+am|i'?m|imp|i\s+will|i'?ll)?\s*(?:providing|sharing|sending|giving)\s+(?:the\s+)?(?:phone\s+number|contact\s+(?:number|details?)|details?|file|document)(?:\s+for\s+the\s+same|\s+separately|\s+shortly)?\b/gi,
      noteLabel: 'Contact/phone details to be shared separately.',
    },
    {
      re: /\b(?:please\s+|kindly\s+)?(?:get\s+this\s+done|complete\s+(?:this|it)|finish\s+(?:this|it)|make\s+sure\s+(?:this\s+is\s+done|to\s+complete\s+this)|ensure\s+completion)(?:\s+(?:before|by|within|on)\s+[^,.!?]+)?\b/gi,
    },
  ];

  for (const mp of metaPatterns) {
    if (mp.re.test(text)) {
      if (mp.noteLabel && !noteParts.includes(mp.noteLabel)) {
        noteParts.push(mp.noteLabel);
      }
      text = text.replace(mp.re, ' ');
    }
  }

  // 3. Strip leading conversational command wrappers
  text = text.replace(
    /^(?:hey\s+ai\s*,?\s*)?(?:i\s+want\s+to\s+|please\s+|kindly\s+|can\s+you\s+|could\s+you\s+|mujhe\s+)?(?:assign|give|create|add|schedule|delegate|send|tell|ask)\s+(?:the\s+|this\s+|a\s+|new\s+)?(?:task|deliverable|work)?\s*/i,
    ''
  );

  // 4. Strip ALL matched employee name tokens (longest first so full names disappear cleanly)
  for (const phrase of matchedPhrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(
      new RegExp(`\\b(?:to|for|assign\\s+to)?\\s*(?:mr\\.?|ms\\.?|mrs\\.?|dr\\.?)?\\s*${escaped}(?:\\s+(?:ji|sir|ma'?am|ko|team))?\\b`, 'gi'),
      ' '
    );
  }

  // 5. Strip deadline, date, time, priority & Hinglish filler clauses
  text = text
    .replace(/\b(?:with\s+(?:a\s+)?deadline|deadline\s*(?:is|of)?|due\s*(?:date|on|by)?|before|by|on|within)\s+(?:the\s+)?(?:end\s+of\s+(?:this|the|next)\s+(?:week|month)|this\s+weekend|next\s+weekend|month\s+end|today|tomorrow|day\s+after\s+tomorrow|kal|aaj|parso|next\s+week|(?:this\s+|next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|in\s+\d{1,2}\s+days?|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s+\d{2,4})?|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|20\d{2}-\d{1,2}-\d{1,2})\b/gi, ' ')
    .replace(/\b(?:at|by)\s+\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\b/gi, ' ')
    .replace(/\b\d{1,2}(?::\d{2})?\s*baje(?:\s+tak)?\b/gi, ' ')
    .replace(/\b(?:with\s+)?(?:very\s+)?(?:urgent|high|normal|low|top)\s+priority\b/gi, ' ')
    .replace(/\b(?:priority\s+(?:is\s+)?(?:urgent|high|normal|low)|urgent|asap|immediately|imp)\b/gi, ' ')
    .replace(/\b(?:assign\s+kar\s+do|kar\s+do|karna\s+hai|dena\s+hai|bhej\s+do|task\s+de\s+do|ke\s+liye)\b/gi, ' ')
    .replace(/\b(?:please|kindly)\b/gi, ' ')
    .replace(/\btalk\s+to\s+this\s+company\s+executive\b/gi, 'coordinate with company executive')
    .replace(/\b(?:regarding|for\s+the\s+task|for\s+the\s+same)\b/gi, ' ')
    .replace(/^\s*(?:the\s+task\s+to|the\s+task|task\s+to|to|for|and|with|about|ko|-|:|,)\s+/gi, '')
    .replace(/^\s*(?:to|for|and|with|about|ko|-|:|,)\s+/gi, '')
    .replace(/\s+(?:to|for|and|with|by|on|at|ko|tak|the)\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text || text.length < 3) {
    text = transcript.trim();
  }

  const finalTitle = text.charAt(0).toUpperCase() + text.slice(1);
  return {
    title: finalTitle,
    notes: noteParts.join(' '),
  };
}

/**
 * Main CEO Voice Command Parser & Distiller.
 */
export function parseCeoVoiceCommand(
  transcript: string,
  activeMembers: TeamMember[],
  alternatives: string[] = []
): CeoVoiceParseResult {
  const cleanTranscript = (transcript || '').trim();
  let employeeMatch = matchEmployeesInTranscript(cleanTranscript, activeMembers);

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
  const { title, notes } = distillExecutiveTitleAndNotes(cleanTranscript, employeeMatch.matchedPhrases);

  const primaryMember = employeeMatch.matched[0];
  const department =
    employeeMatch.explicitDepartment ||
    (primaryMember ? getCanonicalDepartment(primaryMember) : '');
  const project = department ? getCanonicalProject(department) : 'General Operations';

  const confidence = employeeMatch.matched.length > 0 && title.length >= 4 ? 0.97 : 0.78;

  return {
    rawTranscript: cleanTranscript,
    title,
    notes,
    matchedMembers: employeeMatch.matched,
    department,
    project,
    scheduledDate,
    time,
    priority,
    confidence,
  };
}
