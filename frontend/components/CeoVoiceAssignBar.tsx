'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useApp } from '@/context/AppContext';
import { parseCeoVoiceCommand } from '@/shared/lib/ceoVoiceParser';
import { isStrictCeo, getCanonicalDepartment, getCanonicalProject } from '@/shared/lib/rosterData';
import { getTodayStr, formatDateDayMonth } from '@/shared/lib/dateUtils';
import { soundEngine } from '@/frontend/lib/sound';
import type { TaskPriority } from '@/types';
import {
  Mic,
  MicOff,
  Sparkles,
  Send,
  Calendar,
  Clock,
  Users,
  Building2,
  X,
  Loader2,
  CheckCircle2,
  Languages,
  Plus,
} from 'lucide-react';

const PRIORITY_OPTIONS: TaskPriority[] = ['URGENT', 'HIGH', 'NORMAL'];

const PRIORITY_STYLE: Record<TaskPriority, { bg: string; color: string; border: string }> = {
  URGENT: { bg: '#fee2e2', color: '#dc2626', border: '#fecaca' },
  HIGH: { bg: '#ffedd5', color: '#c2410c', border: '#fed7aa' },
  NORMAL: { bg: '#eff6ff', color: '#2563eb', border: '#bfdbfe' },
};

export const CeoVoiceAssignBar: React.FC = () => {
  const {
    currentUser,
    activeMembers,
    addTask,
    refreshFromDB,
    setBannerNotification,
    systemConfig,
  } = useApp();

  // Strictly for Mr. Sukh Sagar (CEO Sir)
  if (!isStrictCeo(currentUser)) {
    return null;
  }

  const eligibleEmployees = useMemo(
    () => activeMembers.filter((m) => m && !isStrictCeo(m)),
    [activeMembers]
  );

  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [voiceLang, setVoiceLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Editable live-parsed fields (auto-populated in real time as Sir speaks)
  const [taskTitle, setTaskTitle] = useState('');
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<string[]>([]);
  const [department, setDepartment] = useState('');
  const [project, setProject] = useState('General Operations');
  const [dueDate, setDueDate] = useState(getTodayStr());
  const [dueTime, setDueTime] = useState('05:00 PM');
  const [priority, setPriority] = useState<TaskPriority>('HIGH');

  const recognitionRef = useRef<any>(null);
  const isListeningRef = useRef(false);
  const committedTranscriptRef = useRef('');
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const combinedTranscript = useMemo(() => {
    const base = transcript.trim();
    const live = interimText.trim();
    if (base && live) return `${base} ${live}`;
    return base || live;
  }, [transcript, interimText]);

  // Initialize & manage Web Speech API with auto-restart on silence + multi-alternative capture
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechSupported(false);
      return;
    }

    const rec = new SpeechRecognition();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.lang = voiceLang;

    rec.onresult = (event: any) => {
      let newlyFinalized = '';
      let currentInterim = '';
      const altHypotheses: string[] = [];

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const topText = String(res[0]?.transcript || '').trim();
        for (let a = 1; a < Math.min(res.length, 3); a++) {
          const altText = String(res[a]?.transcript || '').trim();
          if (altText) altHypotheses.push(altText);
        }
        if (res.isFinal) {
          newlyFinalized += (newlyFinalized ? ' ' : '') + topText;
        } else {
          currentInterim += (currentInterim ? ' ' : '') + topText;
        }
      }

      if (newlyFinalized) {
        committedTranscriptRef.current = committedTranscriptRef.current
          ? `${committedTranscriptRef.current} ${newlyFinalized}`.trim()
          : newlyFinalized.trim();
        setTranscript(committedTranscriptRef.current);
      }
      setInterimText(currentInterim);
      if (altHypotheses.length > 0) {
        setAlternatives(altHypotheses);
      }
    };

    rec.onerror = (event: any) => {
      const errCode = event?.error;
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        setErrorMsg('Microphone permission denied. Please allow mic access in your browser.');
        isListeningRef.current = false;
        setIsListening(false);
      } else if (errCode === 'audio-capture') {
        setErrorMsg('No microphone detected. Check your device microphone or type below.');
        isListeningRef.current = false;
        setIsListening(false);
      }
      // For transient 'no-speech' or 'network' hiccups, onend will auto-restart seamlessly
    };

    rec.onend = () => {
      setInterimText('');
      if (isListeningRef.current) {
        // Seamless auto-restart so brief pauses while speaking NEVER cut off CEO Sir!
        restartTimerRef.current = setTimeout(() => {
          if (isListeningRef.current) {
            try {
              rec.start();
            } catch {
              isListeningRef.current = false;
              setIsListening(false);
            }
          }
        }, 150);
      } else {
        setIsListening(false);
      }
    };

    recognitionRef.current = rec;

    return () => {
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      isListeningRef.current = false;
      try {
        rec.stop();
      } catch { }
    };
  }, [voiceLang]);

  // Real-time AI parse whenever transcript or live interim words update
  useEffect(() => {
    if (!combinedTranscript.trim()) {
      setTaskTitle('');
      setSelectedAssigneeIds([]);
      setDepartment('');
      setProject('General Operations');
      setDueDate(getTodayStr());
      setDueTime('05:00 PM');
      setPriority('HIGH');
      setErrorMsg(null);
      return;
    }

    const parsed = parseCeoVoiceCommand(combinedTranscript, eligibleEmployees, alternatives);
    setTaskTitle(parsed.title);
    if (parsed.matchedMembers.length > 0) {
      setSelectedAssigneeIds(parsed.matchedMembers.map((m) => m.id));
      setDepartment(parsed.department);
      setProject(parsed.project);
    } else if (parsed.department) {
      setDepartment(parsed.department);
      setProject(parsed.project);
    }
    setDueDate(parsed.scheduledDate);
    setDueTime(parsed.time);
    setPriority(parsed.priority);
    setErrorMsg(null);
  }, [combinedTranscript, eligibleEmployees, alternatives]);

  const stopListening = () => {
    isListeningRef.current = false;
    setIsListening(false);
    setInterimText('');
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
    try {
      recognitionRef.current?.stop();
    } catch { }
  };

  const toggleListening = () => {
    if (!speechSupported || !recognitionRef.current) {
      setErrorMsg('Voice recognition works best in Chrome & Edge. You can also type your command here.');
      return;
    }
    setErrorMsg(null);
    if (isListeningRef.current) {
      stopListening();
    } else {
      try {
        committedTranscriptRef.current = '';
        setTranscript('');
        setInterimText('');
        setAlternatives([]);
        isListeningRef.current = true;
        setIsListening(true);
        recognitionRef.current.start();
      } catch {
        isListeningRef.current = false;
        setIsListening(false);
        setErrorMsg('Unable to start microphone. Please tap again.');
      }
    }
  };

  const handleManualTranscriptChange = (val: string) => {
    committedTranscriptRef.current = val;
    setTranscript(val);
    setInterimText('');
  };

  const handleAddAssignee = (memberId: string) => {
    if (!memberId) return;
    setSelectedAssigneeIds((prev) => (prev.includes(memberId) ? prev : [...prev, memberId]));
    const emp = eligibleEmployees.find((m) => m.id === memberId);
    if (emp) {
      const dept = getCanonicalDepartment(emp);
      setDepartment(dept);
      setProject(getCanonicalProject(dept));
    }
    setErrorMsg(null);
  };

  const handleRemoveAssignee = (memberId: string) => {
    const next = selectedAssigneeIds.filter((id) => id !== memberId);
    setSelectedAssigneeIds(next);
    const first = eligibleEmployees.find((m) => m.id === next[0]);
    if (first) {
      const dept = getCanonicalDepartment(first);
      setDepartment(dept);
      setProject(getCanonicalProject(dept));
    } else {
      setDepartment('');
      setProject('General Operations');
    }
  };

  const handleClear = () => {
    stopListening();
    committedTranscriptRef.current = '';
    setTranscript('');
    setInterimText('');
    setAlternatives([]);
    setErrorMsg(null);
  };

  const handleAssignNow = async () => {
    if (isSubmitting) return;
    stopListening();

    const cleanTitle = taskTitle.trim();
    if (!cleanTitle) {
      setErrorMsg('Please speak or type the task description.');
      return;
    }

    const assignees = eligibleEmployees
      .filter((m) => selectedAssigneeIds.includes(m.id))
      .map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        department: getCanonicalDepartment(m),
        designation: m.designation || 'Team Member',
        avatar: m.avatar || m.name.slice(0, 2).toUpperCase(),
        status: 'In Progress' as const,
      }));

    if (assignees.length === 0) {
      setErrorMsg('Please mention or select an employee to assign this task.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const todayStr = getTodayStr();
      const resolvedDept = department || assignees[0].department || 'General';
      const resolvedProj = project || getCanonicalProject(resolvedDept);
      const resolvedLoc = systemConfig?.masterLists?.locations?.[0] || 'Jaipur';
      const finalDate = dueDate || todayStr;

      const payload = {
        id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: cleanTitle,
        description: '',
        inputMethod: 'Speak',
        scheduledDate: finalDate,
        dueDate: finalDate,
        time: dueTime || '05:00 PM',
        priority,
        status: 'In Progress',
        requiresCeoApproval: true,
        pendingCeoApproval: false,
        project: resolvedProj,
        location: resolvedLoc,
        department: resolvedDept,
        notes: '',
        pastDueReason: finalDate < todayStr ? 'Assigned via Executive Voice Command' : '',
        creator: {
          id: currentUser.id,
          name: currentUser.name,
          email: currentUser.email,
          role: currentUser.role,
          avatar: currentUser.avatar || 'SS',
        },
        assignees,
        aiMetadata: {
          rawTranscript: combinedTranscript,
          extractionLatencyMs: 2,
          source: 'voice_nlp' as const,
          confidenceScore: 0.97,
        },
      };

      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-name': currentUser.name || '',
          'x-user-email': currentUser.email || '',
          'x-user-role': currentUser.role || 'SUPER_ADMIN',
        },
        body: JSON.stringify(payload),
      });

      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        throw new Error(result.error || 'Failed to assign task.');
      }

      const savedTask = result.data || payload;
      addTask(savedTask, true);
      soundEngine.playSuccessChime();
      void refreshFromDB();

      const namesList = assignees.map((a) => a.name).join(', ');
      setBannerNotification({
        message: `Assigned "${cleanTitle}" to ${namesList} (${resolvedDept}) — Due ${formatDateDayMonth(finalDate)}.`,
        badge: 'Voice Assigned',
      });

      committedTranscriptRef.current = '';
      setTranscript('');
      setInterimText('');
      setAlternatives([]);
    } catch (err: any) {
      console.error('[CeoVoiceAssignBar Error]', err);
      setErrorMsg(err?.message || 'Unable to assign task. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedMembers = eligibleEmployees.filter((m) => selectedAssigneeIds.includes(m.id));
  const unselectedMembers = eligibleEmployees.filter((m) => !selectedAssigneeIds.includes(m.id));

  return (
    <div
      className="ceo-voice-bar"
      style={{
        background: '#ffffff',
        border: isListening ? '1.5px solid #ef4444' : '1px solid #dbeafe',
        borderRadius: '12px',
        padding: 'clamp(0.75rem, 2.5vw, 1rem)',
        marginBottom: '0.85rem',
        boxShadow: isListening
          ? '0 4px 16px rgba(239, 68, 68, 0.16)'
          : '0 2px 8px rgba(37, 99, 235, 0.06)',
        width: '100%',
        boxSizing: 'border-box',
        transition: 'all 0.2s ease',
      }}
    >
      {/* Top Row: Mic Button + Language Toggle + Live Transcript Input */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          flexWrap: 'wrap',
          width: '100%',
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={toggleListening}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              height: '40px',
              padding: '0 15px',
              borderRadius: '10px',
              border: 'none',
              cursor: 'pointer',
              fontSize: '0.8rem',
              fontWeight: 800,
              color: '#ffffff',
              background: isListening
                ? 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)'
                : 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
              boxShadow: isListening
                ? '0 0 0 4px rgba(239, 68, 68, 0.22)'
                : '0 2px 6px rgba(37, 99, 235, 0.25)',
              whiteSpace: 'nowrap',
              transition: 'all 0.15s ease',
            }}
            title={isListening ? 'Stop Listening' : 'Click & Speak Naturally to Assign a Task'}
          >
            {isListening ? <MicOff size={15} /> : <Mic size={15} />}
            <span>{isListening ? 'Listening... Stop' : 'Voice Assign'}</span>
          </button>

          {/* Language Switcher: Indian English / Hinglish-Hindi */}
          <button
            type="button"
            onClick={() => {
              const wasListening = isListeningRef.current;
              if (wasListening) stopListening();
              setVoiceLang((prev) => (prev === 'en-IN' ? 'hi-IN' : 'en-IN'));
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              height: '40px',
              padding: '0 10px',
              borderRadius: '10px',
              border: '1px solid #cbd5e1',
              background: '#f8fafc',
              color: '#334155',
              fontSize: '0.72rem',
              fontWeight: 800,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
            title="Switch Voice Recognition Language (Indian English / Hindi-Hinglish)"
          >
            <Languages size={13} color="#2563eb" />
            <span>{voiceLang === 'en-IN' ? 'EN-IN' : 'HI-IN'}</span>
          </button>
        </div>

        <div style={{ flex: '1 1 240px', minWidth: 0, position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Sparkles
            size={14}
            color={isListening ? '#ef4444' : '#2563eb'}
            style={{ position: 'absolute', left: '11px', pointerEvents: 'none', flexShrink: 0 }}
          />
          <input
            type="text"
            value={combinedTranscript}
            onChange={(e) => handleManualTranscriptChange(e.target.value)}
            placeholder={
              isListening
                ? 'Speak naturally: "Assign vendor payment sheet to Pratap by 12 Dec high priority"...'
                : 'Click Voice Assign & speak, or type: "Assign RERA update to Shyamsunder by Friday urgent"'
            }
            style={{
              width: '100%',
              height: '40px',
              padding: '0 34px 0 32px',
              fontSize: '0.82rem',
              color: '#0f172a',
              background: isListening ? '#fff5f5' : '#f8fafc',
              border: isListening ? '1px solid #fca5a5' : '1px solid #cbd5e1',
              borderRadius: '10px',
              outline: 'none',
              boxSizing: 'border-box',
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && combinedTranscript.trim()) {
                e.preventDefault();
                void handleAssignNow();
              }
            }}
          />
          {combinedTranscript && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear command"
              style={{
                position: 'absolute',
                right: '8px',
                border: 'none',
                background: 'transparent',
                color: '#94a3b8',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                padding: '2px',
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Live Mic Indicator Strip */}
      {isListening && (
        <div
          style={{
            marginTop: '0.5rem',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '0.73rem',
            fontWeight: 700,
            color: '#dc2626',
          }}
        >
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: '#ef4444',
              display: 'inline-block',
              flexShrink: 0,
            }}
          />
          <span>
            Live Mic Active ({voiceLang === 'en-IN' ? 'Indian English' : 'Hindi / Hinglish'}) — Speak full task, employee name &amp; deadline. Pauses will not cut you off.
          </span>
        </div>
      )}

      {/* Error Banner */}
      {errorMsg && (
        <div
          style={{
            marginTop: '0.55rem',
            padding: '0.5rem 0.75rem',
            borderRadius: '8px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontSize: '0.76rem',
            fontWeight: 600,
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* Real-Time AI Parsed Preview & 1-Click Assign Card */}
      {combinedTranscript.trim().length > 0 && (
        <div
          style={{
            marginTop: '0.7rem',
            padding: 'clamp(0.65rem, 2vw, 0.85rem)',
            borderRadius: '10px',
            background: '#f8fafc',
            border: '1px solid #dbeafe',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem',
          }}
        >
          {/* Row 1: Editable Task Title + Assign Button */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.73rem', fontWeight: 800, color: '#1d4ed8', flexShrink: 0 }}>
              <CheckCircle2 size={14} />
              <span>AI Parsed Task:</span>
            </div>
            <input
              type="text"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="Task title"
              style={{
                flex: '1 1 200px',
                minWidth: 0,
                height: '36px',
                padding: '0 10px',
                fontSize: '0.84rem',
                fontWeight: 700,
                color: '#0f172a',
                background: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                outline: 'none',
                boxSizing: 'border-box',
              }}
            />
            <button
              type="button"
              onClick={handleAssignNow}
              disabled={isSubmitting}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                height: '36px',
                padding: '0 16px',
                fontSize: '0.78rem',
                fontWeight: 800,
                color: '#ffffff',
                background: isSubmitting
                  ? '#93c5fd'
                  : 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                border: 'none',
                borderRadius: '8px',
                cursor: isSubmitting ? 'not-allowed' : 'pointer',
                boxShadow: '0 2px 4px rgba(5, 150, 105, 0.25)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={14} className="spin-animation" />
                  <span>Assigning...</span>
                </>
              ) : (
                <>
                  <Send size={14} />
                  <span>Assign Task Now</span>
                </>
              )}
            </button>
          </div>

          {/* Row 2: Multi-Employee Chips + Auto-Synced Department, Date, Time & Priority */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            {/* Matched Employee Chips */}
            {selectedMembers.map((emp) => (
              <span
                key={emp.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  background: '#eff6ff',
                  border: '1px solid #93c5fd',
                  borderRadius: '8px',
                  padding: '4px 8px',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  color: '#1d4ed8',
                }}
              >
                <Users size={12} />
                <span>{emp.name}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveAssignee(emp.id)}
                  title={`Remove ${emp.name}`}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#2563eb',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: 0,
                  }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}

            {/* Add / Select Employee Dropdown */}
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: selectedMembers.length === 0 ? '#fef2f2' : '#ffffff',
                border: selectedMembers.length === 0 ? '1px solid #fca5a5' : '1px dashed #cbd5e1',
                borderRadius: '8px',
                padding: '3px 8px',
                fontSize: '0.73rem',
                fontWeight: 700,
                color: selectedMembers.length === 0 ? '#b91c1c' : '#475569',
              }}
            >
              <Plus size={12} />
              <select
                value=""
                onChange={(e) => handleAddAssignee(e.target.value)}
                style={{
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  fontSize: '0.73rem',
                  fontWeight: 700,
                  color: 'inherit',
                  cursor: 'pointer',
                  maxWidth: '170px',
                }}
              >
                <option value="">
                  {selectedMembers.length === 0 ? 'Select Employee *' : 'Add Employee'}
                </option>
                {unselectedMembers.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({getCanonicalDepartment(emp)})
                  </option>
                ))}
              </select>
            </label>

            {/* Auto-Synced Department & Project */}
            {department && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  padding: '4px 8px',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  color: '#334155',
                }}
              >
                <Building2 size={12} color="#2563eb" />
                <span>{department} • {project}</span>
              </span>
            )}

            {/* Editable Due Date */}
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                padding: '3px 8px',
                fontSize: '0.72rem',
                fontWeight: 700,
                color: '#334155',
              }}
            >
              <Calendar size={12} color="#2563eb" />
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                style={{
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  color: '#0f172a',
                  cursor: 'pointer',
                }}
              />
            </label>

            {/* Auto-Detected Time */}
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                padding: '4px 8px',
                fontSize: '0.72rem',
                fontWeight: 700,
                color: '#334155',
              }}
            >
              <Clock size={12} color="#2563eb" />
              <span>{dueTime}</span>
            </span>

            {/* Clickable Priority Pills */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              {PRIORITY_OPTIONS.map((p) => {
                const st = PRIORITY_STYLE[p];
                const active = priority === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPriority(p)}
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: 800,
                      padding: '4px 8px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      background: active ? st.bg : '#ffffff',
                      color: active ? st.color : '#64748b',
                      border: active ? `1.5px solid ${st.border}` : '1px solid #e2e8f0',
                    }}
                  >
                    {p}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
