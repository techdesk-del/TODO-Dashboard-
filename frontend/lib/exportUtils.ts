/**
 * lib/exportUtils.ts — Enterprise Multi-Sheet Excel & CSV Export Engine
 * 
 * Strict Implementation of Flowchart E (Excel / Multi-Sheet Export Flow):
 * 1. Role-based scoping (Employee / Admin / Super Admin)
 * 2. 5 Export Types (Daily, Monthly, Date-wise, Whole tasks, User-wise)
 * 3. Two-Sheet Core Structure:
 *    - Sheet 1: One row per assignee with all task & individual status columns
 *    - Sheet 2: One row per task with overall status and all assignees
 *    - Sheet 3 (Optional Super Admin): Immutable Audit Trail Ledger
 * 4. OWASP Formula Injection Sanitization (cells starting with '=', '+', '-', '@' prepended with `'`)
 * 5. Automatic Audit Trail Logging
 */

import type { Task, AuditLogEntry, TeamMember, Role } from '@/types';
import { canViewAuditTrail } from '@/shared/lib/rosterData';
import { isTaskForDate } from '@/shared/lib/dateUtils';

export interface ExportSheetData {
  name: string;
  rows: Record<string, unknown>[];
  colWidths?: number[];
  bannerTitle?: string;
  bannerSubtitle?: string;
  tabColor?: string; // Hex RGB without '#' e.g. '2563EB'
}

export interface ExportWorkbookData {
  sheets: ExportSheetData[];
  reportTitle?: string;
  generatedBy?: string;
}

export type ExportType = 'DAILY' | 'MONTHLY' | 'DATE_WISE' | 'WHOLE_TASKS' | 'USER_WISE';

export interface ExportFilterOptions {
  exportType: ExportType;
  selectedDate?: string;       // YYYY-MM-DD for DAILY
  selectedMonth?: string;      // YYYY-MM for MONTHLY
  startDate?: string;          // YYYY-MM-DD for DATE_WISE
  endDate?: string;            // YYYY-MM-DD for DATE_WISE
  selectedUserId?: string;     // For USER_WISE
  selectedUserName?: string;
  includeAuditLogs?: boolean;  // Super Admin capability
}

/**
 * Formula Injection Defense (OWASP / Excel Security Standard)
 * Sanitizes any cell string starting with '=', '+', '-', '@', '\t', '\r'
 * by prepending a single quote `'` to neutralize formula execution.
 */
export function sanitizeCellValue(val: unknown): string | number | boolean {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  const str = String(val).trim();
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Scopes tasks strictly according to user role permissions:
 * - EMPLOYEE: Only own tasks (assigned to employee OR created by employee)
 * - ADMIN: All enterprise tasks across all departments
 * - SUPER_ADMIN: All enterprise tasks + unrestricted forensics
 */
export function filterTasksByRole(
  allTasks: Task[],
  currentUser: { id: string; name: string; email?: string; role: Role }
): Task[] {
  if (currentUser.role === 'ADMIN' || currentUser.role === 'SUPER_ADMIN') {
    return allTasks;
  }
  const cleanEmail = (currentUser.email || '').toLowerCase();
  const cleanName = currentUser.name.toLowerCase();
  const userId = currentUser.id;

  return allTasks.filter(t => {
    const isAssignee = t.assignees.some(a => 
      a.id === userId || 
      (a.email && a.email.toLowerCase() === cleanEmail) ||
      a.name.toLowerCase().includes(cleanName)
    );
    return Boolean(isAssignee);
  });
}

/**
 * Filters scoped tasks based on the 5 Flowchart E export types
 */
export function filterTasksByType(
  tasks: Task[],
  opts: ExportFilterOptions,
  members: TeamMember[]
): Task[] {
  switch (opts.exportType) {
    case 'DAILY': {
      const target = opts.selectedDate || new Date().toISOString().split('T')[0];
      return tasks.filter(t => isTaskForDate(t, target));
    }
    case 'MONTHLY': {
      const targetMonth = opts.selectedMonth || new Date().toISOString().slice(0, 7); // YYYY-MM
      return tasks.filter(t => (t.scheduledDate || '').startsWith(targetMonth) || (t.dueDate || '').startsWith(targetMonth) || (t.createdAt || '').startsWith(targetMonth));
    }
    case 'DATE_WISE': {
      const start = opts.startDate || '1970-01-01';
      const end = opts.endDate || '2099-12-31';
      return tasks.filter(t => {
        const schedMatch = t.scheduledDate && t.scheduledDate >= start && t.scheduledDate <= end;
        const dueMatch = t.dueDate && t.dueDate >= start && t.dueDate <= end;
        const createdDate = t.createdAt ? t.createdAt.slice(0, 10) : '';
        const createdMatch = createdDate && createdDate >= start && createdDate <= end;
        return Boolean(schedMatch || dueMatch || createdMatch);
      });
    }
    case 'USER_WISE': {
      if (!opts.selectedUserId && !opts.selectedUserName) return tasks;
      const targetMember = members.find(m => m.id === opts.selectedUserId || m.name === opts.selectedUserName);
      const nameMatch = (targetMember?.name || opts.selectedUserName || '').toLowerCase();
      const emailMatch = (targetMember?.email || '').toLowerCase();
      const idMatch = targetMember?.id || opts.selectedUserId;

      return tasks.filter(t => 
        t.assignees.some(a => 
          (idMatch && a.id === idMatch) ||
          (emailMatch && a.email.toLowerCase() === emailMatch) ||
          (nameMatch && a.name.toLowerCase().includes(nameMatch))
        )
      );
    }
    case 'WHOLE_TASKS':
    default:
      return tasks;
  }
}

const PRIORITY_RANK: Record<string, number> = {
  URGENT: 0,
  HIGH: 1,
  NORMAL: 2,
  LOW: 3,
};

function formatDateOnly(iso?: string): string {
  if (!iso) return '—';
  return iso.length >= 10 ? iso.slice(0, 10) : iso;
}

function formatISTTimestamp(date = new Date()): string {
  try {
    return date.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }) + ' IST';
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }
}

function getScopeLabel(opts: ExportFilterOptions): string {
  switch (opts.exportType) {
    case 'DAILY':
      return `Daily (${opts.selectedDate || 'Today'})`;
    case 'MONTHLY':
      return `Monthly (${opts.selectedMonth || 'Current Month'})`;
    case 'DATE_WISE':
      return `Date Range (${opts.startDate || 'Start'} to ${opts.endDate || 'End'})`;
    case 'USER_WISE':
      return `Employee (${opts.selectedUserName || opts.selectedUserId || 'Selected'})`;
    case 'WHOLE_TASKS':
    default:
      return 'All Company Deliverables';
  }
}

function buildStatusSummaryText(statuses: string[]): string {
  const counts: Record<string, number> = {};
  for (const raw of statuses) {
    const key = (raw || 'Not Started').trim();
    counts[key] = (counts[key] || 0) + 1;
  }
  const order = ['Done', 'In Progress', 'Review', 'Escalated', 'On Hold', 'Not Started'];
  const parts: string[] = [];
  for (const label of order) {
    if (counts[label]) parts.push(`${label}: ${counts[label]}`);
  }
  for (const [k, v] of Object.entries(counts)) {
    if (!order.includes(k) && v > 0) parts.push(`${k}: ${v}`);
  }
  return parts.join('  |  ');
}

/**
 * Sorts tasks in clean executive sequence:
 * 1. Scheduled Date ascending (chronological order, undated last)
 * 2. Priority weight (URGENT -> HIGH -> NORMAL -> LOW)
 * 3. Department alphabetically
 * 4. Task Title alphabetically
 */
function sortTasksForExport(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    const dateA = a.scheduledDate || a.dueDate || '9999-12-31';
    const dateB = b.scheduledDate || b.dueDate || '9999-12-31';
    if (dateA !== dateB) return dateA.localeCompare(dateB);

    const prioA = PRIORITY_RANK[(a.priority || 'NORMAL').toUpperCase()] ?? 2;
    const prioB = PRIORITY_RANK[(b.priority || 'NORMAL').toUpperCase()] ?? 2;
    if (prioA !== prioB) return prioA - prioB;

    const deptA = (a.department || '').toLowerCase();
    const deptB = (b.department || '').toLowerCase();
    if (deptA !== deptB) return deptA.localeCompare(deptB);

    return (a.title || '').toLowerCase().localeCompare((b.title || '').toLowerCase());
  });
}

/**
 * Builds the Multi-Sheet Excel Workbook complying with Flowchart E:
 * - Sheet 1: One row per assignee with all task & individual status columns
 * - Sheet 2: One row per task with overall status and all assignees
 * - Sheet 3: (Optional Super Admin) Audit Trail Ledger
 */
export function generateMultiSheetExcelWorkbook(params: {
  tasks: Task[];
  auditLogs?: AuditLogEntry[];
  currentUser: { id: string; name: string; email?: string; role: Role };
  filterOpts: ExportFilterOptions;
  includeAuditLogs?: boolean;
}): { workbook: ExportWorkbookData; filename: string; totalRowCount: number } {
  const { tasks, auditLogs = [], currentUser, filterOpts, includeAuditLogs } = params;
  const sortedTasks = sortTasksForExport(tasks);
  const scopeLabel = getScopeLabel(filterOpts);
  const generatedAt = formatISTTimestamp();

  // ── Sheet 1: One row per assignee with unified, executive-ordered columns ──
  const sheet1Rows: Array<Record<string, string | number | boolean>> = [];

  sortedTasks.forEach((task) => {
    const baseScheduledDate = sanitizeCellValue(formatDateOnly(task.scheduledDate || task.dueDate));
    const baseTime = sanitizeCellValue(task.time || '—');
    const baseProject = sanitizeCellValue(task.project || 'General Operations');
    const baseReason = sanitizeCellValue(task.holdReason || task.escalationReason || '');
    const baseAdmin = sanitizeCellValue(task.editedByAdmin ? 'Yes' : 'No');
    const baseCreatedBy = sanitizeCellValue(task.creator?.name || 'System');
    const baseCreatedDate = sanitizeCellValue(formatDateOnly(task.createdAt));

    if (!task.assignees || task.assignees.length === 0) {
      sheet1Rows.push({
        'S.No': sheet1Rows.length + 1,
        'Scheduled Date': baseScheduledDate,
        'Scheduled Time': baseTime,
        'Task Title': sanitizeCellValue(task.title),
        'Priority': sanitizeCellValue(task.priority || 'NORMAL'),
        'Assignee Status': sanitizeCellValue(task.status),
        'Overall Status': sanitizeCellValue(task.status),
        'Department': sanitizeCellValue(task.department || 'General'),
        'Project': baseProject,
        'Assignee Name': sanitizeCellValue('Unassigned'),
        'Assignee Designation': sanitizeCellValue('—'),
        'Assignee Email': sanitizeCellValue('—'),
        'Assignee Remarks': sanitizeCellValue(''),
        'Hold / Escalation Reason': baseReason,
        'Created By': baseCreatedBy,
        'Created Date': baseCreatedDate,
        'Admin Intervention': baseAdmin,
        'Task ID': sanitizeCellValue(task.id),
      });
    } else {
      const sortedAssignees = [...task.assignees].sort((a, b) =>
        (a.name || '').localeCompare(b.name || '')
      );
      sortedAssignees.forEach((assignee) => {
        sheet1Rows.push({
          'S.No': sheet1Rows.length + 1,
          'Scheduled Date': baseScheduledDate,
          'Scheduled Time': baseTime,
          'Task Title': sanitizeCellValue(task.title),
          'Priority': sanitizeCellValue(task.priority || 'NORMAL'),
          'Assignee Status': sanitizeCellValue(assignee.status || task.status),
          'Overall Status': sanitizeCellValue(task.status),
          'Department': sanitizeCellValue(assignee.department || task.department || 'General'),
          'Project': baseProject,
          'Assignee Name': sanitizeCellValue(assignee.name),
          'Assignee Designation': sanitizeCellValue(assignee.designation || 'Staff'),
          'Assignee Email': sanitizeCellValue(assignee.email || '—'),
          'Assignee Remarks': sanitizeCellValue(assignee.remarks || ''),
          'Hold / Escalation Reason': baseReason,
          'Created By': baseCreatedBy,
          'Created Date': baseCreatedDate,
          'Admin Intervention': baseAdmin,
          'Task ID': sanitizeCellValue(task.id),
        });
      });
    }
  });

  // ── Sheet 2: One row per task with overall status and all assignees ──
  const sheet2Rows = sortedTasks.map((task, idx) => {
    const sortedAssignees = [...(task.assignees || [])].sort((a, b) =>
      (a.name || '').localeCompare(b.name || '')
    );
    const allAssigneesNames = sortedAssignees.map(a => `${a.name} (${a.status})`).join('; ');
    const pct = task.progressPercent ?? (task.status === 'Done' ? 100 : 0);

    return {
      'S.No': idx + 1,
      'Scheduled Date': sanitizeCellValue(formatDateOnly(task.scheduledDate || task.dueDate)),
      'Scheduled Time': sanitizeCellValue(task.time || '—'),
      'Task Title': sanitizeCellValue(task.title),
      'Priority': sanitizeCellValue(task.priority || 'NORMAL'),
      'Overall Status': sanitizeCellValue(task.status),
      'Progress %': `${pct}%`,
      'Department': sanitizeCellValue(task.department || 'General'),
      'Project': sanitizeCellValue(task.project || 'General Operations'),
      'Assignees & Status': sanitizeCellValue(allAssigneesNames || 'Unassigned'),
      'Assignee Count': sortedAssignees.length,
      'Management Notes': sanitizeCellValue(task.notes || ''),
      'Hold Reason': sanitizeCellValue(task.holdReason || ''),
      'Escalation Reason': sanitizeCellValue(task.escalationReason || ''),
      'Escalated To': sanitizeCellValue(task.escalatedTo || ''),
      'Created By': sanitizeCellValue(`${task.creator?.name || 'System'} (${task.creator?.role || 'STAFF'})`),
      'Created Date': sanitizeCellValue(formatDateOnly(task.createdAt)),
      'Last Updated': sanitizeCellValue(formatDateOnly(task.updatedAt)),
      'Admin Intervention': sanitizeCellValue(task.editedByAdmin ? 'Yes' : 'No'),
      'Task ID': sanitizeCellValue(task.id),
    };
  });

  const sheet1StatusSummary = buildStatusSummaryText(
    sheet1Rows.map(r => String(r['Assignee Status'] || ''))
  );
  const sheet2StatusSummary = buildStatusSummaryText(
    sortedTasks.map(t => String(t.status || ''))
  );

  const sheets: ExportSheetData[] = [
    {
      name: 'Sheet1 - Assignee Details',
      bannerTitle: 'URBANGAON  |  Assignee Deliverables Report',
      bannerSubtitle: `Scope: ${scopeLabel}  •  Rows: ${sheet1Rows.length}  •  ${sheet1StatusSummary}  •  Generated: ${generatedAt}`,
      tabColor: '2563EB',
      rows: sheet1Rows,
      colWidths: [8, 15, 14, 38, 12, 16, 16, 22, 24, 22, 22, 28, 36, 28, 20, 14, 18, 24],
    },
    {
      name: 'Sheet2 - Task Register',
      bannerTitle: 'URBANGAON  |  Enterprise Task Register',
      bannerSubtitle: `Scope: ${scopeLabel}  •  Tasks: ${sheet2Rows.length}  •  ${sheet2StatusSummary}  •  Generated: ${generatedAt}`,
      tabColor: '059669',
      rows: sheet2Rows,
      colWidths: [8, 15, 14, 38, 12, 16, 12, 22, 24, 42, 14, 36, 26, 26, 20, 24, 14, 14, 18, 24],
    },
  ];

  // ── Sheet 3: Executive Audit Log Forensics (CEO & Aakash Das Only) ──
  if (canViewAuditTrail(currentUser) && includeAuditLogs && auditLogs.length > 0) {
    const sortedLogs = [...auditLogs].sort((a, b) =>
      (b.timestamp || '').localeCompare(a.timestamp || '')
    );
    const sheet3Rows = sortedLogs.map((log, idx) => ({
      'S.No': idx + 1,
      'Timestamp': sanitizeCellValue(log.timestamp),
      'Action': sanitizeCellValue(log.action),
      'Deliverable Title': sanitizeCellValue(log.taskTitle || 'Global Policy'),
      'Field Changed': sanitizeCellValue(log.fieldChanged || ''),
      'Old Value': sanitizeCellValue(log.oldValue || ''),
      'New Value': sanitizeCellValue(log.newValue || ''),
      'Operator (Actor)': sanitizeCellValue(log.actor),
      'Operator Role': sanitizeCellValue(log.actorRole),
      'Compliance Notes': sanitizeCellValue(log.notes || ''),
      'IP Address': sanitizeCellValue(log.ipAddress),
      'Device Environment': sanitizeCellValue(log.deviceInfo),
      'Task ID': sanitizeCellValue(log.taskId || 'SYSTEM-GLOBAL'),
      'Log ID': sanitizeCellValue(log.id),
    }));

    sheets.push({
      name: 'Sheet3 - Audit Forensics',
      bannerTitle: 'URBANGAON  |  Immutable Audit Trail Forensics',
      bannerSubtitle: `Scope: Compliance Ledger  •  Records: ${sheet3Rows.length}  •  Exported By: ${currentUser.name}  •  Generated: ${generatedAt}`,
      tabColor: '7C3AED',
      rows: sheet3Rows,
      colWidths: [8, 22, 16, 34, 22, 24, 24, 22, 16, 40, 18, 26, 22, 22],
    });
  }

  const dateTag = new Date().toISOString().split('T')[0];
  const typeTag = filterOpts.exportType.toLowerCase();
  const filename = `UrbanGaon_Export_${typeTag}_${dateTag}.xlsx`;

  return {
    workbook: {
      sheets,
      reportTitle: `UrbanGaon Enterprise Export — ${scopeLabel}`,
      generatedBy: currentUser.name,
    },
    filename,
    totalRowCount: sheet1Rows.length
  };
}

// ── Website-Synced Excel Styling Helpers ─────────────────────────────────────

const CENTERED_COLUMNS = new Set([
  'S.No', 'Row #', 'Task #', 'Record #',
  'Scheduled Date', 'Scheduled Time', 'Created Date', 'Last Updated', 'Timestamp',
  'Priority', 'Assignee Status', 'Overall Status', 'Status', 'Action',
  'Progress %', 'Overall Progress %', 'Assignee Count', 'Total Assignees Count',
  'Admin Intervention', 'Operator Role', 'IP Address',
]);

const MUTED_ID_COLUMNS = new Set(['Task ID', 'Log ID']);
const BOLD_TITLE_COLUMNS = new Set(['Task Title', 'Deliverable Title', 'Assignee Name']);

function getStatusPillStyle(val: string): { bg: string; fg: string } | null {
  const s = val.trim().toLowerCase();
  if (s === 'done' || s === 'completed' || s === 'approved') {
    return { bg: 'DCFCE7', fg: '166534' }; // Emerald pill
  }
  if (s === 'in progress') {
    return { bg: 'DBEAFE', fg: '1D4ED8' }; // Brand Blue pill
  }
  if (s === 'review' || s === 'pending approval') {
    return { bg: 'FEF3C7', fg: 'B45309' }; // Amber pill
  }
  if (s === 'escalated' || s === 'overdue' || s === 'rejected') {
    return { bg: 'FEE2E2', fg: 'B91C1C' }; // Red pill
  }
  if (s === 'on hold') {
    return { bg: 'FFEDD5', fg: '9A3412' }; // Orange pill
  }
  if (s === 'not started' || s === 'pending') {
    return { bg: 'F1F5F9', fg: '475569' }; // Slate pill
  }
  return null;
}

function getPriorityPillStyle(val: string): { bg: string; fg: string } | null {
  const p = val.trim().toUpperCase();
  if (p === 'URGENT') return { bg: 'FEE2E2', fg: 'DC2626' };
  if (p === 'HIGH') return { bg: 'FFEDD5', fg: 'C2410C' };
  if (p === 'NORMAL') return { bg: 'EFF6FF', fg: '2563EB' };
  if (p === 'LOW') return { bg: 'F1F5F9', fg: '475569' };
  return null;
}

function getActionPillStyle(val: string): { bg: string; fg: string } | null {
  const a = val.trim().toUpperCase();
  if (a.includes('CREATE')) return { bg: 'DCFCE7', fg: '166534' };
  if (a.includes('DELETE') || a.includes('REMOVE')) return { bg: 'FEE2E2', fg: 'B91C1C' };
  if (a.includes('EXPORT')) return { bg: 'F3E8FF', fg: '6B21A8' };
  if (a.includes('UPDATE') || a.includes('EDIT') || a.includes('STATUS')) return { bg: 'DBEAFE', fg: '1D4ED8' };
  return null;
}

function estimateRowHeight(rowValues: Record<string, unknown>, headers: string[], widths: number[]): number {
  let maxLines = 1;
  headers.forEach((h, idx) => {
    const raw = rowValues[h];
    if (raw === null || raw === undefined) return;
    const text = String(raw);
    if (!text) return;
    const colW = Math.max(widths[idx] - 3, 10);
    const segments = text.split(/\r?\n/);
    let lines = 0;
    for (const seg of segments) {
      lines += Math.max(1, Math.ceil(seg.length / colW));
    }
    if (lines > maxLines) maxLines = lines;
  });
  return Math.max(22, Math.min(96, maxLines * 15 + 8));
}

/**
 * Triggers the browser file download using ExcelJS with full UrbanGaon executive theme:
 * - Brand navy/blue title banner + KPI subtitle strip
 * - Styled frozen table header + AutoFilter across all columns
 * - Website-synced semantic color pills for Status, Priority, and Audit Action
 * - Alternating zebra rows, crisp slate grid borders, smart text wrapping & dynamic row heights
 * - Landscape print-ready page setup
 */
export function downloadWorkbook(workbook: ExportWorkbookData, filename: string): void {
  void (async () => {
    const ExcelJSModule = await import('exceljs');
    const ExcelJS = (ExcelJSModule as any).default || ExcelJSModule;
    const wb = new ExcelJS.Workbook();
    wb.creator = workbook.generatedBy || 'UrbanGaon Enterprise Workspace';
    wb.lastModifiedBy = 'UrbanGaon AI TODO Platform';
    wb.created = new Date();
    wb.modified = new Date();

    const defaultGeneratedAt = formatISTTimestamp();

    for (const sheetDef of workbook.sheets) {
      const safeName = sheetDef.name.replace(/[\\/*?:[\]]/g, '').slice(0, 31) || 'Sheet';
      const tabColorHex = sheetDef.tabColor || '1E40AF';
      const ws = wb.addWorksheet(safeName, {
        properties: { tabColor: { argb: `FF${tabColorHex}` } },
        views: [{ state: 'frozen', ySplit: 4, xSplit: 0, showGridLines: true }],
        pageSetup: {
          orientation: 'landscape',
          paperSize: 9, // A4
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
          margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
        },
      });

      const rows = sheetDef.rows || [];
      if (rows.length === 0) {
        ws.getCell('A1').value = sheetDef.bannerTitle || `URBANGAON  |  ${safeName}`;
        ws.getCell('A1').font = { name: 'Segoe UI', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
        ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
        ws.getCell('A3').value = 'No records available for the selected scope.';
        ws.getCell('A3').font = { name: 'Segoe UI', size: 10, italic: true, color: { argb: 'FF64748B' } };
        ws.getColumn(1).width = 50;
        continue;
      }

      const headers = Object.keys(rows[0]);
      const colCount = headers.length;

      // Compute smart column widths (respect configured baseline, gently expand for long headers/values)
      const computedWidths = headers.map((key, idx) => {
        const baseWidth = sheetDef.colWidths?.[idx] || 20;
        let maxContentLen = key.length + 4;
        const sampleSize = Math.min(rows.length, 200);
        for (let i = 0; i < sampleSize; i++) {
          const val = rows[i][key];
          if (val !== null && val !== undefined) {
            const firstLineLen = String(val).split(/\r?\n/)[0].length;
            if (firstLineLen + 3 > maxContentLen) {
              maxContentLen = firstLineLen + 3;
            }
          }
        }
        const upperCap = Math.max(baseWidth + 6, 44);
        return Math.min(upperCap, Math.max(baseWidth, Math.min(maxContentLen, baseWidth + 6)));
      });

      // Set column widths (without auto-populating Row 1 headers)
      headers.forEach((_, idx) => {
        ws.getColumn(idx + 1).width = computedWidths[idx];
      });

      // ── Row 1: UrbanGaon Brand Title Banner ──
      ws.mergeCells(1, 1, 1, colCount);
      const titleRow = ws.getRow(1);
      titleRow.height = 34;
      const titleCell = ws.getCell(1, 1);
      titleCell.value = sheetDef.bannerTitle || `URBANGAON  |  ${safeName}`;
      titleCell.font = { name: 'Segoe UI', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
      titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

      // ── Row 2: Subtitle & KPI Summary Strip ──
      ws.mergeCells(2, 1, 2, colCount);
      const subRow = ws.getRow(2);
      subRow.height = 22;
      const subCell = ws.getCell(2, 1);
      subCell.value =
        sheetDef.bannerSubtitle ||
        `Total Records: ${rows.length}  •  Generated: ${defaultGeneratedAt}  •  UrbanGaon AI TODO Platform`;
      subCell.font = { name: 'Segoe UI', size: 9.5, bold: true, color: { argb: 'FF1E40AF' } };
      subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
      subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      for (let c = 1; c <= colCount; c++) {
        ws.getCell(2, c).border = {
          bottom: { style: 'medium', color: { argb: 'FF2563EB' } },
        };
      }

      // ── Row 3: Clean Breathing-Room Spacer ──
      ws.getRow(3).height = 8;

      // ── Row 4: Styled Table Header Row ──
      const headerRow = ws.getRow(4);
      headerRow.height = 28;
      headers.forEach((h, idx) => {
        const cell = headerRow.getCell(idx + 1);
        cell.value = h;
        cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: CENTERED_COLUMNS.has(h) ? 'center' : 'left',
          wrapText: true,
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FF1E40AF' } },
          bottom: { style: 'medium', color: { argb: 'FF1E3A8A' } },
          left: { style: 'thin', color: { argb: 'FF3B82F6' } },
          right: { style: 'thin', color: { argb: 'FF3B82F6' } },
        };
      });

      // ── Rows 5+: Data Rows with Zebra Striping, Wrapping & Semantic Pills ──
      rows.forEach((rowData, rIdx) => {
        const excelRow = ws.getRow(5 + rIdx);
        const isAlt = rIdx % 2 === 1;
        const baseBg = isAlt ? 'FFF8FAFC' : 'FFFFFFFF';
        excelRow.height = estimateRowHeight(rowData, headers, computedWidths);

        headers.forEach((h, cIdx) => {
          const cell = excelRow.getCell(cIdx + 1);
          const rawVal = rowData[h];
          cell.value = rawVal === undefined || rawVal === null ? '' : rawVal;

          const strVal = String(cell.value);
          const isCentered = CENTERED_COLUMNS.has(h);

          // Base cell styling
          cell.font = {
            name: 'Segoe UI',
            size: MUTED_ID_COLUMNS.has(h) ? 9 : 10,
            bold: BOLD_TITLE_COLUMNS.has(h) || h === 'S.No' || h === 'Row #' || h === 'Task #' || h === 'Record #',
            color: {
              argb: MUTED_ID_COLUMNS.has(h)
                ? 'FF64748B'
                : h === 'S.No' || h === 'Row #' || h === 'Task #' || h === 'Record #'
                  ? 'FF475569'
                  : 'FF0F172A',
            },
          };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseBg } };
          cell.alignment = {
            vertical: 'middle',
            horizontal: isCentered ? 'center' : 'left',
            wrapText: true,
          };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          };

          // Semantic website-synced pill colors
          if (h === 'Assignee Status' || h === 'Overall Status' || h === 'Status') {
            const pill = getStatusPillStyle(strVal);
            if (pill) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${pill.bg}` } };
              cell.font = { name: 'Segoe UI', size: 9.5, bold: true, color: { argb: `FF${pill.fg}` } };
            }
          } else if (h === 'Priority') {
            const pill = getPriorityPillStyle(strVal);
            if (pill) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${pill.bg}` } };
              cell.font = { name: 'Segoe UI', size: 9.5, bold: true, color: { argb: `FF${pill.fg}` } };
            }
          } else if (h === 'Action') {
            const pill = getActionPillStyle(strVal);
            if (pill) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${pill.bg}` } };
              cell.font = { name: 'Segoe UI', size: 9.5, bold: true, color: { argb: `FF${pill.fg}` } };
            }
          } else if (h === 'Admin Intervention' && strVal.toLowerCase().startsWith('yes')) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
            cell.font = { name: 'Segoe UI', size: 9.5, bold: true, color: { argb: 'FF92400E' } };
          }
        });
      });

      // ── AutoFilter on Table Header + Data ──
      const lastDataRow = 4 + rows.length;
      ws.autoFilter = {
        from: { row: 4, column: 1 },
        to: { row: lastDataRow, column: colCount },
      };

      // ── Clean Executive Footer Row ──
      const footerRowNum = lastDataRow + 2;
      ws.mergeCells(footerRowNum, 1, footerRowNum, colCount);
      const footerRow = ws.getRow(footerRowNum);
      footerRow.height = 22;
      const footerCell = ws.getCell(footerRowNum, 1);
      footerCell.value = `Total Records: ${rows.length}   •   UrbanGaon AI TODO Platform — Executive Enterprise Export`;
      footerCell.font = { name: 'Segoe UI', size: 9, italic: true, bold: true, color: { argb: 'FF1E40AF' } };
      footerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
      footerCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      for (let c = 1; c <= colCount; c++) {
        ws.getCell(footerRowNum, c).border = {
          top: { style: 'thin', color: { argb: 'FFBFDBFE' } },
          bottom: { style: 'thin', color: { argb: 'FFBFDBFE' } },
        };
      }

      // Repeat rows 1–4 when printed
      ws.pageSetup.printTitlesRow = '1:4';
    }

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  })();
}
