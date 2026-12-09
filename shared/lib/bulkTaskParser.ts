/**
 * shared/lib/bulkTaskParser.ts
 * Deterministic, zero-latency, zero-paid-API AI parser for daily WhatsApp / text task updates.
 *
 * Handles real-world Indian corporate daily updates such as:
 *   Good Morning Team
 *   Today's Task Update
 *   9th December 2026
 *   1. Virtual Meeting with Fusion Hawk ZOHO...
 *   2. SMS & IVR service agency for ZOHO CRM in process.
 *   ...
 */

import type { TaskPriority, TaskStatus } from '@/types';
import { getTodayStr, getTomorrowStr } from '@/shared/lib/dateUtils';

export interface ParsedBulkTaskItem {
  id: string;
  title: string;
  scheduledDate: string; // YYYY-MM-DD
  time: string;          // e.g. '05:00 PM'
  priority: TaskPriority;
  status: TaskStatus;
  notes?: string;
}

export interface BulkParseResult {
  detectedDate: string; // YYYY-MM-DD
  dateExplicitlyFound: boolean;
  tasks: ParsedBulkTaskItem[];
  ignoredHeaderLines: string[];
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidYMD(year: number, month: number, day: number): boolean {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(year, month - 1, day);
  return dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day;
}

/**
 * Extracts a YYYY-MM-DD date from a text line (supports "9th December 2026", "9 Dec 2026",
 * "December 9, 2026", "09/12/2026", "09-12-2026", "2026-12-09", "today", "tomorrow").
 */
export function extractDateFromText(text: string, fallbackYear?: number): string | null {
  const clean = text.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const defaultYear = fallbackYear || new Date().getFullYear();

  // 1. ISO YYYY-MM-DD
  const isoMatch = clean.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (isValidYMD(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  // 2. DD Month YYYY or DDth Month YYYY (e.g. "9th December 2026", "9 Dec 2026", "9th Dec")
  const dmyWordMatch = clean.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s+(20\d{2}|\d{2}))?\b/i
  );
  if (dmyWordMatch) {
    const d = parseInt(dmyWordMatch[1], 10);
    const m = MONTH_MAP[dmyWordMatch[2].toLowerCase()];
    let y = defaultYear;
    if (dmyWordMatch[3]) {
      const parsedY = parseInt(dmyWordMatch[3], 10);
      y = parsedY < 100 ? 2000 + parsedY : parsedY;
    }
    if (m && isValidYMD(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  // 3. Month DD, YYYY (e.g. "December 9, 2026", "Dec 9th 2026")
  const mdyWordMatch = clean.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}|\d{2}))?\b/i
  );
  if (mdyWordMatch) {
    const m = MONTH_MAP[mdyWordMatch[1].toLowerCase()];
    const d = parseInt(mdyWordMatch[2], 10);
    let y = defaultYear;
    if (mdyWordMatch[3]) {
      const parsedY = parseInt(mdyWordMatch[3], 10);
      y = parsedY < 100 ? 2000 + parsedY : parsedY;
    }
    if (m && isValidYMD(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  // 4. DD/MM/YYYY or DD-MM-YYYY (Indian standard DD/MM)
  const dmyNumMatch = clean.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/);
  if (dmyNumMatch) {
    const d = parseInt(dmyNumMatch[1], 10);
    const m = parseInt(dmyNumMatch[2], 10);
    const rawY = parseInt(dmyNumMatch[3], 10);
    const y = rawY < 100 ? 2000 + rawY : rawY;
    if (isValidYMD(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  // 5. Relative words (only when used as standalone date clue, not inside "Today's Task Update")
  if (/\btomorrow\b|\bkal\b/.test(lower)) {
    return getTomorrowStr();
  }
  if (/^\s*(today|aaj)\s*$/i.test(lower)) {
    return getTodayStr();
  }

  return null;
}

/**
 * Extracts an inline time string like "11:30 AM", "4 PM", "16:00" and formats to "HH:MM AM/PM".
 */
function extractTimeFromLine(line: string): string {
  // 12-hour format e.g. 11:30 AM, 4pm, 5:00 PM
  const ampmMatch = line.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const min = ampmMatch[2] ? parseInt(ampmMatch[2], 10) : 0;
    const mer = ampmMatch[3].toUpperCase();
    if (h >= 1 && h <= 12 && min >= 0 && min <= 59) {
      return `${pad2(h)}:${pad2(min)} ${mer}`;
    }
  }

  // 24-hour format e.g. at 16:30
  const h24Match = line.match(/\b(?:at|by|@)\s*(\d{1,2}):(\d{2})\b/i);
  if (h24Match) {
    const h = parseInt(h24Match[1], 10);
    const min = parseInt(h24Match[2], 10);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      const mer = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${pad2(h12)}:${pad2(min)} ${mer}`;
    }
  }

  return '05:00 PM';
}

function detectPriorityFromLine(line: string): TaskPriority {
  const lower = line.toLowerCase();
  if (
    /\b(urgent|asap|critical|immediately|emergency|p0|priority\s*:\s*urgent)\b/.test(lower)
  ) {
    return 'URGENT';
  }
  if (
    /\b(high\s*priority|priority\s*:\s*high|as per order from sir|order from sir|approval from sir|from sir|important|meeting|client|ceo|director)\b/.test(lower)
  ) {
    return 'HIGH';
  }
  return 'NORMAL';
}

function detectStatusFromLine(line: string): TaskStatus {
  const lower = line.toLowerCase();
  if (/\b(on hold|blocked|paused)\b/.test(lower)) {
    return 'On Hold';
  }
  return 'In Progress';
}

/**
 * Checks if a line is a non-task greeting, heading, sign-off, or pure date header.
 */
function isHeaderOrGreetingLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  // Strip emojis & punctuation for clean matching
  const alphaOnly = trimmed
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!alphaOnly) return true;

  const greetingPatterns = [
    /^(good\s+(morning|afternoon|evening|day)|gm|hello|hi|hey|dear|namaste|greetings)(\s+(team|everyone|all|sir|ma'?am|colleagues|folks|urbangaon))?$/,
    /^(today'?s?|daily|morning|evening|my|weekly)?\s*(task|tasks|work|deliverable|deliverables|status|agenda|plan|to[\s-]?do)\s*(update|updates|list|plan|summary|report|sheet)?s?$/,
    /^(date|dated|day)\s*:?.*$/,
    /^(thanks|thank\s+you|regards|best\s+regards|warm\s+regards|sincerely|cheers|have\s+a\s+(great|good|nice)\s+day).*$/,
    /^(please\s+find|below\s+(is|are)|here\s+(is|are)|fyi).*$/,
  ];

  if (greetingPatterns.some((re) => re.test(alphaOnly))) {
    return true;
  }

  // Pure date line (e.g., "9th December 2026", "Date: 09/12/2026", "09-12-2026")
  const withoutDateWords = alphaOnly
    .replace(/\b(date|dated|day|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/g, '')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)?\b/g, '')
    .replace(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/g, '')
    .replace(/\b20\d{2}\b/g, '')
    .replace(/[\s/-]+/g, '')
    .trim();

  if (withoutDateWords.length === 0) {
    return true;
  }

  return false;
}

const NUMBERED_OR_BULLET_RE = /^\s*(?:(?:\(?\d{1,3}\)?[.):\-]\s+)|(?:[-•*▪▸➤➢✓✔☑📌🔹🔸]\s+))/;

/**
 * Parses a pasted multi-line WhatsApp / daily task update into structured tasks.
 */
export function parseBulkTaskUpdate(rawInput: string): BulkParseResult {
  const defaultToday = getTodayStr();
  if (!rawInput || !rawInput.trim()) {
    return {
      detectedDate: defaultToday,
      dateExplicitlyFound: false,
      tasks: [],
      ignoredHeaderLines: [],
    };
  }

  const rawLines = rawInput
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let detectedDate = defaultToday;
  let dateExplicitlyFound = false;
  const ignoredHeaderLines: string[] = [];

  // Pass 1: Scan top header lines (before first numbered/bullet task) for document date
  for (const line of rawLines) {
    if (NUMBERED_OR_BULLET_RE.test(line)) break;
    const foundDate = extractDateFromText(line);
    if (foundDate) {
      detectedDate = foundDate;
      dateExplicitlyFound = true;
      break;
    }
  }

  // Pass 2: Group lines into candidate tasks (joining continuation lines cleanly)
  const hasExplicitListMarkers = rawLines.some((l) => NUMBERED_OR_BULLET_RE.test(l));
  const candidateLines: string[] = [];

  for (const line of rawLines) {
    const isListItem = NUMBERED_OR_BULLET_RE.test(line);

    if (!isListItem && isHeaderOrGreetingLine(line)) {
      // Also capture date if found on a later header line and not found yet
      if (!dateExplicitlyFound) {
        const d = extractDateFromText(line);
        if (d) {
          detectedDate = d;
          dateExplicitlyFound = true;
        }
      }
      ignoredHeaderLines.push(line);
      continue;
    }

    if (isListItem) {
      const stripped = line.replace(NUMBERED_OR_BULLET_RE, '').trim();
      if (stripped.length >= 2) {
        candidateLines.push(stripped);
      }
    } else if (hasExplicitListMarkers && candidateLines.length > 0) {
      // Continuation line of the previous numbered/bulleted task
      candidateLines[candidateLines.length - 1] = `${candidateLines[candidateLines.length - 1]} ${line}`.trim();
    } else {
      // Plain unnumbered line (employee typed/pasted 1 task per line without numbers)
      if (line.length >= 2) {
        candidateLines.push(line);
      }
    }
  }

  // Pass 3: Convert each candidate line into a structured task with inline date/time/priority/status
  const seenTitles = new Set<string>();
  const tasks: ParsedBulkTaskItem[] = [];

  candidateLines.forEach((line, idx) => {
    const cleanedTitle = line.replace(/\s+/g, ' ').trim();
    if (!cleanedTitle || cleanedTitle.length < 2) return;

    const dedupeKey = cleanedTitle.toLowerCase();
    if (seenTitles.has(dedupeKey)) return;
    seenTitles.add(dedupeKey);

    // Check if the individual task line specifies its own explicit date override
    const inlineDate = extractDateFromText(cleanedTitle);
    const scheduledDate = inlineDate || detectedDate;
    const time = extractTimeFromLine(cleanedTitle);
    const priority = detectPriorityFromLine(cleanedTitle);
    const status = detectStatusFromLine(cleanedTitle);

    tasks.push({
      id: `bulk-preview-${idx}-${Date.now()}`,
      title: cleanedTitle,
      scheduledDate,
      time,
      priority,
      status,
    });
  });

  return {
    detectedDate,
    dateExplicitlyFound,
    tasks,
    ignoredHeaderLines,
  };
}
