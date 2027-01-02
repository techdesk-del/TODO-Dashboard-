'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Mic,
  Square,
  Pause,
  Play,
  Upload,
  Sparkles,
  Volume2,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  FileAudio,
} from 'lucide-react';
import type { TaskPriority, TeamMember } from '@/types';
import { getPersonInitials } from '@/frontend/lib/momFormatUtils';

export interface VoiceMomExtraction {
  transcript: string;
  title: string;
  subtitle: string;
  meetingDate: string;
  nextMeetingDate: string;
  nextReviewNote: string;
  attendeeEmails: string[];
  externalAttendees: string;
  discussion: string;
  decisions: string[];
  actionItems: Array<{
    id: string;
    description: string;
    ownerEmail: string;
    assignedOn: string;
    dueDate: string;
    revisedTargetDate: string;
    priority: TaskPriority;
    status: 'Open';
  }>;
}

interface MomVoiceRecorderProps {
  employees: TeamMember[];
  hasExistingActions: boolean;
  onApplyExtraction: (data: VoiceMomExtraction, mode: 'replace' | 'append') => void;
}

const NAVY = '#0b4f7a';
const MAX_UPLOAD_BYTES = 9 * 1024 * 1024; // 9 MB

function pickSupportedAudioMime(): string {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read audio data.'));
    reader.readAsDataURL(blob);
  });
}

export const MomVoiceRecorder: React.FC<MomVoiceRecorderProps> = ({
  employees,
  hasExistingActions,
  onApplyExtraction,
}) => {
  const [recordState, setRecordState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0); // 0..100 live mic meter
  const [silentWarning, setSilentWarning] = useState(false);

  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string>('');
  const [audioLabel, setAudioLabel] = useState<string>('');
  const [language, setLanguage] = useState<'auto' | 'hi-IN' | 'en-IN'>('auto');
  const [applyMode, setApplyMode] = useState<'replace' | 'append'>(
    hasExistingActions ? 'append' : 'replace'
  );

  const [processing, setProcessing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<string>('');
  const [showTranscriptBox, setShowTranscriptBox] = useState(false);
  const [modelUsed, setModelUsed] = useState<string>('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const peakHeardRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopAudioMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => { });
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    setAudioLevel(0);
  }, []);

  const stopTracks = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    stopAudioMeter();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, [stopAudioMeter]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          /* ignore */
        }
      }
      stopTracks();
    };
  }, [stopTracks]);

  // Revoke object URL when replaced
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const startAudioMeter = (stream: MediaStream) => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const pct = Math.min(100, Math.round(rms * 360));
        if (pct > 6) {
          peakHeardRef.current = true;
          setSilentWarning(false);
        }
        setAudioLevel(pct);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      /* AudioContext optional */
    }
  };

  const handleStartRecording = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setSilentWarning(false);
    peakHeardRef.current = false;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Microphone access requires HTTPS or a supported browser. You can still upload a phone voice recording below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = pickSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        stopTracks();
        if (blob.size < 500) {
          setErrorMsg('Recording was too short or empty. Please speak clearly and try again.');
          return;
        }
        setAudioBlob(blob);
        setAudioUrl(URL.createObjectURL(blob));
        setAudioLabel(`Live Mic Recording (${(blob.size / 1024).toFixed(0)} KB)`);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(500); // collect chunks every 500ms so nothing is lost on stop
      setRecordState('recording');
      setElapsedSec(0);
      startAudioMeter(stream);

      let ticks = 0;
      timerRef.current = setInterval(() => {
        ticks += 1;
        setElapsedSec((prev) => prev + 1);
        if (ticks === 4 && !peakHeardRef.current) {
          setSilentWarning(true);
        }
      }, 1000);
    } catch (err: any) {
      stopTracks();
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        setErrorMsg('Microphone permission denied. Please allow mic access in your browser bar or upload a recorded audio file.');
      } else {
        setErrorMsg('Could not access microphone. Please check your mic or upload a phone voice recording.');
      }
    }
  };

  const handlePauseResume = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      setRecordState('paused');
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setAudioLevel(0);
    } else if (rec.state === 'paused') {
      rec.resume();
      setRecordState('recording');
      timerRef.current = setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    }
  };

  const handleStopRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    setRecordState('idle');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg('Audio file is over 9 MB. Please upload a shorter clip (under ~10 minutes).');
      return;
    }
    setAudioBlob(file);
    setAudioUrl(URL.createObjectURL(file));
    setAudioLabel(`${file.name} (${(file.size / 1024).toFixed(0)} KB)`);
  };

  const runExtraction = async (fromTranscriptOnly = false) => {
    setErrorMsg(null);
    setStatusMsg(null);

    if (!fromTranscriptOnly && !audioBlob) {
      setErrorMsg('Please record or upload audio first.');
      return;
    }
    if (fromTranscriptOnly && transcript.trim().length < 5) {
      setErrorMsg('Transcript is too short to extract MOM items.');
      return;
    }

    setProcessing(true);
    try {
      const rosterPayload = employees.map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        code: getPersonInitials(m),
        department: m.department,
        designation: m.designation,
      }));

      const payload: Record<string, unknown> = {
        language,
        employees: rosterPayload,
      };

      if (fromTranscriptOnly) {
        payload.transcript = transcript.trim();
      } else if (audioBlob) {
        payload.audioBase64 = await blobToBase64(audioBlob);
        payload.mimeType = audioBlob.type || 'audio/webm';
      }

      const res = await fetch('/api/ai/mom-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));

      if (!res.ok || !json.success || !json.data) {
        setErrorMsg(json.error || 'Could not extract MOM from audio. Please try again.');
        return;
      }

      const extracted = json.data as VoiceMomExtraction;
      if (!extracted.transcript && (!extracted.actionItems || extracted.actionItems.length === 0)) {
        setErrorMsg('No clear speech was detected in the recording. Please speak closer to the mic and try again.');
        return;
      }

      if (extracted.transcript) setTranscript(extracted.transcript);
      setModelUsed(json.modelUsed || 'Gemini AI');
      onApplyExtraction(extracted, applyMode);
      setStatusMsg(
        `Auto-filled ${extracted.actionItems.length} action item${extracted.actionItems.length === 1 ? '' : 's'} & ${extracted.attendeeEmails.length} attendee${extracted.attendeeEmails.length === 1 ? '' : 's'}. Review below before submitting.`
      );
    } catch {
      setErrorMsg('Network error while analyzing voice recording.');
    } finally {
      setProcessing(false);
    }
  };

  const handleReset = () => {
    setAudioBlob(null);
    setAudioUrl('');
    setAudioLabel('');
    setElapsedSec(0);
    setSilentWarning(false);
    setStatusMsg(null);
    setErrorMsg(null);
    setTranscript('');
  };

  return (
    <div
      style={{
        flexShrink: 0,
        background: 'linear-gradient(135deg, #f0f9ff 0%, #f8fafc 100%)',
        border: '1.5px solid #bae6fd',
        borderRadius: '12px',
        padding: '0.9rem 1rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.7rem',
      }}
    >
      {/* Top Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '8px',
              background: recordState === 'recording' ? '#dc2626' : NAVY,
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Mic size={16} />
          </div>
          <div>
            <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0f172a' }}>
              Voice-to-MOM Assistant (Hindi / Hinglish / English)
            </div>
            <div style={{ fontSize: '0.72rem', color: '#475569' }}>
              Record with Pause/Resume or upload a WhatsApp/phone voice note — AI fills the entire MOM draft.
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <select
            className="form-input"
            value={language}
            onChange={(e) => setLanguage(e.target.value as 'auto' | 'hi-IN' | 'en-IN')}
            disabled={recordState !== 'idle' || processing}
            style={{ height: '30px', minHeight: '30px', padding: '0 8px', fontSize: '0.74rem', width: 'auto' }}
            title="Speech language hint"
          >
            <option value="auto">Auto (Hinglish)</option>
            <option value="hi-IN">Hindi</option>
            <option value="en-IN">English</option>
          </select>

          {hasExistingActions && (
            <select
              className="form-input"
              value={applyMode}
              onChange={(e) => setApplyMode(e.target.value as 'replace' | 'append')}
              disabled={processing}
              style={{ height: '30px', minHeight: '30px', padding: '0 8px', fontSize: '0.74rem', width: 'auto' }}
              title="How extracted items should update the form"
            >
              <option value="append">Append to existing rows</option>
              <option value="replace">Replace form</option>
            </select>
          )}
        </div>
      </div>

      {/* Controls Row */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        {recordState === 'idle' ? (
          <>
            <button
              type="button"
              disabled={processing}
              onClick={() => void handleStartRecording()}
              style={{
                height: '36px',
                padding: '0 14px',
                borderRadius: '8px',
                border: 'none',
                background: NAVY,
                color: '#ffffff',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Mic size={15} />
              <span>{audioBlob ? 'Record Again' : 'Start Recording'}</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.m4a,.mp3,.ogg,.opus,.wav,.webm"
              onChange={handleFileUpload}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              disabled={processing}
              onClick={() => fileInputRef.current?.click()}
              className="btn-secondary"
              style={{
                height: '36px',
                padding: '0 12px',
                borderRadius: '8px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.78rem',
              }}
            >
              <Upload size={14} />
              <span>Upload Voice Note</span>
            </button>

            <button
              type="button"
              disabled={processing}
              onClick={() => setShowTranscriptBox((v) => !v)}
              className="btn-secondary"
              style={{
                height: '36px',
                padding: '0 12px',
                borderRadius: '8px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.78rem',
              }}
            >
              <span>{showTranscriptBox ? 'Hide Transcript Box' : 'Paste / Type Transcript'}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={handlePauseResume}
              className="btn-secondary"
              style={{
                height: '36px',
                padding: '0 12px',
                borderRadius: '8px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.78rem',
              }}
            >
              {recordState === 'recording' ? <Pause size={14} /> : <Play size={14} />}
              <span>{recordState === 'recording' ? 'Pause' : 'Resume'}</span>
            </button>

            <button
              type="button"
              onClick={handleStopRecording}
              style={{
                height: '36px',
                padding: '0 14px',
                borderRadius: '8px',
                border: 'none',
                background: '#dc2626',
                color: '#ffffff',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Square size={13} />
              <span>Stop ({formatDuration(elapsedSec)})</span>
            </button>

            {/* Live Mic Level Meter */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 160px', minWidth: '140px' }}>
              <Volume2 size={15} color={audioLevel > 8 ? '#16a34a' : '#94a3b8'} />
              <div style={{ flex: 1, height: '8px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${Math.max(4, audioLevel)}%`,
                    height: '100%',
                    background: audioLevel > 60 ? '#16a34a' : audioLevel > 15 ? '#0284c7' : '#94a3b8',
                    transition: 'width 0.08s linear',
                  }}
                />
              </div>
              <span style={{ fontSize: '0.72rem', fontWeight: 700, color: recordState === 'paused' ? '#b45309' : '#0f766e', whiteSpace: 'nowrap' }}>
                {recordState === 'paused' ? 'Paused' : 'Recording...'}
              </span>
            </div>
          </>
        )}

        {/* Analyze / Auto-Fill Button when audio is ready */}
        {recordState === 'idle' && audioBlob && (
          <>
            <button
              type="button"
              disabled={processing}
              onClick={() => void runExtraction(false)}
              style={{
                height: '36px',
                padding: '0 14px',
                borderRadius: '8px',
                border: 'none',
                background: '#0f766e',
                color: '#ffffff',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: processing ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Sparkles size={14} />
              <span>{processing ? 'Listening & Filling MOM...' : 'Auto-Fill MOM from Audio'}</span>
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={handleReset}
              title="Clear recording"
              style={{
                height: '36px',
                padding: '0 10px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#64748b',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <RotateCcw size={14} />
            </button>
          </>
        )}
      </div>

      {/* Silent Mic Warning */}
      {silentWarning && recordState === 'recording' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', fontWeight: 700, color: '#b45309', background: '#fef3c7', border: '1px solid #fcd34d', padding: '6px 10px', borderRadius: '8px' }}>
          <AlertTriangle size={14} />
          <span>No voice detected yet — check if your microphone is muted or select the right mic in browser settings.</span>
        </div>
      )}

      {/* Recorded / Uploaded Audio Playback */}
      {recordState === 'idle' && audioUrl && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '6px 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 700, color: '#334155' }}>
            <FileAudio size={14} color={NAVY} />
            {audioLabel}
          </span>
          <audio controls src={audioUrl} style={{ height: '30px', flex: '1 1 200px' }} />
        </div>
      )}

      {/* Editable Transcript Safety Net */}
      {(transcript || showTranscriptBox) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px 10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
            <span style={{ fontSize: '0.71rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase' }}>
              Meeting Transcript {modelUsed ? `• ${modelUsed}` : ''} (Editable)
            </span>
            <button
              type="button"
              disabled={processing || transcript.trim().length < 5}
              onClick={() => void runExtraction(true)}
              style={{
                height: '26px',
                padding: '0 9px',
                borderRadius: '6px',
                border: '1px solid #99f6e4',
                background: '#f0fdfa',
                color: '#0f766e',
                fontSize: '0.71rem',
                fontWeight: 700,
                cursor: processing || transcript.trim().length < 5 ? 'not-allowed' : 'pointer',
              }}
            >
              {processing ? 'Extracting...' : 'Auto-Fill MOM from Text'}
            </button>
          </div>
          <textarea
            className="form-input"
            rows={3}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="Paste rough meeting notes or voice transcript here, then click 'Auto-Fill MOM from Text'..."
            style={{ width: '100%', fontSize: '0.78rem', resize: 'vertical' }}
          />
        </div>
      )}

      {/* Success / Error Messages */}
      {statusMsg && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.77rem', fontWeight: 700, color: '#166534', background: '#dcfce7', border: '1px solid #86efac', padding: '6px 10px', borderRadius: '8px' }}>
          <CheckCircle2 size={14} />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.77rem', fontWeight: 700, color: '#b91c1c', background: '#fef2f2', border: '1px solid #fca5a5', padding: '6px 10px', borderRadius: '8px' }}>
          <AlertTriangle size={14} />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
};
