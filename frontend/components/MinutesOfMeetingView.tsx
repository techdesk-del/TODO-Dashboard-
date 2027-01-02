'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useApp } from '@/context/AppContext';
import {
  FileText,
  Plus,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Edit3,
  Trash2,
  Send,
  X,
  CheckSquare,
  MessageSquare,
  ChevronRight,
  ArrowLeft,
  Sparkles,
  Printer,
  Mic,
} from 'lucide-react';
import { MomVoiceRecorder, type VoiceMomExtraction } from './MomVoiceRecorder';
import type {
  MeetingMinute,
  MomActionStatus,
  MomMeetingType,
  MomMode,
  MomStatus,
  PersonRef,
  TaskPriority,
  TeamMember,
} from '@/types';
import {
  canReviewMom,
  canViewAllMoms,
  isSamePerson,
} from '@/shared/lib/modulePermissions';
import { CANONICAL_DEPARTMENTS, isStrictCeo } from '@/shared/lib/rosterData';
import { getTodayStr } from '@/shared/lib/dateUtils';
import {
  DEFAULT_COMPANY_NAME,
  formatMomDate,
  getPersonInitials,
  getOtherActionOwners,
  getPreparedByLine,
  printOfficialMom,
} from '@/frontend/lib/momFormatUtils';

const MEETING_TYPES: MomMeetingType[] = ['Internal', 'Client', 'Vendor', 'Review', 'Site Visit', 'Other'];
const MODES: MomMode[] = ['In Person', 'Virtual', 'Phone Call'];
const PRIORITIES: TaskPriority[] = ['NORMAL', 'HIGH', 'URGENT'];

const NAVY = '#0b4f7a';
const LIGHT_BLUE = '#e8f1f8';
const SUB_BLUE = '#dceaf5';

const STATUS_STYLE: Record<MomStatus, { bg: string; text: string; border: string; label: string }> = {
  Draft: { bg: '#f1f5f9', text: '#475569', border: '#cbd5e1', label: 'Draft' },
  Submitted: { bg: '#fef3c7', text: '#92400e', border: '#fcd34d', label: 'Pending MD Review' },
  Reviewed: { bg: '#dcfce7', text: '#166534', border: '#86efac', label: 'Reviewed' },
  'Needs Revision': { bg: '#fee2e2', text: '#991b1b', border: '#fca5a5', label: 'Needs Revision' },
};

function memberToRef(m: TeamMember): PersonRef {
  return {
    id: m.id,
    name: m.name,
    email: m.email,
    department: m.department,
    designation: m.designation,
  };
}

interface MomActionRowForm {
  id: string;
  description: string;
  ownerEmail: string; // '' means TBC (To Be Confirmed)
  assignedOn: string;
  dueDate: string; // Original target
  revisedTargetDate: string; // Revised target
  priority: TaskPriority;
  status: MomActionStatus;
}

interface MomFormState {
  id?: string;
  companyName: string;
  title: string;
  subtitle: string;
  meetingDate: string;
  lastReviewedOn: string;
  nextMeetingDate: string;
  nextReviewNote: string;
  preparedBy: string;
  startTime: string;
  endTime: string;
  meetingType: MomMeetingType;
  mode: MomMode;
  location: string;
  department: string;
  chairpersonEmail: string;
  attendeeEmails: string[];
  externalAttendees: string;
  agenda: string;
  discussion: string;
  decisions: string[];
  actionItems: MomActionRowForm[];
}

function emptyForm(user?: { name?: string; designation?: string; department?: string }): MomFormState {
  const today = getTodayStr();
  const defaultPrepared = user?.name
    ? `${user.name}${user.designation ? `, ${user.designation}` : ''}`
    : '';
  return {
    companyName: DEFAULT_COMPANY_NAME,
    title: '',
    subtitle: '',
    meetingDate: today,
    lastReviewedOn: '',
    nextMeetingDate: '',
    nextReviewNote: 'proposed',
    preparedBy: defaultPrepared,
    startTime: '11:00',
    endTime: '12:00',
    meetingType: 'Site Visit',
    mode: 'In Person',
    location: 'Jaipur HQ',
    department: user?.department && user.department !== 'Founder' ? user.department : '',
    chairpersonEmail: '',
    attendeeEmails: [],
    externalAttendees: '',
    agenda: '',
    discussion: '',
    decisions: [''],
    actionItems: [
      {
        id: `ai-${Date.now()}-1`,
        description: '',
        ownerEmail: '',
        assignedOn: today,
        dueDate: '',
        revisedTargetDate: '',
        priority: 'NORMAL',
        status: 'Open',
      },
    ],
  };
}

export const MinutesOfMeetingView: React.FC = () => {
  const { currentUser, activeMembers, setBannerNotification, refreshFromDB } = useApp();

  const [moms, setMoms] = useState<MeetingMinute[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | MomStatus>('ALL');
  const [selectedMomId, setSelectedMomId] = useState<string | null>(null);

  // Composer modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showOptionalNotes, setShowOptionalNotes] = useState(false);
  const [form, setForm] = useState<MomFormState>(() => emptyForm(currentUser));

  // MD review state
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  const isReviewer = canReviewMom(currentUser);
  const isAdmin = canViewAllMoms(currentUser);

  const nonCeoMembers = useMemo(
    () => activeMembers.filter((m) => m && !isStrictCeo(m)),
    [activeMembers]
  );

  const memberByEmail = useMemo(() => {
    const map = new Map<string, TeamMember>();
    for (const m of activeMembers) {
      if (m?.email) map.set(m.email.toLowerCase().trim(), m);
    }
    return map;
  }, [activeMembers]);

  const fetchMoms = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`/api/mom?_t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success && Array.isArray(json.data)) {
        setMoms(json.data);
        setErrorMsg(null);
      } else if (!silent) {
        setErrorMsg(json.error || 'Failed to load minutes of meeting.');
      }
    } catch {
      if (!silent) setErrorMsg('Network error loading minutes of meeting.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMoms(false);
  }, [fetchMoms]);

  // Real-time SSE sync
  useEffect(() => {
    const onSync = () => {
      void fetchMoms(true);
    };
    window.addEventListener('urbangaon:mom-sync', onSync);
    return () => window.removeEventListener('urbangaon:mom-sync', onSync);
  }, [fetchMoms]);

  const selectedMom = useMemo(
    () => moms.find((m) => m.id === selectedMomId) || null,
    [moms, selectedMomId]
  );

  const selectedOtherOwners = useMemo(
    () => (selectedMom ? getOtherActionOwners(selectedMom) : []),
    [selectedMom]
  );

  useEffect(() => {
    if (selectedMom) {
      setReviewRemarks(selectedMom.ceoRemarks || '');
    }
  }, [selectedMom?.id, selectedMom?.ceoRemarks]);

  const counts = useMemo(() => {
    let submitted = 0;
    let reviewed = 0;
    let needsRevision = 0;
    let drafts = 0;
    let openActions = 0;
    for (const m of moms) {
      if (m.status === 'Submitted') submitted++;
      else if (m.status === 'Reviewed') reviewed++;
      else if (m.status === 'Needs Revision') needsRevision++;
      else if (m.status === 'Draft') drafts++;
      for (const a of m.actionItems || []) {
        const effDone = a.status === 'Done' || a.taskStatus === 'Done';
        if (!effDone) openActions++;
      }
    }
    return { total: moms.length, submitted, reviewed, needsRevision, drafts, openActions };
  }, [moms]);

  const filteredMoms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return moms.filter((m) => {
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        (m.subtitle || '').toLowerCase().includes(q) ||
        m.momNumber.toLowerCase().includes(q) ||
        (m.department || '').toLowerCase().includes(q) ||
        (m.createdBy?.name || '').toLowerCase().includes(q) ||
        (m.discussion || '').toLowerCase().includes(q) ||
        (m.attendees || []).some((a) => a.name.toLowerCase().includes(q)) ||
        (m.actionItems || []).some((a) => a.description.toLowerCase().includes(q))
      );
    });
  }, [moms, searchQuery, statusFilter]);

  const openCreateModal = () => {
    setForm(emptyForm(currentUser));
    setShowOptionalNotes(false);
    setErrorMsg(null);
    setIsModalOpen(true);
  };

  const openEditModal = (mom: MeetingMinute) => {
    const hasNotes = Boolean(
      (mom.discussion && mom.discussion.trim()) ||
        (mom.agenda && mom.agenda.trim()) ||
        (mom.decisions && mom.decisions.length > 0) ||
        (mom.externalAttendees && mom.externalAttendees.trim())
    );
    setShowOptionalNotes(hasNotes);
    setForm({
      id: mom.id,
      companyName: mom.companyName || DEFAULT_COMPANY_NAME,
      title: mom.title,
      subtitle: mom.subtitle || '',
      meetingDate: mom.meetingDate || getTodayStr(),
      lastReviewedOn: mom.lastReviewedOn || '',
      nextMeetingDate: mom.nextMeetingDate || '',
      nextReviewNote: mom.nextReviewNote ?? 'proposed',
      preparedBy: mom.preparedBy || getPreparedByLine(mom),
      startTime: mom.startTime || '11:00',
      endTime: mom.endTime || '12:00',
      meetingType: mom.meetingType || 'Internal',
      mode: mom.mode || 'In Person',
      location: mom.location || '',
      department: mom.department || '',
      chairpersonEmail: mom.chairperson?.email?.toLowerCase() || '',
      attendeeEmails: (mom.attendees || []).map((a) => a.email.toLowerCase()).filter(Boolean),
      externalAttendees: mom.externalAttendees || '',
      agenda: mom.agenda || '',
      discussion: mom.discussion || '',
      decisions: mom.decisions && mom.decisions.length > 0 ? [...mom.decisions] : [''],
      actionItems:
        mom.actionItems && mom.actionItems.length > 0
          ? mom.actionItems.map((a) => ({
              id: a.id,
              description: a.description,
              ownerEmail: a.owner?.email?.toLowerCase() || '',
              assignedOn: a.assignedOn || mom.meetingDate || getTodayStr(),
              dueDate: a.dueDate || '',
              revisedTargetDate: a.revisedTargetDate || '',
              priority: a.priority || 'NORMAL',
              status: a.status || 'Open',
            }))
          : [
              {
                id: `ai-${Date.now()}-1`,
                description: '',
                ownerEmail: '',
                assignedOn: mom.meetingDate || getTodayStr(),
                dueDate: '',
                revisedTargetDate: '',
                priority: 'NORMAL',
                status: 'Open',
              },
            ],
    });
    setErrorMsg(null);
    setIsModalOpen(true);
  };

  const toggleAttendee = (email: string) => {
    const clean = email.toLowerCase();
    setForm((prev) => ({
      ...prev,
      attendeeEmails: prev.attendeeEmails.includes(clean)
        ? prev.attendeeEmails.filter((e) => e !== clean)
        : [...prev.attendeeEmails, clean],
    }));
  };

  const handleApplyVoiceExtraction = (extracted: VoiceMomExtraction, mode: 'replace' | 'append') => {
    setForm((prev) => {
      const existingNonEmptyActions = prev.actionItems.filter((a) => a.description.trim().length > 0);
      const nextActions =
        mode === 'append' && existingNonEmptyActions.length > 0
          ? [...existingNonEmptyActions, ...extracted.actionItems]
          : extracted.actionItems.length > 0
            ? extracted.actionItems
            : prev.actionItems;

      const mergedAttendees = Array.from(
        new Set(
          mode === 'append'
            ? [...prev.attendeeEmails, ...extracted.attendeeEmails]
            : extracted.attendeeEmails.length > 0
              ? extracted.attendeeEmails
              : prev.attendeeEmails
        )
      );

      const existingDecisions = prev.decisions.map((d) => d.trim()).filter(Boolean);
      const nextDecisions =
        extracted.decisions.length > 0
          ? mode === 'append' && existingDecisions.length > 0
            ? [...existingDecisions, ...extracted.decisions]
            : extracted.decisions
          : prev.decisions;

      const nextDiscussion = extracted.discussion
        ? mode === 'append' && prev.discussion.trim()
          ? `${prev.discussion.trim()}\n${extracted.discussion}`
          : extracted.discussion
        : prev.discussion;

      return {
        ...prev,
        title: extracted.title || prev.title,
        subtitle: extracted.subtitle || prev.subtitle,
        meetingDate: extracted.meetingDate || prev.meetingDate,
        nextMeetingDate: extracted.nextMeetingDate || prev.nextMeetingDate,
        nextReviewNote: extracted.nextReviewNote || prev.nextReviewNote,
        attendeeEmails: mergedAttendees,
        externalAttendees: extracted.externalAttendees || prev.externalAttendees,
        discussion: nextDiscussion,
        decisions: nextDecisions.length > 0 ? nextDecisions : [''],
        actionItems: nextActions,
      };
    });

    if (
      extracted.discussion ||
      extracted.decisions.length > 0 ||
      extracted.externalAttendees
    ) {
      setShowOptionalNotes(true);
    }
  };

  const handleSaveMom = async (submit: boolean) => {
    setErrorMsg(null);
    if (!form.title.trim()) {
      setErrorMsg('Please enter the Site / Meeting heading (e.g. PADASOLI SITE).');
      return;
    }

    const chairMember = form.chairpersonEmail ? memberByEmail.get(form.chairpersonEmail) : undefined;
    const attendees = form.attendeeEmails
      .map((e) => memberByEmail.get(e))
      .filter((m): m is TeamMember => Boolean(m))
      .map(memberToRef);

    const cleanedDecisions = form.decisions.map((d) => d.trim()).filter(Boolean);
    const cleanedActions = form.actionItems
      .filter((a) => a.description.trim().length > 0)
      .map((a) => {
        const ownerMember = a.ownerEmail ? memberByEmail.get(a.ownerEmail) : undefined;
        return {
          id: a.id,
          description: a.description.trim(),
          owner: ownerMember ? memberToRef(ownerMember) : undefined,
          ownerCode: ownerMember ? getPersonInitials(ownerMember) : 'TBC',
          assignedOn: a.assignedOn || form.meetingDate || undefined,
          dueDate: a.dueDate || undefined,
          revisedTargetDate: a.revisedTargetDate || undefined,
          priority: a.priority,
          status: a.status,
        };
      });

    const payload = {
      companyName: form.companyName.trim() || DEFAULT_COMPANY_NAME,
      title: form.title.trim(),
      subtitle: form.subtitle.trim(),
      meetingDate: form.meetingDate,
      lastReviewedOn: form.lastReviewedOn || undefined,
      nextMeetingDate: form.nextMeetingDate || undefined,
      nextReviewNote: form.nextMeetingDate ? form.nextReviewNote.trim() : '',
      preparedBy: form.preparedBy.trim(),
      startTime: form.startTime || undefined,
      endTime: form.endTime || undefined,
      meetingType: form.meetingType,
      mode: form.mode,
      location: form.location.trim(),
      department: form.department || undefined,
      chairperson: chairMember ? memberToRef(chairMember) : undefined,
      attendees,
      externalAttendees: form.externalAttendees.trim(),
      agenda: form.agenda.trim(),
      discussion: form.discussion.trim(),
      decisions: cleanedDecisions,
      actionItems: cleanedActions,
      submit,
    };

    setSaving(true);
    try {
      const url = form.id ? `/api/mom/${encodeURIComponent(form.id)}` : '/api/mom';
      const method = form.id ? 'PATCH' : 'POST';
      const body = form.id ? { op: 'update', ...payload } : payload;

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Could not save minutes of meeting.');
        return;
      }

      setIsModalOpen(false);
      await fetchMoms(true);
      if (submit) {
        void refreshFromDB();
      }
      if (json.data?.id) {
        setSelectedMomId(json.data.id);
      }
      setBannerNotification({
        message: submit
          ? `MOM ${json.data?.momNumber || ''} published — assigned action items synced to tasks & MD notified.`
          : `Draft ${json.data?.momNumber || ''} saved.`,
        badge: submit ? 'MOM Published' : 'Draft Saved',
      });
    } catch {
      setErrorMsg('Network error saving minutes of meeting.');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewDecision = async (decision: 'Reviewed' | 'Needs Revision') => {
    if (!selectedMom) return;
    if (decision === 'Needs Revision' && !reviewRemarks.trim()) {
      setErrorMsg('Please add remarks explaining what needs revision.');
      return;
    }
    setReviewSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/mom/${encodeURIComponent(selectedMom.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'review', decision, remarks: reviewRemarks.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Unable to submit review.');
        return;
      }
      setMoms((prev) => prev.map((m) => (m.id === selectedMom.id ? json.data : m)));
      setBannerNotification({
        message:
          decision === 'Reviewed'
            ? `${selectedMom.momNumber} marked as Reviewed. Author notified.`
            : `Revision requested for ${selectedMom.momNumber}. Author notified.`,
        badge: decision,
      });
    } catch {
      setErrorMsg('Network error submitting review.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const handleActionStatusChange = async (mom: MeetingMinute, actionId: string, status: MomActionStatus) => {
    try {
      const res = await fetch(`/api/mom/${encodeURIComponent(mom.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'action_status', actionId, status }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setMoms((prev) => prev.map((m) => (m.id === mom.id ? json.data : m)));
      }
    } catch {
      /* ignore transient error */
    }
  };

  const handleDeleteMom = async (mom: MeetingMinute) => {
    if (!confirm(`Delete ${mom.momNumber} ("${mom.title}")? This cannot be undone.`)) return;
    try {
      const res = await fetch(`/api/mom/${encodeURIComponent(mom.id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.error || 'Could not delete MOM.');
        return;
      }
      setMoms((prev) => prev.filter((m) => m.id !== mom.id));
      if (selectedMomId === mom.id) setSelectedMomId(null);
      setBannerNotification({ message: `${mom.momNumber} deleted.`, badge: 'MOM Removed' });
    } catch {
      alert('Network error deleting MOM.');
    }
  };

  const canEditMom = (m: MeetingMinute) => {
    const isAuthor = isSamePerson(currentUser, m.createdBy);
    if (isAdmin) return true;
    return isAuthor && m.status !== 'Reviewed';
  };

  const canDeleteMom = (m: MeetingMinute) => {
    const isAuthor = isSamePerson(currentUser, m.createdBy);
    return isAdmin || (isAuthor && m.status === 'Draft');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', width: '100%' }}>
      {/* Top Header Banner */}
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '14px',
          padding: '1.25rem 1.5rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              background: `linear-gradient(135deg, ${NAVY} 0%, #1d4ed8 100%)`,
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <FileText size={22} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#0f172a' }}>
              Minutes of Meeting (MOM)
            </h1>
            <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: '#64748b' }}>
              {isReviewer
                ? 'Official UrbanGaon MOM register — review action trackers, owners, and target dates in real time.'
                : 'Record official site & team MOMs with WHO/WHAT/WHEN action trackers synced directly to tasks.'}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void fetchMoms(false)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 12px', fontSize: '0.82rem' }}
          >
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={openCreateModal}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', fontSize: '0.82rem', color: '#0f766e', borderColor: '#99f6e4', background: '#f0fdfa' }}
          >
            <Mic size={15} />
            <span>Voice MOM</span>
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={openCreateModal}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', fontSize: '0.84rem', fontWeight: 700, background: NAVY }}
          >
            <Plus size={16} />
            <span>New MOM</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
          gap: '0.75rem',
        }}
      >
        {[
          { label: 'Total MOMs', value: counts.total, color: NAVY, filter: 'ALL' as const },
          { label: 'Pending MD Review', value: counts.submitted, color: '#b45309', filter: 'Submitted' as const },
          { label: 'Reviewed', value: counts.reviewed, color: '#15803d', filter: 'Reviewed' as const },
          { label: 'Needs Revision', value: counts.needsRevision, color: '#b91c1c', filter: 'Needs Revision' as const },
          { label: 'Open Action Items', value: counts.openActions, color: '#0f766e', filter: null },
        ].map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={() => kpi.filter && setStatusFilter(kpi.filter)}
            style={{
              textAlign: 'left',
              background: '#ffffff',
              border: kpi.filter && statusFilter === kpi.filter ? `1.5px solid ${kpi.color}` : '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '0.9rem 1rem',
              cursor: kpi.filter ? 'pointer' : 'default',
              transition: 'all 0.15s ease',
            }}
          >
            <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              {kpi.label}
            </div>
            <div style={{ fontSize: '1.55rem', fontWeight: 800, color: kpi.color, marginTop: '4px' }}>
              {kpi.value}
            </div>
          </button>
        ))}
      </div>

      {/* Detail View (Official Padasoli MOM Document Format) OR List View */}
      {selectedMom ? (
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: '14px',
            padding: 'clamp(1rem, 2.5vw, 1.75rem)',
            display: 'flex',
            flexDirection: 'column',
            gap: '1.15rem',
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
          }}
        >
          {/* Detail Top Action Bar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.9rem' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setSelectedMomId(null)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', fontSize: '0.82rem' }}
            >
              <ArrowLeft size={14} />
              <span>Back to All MOMs</span>
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  padding: '4px 10px',
                  borderRadius: '999px',
                  background: STATUS_STYLE[selectedMom.status].bg,
                  color: STATUS_STYLE[selectedMom.status].text,
                  border: `1px solid ${STATUS_STYLE[selectedMom.status].border}`,
                }}
              >
                {STATUS_STYLE[selectedMom.status].label}
              </span>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => printOfficialMom(selectedMom)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 12px', fontSize: '0.8rem', color: NAVY, borderColor: '#93c5fd', background: '#f0f9ff' }}
              >
                <Printer size={14} />
                <span>Print / PDF</span>
              </button>
              {canEditMom(selectedMom) && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => openEditModal(selectedMom)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 12px', fontSize: '0.8rem' }}
                >
                  <Edit3 size={14} />
                  <span>{selectedMom.status === 'Needs Revision' ? 'Edit & Resubmit' : 'Edit'}</span>
                </button>
              )}
              {canDeleteMom(selectedMom) && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void handleDeleteMom(selectedMom)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 12px', fontSize: '0.8rem', color: '#dc2626', borderColor: '#fca5a5' }}
                >
                  <Trash2 size={14} />
                  <span>Delete</span>
                </button>
              )}
            </div>
          </div>

          {/* 1. Official Company + Site Heading */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: NAVY, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                {selectedMom.companyName || DEFAULT_COMPANY_NAME}
              </div>
              <span style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b' }}>
                {selectedMom.momNumber}
              </span>
            </div>
            <h2 style={{ margin: '3px 0 2px', fontSize: 'clamp(1.35rem, 2.5vw, 1.7rem)', fontWeight: 800, color: NAVY, textTransform: 'uppercase', lineHeight: 1.15 }}>
              {selectedMom.title}
            </h2>
            <div style={{ fontSize: '0.98rem', fontWeight: 800, color: NAVY, letterSpacing: '0.02em' }}>
              MINUTES OF MEETING
            </div>
          </div>

          {/* 2. Official 3-Column Date Metadata Strip */}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '460px' }}>
              <thead>
                <tr>
                  <th style={{ width: '33.33%', background: LIGHT_BLUE, color: NAVY, fontSize: '0.72rem', fontWeight: 800, textAlign: 'left', padding: '7px 10px', border: '1px solid #cbd5e1', textTransform: 'uppercase' }}>
                    LAST MOM DATE
                  </th>
                  <th style={{ width: '33.33%', background: LIGHT_BLUE, color: NAVY, fontSize: '0.72rem', fontWeight: 800, textAlign: 'left', padding: '7px 10px', border: '1px solid #cbd5e1', textTransform: 'uppercase' }}>
                    LAST REVIEWED ON
                  </th>
                  <th style={{ width: '33.33%', background: LIGHT_BLUE, color: NAVY, fontSize: '0.72rem', fontWeight: 800, textAlign: 'left', padding: '7px 10px', border: '1px solid #cbd5e1', textTransform: 'uppercase' }}>
                    NEXT REVIEW DATE
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ padding: '8px 10px', border: '1px solid #cbd5e1', fontWeight: 800, color: NAVY, fontSize: '0.9rem' }}>
                    {formatMomDate(selectedMom.meetingDate, 'Not recorded')}
                  </td>
                  <td style={{ padding: '8px 10px', border: '1px solid #cbd5e1', fontWeight: 800, color: NAVY, fontSize: '0.9rem' }}>
                    {selectedMom.lastReviewedOn
                      ? formatMomDate(selectedMom.lastReviewedOn)
                      : selectedMom.reviewedAt
                        ? formatMomDate(selectedMom.reviewedAt)
                        : 'Not recorded'}
                  </td>
                  <td style={{ padding: '8px 10px', border: '1px solid #cbd5e1', fontWeight: 800, color: NAVY, fontSize: '0.9rem' }}>
                    {selectedMom.nextMeetingDate
                      ? `${formatMomDate(selectedMom.nextMeetingDate)}${selectedMom.nextReviewNote ? ` (${selectedMom.nextReviewNote})` : ''}`
                      : 'Not scheduled'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {selectedMom.subtitle && (
            <div style={{ fontSize: '0.86rem', color: '#475569', marginTop: '-0.5rem', fontWeight: 500 }}>
              {selectedMom.subtitle}
            </div>
          )}

          {/* 3. ATTENDEES 2-Row Grid */}
          {selectedMom.attendees && selectedMom.attendees.length > 0 && (
            <div>
              <div style={{ fontSize: '0.82rem', fontWeight: 800, color: NAVY, textTransform: 'uppercase', marginBottom: '5px', letterSpacing: '0.02em' }}>
                ATTENDEES
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <tbody>
                    <tr>
                      {selectedMom.attendees.map((a) => (
                        <td
                          key={`name-${a.email || a.name}`}
                          style={{
                            background: LIGHT_BLUE,
                            color: NAVY,
                            border: '1px solid #cbd5e1',
                            padding: '6px 10px',
                            fontSize: '0.82rem',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <strong style={{ marginRight: '5px' }}>{getPersonInitials(a)}</strong>
                          {a.name}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      {selectedMom.attendees.map((a) => (
                        <td
                          key={`role-${a.email || a.name}`}
                          style={{
                            background: '#ffffff',
                            color: '#334155',
                            border: '1px solid #cbd5e1',
                            padding: '6px 10px',
                            fontSize: '0.78rem',
                          }}
                        >
                          {a.designation || a.department || '—'}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
              {selectedMom.externalAttendees && (
                <div style={{ fontSize: '0.8rem', color: '#475569', marginTop: '6px' }}>
                  <strong>External Attendees:</strong> {selectedMom.externalAttendees}
                </div>
              )}
            </div>
          )}

          {/* 4. OTHER ACTION OWNERS (not recorded as attendees) */}
          {selectedOtherOwners.length > 0 && (
            <div>
              <div style={{ fontSize: '0.82rem', fontWeight: 800, color: NAVY, marginBottom: '5px', letterSpacing: '0.02em' }}>
                OTHER ACTION OWNERS <span style={{ fontWeight: 700 }}>(not recorded as attendees)</span>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <tbody>
                    <tr>
                      {selectedOtherOwners.map((o) => (
                        <td
                          key={`oname-${o.email || o.name}`}
                          style={{
                            background: LIGHT_BLUE,
                            color: NAVY,
                            border: '1px solid #cbd5e1',
                            padding: '6px 10px',
                            fontSize: '0.82rem',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <strong style={{ marginRight: '5px' }}>{getPersonInitials(o)}</strong>
                          {o.name}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      {selectedOtherOwners.map((o) => (
                        <td
                          key={`orole-${o.email || o.name}`}
                          style={{
                            background: '#ffffff',
                            color: '#334155',
                            border: '1px solid #cbd5e1',
                            padding: '6px 10px',
                            fontSize: '0.78rem',
                          }}
                        >
                          {o.designation || o.department || '—'}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 5. ACTION TRACKER (Exact S.No | WHO | WHAT | WHEN [Assigned on | Original target | Revised target]) */}
          <div>
            <div style={{ fontSize: '0.82rem', fontWeight: 800, color: NAVY, textTransform: 'uppercase', marginBottom: '5px', letterSpacing: '0.02em' }}>
              ACTION TRACKER
            </div>
            {!selectedMom.actionItems || selectedMom.actionItems.length === 0 ? (
              <div style={{ fontSize: '0.84rem', color: '#64748b', padding: '0.9rem', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                No action items recorded for this meeting.
              </div>
            ) : (
              <div style={{ overflowX: 'auto', border: '1px solid #cbd5e1' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', minWidth: '720px' }}>
                  <thead>
                    <tr style={{ background: NAVY, color: '#ffffff' }}>
                      <th rowSpan={2} style={{ width: '48px', padding: '8px 6px', textAlign: 'center', border: `1px solid ${NAVY}`, fontSize: '0.76rem', fontWeight: 800 }}>
                        S.No
                      </th>
                      <th rowSpan={2} style={{ width: '74px', padding: '8px 6px', textAlign: 'center', border: `1px solid ${NAVY}`, fontSize: '0.76rem', fontWeight: 800 }}>
                        WHO
                      </th>
                      <th rowSpan={2} style={{ padding: '8px 10px', textAlign: 'left', border: `1px solid ${NAVY}`, fontSize: '0.76rem', fontWeight: 800 }}>
                        WHAT
                      </th>
                      <th colSpan={3} style={{ padding: '6px 8px', textAlign: 'center', border: `1px solid ${NAVY}`, fontSize: '0.76rem', fontWeight: 800 }}>
                        WHEN
                      </th>
                      <th rowSpan={2} style={{ width: '115px', padding: '8px 6px', textAlign: 'center', border: `1px solid ${NAVY}`, fontSize: '0.76rem', fontWeight: 800 }}>
                        STATUS
                      </th>
                    </tr>
                    <tr style={{ background: SUB_BLUE, color: NAVY }}>
                      <th style={{ width: '104px', padding: '6px 8px', textAlign: 'center', border: '1px solid #cbd5e1', fontSize: '0.74rem', fontWeight: 800 }}>
                        Assigned on
                      </th>
                      <th style={{ width: '108px', padding: '6px 8px', textAlign: 'center', border: '1px solid #cbd5e1', fontSize: '0.74rem', fontWeight: 800 }}>
                        Original target
                      </th>
                      <th style={{ width: '108px', padding: '6px 8px', textAlign: 'center', border: '1px solid #cbd5e1', fontSize: '0.74rem', fontWeight: 800 }}>
                        Revised target
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedMom.actionItems.map((item, idx) => {
                      const canUpdateStatus =
                        isAdmin ||
                        isReviewer ||
                        isSamePerson(currentUser, selectedMom.createdBy) ||
                        isSamePerson(currentUser, item.owner);
                      const whoCode = getPersonInitials(item.owner, item.ownerCode);
                      return (
                        <tr key={item.id} style={{ background: idx % 2 === 1 ? '#f8fafc' : '#ffffff' }}>
                          <td style={{ padding: '8px 6px', textAlign: 'center', border: '1px solid #cbd5e1', color: '#334155', fontWeight: 600 }}>
                            {idx + 1}
                          </td>
                          <td
                            title={item.owner ? `${item.owner.name}${item.owner.designation ? ` — ${item.owner.designation}` : ''}` : 'To Be Confirmed'}
                            style={{ padding: '8px 6px', textAlign: 'center', border: '1px solid #cbd5e1', color: NAVY, fontWeight: 800, whiteSpace: 'nowrap' }}
                          >
                            {whoCode}
                          </td>
                          <td style={{ padding: '8px 10px', border: '1px solid #cbd5e1', color: '#0f172a', lineHeight: 1.45 }}>
                            <div>{item.description}</div>
                            {item.taskId && (
                              <div style={{ fontSize: '0.71rem', color: '#2563eb', marginTop: '2px', fontWeight: 600 }}>
                                Synced to Task Register{item.taskStatus ? ` • ${item.taskStatus}` : ''}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '8px 8px', textAlign: 'center', border: '1px solid #cbd5e1', color: '#334155', whiteSpace: 'nowrap' }}>
                            {formatMomDate(item.assignedOn || selectedMom.meetingDate, '—')}
                          </td>
                          <td style={{ padding: '8px 8px', textAlign: 'center', border: '1px solid #cbd5e1', color: '#334155', whiteSpace: 'nowrap' }}>
                            {formatMomDate(item.dueDate, '—')}
                          </td>
                          <td style={{ padding: '8px 8px', textAlign: 'center', border: '1px solid #cbd5e1', color: item.revisedTargetDate ? '#b45309' : '#64748b', fontWeight: item.revisedTargetDate ? 700 : 400, whiteSpace: 'nowrap' }}>
                            {formatMomDate(item.revisedTargetDate, '—')}
                          </td>
                          <td style={{ padding: '6px 8px', textAlign: 'center', border: '1px solid #cbd5e1' }}>
                            {canUpdateStatus ? (
                              <select
                                value={item.status}
                                onChange={(e) => void handleActionStatusChange(selectedMom, item.id, e.target.value as MomActionStatus)}
                                className="form-input"
                                style={{ padding: '3px 6px', fontSize: '0.75rem', width: '100%', minHeight: '28px' }}
                              >
                                <option value="Open">Open</option>
                                <option value="In Progress">In Progress</option>
                                <option value="Done">Done</option>
                              </select>
                            ) : (
                              <span style={{ fontWeight: 700, fontSize: '0.76rem' }}>{item.status}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Optional Agenda / Discussion / Decisions (only rendered when filled) */}
          {selectedMom.agenda && selectedMom.agenda.trim() && (
            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: NAVY, textTransform: 'uppercase', marginBottom: '4px' }}>AGENDA</div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: '0.86rem', color: '#334155', lineHeight: 1.55, background: '#f8fafc', padding: '0.8rem 1rem', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                {selectedMom.agenda}
              </div>
            </div>
          )}

          {selectedMom.discussion && selectedMom.discussion.trim() && (
            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: NAVY, textTransform: 'uppercase', marginBottom: '4px' }}>DISCUSSION SUMMARY</div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: '0.88rem', color: '#0f172a', lineHeight: 1.6, background: '#ffffff', padding: '0.85rem 1rem', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                {selectedMom.discussion}
              </div>
            </div>
          )}

          {selectedMom.decisions && selectedMom.decisions.length > 0 && (
            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: NAVY, textTransform: 'uppercase', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <CheckSquare size={14} color="#16a34a" /> KEY DECISIONS ({selectedMom.decisions.length})
              </div>
              <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'flex', flexDirection: 'column', gap: '5px', color: '#0f172a', fontSize: '0.86rem' }}>
                {selectedMom.decisions.map((d, idx) => (
                  <li key={idx}>{d}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 6. Prepared By Attribution Footer */}
          <div style={{ paddingTop: '0.5rem', fontSize: '0.84rem', fontWeight: 700, color: '#475569' }}>
            Prepared by: {getPreparedByLine(selectedMom)}
          </div>

          {/* Existing MD Remarks Banner (visible to non-reviewers) */}
          {selectedMom.ceoRemarks && !isReviewer && (
            <div
              style={{
                background: selectedMom.status === 'Reviewed' ? '#f0fdf4' : '#fef2f2',
                border: `1px solid ${selectedMom.status === 'Reviewed' ? '#86efac' : '#fca5a5'}`,
                borderRadius: '10px',
                padding: '0.9rem 1rem',
              }}
            >
              <div style={{ fontSize: '0.75rem', fontWeight: 800, color: selectedMom.status === 'Reviewed' ? '#166534' : '#991b1b', textTransform: 'uppercase', marginBottom: '4px' }}>
                MD Review Remarks {selectedMom.reviewedBy ? `• ${selectedMom.reviewedBy}` : ''}
              </div>
              <div style={{ fontSize: '0.86rem', color: '#0f172a', whiteSpace: 'pre-wrap' }}>{selectedMom.ceoRemarks}</div>
            </div>
          )}

          {/* MD Review Controls (Strictly Founder / MD) */}
          {isReviewer && selectedMom.status !== 'Draft' && (
            <div
              style={{
                background: '#fffbeb',
                border: '1.5px solid #fcd34d',
                borderRadius: '12px',
                padding: '1.1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, color: '#92400e', fontSize: '0.9rem' }}>
                  <MessageSquare size={16} />
                  <span>MD Review &amp; Sign-Off</span>
                </div>
                {selectedMom.reviewedAt && (
                  <span style={{ fontSize: '0.74rem', color: '#78350f' }}>
                    Last reviewed on {formatMomDate(selectedMom.reviewedAt)}
                  </span>
                )}
              </div>

              <textarea
                className="form-input"
                rows={3}
                value={reviewRemarks}
                onChange={(e) => setReviewRemarks(e.target.value)}
                placeholder="Add executive remarks, approval notes, or revision instructions..."
                style={{ width: '100%', resize: 'vertical', background: '#ffffff' }}
              />

              {errorMsg && (
                <div style={{ fontSize: '0.8rem', color: '#b91c1c', fontWeight: 600 }}>{errorMsg}</div>
              )}

              <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={reviewSubmitting}
                  onClick={() => void handleReviewDecision('Reviewed')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '9px 18px',
                    borderRadius: '8px',
                    border: 'none',
                    background: '#16a34a',
                    color: '#ffffff',
                    fontWeight: 700,
                    fontSize: '0.84rem',
                    cursor: 'pointer',
                  }}
                >
                  <CheckCircle2 size={16} />
                  <span>{selectedMom.status === 'Reviewed' ? 'Update Review' : 'Approve & Mark Reviewed'}</span>
                </button>
                <button
                  type="button"
                  disabled={reviewSubmitting}
                  onClick={() => void handleReviewDecision('Needs Revision')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '9px 16px',
                    borderRadius: '8px',
                    border: '1px solid #fca5a5',
                    background: '#ffffff',
                    color: '#dc2626',
                    fontWeight: 700,
                    fontSize: '0.84rem',
                    cursor: 'pointer',
                  }}
                >
                  <AlertCircle size={16} />
                  <span>Request Revision</span>
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* List View */
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '14px',
            padding: '1.15rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem',
          }}
        >
          {/* Search & Status Filter Bar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: '420px' }}>
              <Search size={15} color="#94a3b8" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                className="form-input"
                placeholder="Search site, MOM number, attendee, action item..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ width: '100%', paddingLeft: '36px' }}
              />
            </div>

            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {(['ALL', 'Submitted', 'Reviewed', 'Needs Revision', 'Draft'] as const).map((st) => {
                const active = statusFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '999px',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      border: active ? `1.5px solid ${NAVY}` : '1px solid #e2e8f0',
                      background: active ? NAVY : '#ffffff',
                      color: active ? '#ffffff' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {st === 'ALL'
                      ? `All (${counts.total})`
                      : st === 'Submitted'
                        ? `Pending Review (${counts.submitted})`
                        : `${st} (${st === 'Reviewed' ? counts.reviewed : st === 'Needs Revision' ? counts.needsRevision : counts.drafts})`}
                  </button>
                );
              })}
            </div>
          </div>

          {loading ? (
            <div style={{ padding: '2.5rem', textAlign: 'center', color: '#64748b', fontSize: '0.9rem' }}>
              Loading minutes of meeting...
            </div>
          ) : filteredMoms.length === 0 ? (
            <div style={{ padding: '3rem 1.5rem', textAlign: 'center', color: '#64748b' }}>
              <FileText size={36} color="#cbd5e1" style={{ marginBottom: '10px' }} />
              <div style={{ fontWeight: 700, color: '#334155', marginBottom: '4px' }}>No Minutes of Meeting found</div>
              <div style={{ fontSize: '0.84rem', marginBottom: '1rem' }}>
                Record your first MOM in the official UrbanGaon Action Tracker format.
              </div>
              <button type="button" className="btn-primary" onClick={openCreateModal} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: NAVY }}>
                <Plus size={15} /> Record New MOM
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {filteredMoms.map((mom) => {
                const st = STATUS_STYLE[mom.status] || STATUS_STYLE.Draft;
                const doneActions = (mom.actionItems || []).filter((a) => a.status === 'Done' || a.taskStatus === 'Done').length;
                const totalActions = (mom.actionItems || []).length;
                return (
                  <div
                    key={mom.id}
                    onClick={() => setSelectedMomId(mom.id)}
                    style={{
                      border: '1px solid #e2e8f0',
                      borderLeft: `4px solid ${NAVY}`,
                      borderRadius: '12px',
                      padding: '1rem 1.15rem',
                      cursor: 'pointer',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.75rem',
                      background: '#ffffff',
                    }}
                  >
                    <div style={{ flex: '1 1 300px', minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                        <span style={{ fontSize: '0.74rem', fontWeight: 800, color: NAVY }}>{mom.momNumber}</span>
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: '999px',
                            background: st.bg,
                            color: st.text,
                            border: `1px solid ${st.border}`,
                          }}
                        >
                          {st.label}
                        </span>
                        {mom.subtitle && (
                          <span style={{ fontSize: '0.73rem', color: '#64748b' }}>• {mom.subtitle}</span>
                        )}
                      </div>
                      <div style={{ fontSize: '1rem', fontWeight: 800, color: '#0f172a', marginBottom: '6px' }}>
                        {mom.title}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.9rem', fontSize: '0.78rem', color: '#64748b' }}>
                        <span>MOM Date: <strong>{formatMomDate(mom.meetingDate)}</strong></span>
                        {mom.nextMeetingDate && (
                          <span>Next Review: <strong>{formatMomDate(mom.nextMeetingDate)}</strong></span>
                        )}
                        <span>{mom.attendees?.length || 0} attendees</span>
                        <span>{doneActions}/{totalActions} actions done</span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      {isReviewer && mom.status === 'Submitted' && (
                        <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#b45309', background: '#fef3c7', padding: '5px 10px', borderRadius: '8px' }}>
                          Review Now
                        </span>
                      )}
                      <ChevronRight size={18} color="#94a3b8" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Create / Edit MOM Modal — Synced to Official Padasoli MOM Format */}
      {isModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.58)',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 'clamp(0.5rem, 2vw, 1rem)',
          }}
          onClick={() => !saving && setIsModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '16px',
              width: '100%',
              maxWidth: '960px',
              maxHeight: '92dvh',
              overflow: 'hidden',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Pinned Modal Header */}
            <div style={{ padding: '1rem 1.35rem', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, background: '#ffffff' }}>
              <div>
                <div style={{ fontSize: '0.7rem', fontWeight: 800, color: NAVY, letterSpacing: '0.04em' }}>
                  {DEFAULT_COMPANY_NAME}
                </div>
                <h2 style={{ margin: '2px 0 0', fontSize: '1.08rem', fontWeight: 800, color: '#0f172a' }}>
                  {form.id ? 'Edit Minutes of Meeting' : 'Record Official Minutes of Meeting'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Scrollable Body */}
            <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '1.15rem 1.35rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {errorMsg && (
                <div style={{ flexShrink: 0, background: '#fef2f2', border: '1px solid #fca5a5', color: '#b91c1c', padding: '0.7rem 0.9rem', borderRadius: '8px', fontSize: '0.82rem', fontWeight: 600 }}>
                  {errorMsg}
                </div>
              )}

              {/* Hybrid Voice-to-MOM Recorder & Audio Uploader */}
              <MomVoiceRecorder
                employees={activeMembers}
                hasExistingActions={form.actionItems.some((a) => a.description.trim().length > 0)}
                onApplyExtraction={handleApplyVoiceExtraction}
              />

              {/* Heading & Context */}
              <div style={{ flexShrink: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '0.75rem' }}>
                <div>
                  <label className="form-label">Site / Project / Meeting Title *</label>
                  <input
                    type="text"
                    className="form-input"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="e.g. PADASOLI SITE"
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label className="form-label">Meeting Subtitle / Context</label>
                  <input
                    type="text"
                    className="form-input"
                    value={form.subtitle}
                    onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                    placeholder="e.g. Construction team meeting"
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              {/* Official 3-Column Date Metadata + Prepared By */}
              <div style={{ flexShrink: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '0.75rem', background: '#f8fafc', padding: '0.85rem', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                <div>
                  <label className="form-label">Last MOM Date *</label>
                  <input
                    type="date"
                    className="form-input"
                    value={form.meetingDate}
                    onChange={(e) => setForm({ ...form, meetingDate: e.target.value })}
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label className="form-label">Last Reviewed On</label>
                  <input
                    type="date"
                    className="form-input"
                    value={form.lastReviewedOn}
                    onChange={(e) => setForm({ ...form, lastReviewedOn: e.target.value })}
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label className="form-label">Next Review Date</label>
                  <input
                    type="date"
                    className="form-input"
                    value={form.nextMeetingDate}
                    onChange={(e) => setForm({ ...form, nextMeetingDate: e.target.value })}
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label className="form-label">Next Review Label</label>
                  <input
                    type="text"
                    className="form-input"
                    value={form.nextReviewNote}
                    onChange={(e) => setForm({ ...form, nextReviewNote: e.target.value })}
                    placeholder="proposed / confirmed"
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label className="form-label">Prepared By</label>
                  <input
                    type="text"
                    className="form-input"
                    value={form.preparedBy}
                    onChange={(e) => setForm({ ...form, preparedBy: e.target.value })}
                    placeholder="e.g. Umesh Parmar, EA to MD"
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              {/* Attendees Selector (shows initials + full name) */}
              <div style={{ flexShrink: 0 }}>
                <label className="form-label">
                  Attendees ({form.attendeeEmails.length} selected — Other Action Owners auto-group separately)
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '0.65rem', border: '1px solid #e2e8f0', borderRadius: '10px', background: '#f8fafc' }}>
                  {activeMembers.map((m) => {
                    const email = m.email.toLowerCase();
                    const selected = form.attendeeEmails.includes(email);
                    const code = getPersonInitials(m);
                    return (
                      <button
                        key={email}
                        type="button"
                        onClick={() => toggleAttendee(email)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '999px',
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          border: selected ? `1.5px solid ${NAVY}` : '1px solid #cbd5e1',
                          background: selected ? NAVY : '#ffffff',
                          color: selected ? '#ffffff' : '#334155',
                          cursor: 'pointer',
                        }}
                      >
                        <span style={{ opacity: 0.85, marginRight: '4px' }}>{code}</span>
                        {m.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* ACTION TRACKER Rows (WHO | WHAT | Assigned on | Original target | Revised target) */}
              <div style={{ flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '8px' }}>
                  <label className="form-label" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '6px', color: NAVY, fontWeight: 800 }}>
                    <Sparkles size={14} color={NAVY} /> ACTION TRACKER (S.No • WHO • WHAT • WHEN)
                  </label>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        actionItems: [
                          ...p.actionItems,
                          {
                            id: `ai-${Date.now()}-${p.actionItems.length + 1}`,
                            description: '',
                            ownerEmail: '',
                            assignedOn: p.meetingDate || getTodayStr(),
                            dueDate: '',
                            revisedTargetDate: '',
                            priority: 'NORMAL',
                            status: 'Open',
                          },
                        ],
                      }))
                    }
                    style={{ fontSize: '0.76rem', padding: '5px 11px', color: NAVY, borderColor: '#93c5fd' }}
                  >
                    + Add Action Row
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {form.actionItems.map((ai, idx) => (
                    <div
                      key={ai.id}
                      style={{
                        padding: '10px',
                        background: '#f8fafc',
                        borderRadius: '10px',
                        border: '1px solid #cbd5e1',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                      }}
                    >
                      <div style={{ display: 'grid', gridTemplateColumns: '32px minmax(150px, 195px) minmax(200px, 1fr) auto', gap: '6px', alignItems: 'center' }}>
                        <div style={{ fontWeight: 800, color: NAVY, fontSize: '0.82rem', textAlign: 'center' }}>
                          {idx + 1}.
                        </div>
                        <select
                          className="form-input"
                          value={ai.ownerEmail}
                          onChange={(e) => {
                            const next = [...form.actionItems];
                            next[idx] = { ...ai, ownerEmail: e.target.value };
                            setForm({ ...form, actionItems: next });
                          }}
                          title="WHO (Action Owner)"
                        >
                          <option value="">TBC (To Be Confirmed)</option>
                          {nonCeoMembers.map((m) => (
                            <option key={m.email} value={m.email.toLowerCase()}>
                              {getPersonInitials(m)} — {m.name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          className="form-input"
                          value={ai.description}
                          onChange={(e) => {
                            const next = [...form.actionItems];
                            next[idx] = { ...ai, description: e.target.value };
                            setForm({ ...form, actionItems: next });
                          }}
                          placeholder="WHAT — Action deliverable description..."
                        />
                        <button
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, actionItems: p.actionItems.filter((_, i) => i !== idx) }))}
                          style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '8px', padding: '7px 8px', color: '#dc2626', cursor: 'pointer' }}
                          title="Remove row"
                        >
                          <X size={14} />
                        </button>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 135px), 1fr))', gap: '6px', paddingLeft: '38px' }}>
                        <div>
                          <div style={{ fontSize: '0.67rem', fontWeight: 700, color: '#64748b', marginBottom: '2px' }}>Assigned on</div>
                          <input
                            type="date"
                            className="form-input"
                            value={ai.assignedOn}
                            onChange={(e) => {
                              const next = [...form.actionItems];
                              next[idx] = { ...ai, assignedOn: e.target.value };
                              setForm({ ...form, actionItems: next });
                            }}
                            style={{ width: '100%' }}
                          />
                        </div>
                        <div>
                          <div style={{ fontSize: '0.67rem', fontWeight: 700, color: '#64748b', marginBottom: '2px' }}>Original target</div>
                          <input
                            type="date"
                            className="form-input"
                            value={ai.dueDate}
                            onChange={(e) => {
                              const next = [...form.actionItems];
                              next[idx] = { ...ai, dueDate: e.target.value };
                              setForm({ ...form, actionItems: next });
                            }}
                            style={{ width: '100%' }}
                          />
                        </div>
                        <div>
                          <div style={{ fontSize: '0.67rem', fontWeight: 700, color: '#64748b', marginBottom: '2px' }}>Revised target (Optional)</div>
                          <input
                            type="date"
                            className="form-input"
                            value={ai.revisedTargetDate}
                            onChange={(e) => {
                              const next = [...form.actionItems];
                              next[idx] = { ...ai, revisedTargetDate: e.target.value };
                              setForm({ ...form, actionItems: next });
                            }}
                            style={{ width: '100%' }}
                          />
                        </div>
                        <div>
                          <div style={{ fontSize: '0.67rem', fontWeight: 700, color: '#64748b', marginBottom: '2px' }}>Priority</div>
                          <select
                            className="form-input"
                            value={ai.priority}
                            onChange={(e) => {
                              const next = [...form.actionItems];
                              next[idx] = { ...ai, priority: e.target.value as TaskPriority };
                              setForm({ ...form, actionItems: next });
                            }}
                            style={{ width: '100%' }}
                          >
                            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                          </select>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Optional Extended Notes (Discussion, Decisions, Department, Location) */}
              <div style={{ flexShrink: 0, borderTop: '1px solid #e2e8f0', paddingTop: '0.75rem' }}>
                <button
                  type="button"
                  onClick={() => setShowOptionalNotes((v) => !v)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: NAVY,
                    fontSize: '0.8rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  {showOptionalNotes ? '▾ Hide Optional Notes & Meeting Details' : '▸ Add Optional Discussion, Decisions, Location & External Attendees'}
                </button>

                {showOptionalNotes && (
                  <div style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '0.75rem' }}>
                      <div>
                        <label className="form-label">Department</label>
                        <select className="form-input" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} style={{ width: '100%' }}>
                          <option value="">All / Cross-Department</option>
                          {CANONICAL_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="form-label">Type</label>
                        <select className="form-input" value={form.meetingType} onChange={(e) => setForm({ ...form, meetingType: e.target.value as MomMeetingType })} style={{ width: '100%' }}>
                          {MEETING_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="form-label">Mode</label>
                        <select className="form-input" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as MomMode })} style={{ width: '100%' }}>
                          {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="form-label">Location</label>
                        <input type="text" className="form-input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Padasoli Site / Jaipur HQ" style={{ width: '100%' }} />
                      </div>
                    </div>

                    <div>
                      <label className="form-label">External Attendees (Optional)</label>
                      <input type="text" className="form-input" value={form.externalAttendees} onChange={(e) => setForm({ ...form, externalAttendees: e.target.value })} placeholder="Client / contractor / vendor names" style={{ width: '100%' }} />
                    </div>

                    <div>
                      <label className="form-label">Discussion Summary (Optional)</label>
                      <textarea className="form-input" rows={3} value={form.discussion} onChange={(e) => setForm({ ...form, discussion: e.target.value })} placeholder="Additional meeting context or discussion notes..." style={{ width: '100%', resize: 'vertical' }} />
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                        <label className="form-label" style={{ margin: 0 }}>Key Decisions (Optional)</label>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setForm((p) => ({ ...p, decisions: [...p.decisions, ''] }))}
                          style={{ fontSize: '0.74rem', padding: '4px 10px' }}
                        >
                          + Add Decision
                        </button>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {form.decisions.map((dec, idx) => (
                          <div key={idx} style={{ display: 'flex', gap: '6px' }}>
                            <input
                              type="text"
                              className="form-input"
                              value={dec}
                              onChange={(e) => {
                                const next = [...form.decisions];
                                next[idx] = e.target.value;
                                setForm({ ...form, decisions: next });
                              }}
                              placeholder={`Decision #${idx + 1}`}
                              style={{ flex: 1 }}
                            />
                            {form.decisions.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setForm((p) => ({ ...p, decisions: p.decisions.filter((_, i) => i !== idx) }))}
                                style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '8px', padding: '0 10px', color: '#dc2626', cursor: 'pointer' }}
                              >
                                <X size={14} />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Pinned Modal Footer */}
            <div style={{ padding: '0.9rem 1.35rem', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', flexWrap: 'wrap', flexShrink: 0, background: '#f8fafc' }}>
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => setIsModalOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => void handleSaveMom(false)}>
                Save as Draft
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={saving}
                onClick={() => void handleSaveMom(true)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: NAVY }}
              >
                <Send size={14} />
                <span>{saving ? 'Publishing...' : 'Submit & Sync Tasks'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
