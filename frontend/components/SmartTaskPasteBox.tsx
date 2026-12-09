'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '@/context/AppContext';
import { parseBulkTaskUpdate, type ParsedBulkTaskItem } from '@/shared/lib/bulkTaskParser';
import { isStrictCeo, getCanonicalDepartment, getCanonicalProject } from '@/shared/lib/rosterData';
import { formatDateDayMonth, getTodayStr } from '@/shared/lib/dateUtils';
import { soundEngine } from '@/frontend/lib/sound';
import type { TaskPriority } from '@/types';
import {
  Sparkles,
  Calendar,
  Clock,
  CheckCircle2,
  X,
  Trash2,
  Loader2,
  Send,
  ClipboardPaste,
} from 'lucide-react';

const PRIORITY_CYCLE: TaskPriority[] = ['NORMAL', 'HIGH', 'URGENT'];

const PRIORITY_STYLES: Record<TaskPriority, { bg: string; color: string; border: string }> = {
  URGENT: { bg: '#fee2e2', color: '#dc2626', border: '#fecaca' },
  HIGH: { bg: '#ffedd5', color: '#c2410c', border: '#fed7aa' },
  NORMAL: { bg: '#eff6ff', color: '#2563eb', border: '#bfdbfe' },
};

export const SmartTaskPasteBox: React.FC = () => {
  const {
    currentUser,
    addTask,
    refreshFromDB,
    setBannerNotification,
    setSelectedDate,
    systemConfig,
  } = useApp();

  // Strictly for employees / non-CEO users
  if (isStrictCeo(currentUser)) {
    return null;
  }

  const [rawText, setRawText] = useState('');
  const [editableTasks, setEditableTasks] = useState<ParsedBulkTaskItem[]>([]);
  const [overrideDate, setOverrideDate] = useState<string>(getTodayStr());
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const parsedResult = useMemo(() => parseBulkTaskUpdate(rawText), [rawText]);

  // Sync live preview whenever the user pastes or edits the text box
  useEffect(() => {
    setEditableTasks(parsedResult.tasks);
    setOverrideDate(parsedResult.detectedDate);
    setSyncError(null);
  }, [parsedResult]);

  const resolvedDepartment = getCanonicalDepartment(currentUser);
  const resolvedProject = getCanonicalProject(resolvedDepartment);
  const resolvedLocation = systemConfig?.masterLists?.locations?.[0] || 'Jaipur';

  const handleGlobalDateChange = (newDate: string) => {
    setOverrideDate(newDate);
    setEditableTasks((prev) =>
      prev.map((t) => ({
        ...t,
        scheduledDate: newDate,
      }))
    );
  };

  const handleCyclePriority = (idx: number) => {
    setEditableTasks((prev) =>
      prev.map((t, i) => {
        if (i !== idx) return t;
        const nextIdx = (PRIORITY_CYCLE.indexOf(t.priority) + 1) % PRIORITY_CYCLE.length;
        return { ...t, priority: PRIORITY_CYCLE[nextIdx] };
      })
    );
  };

  const handleRemovePreviewItem = (idx: number) => {
    setEditableTasks((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleClear = () => {
    setRawText('');
    setEditableTasks([]);
    setSyncError(null);
  };

  const handleSyncAll = async () => {
    if (editableTasks.length === 0 || isSyncing) return;
    setIsSyncing(true);
    setSyncError(null);

    try {
      const nowMs = Date.now();
      const todayStr = getTodayStr();

      const payloads = editableTasks.map((item, idx) => {
        const finalDate = item.scheduledDate || overrideDate || todayStr;
        const isPastDue = finalDate < todayStr;
        return {
          id: `task-${nowMs}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
          title: item.title.trim(),
          description: '',
          inputMethod: 'Type',
          scheduledDate: finalDate,
          dueDate: finalDate,
          time: item.time || '05:00 PM',
          priority: item.priority || 'NORMAL',
          status: item.status || 'In Progress',
          requiresCeoApproval: true,
          pendingCeoApproval: false,
          project: resolvedProject,
          location: resolvedLocation,
          department: resolvedDepartment,
          notes: '',
          pastDueReason: isPastDue ? 'Synced from daily task update' : '',
          creator: {
            id: currentUser.id,
            name: currentUser.name,
            email: currentUser.email,
            role: currentUser.role,
            avatar: currentUser.avatar || currentUser.name.slice(0, 2).toUpperCase(),
          },
          assignees: [
            {
              id: currentUser.id,
              name: currentUser.name,
              email: currentUser.email,
              department: resolvedDepartment,
              designation: currentUser.designation || 'Team Member',
              avatar: currentUser.avatar || currentUser.name.slice(0, 2).toUpperCase(),
              status: item.status || 'In Progress',
            },
          ],
          aiMetadata: {
            rawTranscript: rawText.slice(0, 1000),
            extractionLatencyMs: 2,
            source: 'text_nlp' as const,
            confidenceScore: 0.98,
          },
        };
      });

      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-name': currentUser.name || '',
          'x-user-email': currentUser.email || '',
          'x-user-role': currentUser.role || 'EMPLOYEE',
        },
        body: JSON.stringify(payloads.length === 1 ? payloads[0] : { tasks: payloads }),
      });

      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        throw new Error(result.error || 'Failed to sync tasks to server.');
      }

      const savedList = Array.isArray(result.data)
        ? result.data
        : result.data
          ? [result.data]
          : payloads;

      savedList.forEach((savedTask: any) => {
        addTask(savedTask, true);
      });

      soundEngine.playSuccessChime();
      setSelectedDate(overrideDate || todayStr);
      void refreshFromDB();

      setBannerNotification({
        message: `${savedList.length} deliverable${savedList.length === 1 ? '' : 's'} synced to your dashboard for ${formatDateDayMonth(overrideDate || todayStr)}.`,
        badge: 'AI Synced',
      });

      setRawText('');
      setEditableTasks([]);
    } catch (err: any) {
      console.error('[SmartTaskPasteBox Sync Error]', err);
      setSyncError(err?.message || 'Unable to sync tasks right now. Please try again.');
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div
      className="smart-paste-card"
      style={{
        background: '#ffffff',
        border: '1px solid #dbeafe',
        borderRadius: '12px',
        padding: 'clamp(0.85rem, 2.5vw, 1.1rem)',
        marginBottom: '1rem',
        boxShadow: '0 2px 8px rgba(37, 99, 235, 0.06)',
        width: '100%',
        boxSizing: 'border-box',
      }}
    >
      {/* Top Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.5rem',
          marginBottom: '0.6rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
          <div
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '8px',
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Sparkles size={15} color="#2563eb" />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.86rem', fontWeight: 800, color: '#0f172a', lineHeight: 1.2 }}>
              Quick Paste &amp; AI Auto-Sync
            </div>
            <div style={{ fontSize: '0.72rem', color: '#64748b', lineHeight: 1.25 }}>
              Paste your daily WhatsApp update — AI automatically reads date, timeline &amp; tasks
            </div>
          </div>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: '0.7rem',
              fontWeight: 700,
              color: '#1d4ed8',
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              padding: '3px 8px',
              borderRadius: '999px',
              whiteSpace: 'nowrap',
            }}
          >
            {resolvedDepartment} • {currentUser.name}
          </span>
          {rawText.trim().length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '4px 8px',
                fontSize: '0.72rem',
                fontWeight: 700,
                color: '#64748b',
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '6px',
                cursor: 'pointer',
              }}
            >
              <X size={12} />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Single Column Input Box */}
      <div style={{ position: 'relative', width: '100%' }}>
        <textarea
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          rows={rawText.trim() ? 6 : 3}
          placeholder={`Paste your daily task update here...\nExample:\nGood Morning Team\n9th December 2026\n1. Virtual Meeting with client at 11:00 AM\n2. Dashboard updates in process`}
          style={{
            width: '100%',
            padding: '0.75rem 0.85rem',
            fontSize: '0.84rem',
            lineHeight: 1.5,
            color: '#0f172a',
            background: '#f8fafc',
            border: '1.5px solid #cbd5e1',
            borderRadius: '10px',
            outline: 'none',
            resize: 'vertical',
            fontFamily: 'inherit',
            boxSizing: 'border-box',
            transition: 'border-color 0.15s ease, background 0.15s ease',
          }}
          onFocus={(e) => {
            e.currentTarget.style.borderColor = '#2563eb';
            e.currentTarget.style.background = '#ffffff';
          }}
          onBlur={(e) => {
            e.currentTarget.style.borderColor = '#cbd5e1';
            if (!rawText.trim()) e.currentTarget.style.background = '#f8fafc';
          }}
        />
      </div>

      {/* Error Message */}
      {syncError && (
        <div
          style={{
            marginTop: '0.6rem',
            padding: '0.55rem 0.75rem',
            borderRadius: '8px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontSize: '0.78rem',
            fontWeight: 600,
          }}
        >
          {syncError}
        </div>
      )}

      {/* Live AI Parsed Preview & Sync Bar */}
      {editableTasks.length > 0 && (
        <div
          style={{
            marginTop: '0.75rem',
            border: '1px solid #e2e8f0',
            borderRadius: '10px',
            background: '#f8fafc',
            overflow: 'hidden',
          }}
        >
          {/* Preview Header */}
          <div
            style={{
              padding: '0.6rem 0.8rem',
              background: '#eff6ff',
              borderBottom: '1px solid #dbeafe',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  color: '#1e40af',
                }}
              >
                <CheckCircle2 size={14} color="#2563eb" />
                AI Detected {editableTasks.length} Task{editableTasks.length === 1 ? '' : 's'}
              </span>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '0.73rem',
                  fontWeight: 700,
                  color: '#334155',
                  background: '#ffffff',
                  border: '1px solid #bfdbfe',
                  borderRadius: '6px',
                  padding: '2px 7px',
                }}
              >
                <Calendar size={12} color="#2563eb" />
                <input
                  type="date"
                  value={overrideDate}
                  onChange={(e) => handleGlobalDateChange(e.target.value)}
                  style={{
                    border: 'none',
                    outline: 'none',
                    fontSize: '0.73rem',
                    fontWeight: 700,
                    color: '#0f172a',
                    background: 'transparent',
                    cursor: 'pointer',
                  }}
                />
              </label>
            </div>

            <button
              type="button"
              onClick={handleSyncAll}
              disabled={isSyncing}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                height: '32px',
                padding: '0 14px',
                fontSize: '0.75rem',
                fontWeight: 800,
                color: '#ffffff',
                background: isSyncing
                  ? '#93c5fd'
                  : 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                border: 'none',
                borderRadius: '8px',
                cursor: isSyncing ? 'not-allowed' : 'pointer',
                boxShadow: '0 2px 4px rgba(37, 99, 235, 0.25)',
                whiteSpace: 'nowrap',
              }}
            >
              {isSyncing ? (
                <>
                  <Loader2 size={13} className="spin-animation" />
                  <span>Syncing...</span>
                </>
              ) : (
                <>
                  <Send size={13} />
                  <span>
                    Sync {editableTasks.length} Task{editableTasks.length === 1 ? '' : 's'} to Dashboard
                  </span>
                </>
              )}
            </button>
          </div>

          {/* Parsed Task List Preview */}
          <div
            style={{
              maxHeight: '240px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
              padding: '0.5rem',
            }}
          >
            {editableTasks.map((item, idx) => {
              const pStyle = PRIORITY_STYLES[item.priority] || PRIORITY_STYLES.NORMAL;
              return (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    padding: '6px 9px',
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem', flex: '1 1 220px', minWidth: 0 }}>
                    <span
                      style={{
                        fontSize: '0.68rem',
                        fontWeight: 800,
                        color: '#2563eb',
                        background: '#eff6ff',
                        borderRadius: '5px',
                        padding: '1px 6px',
                        flexShrink: 0,
                        marginTop: '1px',
                      }}
                    >
                      #{idx + 1}
                    </span>
                    <span
                      style={{
                        fontSize: '0.79rem',
                        fontWeight: 600,
                        color: '#0f172a',
                        lineHeight: 1.35,
                        wordBreak: 'break-word',
                      }}
                    >
                      {item.title}
                    </span>
                  </div>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexShrink: 0, marginLeft: 'auto' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        fontSize: '0.68rem',
                        fontWeight: 600,
                        color: '#475569',
                        background: '#f1f5f9',
                        padding: '2px 6px',
                        borderRadius: '5px',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <Calendar size={10} />
                      {formatDateDayMonth(item.scheduledDate)}
                    </span>

                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        fontSize: '0.68rem',
                        fontWeight: 600,
                        color: '#475569',
                        background: '#f1f5f9',
                        padding: '2px 6px',
                        borderRadius: '5px',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <Clock size={10} />
                      {item.time}
                    </span>

                    <button
                      type="button"
                      onClick={() => handleCyclePriority(idx)}
                      title="Click to change priority"
                      style={{
                        fontSize: '0.66rem',
                        fontWeight: 800,
                        padding: '2px 7px',
                        borderRadius: '5px',
                        cursor: 'pointer',
                        background: pStyle.bg,
                        color: pStyle.color,
                        border: `1px solid ${pStyle.border}`,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.priority}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRemovePreviewItem(idx)}
                      title="Remove this item"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '22px',
                        height: '22px',
                        borderRadius: '5px',
                        border: '1px solid #e2e8f0',
                        background: '#ffffff',
                        color: '#94a3b8',
                        cursor: 'pointer',
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Subtle Paste Hint when empty */}
      {!rawText.trim() && (
        <div
          style={{
            marginTop: '0.45rem',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '0.71rem',
            color: '#64748b',
          }}
        >
          <ClipboardPaste size={12} color="#2563eb" />
          <span>Copy your numbered task list with date from WhatsApp and paste above — AI parses &amp; syncs all tasks in 1 click.</span>
        </div>
      )}
    </div>
  );
};
