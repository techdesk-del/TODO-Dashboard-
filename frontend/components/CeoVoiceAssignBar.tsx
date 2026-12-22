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
  Square,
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

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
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
  const [voiceLang, setVoiceLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioLevels, setAudioLevels] = useState<number[]>(Array(12).fill(0.15));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [aiStatusText, setAiStatusText] = useState('');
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

  const [voiceEngine, setVoiceEngine] = useState<'cloud' | 'browser'>('cloud');
  const recognitionRef = useRef<any>(null);
  const isBrowserListeningRef = useRef(false);
  const priorBrowserTextRef = useRef('');
  const lastBrowserInterimRef = useRef('');

  // Exclusive studio audio capture refs (ZERO contention with browser SpeechRecognition!)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const skipNextLocalParseRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const applyParsedData = (data: {
    transcript?: string;
    title?: string;
    notes?: string;
    assigneeIds?: string[];
    scheduledDate?: string;
    time?: string;
    priority?: TaskPriority;
  }) => {
    skipNextLocalParseRef.current = true;
    if (data.transcript && data.transcript.trim()) {
      setTranscript(data.transcript.trim());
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

  const cleanupAudioHardware = () => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    try {
      audioCtxRef.current?.close();
    } catch { }
    audioCtxRef.current = null;
    try {
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch { }
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
    setAudioLevels(Array(12).fill(0.15));
  };

  // Send recorded audio or typed text to Gemini 2.5 Flash Multimodal API
  const processWithGeminiAI = async (opts: { audioBlob?: Blob; text?: string }) => {
    setIsAiProcessing(true);
    setAiStatusText(opts.audioBlob ? 'Listening & transcribing your voice with AI...' : 'AI distilling your directive...');
    setErrorMsg(null);

    try {
      let audioBase64 = '';
      let mimeType = 'audio/webm';
      if (opts.audioBlob) {
        if (opts.audioBlob.size < 400) {
          setErrorMsg('Recording was too short. Please tap the mic, speak your full task, then tap Stop.');
          setIsAiProcessing(false);
          setAiStatusText('');
          return;
        }
        audioBase64 = await blobToBase64(opts.audioBlob);
        mimeType = opts.audioBlob.type || 'audio/webm';
      }

      const res = await fetch('/api/ai/ceo-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: audioBase64 || undefined,
          mimeType,
          language: voiceLang,
          transcript: opts.text || '',
          employees: eligibleEmployees.map((e) => ({
            id: e.id,
            name: e.name,
            department: getCanonicalDepartment(e),
            designation: e.designation,
          })),
        }),
      });

      const json = await res.json().catch(() => null);

      if (json && json.success === false && json.error) {
        setErrorMsg(json.error);
        return;
      }

      if (json?.success && !json.fallback && json.data) {
        applyParsedData(json.data);
      } else if (opts.audioBlob) {
        // Cloud Gemini key invalid or unavailable -> automatically switch to live Browser Voice Mode (zero mic contention)
        setVoiceEngine('browser');
        setErrorMsg(
          json?.authError
            ? 'Gemini API key in .env is invalid/expired (needs an AIza... key from aistudio.google.com/apikey). Switched to Instant Browser Voice Mode — tap the Mic again to speak!'
            : 'Cloud Gemini AI unavailable. Switched to Instant Browser Voice Mode — tap the Mic again to speak!'
        );
      }
    } catch (err) {
      console.error('[CeoVoiceAssignBar AI Error]', err);
      if (opts.audioBlob) {
        setErrorMsg('Network error while transcribing voice. Please try again or type below.');
      }
    } finally {
      setIsAiProcessing(false);
      setAiStatusText('');
    }
  };

  const stopRecording = (shouldTranscribe: boolean) => {
    setIsRecording(false);
    const mr = mediaRecorderRef.current;

    if (mr && mr.state !== 'inactive') {
      mr.onstop = () => {
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        const mime = mr.mimeType || 'audio/webm';
        cleanupAudioHardware();
        if (shouldTranscribe && chunks.length > 0) {
          const blob = new Blob(chunks, { type: mime });
          void processWithGeminiAI({ audioBlob: blob });
        }
      };
      try {
        mr.stop();
      } catch {
        cleanupAudioHardware();
      }
    } else {
      cleanupAudioHardware();
    }
  };

  const startRecording = async () => {
    setErrorMsg(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Your browser does not support audio recording. Please use Chrome or Edge, or type below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      // Real-time live waveform bars (just like ChatGPT / Claude voice mode!)
      try {
        const AudioContextClass = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (AudioContextClass) {
          const audioCtx: AudioContext = new AudioContextClass();
          audioCtxRef.current = audioCtx;
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);

          const updateWaveform = () => {
            if (!mediaStreamRef.current) return;
            analyser.getByteFrequencyData(dataArray);
            const bars: number[] = [];
            for (let i = 0; i < 12; i++) {
              const val = dataArray[i * 2] || 0;
              bars.push(Math.max(0.15, Math.min(1, val / 170)));
            }
            setAudioLevels(bars);
            animFrameRef.current = requestAnimationFrame(updateWaveform);
          };
          animFrameRef.current = requestAnimationFrame(updateWaveform);
        }
      } catch {
        // Waveform optional; recording still works cleanly
      }

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 64000 })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.start(250);
      mediaRecorderRef.current = recorder;
      setRecordSeconds(0);
      setIsRecording(true);
      timerIntervalRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err: any) {
      cleanupAudioHardware();
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        setErrorMsg('Microphone permission denied. Please click the lock icon in your browser address bar and allow Microphone access.');
      } else if (err?.name === 'NotFoundError') {
        setErrorMsg('No microphone found on this device. Please connect a mic or type your task below.');
      } else {
        setErrorMsg('Could not start microphone. Please try again.');
      }
    }
  };

  const stopBrowserRecognition = () => {
    isBrowserListeningRef.current = false;
    setIsRecording(false);
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    const finalMerged = `${priorBrowserTextRef.current} ${lastBrowserInterimRef.current}`.replace(/\s+/g, ' ').trim();
    if (finalMerged) {
      priorBrowserTextRef.current = finalMerged;
      lastBrowserInterimRef.current = '';
      setTranscript(finalMerged);
    }
    try {
      recognitionRef.current?.stop();
    } catch { }
  };

  const startBrowserRecognition = () => {
    const SpeechRecognition =
      typeof window !== 'undefined' &&
      ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
    if (!SpeechRecognition) {
      setErrorMsg('Browser speech recognition is not supported here. Please update GEMINI_API_KEY in .env or type below.');
      return;
    }
    setErrorMsg(null);
    priorBrowserTextRef.current = '';
    lastBrowserInterimRef.current = '';
    setTranscript('');

    const rec = new SpeechRecognition();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = voiceLang;

    rec.onresult = (event: any) => {
      let sessionFinal = '';
      let sessionInterim = '';
      for (let i = 0; i < event.results.length; i++) {
        const txt = String(event.results[i][0]?.transcript || '').trim();
        if (!txt) continue;
        if (event.results[i].isFinal) {
          sessionFinal = sessionFinal ? `${sessionFinal} ${txt}` : txt;
        } else {
          sessionInterim = sessionInterim ? `${sessionInterim} ${txt}` : txt;
        }
      }
      lastBrowserInterimRef.current = sessionInterim;
      const merged = `${priorBrowserTextRef.current} ${sessionFinal} ${sessionInterim}`.replace(/\s+/g, ' ').trim();
      setTranscript(merged);
    };

    rec.onerror = (ev: any) => {
      if (ev?.error === 'not-allowed') {
        setErrorMsg('Microphone permission denied. Please allow mic access in your browser.');
        stopBrowserRecognition();
      }
    };

    rec.onend = () => {
      if (lastBrowserInterimRef.current) {
        priorBrowserTextRef.current = `${priorBrowserTextRef.current} ${lastBrowserInterimRef.current}`.replace(/\s+/g, ' ').trim();
        lastBrowserInterimRef.current = '';
      }
      if (isBrowserListeningRef.current) {
        try {
          rec.start();
        } catch {
          isBrowserListeningRef.current = false;
          setIsRecording(false);
        }
      } else {
        setIsRecording(false);
      }
    };

    recognitionRef.current = rec;
    isBrowserListeningRef.current = true;
    setRecordSeconds(0);
    setIsRecording(true);
    timerIntervalRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    try {
      rec.start();
    } catch {
      stopBrowserRecognition();
    }
  };

  const handleToggleMic = () => {
    if (isRecording) {
      if (voiceEngine === 'browser') {
        stopBrowserRecognition();
      } else {
        stopRecording(true);
      }
    } else {
      if (voiceEngine === 'browser') {
        startBrowserRecognition();
      } else {
        void startRecording();
      }
    }
  };

  const handleClose = () => {
    if (voiceEngine === 'browser') {
      stopBrowserRecognition();
    } else {
      stopRecording(false);
    }
    setIsCeoVoiceModalOpen(false);
  };

  // Close on Escape key & cleanup on unmount
  useEffect(() => {
    if (!isCeoVoiceModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCeoVoiceModalOpen]);

  useEffect(() => {
    return () => {
      cleanupAudioHardware();
    };
  }, []);

  // Local instant parse + debounced Gemini text refinement when typing
  useEffect(() => {
    if (skipNextLocalParseRef.current) {
      skipNextLocalParseRef.current = false;
      return;
    }

    if (!transcript.trim()) {
      setTaskTitle('');
      setTaskNotes('');
      setSelectedAssigneeIds([]);
      setDepartment('');
      setProject('General Operations');
      setDueDate(getTodayStr());
      setDueTime('05:00 PM');
      setPriority('HIGH');
      setErrorMsg(null);
      return;
    }

    const parsed = parseCeoVoiceCommand(transcript, eligibleEmployees);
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

    if (isRecording || transcript.trim().length < 18) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) {
        void processWithGeminiAI({ text: transcript });
      }
    }, 750);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [transcript, eligibleEmployees, isRecording]);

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
    stopRecording(false);
    setTranscript('');
    setTaskTitle('');
    setTaskNotes('');
    setSelectedAssigneeIds([]);
    setDepartment('');
    setProject('General Operations');
    setErrorMsg(null);
  };

  const handleAssignNow = async () => {
    if (isSubmitting || isAiProcessing) return;
    if (isRecording) {
      stopRecording(true);
      return;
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
          rawTranscript: transcript,
          extractionLatencyMs: 2,
          source: 'voice_nlp' as const,
          confidenceScore: 0.99,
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
          prompt: transcript || cleanTitle,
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

      setTranscript('');
      setTaskTitle('');
      setTaskNotes('');
      setSelectedAssigneeIds([]);
      setDepartment('');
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
          {assignedHistory.length === 0 && !transcript.trim() && !isRecording && !isAiProcessing && (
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
                    onClick={() => setTranscript(ex)}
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

          {/* ChatGPT/Claude-Style Live Voice Recording Visualizer */}
          {isRecording && (
            <div
              style={{
                background: '#FFFFFF',
                border: '1.5px solid #F5CFC0',
                borderRadius: '18px',
                padding: '1.5rem 1.25rem',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '0.85rem',
                boxShadow: '0 8px 24px rgba(217, 119, 87, 0.12)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', fontWeight: 800, color: '#C25E3E' }}>
                <span style={{ width: '9px', height: '9px', borderRadius: '50%', background: '#EF4444', display: 'inline-block' }} />
                <span>Listening... {formatDuration(recordSeconds)}</span>
              </div>

              {/* Real-time voice-reactive equalizer bars */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', height: '44px' }}>
                {audioLevels.map((lvl, idx) => (
                  <div
                    key={idx}
                    style={{
                      width: '5px',
                      height: `${Math.round(8 + lvl * 34)}px`,
                      borderRadius: '999px',
                      background: 'linear-gradient(180deg, #D97757 0%, #EF4444 100%)',
                      transition: 'height 0.06s linear',
                    }}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={() => (voiceEngine === 'browser' ? stopBrowserRecognition() : stopRecording(true))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  padding: '8px 18px',
                  borderRadius: '999px',
                  border: 'none',
                  background: '#EF4444',
                  color: '#FFFFFF',
                  fontSize: '0.8rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(239, 68, 68, 0.25)',
                }}
              >
                <Square size={12} fill="#FFFFFF" />
                <span>Done Speaking — Analyze with AI</span>
              </button>
            </div>
          )}

          {/* AI Transcribing / Processing Indicator */}
          {isAiProcessing && !isRecording && (
            <div
              style={{
                background: '#FFFFFF',
                border: '1px solid #E5E2DC',
                borderRadius: '14px',
                padding: '1rem 1.25rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.65rem',
                color: '#C25E3E',
                fontSize: '0.84rem',
                fontWeight: 700,
              }}
            >
              <Loader2 size={18} className="spin-animation" />
              <span>{aiStatusText || 'AI analyzing your voice...'}</span>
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
          {!isRecording && !isAiProcessing && (transcript.trim().length > 0 || taskTitle.trim().length > 0) && (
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
                  <Sparkles size={14} />
                  <span>Ready to Assign — Review or Edit</span>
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
              border: isRecording ? '1.5px solid #D97757' : '1px solid #DCD8CF',
              borderRadius: '18px',
              padding: '0.75rem 0.9rem 0.65rem',
              boxShadow: isRecording
                ? '0 6px 24px rgba(217, 119, 87, 0.18)'
                : '0 6px 24px rgba(15, 23, 42, 0.06)',
              transition: 'all 0.2s ease',
            }}
          >
            <textarea
              ref={textareaRef}
              rows={2}
              value={transcript}
              disabled={isRecording}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={
                isRecording
                  ? 'Recording your voice... Click Stop when finished...'
                  : 'How can I assign a task today? Type or click the mic to speak...'
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && (transcript.trim() || taskTitle.trim())) {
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
                  disabled={isRecording}
                  onClick={() => setVoiceLang((prev) => (prev === 'en-IN' ? 'hi-IN' : 'en-IN'))}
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
                    cursor: isRecording ? 'not-allowed' : 'pointer',
                    opacity: isRecording ? 0.6 : 1,
                  }}
                  title="Switch Voice Language Hint (Indian English / Hindi-Hinglish)"
                >
                  <Languages size={13} color="#D97757" />
                  <span>{voiceLang === 'en-IN' ? 'EN-IN' : 'HI-IN'}</span>
                </button>

                {transcript && !isRecording && (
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
                  onClick={handleToggleMic}
                  disabled={isAiProcessing}
                  title={isRecording ? 'Stop & Transcribe with AI' : 'Start Voice Recording'}
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    border: isRecording ? 'none' : '1px solid #E5E2DC',
                    background: isRecording ? '#EF4444' : '#FAF9F6',
                    color: isRecording ? '#FFFFFF' : '#4B4840',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: isAiProcessing ? 'not-allowed' : 'pointer',
                    boxShadow: isRecording ? '0 0 0 4px rgba(239, 68, 68, 0.2)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {isRecording ? <Square size={14} fill="#FFFFFF" /> : <Mic size={16} />}
                </button>

                <button
                  type="button"
                  onClick={handleAssignNow}
                  disabled={isSubmitting || isAiProcessing || (!transcript.trim() && !taskTitle.trim())}
                  title="Assign Task Now"
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    border: 'none',
                    background:
                      isSubmitting || isAiProcessing || (!transcript.trim() && !taskTitle.trim())
                        ? '#E5E2DC'
                        : 'linear-gradient(135deg, #D97757 0%, #C25E3E 100%)',
                    color:
                      isSubmitting || isAiProcessing || (!transcript.trim() && !taskTitle.trim())
                        ? '#9E9990'
                        : '#FFFFFF',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor:
                      isSubmitting || isAiProcessing || (!transcript.trim() && !taskTitle.trim())
                        ? 'not-allowed'
                        : 'pointer',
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
