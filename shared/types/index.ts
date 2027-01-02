export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'EMPLOYEE';

export type TaskPriority = 'URGENT' | 'HIGH' | 'NORMAL';

export type TaskStatus = 
  | 'Not Started'
  | 'Queued' 
  | 'In Progress' 
  | 'Review' 
  | 'Done' 
  | 'On Hold' 
  | 'Escalated' 
  | 'Cancelled'
  | 'Partially Completed'
  | 'Pending Notice';

export interface AssigneeInfo {
  id: string;
  name: string;
  email: string;
  department: string;
  designation?: string;
  avatar?: string;
  status: TaskStatus;
  completedAt?: string;
  remarks?: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  scheduledDate: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD (Target Due Date / Deadline)
  time: string; // '05:00 PM'
  priority: TaskPriority;
  status: TaskStatus;
  assignees: AssigneeInfo[];
  creator: {
    id: string;
    name: string;
    email: string;
    role: Role;
  };
  department: string;
  project?: string;
  location?: string;
  progressPercent?: number; // e.g. 85 for Alex Rivera's DB migration
  isJustAdded?: boolean;
  isOverdue?: boolean;
  isPendingNoReason?: boolean;
  overdueFlaggedAt?: string;
  overdueNotifiedAt?: string;
  overdueDays?: number;
  pastDueReason?: string;
  delayReason?: string;
  delayReasonSubmittedAt?: string;
  delayReasonApproved?: boolean;
  notes?: string;
  inputMethod?: 'Speak' | 'Type';
  holdReason?: string;
  escalationReason?: string;
  escalatedTo?: string;
  escalatedToId?: string;
  escalatedAt?: string;
  escalationSlaHours?: number;
  autoEscalatedToManager?: boolean;
  seniorAdvisoryComment?: string;
  seniorResolutionNote?: string;
  seniorReturnReason?: string;
  originalAssigneeNotified?: boolean;
  cancellationReason?: string;
  carryForwardCount?: number;
  aiMetadata?: {
    rawTranscript?: string;
    extractionLatencyMs?: number;
    source?: 'voice_whisper' | 'text_nlp' | 'manual';
    confidenceScore?: number;
  };
  editedByAdmin?: boolean;
  requiresCeoApproval?: boolean;
  pendingCeoApproval?: boolean;
  ceoApprovalRequestedAt?: string;
  ceoApprovalRequestedBy?: string;
  ceoApprovedAt?: string;
  ceoApprovedBy?: string;
  ceoRejectionReason?: string;
  createdAt: string;
  updatedAt: string;
  isArchived?: boolean;
  archivedAt?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  taskId?: string;
  taskTitle?: string;
  action: 'CREATED' | 'UPDATED' | 'REOPENED' | 'CANCELLED' | 'ESCALATED' | 'CARRIED_FORWARD' | 'EXPORTED' | 'LOGIN' | 'CONFIG_CHANGED' | 'DELETED' | 'APPROVAL' | 'REJECTED' | 'STATUS_CHANGE' | 'REASSIGNED';
  fieldChanged?: string;
  oldValue?: string;
  newValue?: string;
  actor: string;
  actorRole: Role;
  ipAddress: string;
  deviceInfo: string;
  notes?: string;
  isColdStorage?: boolean;
  coldStorageAt?: string;
  retentionPolicyYears?: number;
}

export type NotificationEventType =
  | 'TASK_ASSIGNED'
  | 'TASK_COMPLETION_REQUESTED'
  | 'TASK_ON_HOLD'
  | 'TASK_ESCALATED'
  | 'TASK_REOPENED'
  | 'TASK_CANCELLED'
  | 'REASON_STATUS_CHANGED'
  | 'DAILY_REMINDER'
  | 'WEEKLY_DIGEST'
  | 'CHRONIC_DELAY'
  | 'CONFIG_ROLLBACK'
  | 'DATA_RETENTION'
  | 'STAFF_LEAVE_ALERT'
  | 'STAFF_RETURN_FROM_LEAVE'
  | 'MOM_PUBLISHED'
  | 'MOM_REVIEWED'
  | 'MOM_ACTION_ITEM'
  | 'ASSET_ASSIGNED';

export interface InAppNotification {
  id: string;
  recipientEmail: string;
  recipientName?: string;
  title: string;
  message: string;
  type: NotificationEventType;
  taskId?: string;
  read: boolean;
  createdAt: string;
}

export interface EmailLog {
  id: string;
  recipientEmail: string;
  recipientName: string;
  eventType: NotificationEventType;
  subject: string;
  status: 'DELIVERED' | 'FAILED' | 'PENDING';
  attempts: number;
  lastError?: string;
  taskId?: string;
  addedToAdminSummary?: boolean;
  deliveredAt?: string;
  createdAt: string;
}

export interface TeamMember {
  id: string;
  employeeId?: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  department: string;
  designation: string;
  managerId?: string;
  manager?: string;
  managerEmail?: string;
  status: 'ACTIVE' | 'PENDING_HR' | 'ON_LEAVE' | 'DEACTIVATED' | 'Pending First Login';
  avatar: string;
  totalTasks: number;
  completedTasks: number;
  activeTasks: number;
  overdueTasks: number;
  velocity: number;
  leaveStartDate?: string;
  leaveEndDate?: string;
  leaveAction?: 'AUTO_EXTEND' | 'FLAG_ADMIN';
  leaveNotes?: string;
  updatedAt?: string;
}

export interface SystemConfig {
  emailScheduleTime: string; // '08:30 AM'
  workingDays: string[];
  holidaysActive?: boolean;
  lockoutThreshold: number; // 5 attempts
  lockoutDurationMinutes: number; // 15 mins
  sessionTimeoutMinutes?: number; // 60 mins
  passwordRules?: {
    minLength: number;
    requireSpecialChars: boolean;
    requireNumbers: boolean;
  };
  retentionDays: number; // 365
  auditRetentionDays?: number; // 730
  versionBaseline: string; // 'v2.4.0'
  previousVersionBaseline?: string;
  previousConfigSnapshot?: Partial<SystemConfig>; // Flowchart 24: Previous version snapshot kept for rollback
  requireDualSuperAdminApproval?: boolean;
  pendingApproval?: {
    id: string;
    requestedBy: string;
    requestedAt: string;
    targetVersion: string;
    changesSummary: string;
    configSnapshot: Partial<SystemConfig>;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
  };
  rolePermissions?: Record<string, string[]>;
  customStatuses?: { label: string; mappedTo: TaskStatus; color?: string }[];
  exportRoles?: {
    canExportAllTasks: Role[];
    canExportAuditLogs: Role[];
    canExportReports: Role[];
  };
  masterLists: {
    projects: string[];
    departments: string[];
    locations: string[];
    directReportingLines?: { manager: string; reportees: string[] }[];
  };
}

/* ── Minutes of Meeting (MOM) ────────────────────────────────────── */

export interface PersonRef {
  id: string;
  name: string;
  email: string;
  department?: string;
  designation?: string;
}

export type MomStatus = 'Draft' | 'Submitted' | 'Reviewed' | 'Needs Revision';
export type MomMeetingType = 'Internal' | 'Client' | 'Vendor' | 'Review' | 'Site Visit' | 'Other';
export type MomMode = 'In Person' | 'Virtual' | 'Phone Call';
export type MomActionStatus = 'Open' | 'In Progress' | 'Done';

export interface MomActionItem {
  id: string;
  description: string;
  owner?: PersonRef; // Optional: omitted / undefined means "TBC" (To Be Confirmed)
  ownerCode?: string; // Optional custom initials override (e.g. VS, NKS, SSV, PS, TBC)
  assignedOn?: string; // YYYY-MM-DD ("Assigned on" column)
  dueDate?: string; // YYYY-MM-DD ("Original target" column)
  revisedTargetDate?: string; // YYYY-MM-DD ("Revised target" column)
  priority: TaskPriority;
  status: MomActionStatus;
  taskId?: string; // Linked deliverable created on publish
  taskStatus?: TaskStatus; // Enriched live from tasks collection (read-only)
}

export interface MeetingMinute {
  id: string;
  momNumber: string; // e.g. MOM-2026-0001
  title: string; // Site / Project / Meeting Heading (e.g. PADASOLI SITE)
  subtitle?: string; // Meeting context line (e.g. Construction team meeting)
  companyName?: string; // Defaults to URBANGAON PROPERTIES PRIVATE LIMITED
  meetingDate: string; // YYYY-MM-DD ("LAST MOM DATE")
  lastReviewedOn?: string; // YYYY-MM-DD ("LAST REVIEWED ON")
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  meetingType: MomMeetingType;
  mode: MomMode;
  location?: string;
  department?: string;
  chairperson?: PersonRef;
  attendees: PersonRef[];
  externalAttendees?: string;
  agenda?: string;
  discussion: string;
  decisions: string[];
  actionItems: MomActionItem[];
  nextMeetingDate?: string; // YYYY-MM-DD ("NEXT REVIEW DATE")
  nextReviewNote?: string; // e.g. "proposed"
  preparedBy?: string; // e.g. "Umesh Parmar, EA to MD"
  status: MomStatus;
  ceoRemarks?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  submittedAt?: string;
  createdBy: PersonRef & { role?: Role };
  createdAt: string;
  updatedAt: string;
}

/* ── Internal Inventory (Company Assets) ─────────────────────────── */

export type InventoryCategory =
  | 'IT & Electronics'
  | 'Furniture'
  | 'Office Equipment'
  | 'Vehicles'
  | 'Tools & Machinery'
  | 'Stationery & Consumables'
  | 'Software & Licenses'
  | 'Other';

export type InventoryCondition = 'New' | 'Good' | 'Fair' | 'Needs Repair' | 'Damaged';
export type InventoryStatus = 'Available' | 'Assigned' | 'Under Maintenance' | 'Retired' | 'Lost';

export interface InventoryHistoryEntry {
  at: string;
  by: string;
  action: string;
  details?: string;
}

export interface InventoryItem {
  id: string;
  assetTag: string; // e.g. UG-AST-0001
  qrToken?: string; // Cryptographic URL-safe token encoded in physical QR sticker (/asset/:qrToken)
  name: string;
  category: InventoryCategory;
  brand?: string;
  model?: string;
  serialNumber?: string;
  quantity: number;
  unit?: string;
  location?: string;
  department?: string;
  condition: InventoryCondition;
  status: InventoryStatus;
  assignedTo?: PersonRef;
  assignedDate?: string;
  purchaseDate?: string;
  purchaseCost?: number;
  vendor?: string;
  invoiceNumber?: string;
  warrantyExpiry?: string;
  notes?: string;
  history: InventoryHistoryEntry[];
  createdBy: { id: string; name: string; email: string };
  createdAt: string;
  updatedAt: string;
}

export interface ScannedInventoryAsset {
  id: string;
  assetTag: string;
  qrToken: string;
  name: string;
  category: InventoryCategory;
  brand?: string;
  model?: string;
  serialNumber?: string;
  quantity: number;
  unit?: string;
  location?: string;
  department?: string;
  condition: InventoryCondition;
  status: InventoryStatus;
  assignedTo?: {
    name: string;
    email?: string;
    department?: string;
    designation?: string;
  };
  assignedDate?: string;
  warrantyExpiry?: string;
  notes?: string;
  updatedAt: string;
  // Financial & audit fields (only populated when viewer is authorized)
  purchaseDate?: string;
  purchaseCost?: number;
  vendor?: string;
  invoiceNumber?: string;
  createdAt?: string;
  createdByName?: string;
  history?: InventoryHistoryEntry[];
}

export interface ParsedVoiceEntity {
  title: string;
  scheduledDate: string; // e.g. '2026-09-15'
  time: string; // e.g. '05:00 PM'
  priority: TaskPriority;
  assigneeName: string;
  department?: string;
  latencyMs: number;
  confidence: number;
}
