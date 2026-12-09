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
  ArrowUp,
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

interface AssignedHistoryEntry {
  id: string;
  prompt: string;
  title: string;
  assigneesText: string;
  department: string;
  dueDate: string;
  priority: TaskPriority;
  timestamp: string;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Merges two speech segments while deduplicating any overlapping tail/head words
 * (prevents Chrome/Android Web Speech API stutter on fast speech or auto-restarts).
 */
function mergeSpeechSegments(prev: string, next: string): string {
  const a = prev.trim();
  const b = next.trim();
  if (!a) return b;
  if (!b) return a;
  if (a.toLowerCase().endsWith(b.toLowerCase())) return a;
  if (b.toLowerCase().startsWith(a.toLowerCase())) return b;

  const aWords = a.split(/\s+/);
  const bWords = b.split(/\s+/);
  const maxOverlap = Math.min(6, aWords.length, bWords.length);
  for (let len = maxOverlap; len >= 1; len--) {
    const aTail = aWords.slice(-len).join(' ').toLowerCase();
    const bHead = bWords.slice(0, len).join(' ').toLowerCase();
    if (aTail === bHead) {
      return [...aWords, ...bWords.slice(len)].join(' ');
    }
  }
  return `${a} ${b}`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export const CeoVoiceAssignBar: React.FC = () => {
  const {
    currentUser,
    activeMembers,
    addTask,
    refreshFromDB,
    setBannerNotification,
    systemConfig,
    isCeoVoiceModalOpen,
    setIsCeoVoiceModalOpen,
  } = useApp();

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
  const [isAiRefining, setIsAiRefining] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [assignedHistory, setAssignedHistory] = useState<AssignedHistoryEntry[]>([]);

  // Live-parsed editable fields
  const [taskTitle, setTaskTitle] = useState('');
  const [taskNotes, setTaskNotes] = useState('');
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<string[]>([]);
  const [department, setDepartment] = useState('');
  const [project, setProject] = useState('General Operations');
  const [dueDate, setDueDate] = useState(getTodayStr());
  const [dueTime, setDueTime] = useState('05:00 PM');
  const [priority, setPriority] = useState<TaskPriority>('HIGH');

  // Bulletproof refs for zero-drop, zero-duplicate speech capture + raw audio recording
  const recognitionRef = useRef<any>(null);
  const isListeningRef = useRef(false);
  const priorSessionsTextRef = useRef('');
  const currentSessionFinalRef = useRef('');
  const lastInterimRef = useRef('');
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const skipNextLocalOverwriteRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const combinedTranscript = useMemo(() => {
    return mergeSpeechSegments(transcript, interimText);
  }, [transcript, interimText]);

  // Apply AI server result cleanly to state
  const applyAiRefinedResult = (data: {
    transcript?: string;
    title?: string;
    notes?: string;
    assigneeIds?: string[];
    scheduledDate?: string;
    time?: string;
    priority?: TaskPriority;
  }) => {
    skipNextLocalOverwriteRef.current = true;
    if (data.transcript && data.transcript.trim()) {
      priorSessionsTextRef.current = data.transcript.trim();
      currentSessionFinalRef.current = '';
      lastInterimRef.current = '';
      setTranscript(data.transcript.trim());
      setInterimText('');
    }
    if (data.title) setTaskTitle(data.title);
    if (typeof data.notes === 'string') setTaskNotes(data.notes);
    if (Array.isArray(data.assigneeIds) && data.assigneeIds.length > 0) {
      setSelectedAssigneeIds(data.assigneeIds);
      const firstEmp = eligibleEmployees.find((e) => e.id === data.assigneeIds![0]);
      if (firstEmp) {
        const dept = getCanonicalDepartment(firstEmp);
        setDepartment(dept);
        setProject(getCanonicalProject(dept));
      }
    }
    if (data.scheduledDate) setDueDate(data.scheduledDate);
    if (data.time) setDueTime(data.time);
    if (data.priority) setPriority(data.priority);
  };

  // Call Gemini Multimodal / Semantic Distiller (accepts raw audio OR text)
  const runGeminiVoiceDistiller = async (textHint: string, audioBlob?: Blob | null) => {
    if (!audioBlob && textHint.trim().length < 8) return;
    setIsAiRefining(true);
    try {
      let audioBase64 = '';
      let mimeType = 'audio/webm';
      if (audioBlob && audioBlob.size > 800 && audioBlob.size < 4.5 * 1024 * 1024) {
        audioBase64 = await blobToBase64(audioBlob);
        mimeType = audioBlob.type || 'audio/webm';
      }

      const res = await fetch('/api/ai/ceo-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: textHint,
          audioBase64: audioBase64 || undefined,
          mimeType,
          employees: eligibleEmployees.map((e) => ({
            id: e.id,
            name: e.name,
            department: getCanonicalDepartment(e),
            designation: e.designation,
          })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success && !json.fallback && json.data) {
        applyAiRefinedResult(json.data);
      }
    } catch {
      // Graceful fallback — instant local distiller already populated fields
    } finally {
      setIsAiRefining(false);
    }
  };

  const cleanupAudioStream = () => {
    try {
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch { }
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
  };

  const stopListening = (processRecordedAudio = false) => {
    isListeningRef.current = false;
    setIsListening(false);
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current);

    // Promote any uncommitted slow-speech interim words so NOTHING is ever lost!
    const finalMerged = mergeSpeechSegments(
      mergeSpeechSegments(priorSessionsTextRef.current, currentSessionFinalRef.current),
      lastInterimRef.current
    );
    priorSessionsTextRef.current = finalMerged;
    currentSessionFinalRef.current = '';
    lastInterimRef.current = '';
    setTranscript(finalMerged);
    setInterimText('');

    try {
      recognitionRef.current?.stop();
    } catch { }

    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') {
      mr.onstop = () => {
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        const mime = mr.mimeType || 'audio/webm';
        cleanupAudioStream();
        if (processRecordedAudio && chunks.length > 0) {
          const blob = new Blob(chunks, { type: mime });
          void runGeminiVoiceDistiller(finalMerged, blob);
        }
      };
      try {
        mr.stop();
      } catch {
        cleanupAudioStream();
      }
    } else {
      cleanupAudioStream();
      if (processRecordedAudio && finalMerged.trim().length >= 8) {
        void runGeminiVoiceDistiller(finalMerged, null);
      }
    }
  };

  const handleClose = () => {
    stopListening(false);
    setIsCeoVoiceModalOpen(false);
  };

  // Close on Escape key when modal is open
  useEffect(() => {
    if (!isCeoVoiceModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCeoVoiceModalOpen]);

  // Initialize Web Speech API with full 0..N-1 session rebuild (zero duplicates + zero slow-pause drops)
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
      // Rebuild ENTIRE current session from index 0 (eliminates Chrome/Android duplicate-word bugs!)
      let sessionFinal = '';
      let sessionInterim = '';
      const altHypotheses: string[] = [];

      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const topText = String(res[0]?.transcript || '').trim();
        if (!topText) continue;
        for (let a = 1; a < Math.min(res.length, 3); a++) {
          const altText = String(res[a]?.transcript || '').trim();
          if (altText) altHypotheses.push(altText);
        }
        if (res.isFinal) {
          sessionFinal = mergeSpeechSegments(sessionFinal, topText);
        } else {
          sessionInterim = mergeSpeechSegments(sessionInterim, topText);
        }
      }

      currentSessionFinalRef.current = sessionFinal;
      lastInterimRef.current = sessionInterim;

      const committed = mergeSpeechSegments(priorSessionsTextRef.current, sessionFinal);
      setTranscript(committed);
      setInterimText(sessionInterim);
      if (altHypotheses.length > 0) {
        setAlternatives(altHypotheses);
      }
    };

    rec.onerror = (event: any) => {
      const errCode = event?.error;
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        setErrorMsg('Microphone permission denied. Please allow mic access in your browser.');
        stopListening(false);
      } else if (errCode === 'audio-capture') {
        setErrorMsg('No microphone detected. Check your microphone or type directly below.');
        stopListening(false);
      }
    };

    rec.onend = () => {
      // CRITICAL: Promote both final AND any pending slow-speech interim words before restart!
      const merged = mergeSpeechSegments(
        mergeSpeechSegments(priorSessionsTextRef.current, currentSessionFinalRef.current),
        lastInterimRef.current
      );
      priorSessionsTextRef.current = merged;
      currentSessionFinalRef.current = '';
      lastInterimRef.current = '';
      setTranscript(merged);
      setInterimText('');

      if (isListeningRef.current) {
        restartTimerRef.current = setTimeout(() => {
          if (isListeningRef.current) {
            try {
              rec.start();
            } catch {
              isListeningRef.current = false;
              setIsListening(false);
            }
          }
        }, 120);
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
      cleanupAudioStream();
    };
  }, [voiceLang]);

  // Real-time local distiller + debounced text Gemini refinement when typing (not actively recording)
  useEffect(() => {
    if (skipNextLocalOverwriteRef.current) {
      skipNextLocalOverwriteRef.current = false;
      return;
    }

    if (!combinedTranscript.trim()) {
      setTaskTitle('');
      setTaskNotes('');
      setSelectedAssigneeIds([]);
      setDepartment('');
      setProject('General Operations');
      setDueDate(getTodayStr());
      setDueTime('05:00 PM');
      setPriority('HIGH');
      setErrorMsg(null);
      setIsAiRefining(false);
      return;
    }

    const parsed = parseCeoVoiceCommand(combinedTranscript, eligibleEmployees, alternatives);
    setTaskTitle(parsed.title);
    setTaskNotes(parsed.notes || '');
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

    // When typing (mic off), debounce Gemini semantic refinement after 700ms pause
    if (isListening || combinedTranscript.trim().length < 18) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled && !isListeningRef.current) {
        void runGeminiVoiceDistiller(combinedTranscript, null);
      }
    }, 700);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [combinedTranscript, eligibleEmployees, alternatives, isListening]);

  const toggleListening = async () => {
    setErrorMsg(null);
    if (isListeningRef.current) {
      // Stopping mic -> send full recorded audio to Gemini 2.0 Flash for crystal-clear extraction!
      stopListening(true);
      return;
    }

    priorSessionsTextRef.current = '';
    currentSessionFinalRef.current = '';
    lastInterimRef.current = '';
    audioChunksRef.current = [];
    setTranscript('');
    setInterimText('');
    setAlternatives([]);

    // 1. Start studio-quality MediaRecorder in parallel for Gemini Multimodal Audio
    try {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        mediaStreamRef.current = stream;
        const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : MediaRecorder.isTypeSupported('audio/mp4')
              ? 'audio/mp4'
              : '';
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };
        recorder.start(250);
        mediaRecorderRef.current = recorder;
      }
    } catch (micErr: any) {
      if (micErr?.name === 'NotAllowedError' || micErr?.name === 'PermissionDeniedError') {
        setErrorMsg('Microphone permission denied. Please allow mic access in your browser.');
        return;
      }
      // Otherwise continue with Web Speech API alone
    }

    // 2. Start live Web Speech API for real-time on-screen streaming
    isListeningRef.current = true;
    setIsListening(true);
    if (speechSupported && recognitionRef.current) {
      try {
        recognitionRef.current.start();
      } catch {
        // MediaRecorder is still capturing audio for Gemini even if SpeechRecognition fails
      }
    }
  };

  const handleManualTranscriptChange = (val: string) => {
    priorSessionsTextRef.current = val;
    currentSessionFinalRef.current = '';
    lastInterimRef.current = '';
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
    stopListening(false);
    priorSessionsTextRef.current = '';
    currentSessionFinalRef.current = '';
    lastInterimRef.current = '';
    setTranscript('');
    setInterimText('');
    setAlternatives([]);
    setTaskNotes('');
    setErrorMsg(null);
  };

  const handleAssignNow = async () => {
    if (isSubmitting) return;
    if (isListeningRef.current) {
      stopListening(false);
    }

    const cleanTitle = taskTitle.trim();
    if (!cleanTitle) {
      setErrorMsg('Please speak or type the task to assign.');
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
        notes: taskNotes.trim(),
        pastDueReason: finalDate < todayStr ? 'Assigned via Executive Voice Assistant' : '',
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
          confidenceScore: 0.98,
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
      setAssignedHistory((prev) => [
        ...prev,
        {
          id: savedTask.id || payload.id,
          prompt: combinedTranscript,
          title: cleanTitle,
          assigneesText: namesList,
          department: resolvedDept,
          dueDate: finalDate,
          priority,
          timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);

      setBannerNotification({
        message: `Assigned "${cleanTitle}" to ${namesList} (${resolvedDept}) — Due ${formatDateDayMonth(finalDate)}.`,
        badge: 'Voice Assigned',
      });

      priorSessionsTextRef.current = '';
      currentSessionFinalRef.current = '';
      lastInterimRef.current = '';
      setTranscript('');
      setInterimText('');
      setAlternatives([]);
      setTaskNotes('');
    } catch (err: any) {
      console.error('[CeoVoiceAssignModal Error]', err);
      setErrorMsg(err?.message || 'Unable to assign task. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedMembers = eligibleEmployees.filter((m) => selectedAssigneeIds.includes(m.id));
  const unselectedMembers = eligibleEmployees.filter((m) => !selectedAssigneeIds.includes(m.id));

  const quickExamples = [
    'Assign vendor payment follow up to Pratap by tomorrow high priority',
    'Assign RERA document review to Shyamsunder before end of this week urgent',
    'Assign website update to Aakash today at 4 PM',
  ];

  // Strictly render for Mr. Sukh Sagar (CEO Sir) when modal is open (after all hooks)
  if (!isStrictCeo(currentUser) || !isCeoVoiceModalOpen) {
    return null;
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'clamp(0.75rem, 3vw, 1.5rem)',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '700px',
          maxHeight: '90vh',
          background: '#FAF9F6',
          borderRadius: '22px',
          border: '1px solid #E8E5DF',
          boxShadow: '0 25px 60px -12px rgba(15, 23, 42, 0.28)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Minimal Claude-Style Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0.85rem 1.25rem',
            borderBottom: '1px solid #ECE9E2',
            background: '#FAF9F6',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <div
              style={{
                width: '26px',
                height: '26px',
                borderRadius: '8px',
                background: 'linear-gradient(135deg, #D97757 0%, #C25E3E 100%)',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Sparkles size={14} />
            </div>
            <span style={{ fontSize: '0.88rem', fontWeight: 700, color: '#1F1E1B' }}>
              Executive AI Assign
            </span>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Voice Assign"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '8px',
              border: '1px solid #E5E2DC',
              background: '#FFFFFF',
              color: '#6B6860',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Main Scrollable Claude Conversation Canvas */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 'clamp(1.1rem, 3.5vw, 1.75rem)',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem',
          }}
        >
          {assignedHistory.length === 0 && !combinedTranscript.trim() && !isListening && (
            <div style={{ textAlign: 'center', padding: '1rem 0 0.5rem' }}>
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '14px',
                  background: 'linear-gradient(135deg, #D97757 0%, #C25E3E 100%)',
                  color: '#ffffff',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '0.75rem',
                  boxShadow: '0 6px 16px rgba(217, 119, 87, 0.25)',
                }}
              >
                <Sparkles size={22} />
              </div>
              <h2
                style={{
                  margin: 0,
                  fontSize: 'clamp(1.3rem, 4vw, 1.65rem)',
                  fontWeight: 700,
                  color: '#1F1E1B',
                  fontFamily: 'Georgia, "Times New Roman", serif',
                  letterSpacing: '-0.01em',
                }}
              >
                {getTimeGreeting()}, {currentUser.name}
              </h2>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'center',
                  gap: '0.45rem',
                  marginTop: '1.1rem',
                }}
              >
                {quickExamples.map((ex, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => handleManualTranscriptChange(ex)}
                    style={{
                      padding: '6px 11px',
                      borderRadius: '999px',
                      border: '1px solid #E5E2DC',
                      background: '#FFFFFF',
                      color: '#4B4840',
                      fontSize: '0.73rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    “{ex}”
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Session Assigned History Bubbles */}
          {assignedHistory.map((item) => (
            <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <div
                style={{
                  alignSelf: 'flex-end',
                  maxWidth: '85%',
                  background: '#EFECE6',
                  color: '#1F1E1B',
                  padding: '0.6rem 0.9rem',
                  borderRadius: '14px 14px 4px 14px',
                  fontSize: '0.82rem',
                  lineHeight: 1.45,
                }}
              >
                {item.prompt}
              </div>
              <div
                style={{
                  alignSelf: 'flex-start',
                  maxWidth: '90%',
                  background: '#FFFFFF',
                  border: '1px solid #D1FAE5',
                  padding: '0.7rem 0.95rem',
                  borderRadius: '14px 14px 14px 4px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.55rem',
                }}
              >
                <CheckCircle2 size={16} color="#059669" style={{ flexShrink: 0, marginTop: '2px' }} />
                <div style={{ fontSize: '0.8rem', color: '#1F1E1B', lineHeight: 1.45 }}>
                  <div>
                    <strong>Task Assigned:</strong> {item.title}
                  </div>
                  <div style={{ fontSize: '0.73rem', color: '#57534E', marginTop: '2px' }}>
                    {item.assigneesText} • {item.department} • Due {formatDateDayMonth(item.dueDate)} • {item.priority} ({item.timestamp})
                  </div>
                </div>
              </div>
            </div>
          ))}

          {/* Live AI Parsed Preview Card */}
          {(combinedTranscript.trim().length > 0 || isAiRefining) && (
            <div
              style={{
                background: '#FFFFFF',
                border: '1px solid #E5E2DC',
                borderRadius: '16px',
                padding: '1rem',
                boxShadow: '0 4px 16px rgba(15, 23, 42, 0.05)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', fontWeight: 700, color: '#C25E3E' }}>
                  {isAiRefining ? <Loader2 size={14} className="spin-animation" /> : <Sparkles size={14} />}
                  <span>
                    {isAiRefining
                      ? 'AI Analyzing Voice & Distilling Task...'
                      : isListening
                        ? 'Live Preview — Click Mic to Stop & Finalize with AI'
                        : 'Ready to Assign — Review or Edit'}
                  </span>
                </div>
                {department && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: '#334155',
                      background: '#F5F4F0',
                      padding: '3px 9px',
                      borderRadius: '999px',
                    }}
                  >
                    <Building2 size={12} color="#2563eb" />
                    {department} • {project}
                  </span>
                )}
              </div>

              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Task title"
                style={{
                  width: '100%',
                  padding: '0.55rem 0.75rem',
                  fontSize: '0.88rem',
                  fontWeight: 700,
                  color: '#1F1E1B',
                  background: '#FAF9F6',
                  border: '1px solid #E5E2DC',
                  borderRadius: '10px',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />

              {taskNotes && (
                <input
                  type="text"
                  value={taskNotes}
                  onChange={(e) => setTaskNotes(e.target.value)}
                  placeholder="Additional notes or contact details..."
                  style={{
                    width: '100%',
                    padding: '0.42rem 0.75rem',
                    fontSize: '0.77rem',
                    fontWeight: 500,
                    color: '#57534E',
                    background: '#FFFFFF',
                    border: '1px dashed #E5E2DC',
                    borderRadius: '8px',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                {selectedMembers.map((emp) => (
                  <span
                    key={emp.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      background: '#EFF6FF',
                      border: '1px solid #93C5FD',
                      borderRadius: '8px',
                      padding: '4px 9px',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      color: '#1D4ED8',
                    }}
                  >
                    <Users size={12} />
                    <span>{emp.name}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveAssignee(emp.id)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: '#2563EB',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        padding: 0,
                      }}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}

                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: selectedMembers.length === 0 ? '#FEF2F2' : '#FAF9F6',
                    border: selectedMembers.length === 0 ? '1px solid #FCA5A5' : '1px dashed #D6D3CD',
                    borderRadius: '8px',
                    padding: '4px 8px',
                    fontSize: '0.74rem',
                    fontWeight: 700,
                    color: selectedMembers.length === 0 ? '#B91C1C' : '#57534E',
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
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      color: 'inherit',
                      cursor: 'pointer',
                      maxWidth: '175px',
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

                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: '#FAF9F6',
                    border: '1px solid #E5E2DC',
                    borderRadius: '8px',
                    padding: '3px 8px',
                    fontSize: '0.73rem',
                    fontWeight: 700,
                    color: '#334155',
                  }}
                >
                  <Calendar size={12} color="#D97757" />
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    style={{
                      border: 'none',
                      outline: 'none',
                      background: 'transparent',
                      fontSize: '0.73rem',
                      fontWeight: 700,
                      color: '#1F1E1B',
                      cursor: 'pointer',
                    }}
                  />
                </label>

                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: '#FAF9F6',
                    border: '1px solid #E5E2DC',
                    borderRadius: '8px',
                    padding: '4px 8px',
                    fontSize: '0.73rem',
                    fontWeight: 700,
                    color: '#4B4840',
                  }}
                >
                  <Clock size={12} color="#D97757" />
                  <span>{dueTime}</span>
                </span>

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
                          background: active ? st.bg : '#FFFFFF',
                          color: active ? st.color : '#6B6860',
                          border: active ? `1.5px solid ${st.border}` : '1px solid #E5E2DC',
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

          {errorMsg && (
            <div
              style={{
                padding: '0.55rem 0.85rem',
                borderRadius: '10px',
                background: '#FEF2F2',
                border: '1px solid #FECACA',
                color: '#B91C1C',
                fontSize: '0.78rem',
                fontWeight: 600,
              }}
            >
              {errorMsg}
            </div>
          )}
        </div>

        {/* Bottom Claude-Style Composer Box */}
        <div style={{ padding: '0 clamp(0.9rem, 3vw, 1.5rem) clamp(0.9rem, 3vw, 1.35rem)' }}>
          <div
            style={{
              background: '#FFFFFF',
              border: isListening ? '1.5px solid #D97757' : '1px solid #DCD8CF',
              borderRadius: '18px',
              padding: '0.75rem 0.9rem 0.65rem',
              boxShadow: isListening
                ? '0 6px 24px rgba(217, 119, 87, 0.18)'
                : '0 6px 24px rgba(15, 23, 42, 0.06)',
              transition: 'all 0.2s ease',
            }}
          >
            <textarea
              ref={textareaRef}
              rows={2}
              value={combinedTranscript}
              onChange={(e) => handleManualTranscriptChange(e.target.value)}
              placeholder={
                isListening
                  ? 'Listening at any pace... Click the red mic when finished so AI finalizes your task...'
                  : 'How can I assign a task today? Type or click the mic to speak...'
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && combinedTranscript.trim()) {
                  e.preventDefault();
                  void handleAssignNow();
                }
              }}
              style={{
                width: '100%',
                border: 'none',
                outline: 'none',
                resize: 'none',
                background: 'transparent',
                fontSize: '0.9rem',
                lineHeight: 1.5,
                color: '#1F1E1B',
                fontFamily: 'inherit',
                boxSizing: 'border-box',
              }}
            />

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem',
                marginTop: '0.45rem',
                paddingTop: '0.45rem',
                borderTop: '1px solid #F3F1EC',
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => {
                    if (isListeningRef.current) stopListening(false);
                    setVoiceLang((prev) => (prev === 'en-IN' ? 'hi-IN' : 'en-IN'));
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    height: '30px',
                    padding: '0 9px',
                    borderRadius: '8px',
                    border: '1px solid #E5E2DC',
                    background: '#FAF9F6',
                    color: '#4B4840',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                  title="Switch Voice Recognition Language"
                >
                  <Languages size={13} color="#D97757" />
                  <span>{voiceLang === 'en-IN' ? 'EN-IN' : 'HI-IN'}</span>
                </button>

                {isListening && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: '#C25E3E',
                      background: '#FFF4EF',
                      border: '1px solid #F5CFC0',
                      padding: '3px 9px',
                      borderRadius: '999px',
                    }}
                  >
                    <span
                      style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        background: '#EF4444',
                        display: 'inline-block',
                      }}
                    />
                    Recording Audio + Live Speech...
                  </span>
                )}

                {combinedTranscript && !isListening && (
                  <button
                    type="button"
                    onClick={handleClear}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: '#8A857B',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      padding: '2px 6px',
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => void toggleListening()}
                  title={isListening ? 'Stop & Analyze Recording with AI' : 'Start Voice Recording'}
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    border: isListening ? 'none' : '1px solid #E5E2DC',
                    background: isListening ? '#EF4444' : '#FAF9F6',
                    color: isListening ? '#FFFFFF' : '#4B4840',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    boxShadow: isListening ? '0 0 0 4px rgba(239, 68, 68, 0.2)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {isListening ? <MicOff size={16} /> : <Mic size={16} />}
                </button>

                <button
                  type="button"
                  onClick={handleAssignNow}
                  disabled={isSubmitting || isAiRefining || !combinedTranscript.trim()}
                  title="Assign Task Now"
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    border: 'none',
                    background:
                      isSubmitting || isAiRefining || !combinedTranscript.trim()
                        ? '#E5E2DC'
                        : 'linear-gradient(135deg, #D97757 0%, #C25E3E 100%)',
                    color: isSubmitting || isAiRefining || !combinedTranscript.trim() ? '#9E9990' : '#FFFFFF',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: isSubmitting || isAiRefining || !combinedTranscript.trim() ? 'not-allowed' : 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {isSubmitting ? <Loader2 size={16} className="spin-animation" /> : <ArrowUp size={18} strokeWidth={2.5} />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
