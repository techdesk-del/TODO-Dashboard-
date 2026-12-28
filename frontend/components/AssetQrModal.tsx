'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  QrCode,
  Printer,
  Download,
  Copy,
  Check,
  WifiOff,
  Globe,
  ExternalLink,
} from 'lucide-react';
import type { InventoryItem } from '@/types';
import {
  STICKER_PRESETS,
  URBANGAON_LOGO_PATH,
  type StickerSizePreset,
  type QrPayloadMode,
  isLocalOrigin,
  getAssetScanUrl,
  formatOfflineAssetQrPayload,
  generateQrDataUrl,
  buildStickerPngDataUrl,
  printAssetStickers,
} from '@/frontend/lib/qrLabelUtils';

const PREVIEW_SCALE: Record<
  StickerSizePreset,
  { maxWidth: string; qrSize: number; logoHeight: number; tagFont: string; nameFont: string }
> = {
  small: {
    maxWidth: '370px',
    qrSize: 108,
    logoHeight: 22,
    tagFont: '0.8rem',
    nameFont: '0.88rem',
  },
  medium: {
    maxWidth: '450px',
    qrSize: 128,
    logoHeight: 26,
    tagFont: '0.88rem',
    nameFont: '0.98rem',
  },
  large: {
    maxWidth: '100%',
    qrSize: 144,
    logoHeight: 30,
    tagFont: '0.96rem',
    nameFont: '1.06rem',
  },
};

interface SingleAssetQrModalProps {
  item: InventoryItem;
  onClose: () => void;
}

export const AssetQrModal: React.FC<SingleAssetQrModalProps> = ({ item, onClose }) => {
  // Default to 'offline' so scanning shows asset details directly without internet or website redirect
  const [qrMode, setQrMode] = useState<QrPayloadMode>('offline');
  const [preset, setPreset] = useState<StickerSizePreset>('medium');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState<'raw' | 'sticker' | null>(null);
  const [downloaded, setDownloaded] = useState<'raw' | 'sticker' | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  const runningLocally = useMemo(() => isLocalOrigin(), []);
  const token = item.qrToken || '';

  const offlinePayload = useMemo(() => formatOfflineAssetQrPayload(item), [item]);
  const onlineUrl = useMemo(() => (token ? getAssetScanUrl(token, false) : ''), [token]);

  const activePayload = qrMode === 'offline' ? offlinePayload : onlineUrl;
  const activePreset = STICKER_PRESETS[preset];
  const previewStyle = PREVIEW_SCALE[preset];

  // Close on Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    if (!activePayload) {
      setQrDataUrl('');
      return;
    }
    void generateQrDataUrl(activePayload, 440, qrMode).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activePayload, qrMode]);

  const handleCopyPayload = async () => {
    if (!activePayload) return;
    try {
      await navigator.clipboard.writeText(activePayload);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleDownloadStickerPng = async () => {
    if (!qrDataUrl || downloading) return;
    setDownloading('sticker');
    try {
      const stickerPng = await buildStickerPngDataUrl(item, qrDataUrl, preset);
      const a = document.createElement('a');
      a.href = stickerPng;
      a.download = `${item.assetTag}_QR_Sticker_${preset}.png`;
      a.click();
      setDownloaded('sticker');
      setTimeout(() => setDownloaded(null), 2000);
    } finally {
      setDownloading(null);
    }
  };

  const handleDownloadRawQr = () => {
    if (!qrDataUrl || downloading) return;
    setDownloading('raw');
    try {
      const a = document.createElement('a');
      a.href = qrDataUrl;
      a.download = `${item.assetTag}_QR.png`;
      a.click();
      setDownloaded('raw');
      setTimeout(() => setDownloaded(null), 2000);
    } finally {
      setDownloading(null);
    }
  };

  const handlePrint = () => {
    if (!qrDataUrl) return;
    setPrintError(null);
    const opened = printAssetStickers([{ item, qrDataUrl }], preset);
    if (!opened) {
      setPrintError('Pop-up blocked by browser. Please allow pop-ups or use "Sticker PNG".');
    }
  };

  const previewHref = token ? `/asset/${encodeURIComponent(token)}` : '#';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.58)',
        zIndex: 1300,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'clamp(0.5rem, 2vw, 1rem)',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#ffffff',
          borderRadius: '16px',
          width: '100%',
          maxWidth: '560px',
          maxHeight: '92dvh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.28)',
        }}
      >
        {/* Fixed Header */}
        <div
          style={{
            padding: '0.9rem 1.25rem',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            flexShrink: 0,
            background: '#ffffff',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '9px',
                background: '#f0fdfa',
                border: '1px solid #ccfbf1',
                color: '#0f766e',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <QrCode size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3
                style={{
                  margin: 0,
                  fontSize: '0.98rem',
                  fontWeight: 800,
                  color: '#0f172a',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                Asset QR Sticker — {item.assetTag}
              </h3>
              <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                Scan with phone to view asset details directly — works offline
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR modal"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              background: 'transparent',
              border: '1px solid transparent',
              cursor: 'pointer',
              color: '#64748b',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <X size={19} />
          </button>
        </div>

        {/* Scrollable Middle Body — every child uses flexShrink: 0 so nothing ever clips */}
        <div
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            padding: '1rem 1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.95rem',
          }}
        >
          {/* QR Scan Mode Switch (Default: Offline Direct Details) */}
          <div
            role="tablist"
            aria-label="QR scan mode"
            style={{
              flexShrink: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: '0.5rem',
              background: '#f1f5f9',
              padding: '4px',
              borderRadius: '10px',
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={qrMode === 'offline'}
              onClick={() => setQrMode('offline')}
              style={{
                height: '36px',
                borderRadius: '7px',
                border: 'none',
                background: qrMode === 'offline' ? '#ffffff' : 'transparent',
                color: qrMode === 'offline' ? '#0f766e' : '#475569',
                boxShadow: qrMode === 'offline' ? '0 1px 3px rgba(15, 23, 42, 0.1)' : 'none',
                fontSize: '0.78rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '0 8px',
                whiteSpace: 'nowrap',
              }}
            >
              <WifiOff size={14} />
              <span>Offline Details (No Internet)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={qrMode === 'online'}
              onClick={() => setQrMode('online')}
              disabled={!token}
              style={{
                height: '36px',
                borderRadius: '7px',
                border: 'none',
                background: qrMode === 'online' ? '#ffffff' : 'transparent',
                color: qrMode === 'online' ? '#0f766e' : '#475569',
                boxShadow: qrMode === 'online' ? '0 1px 3px rgba(15, 23, 42, 0.1)' : 'none',
                fontSize: '0.78rem',
                fontWeight: 800,
                cursor: token ? 'pointer' : 'not-allowed',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '0 8px',
                whiteSpace: 'nowrap',
              }}
            >
              <Globe size={14} />
              <span>Live Web Link</span>
            </button>
          </div>

          {/* Live WYSIWYG Sticker Preview — synced to selected Size Tab & QR Mode */}
          <div
            style={{
              flexShrink: 0,
              background: '#f8fafc',
              border: '1px dashed #cbd5e1',
              borderRadius: '12px',
              padding: '0.85rem',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.5rem',
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: previewStyle.maxWidth,
                border: '2px solid #0f766e',
                borderRadius: '11px',
                overflow: 'hidden',
                background: '#ffffff',
                boxShadow: '0 6px 18px rgba(15, 23, 42, 0.08)',
                transition: 'max-width 0.18s ease',
              }}
            >
              {/* Brand Header with Official UrbanGaon Logo */}
              <div
                style={{
                  background: '#ffffff',
                  borderBottom: '2px solid #0f766e',
                  padding: '8px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                }}
              >
                <img
                  src={URBANGAON_LOGO_PATH}
                  alt="UrbanGaon"
                  style={{
                    height: `${previewStyle.logoHeight}px`,
                    width: 'auto',
                    maxWidth: '58%',
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
                <span
                  style={{
                    fontSize: '0.64rem',
                    fontWeight: 800,
                    letterSpacing: '0.05em',
                    color: '#0f766e',
                    background: '#f0fdfa',
                    border: '1px solid #99f6e4',
                    padding: '3px 8px',
                    borderRadius: '999px',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  OFFICIAL ASSET TAG
                </span>
              </div>

              {/* Sticker Content */}
              <div
                style={{
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '14px',
                  flexWrap: 'wrap',
                }}
              >
                <div
                  style={{
                    width: `${previewStyle.qrSize}px`,
                    height: `${previewStyle.qrSize}px`,
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    padding: '4px',
                    background: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    margin: '0 auto',
                  }}
                >
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`QR Code for ${item.assetTag}`}
                      style={{ width: '100%', height: '100%', display: 'block' }}
                    />
                  ) : (
                    <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Generating...</span>
                  )}
                </div>

                <div
                  style={{
                    flex: '1 1 160px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                  }}
                >
                  <div
                    style={{
                      display: 'inline-block',
                      alignSelf: 'flex-start',
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      fontSize: previewStyle.tagFont,
                      fontWeight: 800,
                      color: '#0f766e',
                      background: '#f0fdfa',
                      border: '1px solid #99f6e4',
                      padding: '2px 8px',
                      borderRadius: '6px',
                    }}
                  >
                    {item.assetTag}
                  </div>
                  <div
                    style={{
                      fontSize: previewStyle.nameFont,
                      fontWeight: 800,
                      color: '#0f172a',
                      lineHeight: 1.25,
                      wordBreak: 'break-word',
                    }}
                  >
                    {item.name}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#475569', fontWeight: 600 }}>
                    {item.category}
                  </div>
                  {preset === 'large' && (item.brand || item.model) && (
                    <div style={{ fontSize: '0.72rem', color: '#475569' }}>
                      {[item.brand, item.model].filter(Boolean).join(' ')}
                    </div>
                  )}
                  {preset !== 'small' && item.serialNumber && (
                    <div
                      style={{
                        fontSize: '0.71rem',
                        color: '#64748b',
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      }}
                    >
                      S/N: {item.serialNumber}
                    </div>
                  )}
                  {preset !== 'small' && item.location && (
                    <div style={{ fontSize: '0.71rem', color: '#64748b' }}>
                      Location: {item.location}
                    </div>
                  )}
                  <div
                    style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      color: '#0f766e',
                      marginTop: '3px',
                    }}
                  >
                    {qrMode === 'offline'
                      ? preset === 'small'
                        ? 'Scan QR for asset details'
                        : 'Scan QR with phone (Works Offline)'
                      : 'Scan QR for live online details'}
                  </div>
                </div>
              </div>
            </div>

            <div style={{ fontSize: '0.71rem', color: '#64748b', fontWeight: 600 }}>
              Live Preview • {activePreset.label} — {activePreset.subtitle}
            </div>
          </div>

          {/* Synced Size Preset Tabs */}
          <div style={{ flexShrink: 0 }}>
            <label
              className="form-label"
              style={{ display: 'block', marginBottom: '6px', fontSize: '0.76rem', fontWeight: 700, color: '#334155' }}
            >
              Physical Sticker Print Size
            </label>
            <div
              role="tablist"
              aria-label="Sticker size presets"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.5rem' }}
            >
              {(Object.keys(STICKER_PRESETS) as StickerSizePreset[]).map((key) => {
                const p = STICKER_PRESETS[key];
                const active = preset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setPreset(key)}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: '9px',
                      border: active ? '1.5px solid #0f766e' : '1px solid #e2e8f0',
                      background: active ? '#f0fdfa' : '#ffffff',
                      boxShadow: active ? '0 1px 4px rgba(15, 118, 110, 0.14)' : 'none',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontSize: '0.78rem', fontWeight: 800, color: active ? '#0f766e' : '#0f172a' }}>
                      {p.shortLabel}
                    </div>
                    <div style={{ fontSize: '0.68rem', color: '#64748b', marginTop: '2px' }}>
                      {p.widthMm}×{p.heightMm}mm
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Embedded QR Content Preview */}
          <div
            style={{
              flexShrink: 0,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '10px',
              padding: '0.75rem 0.85rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.5rem',
                flexWrap: 'wrap',
              }}
            >
              <span
                style={{
                  fontSize: '0.71rem',
                  fontWeight: 800,
                  color: '#475569',
                  textTransform: 'uppercase',
                  letterSpacing: '0.03em',
                }}
              >
                {qrMode === 'offline'
                  ? 'Offline Data Shown on Phone Scan (No Redirect)'
                  : 'Encoded Live Scan URL'}
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => void handleCopyPayload()}
                  style={{
                    height: '28px',
                    padding: '0 9px',
                    borderRadius: '6px',
                    border: copied ? '1px solid #86efac' : '1px solid #cbd5e1',
                    background: copied ? '#f0fdf4' : '#ffffff',
                    color: copied ? '#15803d' : '#334155',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                  }}
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                {qrMode === 'online' && token && (
                  <a
                    href={previewHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      height: '28px',
                      padding: '0 9px',
                      borderRadius: '6px',
                      border: '1px solid #99f6e4',
                      background: '#f0fdfa',
                      color: '#0f766e',
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                    }}
                  >
                    <ExternalLink size={12} />
                    <span>Preview</span>
                  </a>
                )}
              </div>
            </div>

            {qrMode === 'offline' ? (
              <pre
                style={{
                  margin: 0,
                  padding: '0.6rem 0.75rem',
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '7px',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: '0.72rem',
                  lineHeight: 1.45,
                  color: '#0f172a',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  maxHeight: '115px',
                  overflowY: 'auto',
                }}
              >
                {offlinePayload}
              </pre>
            ) : (
              <code
                title={onlineUrl}
                style={{
                  display: 'block',
                  padding: '7px 10px',
                  fontSize: '0.73rem',
                  color: '#0f172a',
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '7px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {onlineUrl}
                {runningLocally ? '' : ''}
              </code>
            )}
          </div>

          {printError && (
            <div style={{ flexShrink: 0, fontSize: '0.78rem', color: '#b91c1c', fontWeight: 600 }}>
              {printError}
            </div>
          )}
        </div>

        {/* Sticky Pinned Footer — Always Visible & Responsive */}
        <div
          style={{
            flexShrink: 0,
            borderTop: '1px solid #e2e8f0',
            background: '#f8fafc',
            padding: '0.85rem 1.25rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 135px), 1fr))',
            gap: '0.55rem',
          }}
        >
          <button
            type="button"
            className="btn-secondary"
            onClick={handleDownloadRawQr}
            disabled={!qrDataUrl || downloading !== null}
            style={{
              width: '100%',
              height: '38px',
              padding: '0 12px',
              borderRadius: '8px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              whiteSpace: 'nowrap',
            }}
          >
            {downloaded === 'raw' ? <Check size={14} color="#15803d" /> : <Download size={14} />}
            <span>{downloaded === 'raw' ? 'Saved QR' : 'Raw QR'}</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void handleDownloadStickerPng()}
            disabled={!qrDataUrl || downloading !== null}
            style={{
              width: '100%',
              height: '38px',
              padding: '0 12px',
              borderRadius: '8px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              whiteSpace: 'nowrap',
            }}
          >
            {downloaded === 'sticker' ? <Check size={14} color="#15803d" /> : <Download size={14} />}
            <span>
              {downloading === 'sticker'
                ? 'Saving...'
                : downloaded === 'sticker'
                  ? 'Saved PNG'
                  : 'Sticker PNG'}
            </span>
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={handlePrint}
            disabled={!qrDataUrl}
            style={{
              width: '100%',
              height: '38px',
              padding: '0 14px',
              borderRadius: '8px',
              background: '#0f766e',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              whiteSpace: 'nowrap',
            }}
          >
            <Printer size={15} />
            <span>Print Sticker</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface BulkQrPrintModalProps {
  items: InventoryItem[];
  onClose: () => void;
}

export const BulkQrPrintModal: React.FC<BulkQrPrintModalProps> = ({ items, onClose }) => {
  const [qrMode, setQrMode] = useState<QrPayloadMode>('offline');
  const [preset, setPreset] = useState<StickerSizePreset>('medium');
  const [printing, setPrinting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const printableItems = useMemo(
    () => (qrMode === 'offline' ? items : items.filter((i) => Boolean(i.qrToken))),
    [items, qrMode]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !printing) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, printing]);

  const handleBulkPrint = async () => {
    if (printableItems.length === 0) {
      setErrorMsg('No assets available to print.');
      return;
    }
    setPrinting(true);
    setErrorMsg(null);
    try {
      const entries = await Promise.all(
        printableItems.map(async (item) => {
          const payload =
            qrMode === 'offline'
              ? formatOfflineAssetQrPayload(item)
              : getAssetScanUrl(item.qrToken!, false);
          const qrDataUrl = await generateQrDataUrl(payload, 360, qrMode);
          return { item, qrDataUrl };
        })
      );
      const opened = printAssetStickers(entries, preset);
      if (!opened) {
        setErrorMsg('Pop-up blocked by browser. Please allow pop-ups for this site to print the QR sheet.');
      } else {
        onClose();
      }
    } catch {
      setErrorMsg('Could not generate QR stickers. Please try again.');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.58)',
        zIndex: 1300,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'clamp(0.5rem, 2vw, 1rem)',
      }}
      onClick={() => !printing && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#ffffff',
          borderRadius: '14px',
          width: '100%',
          maxWidth: '460px',
          maxHeight: '90dvh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.28)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '1rem 1.25rem',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <img
              src={URBANGAON_LOGO_PATH}
              alt="UrbanGaon"
              style={{ height: '24px', width: 'auto', objectFit: 'contain', display: 'block' }}
            />
            <div style={{ borderLeft: '1px solid #e2e8f0', paddingLeft: '10px' }}>
              <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: '#0f172a' }}>
                Bulk Print QR Sheet
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={printing}
            aria-label="Close bulk print modal"
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            padding: '1.1rem 1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.9rem',
          }}
        >
          <div style={{ flexShrink: 0, fontSize: '0.84rem', color: '#475569', lineHeight: 1.5 }}>
            Generate a printable A4 sticker sheet featuring the official UrbanGaon logo for all{' '}
            <strong>{printableItems.length}</strong> currently filtered asset
            {printableItems.length === 1 ? '' : 's'}.
          </div>

          {/* Mode Toggle */}
          <div
            style={{
              flexShrink: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: '0.45rem',
              background: '#f1f5f9',
              padding: '4px',
              borderRadius: '9px',
            }}
          >
            <button
              type="button"
              onClick={() => setQrMode('offline')}
              style={{
                height: '34px',
                borderRadius: '6px',
                border: 'none',
                background: qrMode === 'offline' ? '#ffffff' : 'transparent',
                color: qrMode === 'offline' ? '#0f766e' : '#475569',
                fontSize: '0.76rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '5px',
              }}
            >
              <WifiOff size={13} />
              <span>Offline Details</span>
            </button>
            <button
              type="button"
              onClick={() => setQrMode('online')}
              style={{
                height: '34px',
                borderRadius: '6px',
                border: 'none',
                background: qrMode === 'online' ? '#ffffff' : 'transparent',
                color: qrMode === 'online' ? '#0f766e' : '#475569',
                fontSize: '0.76rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '5px',
              }}
            >
              <Globe size={13} />
              <span>Live Web Link</span>
            </button>
          </div>

          <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {(Object.keys(STICKER_PRESETS) as StickerSizePreset[]).map((key) => {
              const p = STICKER_PRESETS[key];
              const active = preset === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPreset(key)}
                  style={{
                    textAlign: 'left',
                    padding: '0.7rem 0.9rem',
                    borderRadius: '10px',
                    border: active ? '1.5px solid #0f766e' : '1px solid #e2e8f0',
                    background: active ? '#f0fdfa' : '#ffffff',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.84rem', fontWeight: 800, color: active ? '#0f766e' : '#0f172a' }}>
                      {p.label}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748b' }}>{p.subtitle}</div>
                  </div>
                  {active && (
                    <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#0f766e', flexShrink: 0 }}>
                      Selected
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {errorMsg && (
            <div style={{ flexShrink: 0, fontSize: '0.8rem', color: '#b91c1c', fontWeight: 600 }}>
              {errorMsg}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div
          style={{
            flexShrink: 0,
            borderTop: '1px solid #e2e8f0',
            background: '#f8fafc',
            padding: '0.85rem 1.25rem',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            gap: '0.55rem',
          }}
        >
          <button
            type="button"
            className="btn-secondary"
            disabled={printing}
            onClick={onClose}
            style={{ height: '38px', padding: '0 14px', borderRadius: '8px' }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={printing || printableItems.length === 0}
            onClick={() => void handleBulkPrint()}
            style={{
              height: '38px',
              padding: '0 16px',
              borderRadius: '8px',
              background: '#0f766e',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              whiteSpace: 'nowrap',
            }}
          >
            <Printer size={15} />
            <span>{printing ? 'Generating Sheet...' : `Print ${printableItems.length} QR Stickers`}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
