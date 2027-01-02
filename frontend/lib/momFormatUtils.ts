'use client';

import type { MeetingMinute, PersonRef } from '@/types';

export const DEFAULT_COMPANY_NAME = 'URBANGAON PROPERTIES PRIVATE LIMITED';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Formats YYYY-MM-DD or ISO timestamp into official MOM date format: "28 Dec 2026". */
export function formatMomDate(value?: string | null, fallback = '—'): string {
  if (!value) return fallback;
  const raw = String(value).trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const year = match[1];
    const monthIdx = parseInt(match[2], 10) - 1;
    const day = match[3];
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${day} ${MONTHS[monthIdx]} ${year}`;
    }
  }
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) {
    const dd = String(d.getDate()).padStart(2, '0');
    return `${dd} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }
  return raw || fallback;
}

const HONORIFICS = new Set(['mr', 'mr.', 'mrs', 'mrs.', 'ms', 'ms.', 'dr', 'dr.', 'shri', 'smt', 'ji', 'sir']);

/**
 * Computes crisp corporate initials matching UrbanGaon MOM conventions:
 * e.g. Sukh Sagar Singh -> SSS, Vishwender Singh -> VS, Ayaz Khilji -> AK,
 * Naveen Kumar Saini -> NKS, Ravindra Singh -> RS, Shyam Sundar Verma -> SSV, Pratap Singh -> PS.
 */
export function getPersonInitials(
  person?: { name?: string; email?: string } | null,
  customCode?: string
): string {
  if (customCode && customCode.trim()) return customCode.trim().toUpperCase();
  if (!person?.name) return 'TBC';

  const lower = person.name.toLowerCase();
  if (lower.includes('sukh') && lower.includes('sagar')) return 'SSS';
  if (lower.includes('shyam') && lower.includes('verma')) return 'SSV';
  if (lower.includes('ayaz')) return 'AK';
  if (lower.includes('vishwender') || lower.includes('vishwendra')) return 'VS';
  if (lower.includes('naveen') && lower.includes('saini')) return 'NKS';
  if (lower.includes('ravindra')) return 'RS';
  if (lower.includes('pratap')) return 'PS';

  const words = person.name
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !HONORIFICS.has(w.toLowerCase()));

  if (words.length === 0) return 'TBC';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0].toUpperCase())
    .join('');
}

/**
 * Returns distinct action item owners who are NOT already listed in `mom.attendees`.
 * Populates the "OTHER ACTION OWNERS (not recorded as attendees)" grid automatically.
 */
export function getOtherActionOwners(mom: MeetingMinute): PersonRef[] {
  const attendeeKeys = new Set<string>();
  for (const a of mom.attendees || []) {
    if (a.email) attendeeKeys.add(`e:${a.email.toLowerCase().trim()}`);
    if (a.name) attendeeKeys.add(`n:${a.name.toLowerCase().trim()}`);
  }

  const seen = new Set<string>();
  const others: PersonRef[] = [];
  for (const item of mom.actionItems || []) {
    const owner = item.owner;
    if (!owner || !owner.name) continue;
    const eKey = owner.email ? `e:${owner.email.toLowerCase().trim()}` : '';
    const nKey = `n:${owner.name.toLowerCase().trim()}`;
    if ((eKey && attendeeKeys.has(eKey)) || attendeeKeys.has(nKey)) continue;
    const dedupeKey = eKey || nKey;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    others.push(owner);
  }
  return others;
}

export function getPreparedByLine(mom: MeetingMinute): string {
  if (mom.preparedBy && mom.preparedBy.trim()) return mom.preparedBy.trim();
  const name = mom.createdBy?.name || 'Team Member';
  const desig = mom.createdBy?.designation || mom.createdBy?.department;
  return desig ? `${name}, ${desig}` : name;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderPeopleGridHtml(people: PersonRef[]): string {
  if (!people.length) return '';
  const nameCells = people
    .map(
      (p) =>
        `<td class="person-name"><span class="person-code">${escapeHtml(getPersonInitials(p))}</span> ${escapeHtml(p.name)}</td>`
    )
    .join('');
  const roleCells = people
    .map(
      (p) =>
        `<td class="person-role">${escapeHtml(p.designation || p.department || '—')}</td>`
    )
    .join('');
  return `<table class="grid-table"><tr>${nameCells}</tr><tr>${roleCells}</tr></table>`;
}

/**
 * Opens an isolated A4 Landscape print window reproducing the official UrbanGaon MOM format
 * (matching Padasoli_MOM_28-Dec-2026.docx).
 */
export function printOfficialMom(mom: MeetingMinute): boolean {
  const win = window.open('', '_blank', 'width=1120,height=780');
  if (!win) return false;

  const company = mom.companyName || DEFAULT_COMPANY_NAME;
  const lastMomDate = formatMomDate(mom.meetingDate, 'Not recorded');
  const lastReviewed = mom.lastReviewedOn
    ? formatMomDate(mom.lastReviewedOn)
    : mom.reviewedAt
      ? formatMomDate(mom.reviewedAt)
      : 'Not recorded';
  const nextReview = mom.nextMeetingDate
    ? `${formatMomDate(mom.nextMeetingDate)}${mom.nextReviewNote ? ` (${mom.nextReviewNote})` : ''}`
    : 'Not scheduled';

  const attendees = mom.attendees || [];
  const otherOwners = getOtherActionOwners(mom);
  const actions = mom.actionItems || [];

  const actionRowsHtml = actions
    .map((a, idx) => {
      const code = getPersonInitials(a.owner, a.ownerCode);
      const assignedOn = formatMomDate(a.assignedOn || mom.meetingDate, '—');
      const originalTarget = formatMomDate(a.dueDate, '—');
      const revisedTarget = formatMomDate(a.revisedTargetDate, '—');
      return `
        <tr class="${idx % 2 === 1 ? 'alt' : ''}">
          <td class="col-sno">${idx + 1}</td>
          <td class="col-who">${escapeHtml(code)}</td>
          <td class="col-what">${escapeHtml(a.description)}</td>
          <td class="col-date">${escapeHtml(assignedOn)}</td>
          <td class="col-date">${escapeHtml(originalTarget)}</td>
          <td class="col-date">${escapeHtml(revisedTarget)}</td>
        </tr>
      `;
    })
    .join('');

  const discussionBlock =
    mom.discussion && mom.discussion.trim()
      ? `<div class="section-title">DISCUSSION SUMMARY</div>
         <div class="notes-box">${escapeHtml(mom.discussion)}</div>`
      : '';

  const decisionsBlock =
    mom.decisions && mom.decisions.length > 0
      ? `<div class="section-title">KEY DECISIONS</div>
         <ul class="decisions-list">${mom.decisions.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>`
      : '';

  win.document.open();
  win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(mom.title)} — Minutes of Meeting (${escapeHtml(mom.momNumber)})</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 10mm 12mm;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
      color: #1e293b;
      background: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
      padding: 8px 14px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-size: 13px;
    }
    .toolbar button {
      background: #0b4f7a;
      color: #ffffff;
      border: none;
      padding: 7px 16px;
      border-radius: 6px;
      font-weight: 700;
      cursor: pointer;
    }
    .company-name {
      font-size: 10pt;
      font-weight: 800;
      color: #0b4f7a;
      letter-spacing: 0.03em;
      text-transform: uppercase;
    }
    .site-title {
      font-size: 18pt;
      font-weight: 800;
      color: #0b4f7a;
      text-transform: uppercase;
      margin: 2px 0;
      line-height: 1.15;
    }
    .doc-subtitle {
      font-size: 11.5pt;
      font-weight: 800;
      color: #0b4f7a;
      text-transform: uppercase;
      margin-bottom: 6px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 10px;
    }
    .meta-table th {
      background: #e8f1f8;
      color: #0b4f7a;
      font-size: 8pt;
      font-weight: 800;
      text-align: left;
      padding: 5px 8px;
      border: 1px solid #cbd5e1;
      text-transform: uppercase;
      width: 33.33%;
    }
    .meta-table td {
      background: #ffffff;
      color: #0b4f7a;
      font-size: 9.5pt;
      font-weight: 800;
      padding: 6px 8px;
      border: 1px solid #cbd5e1;
    }
    .meeting-subtitle {
      font-size: 9pt;
      color: #475569;
      margin: 4px 0 8px;
    }
    .section-title {
      font-size: 9pt;
      font-weight: 800;
      color: #0b4f7a;
      text-transform: uppercase;
      margin: 10px 0 4px;
      letter-spacing: 0.02em;
    }
    .section-title span {
      text-transform: none;
      font-weight: 700;
    }
    .grid-table td {
      border: 1px solid #cbd5e1;
      padding: 5px 8px;
      vertical-align: top;
    }
    .person-name {
      background: #e8f1f8;
      color: #0b4f7a;
      font-size: 8.8pt;
      font-weight: 700;
    }
    .person-code {
      font-weight: 800;
      margin-right: 4px;
    }
    .person-role {
      background: #ffffff;
      color: #334155;
      font-size: 8.2pt;
    }
    .tracker-table th {
      border: 1px solid #0b4f7a;
      padding: 6px 8px;
      font-size: 8.5pt;
      font-weight: 800;
    }
    .tracker-head-main th {
      background: #0b4f7a;
      color: #ffffff;
    }
    .tracker-head-sub th {
      background: #dceaf5;
      color: #0b4f7a;
      border: 1px solid #cbd5e1;
      font-size: 8.2pt;
    }
    .tracker-table td {
      border: 1px solid #cbd5e1;
      padding: 5.5px 8px;
      font-size: 8.8pt;
      color: #1e293b;
      vertical-align: middle;
    }
    .tracker-table tr.alt td {
      background: #f8fafc;
    }
    .col-sno { width: 42px; text-align: center; font-weight: 600; color: #334155; }
    .col-who { width: 68px; text-align: center; font-weight: 800; color: #0b4f7a; white-space: nowrap; }
    .col-what { text-align: left; }
    .col-date { width: 92px; text-align: center; white-space: nowrap; color: #334155; }
    .notes-box {
      border: 1px solid #cbd5e1;
      padding: 8px 10px;
      font-size: 8.8pt;
      line-height: 1.5;
      white-space: pre-wrap;
      margin-bottom: 10px;
    }
    .decisions-list {
      margin: 4px 0 10px;
      padding-left: 18px;
      font-size: 8.8pt;
      line-height: 1.5;
    }
    .footer-prepared {
      margin-top: 14px;
      font-size: 8.5pt;
      font-weight: 700;
      color: #475569;
    }
    @media print {
      @page { size: A4 landscape; margin: 9mm; }
      body { padding: 0; }
      .toolbar { display: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><strong>${escapeHtml(mom.title)}</strong> — Official MOM Print Sheet (A4 Landscape)</div>
    <button onclick="window.print()">Print / Save PDF</button>
  </div>

  <div class="company-name">${escapeHtml(company)}</div>
  <div class="site-title">${escapeHtml(mom.title)}</div>
  <div class="doc-subtitle">MINUTES OF MEETING</div>

  <table class="meta-table">
    <tr>
      <th>LAST MOM DATE</th>
      <th>LAST REVIEWED ON</th>
      <th>NEXT REVIEW DATE</th>
    </tr>
    <tr>
      <td>${escapeHtml(lastMomDate)}</td>
      <td>${escapeHtml(lastReviewed)}</td>
      <td>${escapeHtml(nextReview)}</td>
    </tr>
  </table>

  ${mom.subtitle ? `<div class="meeting-subtitle">${escapeHtml(mom.subtitle)}</div>` : ''}

  ${attendees.length ? `<div class="section-title">ATTENDEES</div>${renderPeopleGridHtml(attendees)}` : ''}
  ${mom.externalAttendees ? `<div class="meeting-subtitle"><strong>External Attendees:</strong> ${escapeHtml(mom.externalAttendees)}</div>` : ''}

  ${otherOwners.length ? `<div class="section-title">OTHER ACTION OWNERS <span>(not recorded as attendees)</span></div>${renderPeopleGridHtml(otherOwners)}` : ''}

  <div class="section-title">ACTION TRACKER</div>
  <table class="tracker-table">
    <thead>
      <tr class="tracker-head-main">
        <th rowspan="2" style="width:42px;text-align:center;">S.No</th>
        <th rowspan="2" style="width:68px;text-align:center;">WHO</th>
        <th rowspan="2" style="text-align:left;">WHAT</th>
        <th colspan="3" style="text-align:center;">WHEN</th>
      </tr>
      <tr class="tracker-head-sub">
        <th style="width:92px;text-align:center;">Assigned on</th>
        <th style="width:96px;text-align:center;">Original target</th>
        <th style="width:96px;text-align:center;">Revised target</th>
      </tr>
    </thead>
    <tbody>
      ${actionRowsHtml || '<tr><td colspan="6" style="text-align:center;color:#64748b;padding:12px;">No action items recorded.</td></tr>'}
    </tbody>
  </table>

  ${discussionBlock}
  ${decisionsBlock}

  <div class="footer-prepared">Prepared by: ${escapeHtml(getPreparedByLine(mom))}</div>

  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { window.print(); }, 200);
    });
  </script>
</body>
</html>`);
  win.document.close();
  return true;
}
