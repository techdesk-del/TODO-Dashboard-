'use client';

import QRCode from 'qrcode';
import type { InventoryItem } from '@/types';

export const PRODUCTION_ASSET_BASE_URL =
  (process.env.NEXT_PUBLIC_APP_URL || 'https://64.247.186.26').replace(/\/+$/, '');

export const URBANGAON_LOGO_PATH = '/urbangaon-logo.png';

export type StickerSizePreset = 'small' | 'medium' | 'large';
export type QrPayloadMode = 'offline' | 'online';

export const STICKER_PRESETS: Record<
  StickerSizePreset,
  {
    label: string;
    shortLabel: string;
    subtitle: string;
    widthMm: number;
    heightMm: number;
    qrMm: number;
    canvasW: number;
    canvasH: number;
  }
> = {
  small: {
    label: 'Small (50 × 30 mm)',
    shortLabel: 'Small',
    subtitle: 'Laptops, monitors, electronics',
    widthMm: 50,
    heightMm: 30,
    qrMm: 20,
    canvasW: 700,
    canvasH: 420,
  },
  medium: {
    label: 'Medium (75 × 45 mm)',
    shortLabel: 'Medium',
    subtitle: 'Tables, chairs, office furniture',
    widthMm: 75,
    heightMm: 45,
    qrMm: 31,
    canvasW: 900,
    canvasH: 540,
  },
  large: {
    label: 'Large (100 × 60 mm)',
    shortLabel: 'Large',
    subtitle: 'Equipment, racks, vehicles',
    widthMm: 100,
    heightMm: 60,
    qrMm: 42,
    canvasW: 1100,
    canvasH: 660,
  },
};

export function isLocalOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1';
}

/**
 * Computes the URL embedded inside the physical QR sticker.
 * Defaults to the live origin when deployed, or PRODUCTION_ASSET_BASE_URL when running on localhost
 * so admins never accidentally print an unscannable localhost sticker.
 */
export function getAssetScanUrl(qrToken: string, useCurrentOrigin = false): string {
  let base = PRODUCTION_ASSET_BASE_URL;
  if (typeof window !== 'undefined') {
    if (useCurrentOrigin || !isLocalOrigin()) {
      base = window.location.origin.replace(/\/+$/, '');
    }
  }
  return `${base}/asset/${encodeURIComponent(qrToken)}`;
}

/**
 * Builds a clean, compact, human-readable offline text payload embedded directly in the QR code.
 * Does NOT contain any URL/localhost so phone cameras display asset details directly
 * without opening a browser or requiring internet connectivity.
 * Excludes sensitive financial fields (cost, vendor, invoice) for physical sticker security.
 */
export function formatOfflineAssetQrPayload(item: InventoryItem): string {
  const lines: string[] = [
    'URBANGAON OFFICIAL ASSET',
    `Asset Tag: ${item.assetTag}`,
    `Name: ${item.name}`,
    `Category: ${item.category}`,
  ];

  const brandModel = [item.brand, item.model].filter(Boolean).join(' ').trim();
  if (brandModel) lines.push(`Model: ${brandModel}`);
  if (item.serialNumber) lines.push(`Serial No: ${item.serialNumber}`);
  lines.push(`Qty: ${item.quantity} ${item.unit || 'pcs'}`.trim());
  if (item.location) lines.push(`Location: ${item.location}`);
  if (item.department) lines.push(`Dept: ${item.department}`);
  lines.push(`Condition: ${item.condition}`);
  lines.push(`Status: ${item.status}`);
  if (item.assignedTo?.name) {
    const assigneeText = item.assignedTo.department
      ? `${item.assignedTo.name} (${item.assignedTo.department})`
      : item.assignedTo.name;
    lines.push(`Assigned To: ${assigneeText}`);
  }
  if (item.assignedDate) lines.push(`Issued: ${item.assignedDate}`);
  if (item.warrantyExpiry) lines.push(`Warranty: ${item.warrantyExpiry}`);
  if (item.notes) {
    const compactNote = item.notes.replace(/\s+/g, ' ').trim();
    if (compactNote) {
      lines.push(`Note: ${compactNote.slice(0, 70)}${compactNote.length > 70 ? '...' : ''}`);
    }
  }

  return lines.join('\n');
}

/**
 * Generates a crisp QR PNG data URL.
 * Uses Level M (15% recovery) for multi-line offline text so modules stay large & scannable
 * even on small 50x30mm laptop stickers, and Level H (30% recovery) for short URLs.
 */
export async function generateQrDataUrl(
  payload: string,
  widthPx = 400,
  mode: QrPayloadMode = 'offline'
): Promise<string> {
  return QRCode.toDataURL(payload, {
    errorCorrectionLevel: mode === 'offline' ? 'M' : 'H',
    margin: 2,
    width: widthPx,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Renders a high-DPI print-ready PNG asset sticker synced to the selected size preset,
 * featuring the official UrbanGaon logo, QR code, Asset Tag, and asset metadata.
 */
export async function buildStickerPngDataUrl(
  item: InventoryItem,
  qrDataUrl: string,
  preset: StickerSizePreset = 'medium'
): Promise<string> {
  const spec = STICKER_PRESETS[preset];
  const scale = spec.canvasW / 900;
  const canvas = document.createElement('canvas');
  canvas.width = spec.canvasW;
  canvas.height = spec.canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return qrDataUrl;

  const s = (n: number) => Math.round(n * scale);
  const pad = s(14);
  const innerW = canvas.width - pad * 2;
  const innerH = canvas.height - pad * 2;

  // White background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer teal frame
  drawRoundedRect(ctx, pad, pad, innerW, innerH, s(18));
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#0f766e';
  ctx.lineWidth = Math.max(4, s(6));
  ctx.stroke();

  // Header bar (white with crisp UrbanGaon logo + teal divider)
  const headerH = s(92);
  const headerBottomY = pad + headerH;

  const [logoImg, qrImg] = await Promise.all([
    loadImage(URBANGAON_LOGO_PATH),
    loadImage(qrDataUrl),
  ]);

  if (logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
    const targetLogoH = s(52);
    const targetLogoW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * targetLogoH);
    const logoX = pad + s(28);
    const logoY = pad + Math.round((headerH - targetLogoH) / 2);
    ctx.drawImage(logoImg, logoX, logoY, targetLogoW, targetLogoH);
  } else {
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 ${s(30)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.fillText('UrbanGaon', pad + s(28), pad + s(58));
  }

  // Right badge in header: OFFICIAL ASSET TAG
  const badgeText = 'OFFICIAL ASSET TAG';
  ctx.font = `800 ${s(18)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  const badgeTextW = ctx.measureText(badgeText).width;
  const badgeW = badgeTextW + s(28);
  const badgeH = s(38);
  const badgeX = canvas.width - pad - s(26) - badgeW;
  const badgeY = pad + Math.round((headerH - badgeH) / 2);

  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, s(19));
  ctx.fillStyle = '#f0fdfa';
  ctx.fill();
  ctx.strokeStyle = '#99f6e4';
  ctx.lineWidth = Math.max(1.5, s(2));
  ctx.stroke();

  ctx.fillStyle = '#0f766e';
  ctx.fillText(badgeText, badgeX + s(14), badgeY + s(25));

  // Header bottom teal divider
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(pad, headerBottomY, innerW, Math.max(3, s(4)));

  // Body layout
  const bodyTop = headerBottomY + s(24);
  const qrSize = s(350);
  const qrX = pad + s(28);
  const qrY = bodyTop + Math.max(0, Math.round((canvas.height - pad - bodyTop - s(20) - qrSize) / 2));

  if (qrImg) {
    drawRoundedRect(ctx, qrX - s(6), qrY - s(6), qrSize + s(12), qrSize + s(12), s(10));
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = Math.max(2, s(3));
    ctx.stroke();
    ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
  }

  // Right-side metadata column
  const textX = qrX + qrSize + s(32);
  const maxTextW = canvas.width - pad - s(28) - textX;

  // Asset Tag pill
  const tagH = s(56);
  drawRoundedRect(ctx, textX, qrY, maxTextW, tagH, s(10));
  ctx.fillStyle = '#f0fdfa';
  ctx.fill();
  ctx.strokeStyle = '#99f6e4';
  ctx.lineWidth = Math.max(1.5, s(2));
  ctx.stroke();

  ctx.fillStyle = '#0f766e';
  ctx.font = `800 ${s(34)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.fillText(item.assetTag, textX + s(16), qrY + s(40), maxTextW - s(32));

  // Asset Name (wrap up to 2 lines)
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 ${s(29)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  const words = item.name.split(/\s+/);
  let line1 = '';
  let line2 = '';
  for (const w of words) {
    const test1 = line1 ? `${line1} ${w}` : w;
    if (ctx.measureText(test1).width <= maxTextW) {
      line1 = test1;
    } else {
      const test2 = line2 ? `${line2} ${w}` : w;
      if (ctx.measureText(test2).width <= maxTextW - s(20)) {
        line2 = test2;
      } else {
        line2 = `${line2}...`;
        break;
      }
    }
  }

  let cursorY = qrY + tagH + s(40);
  ctx.fillText(line1, textX, cursorY, maxTextW);
  if (line2) {
    cursorY += s(36);
    ctx.fillText(line2, textX, cursorY, maxTextW);
  }

  // Category
  cursorY += s(34);
  ctx.fillStyle = '#475569';
  ctx.font = `600 ${s(21)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.fillText(item.category, textX, cursorY, maxTextW);

  // Additional details for Medium & Large
  if (preset !== 'small') {
    if (preset === 'large' && (item.brand || item.model)) {
      cursorY += s(30);
      ctx.fillStyle = '#475569';
      ctx.font = `500 ${s(19)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillText([item.brand, item.model].filter(Boolean).join(' '), textX, cursorY, maxTextW);
    }
    if (item.serialNumber) {
      cursorY += s(30);
      ctx.fillStyle = '#64748b';
      ctx.font = `500 ${s(19)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillText(`S/N: ${item.serialNumber}`, textX, cursorY, maxTextW);
    }
    if (item.location) {
      cursorY += s(28);
      ctx.fillStyle = '#64748b';
      ctx.font = `500 ${s(19)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillText(`Location: ${item.location}`, textX, cursorY, maxTextW);
    }
  }

  // Bottom scan hint aligned with bottom of QR code
  ctx.fillStyle = '#0f766e';
  ctx.font = `700 ${s(19)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.fillText(
    preset === 'small' ? 'Scan QR for asset details' : 'Scan QR with phone (Works Offline)',
    textX,
    qrY + qrSize - s(4),
    maxTextW
  );

  return canvas.toDataURL('image/png');
}

/**
 * Opens an isolated print window containing one or many physical QR asset stickers
 * featuring the official UrbanGaon logo, sized accurately in millimeters.
 */
export function printAssetStickers(
  entries: Array<{ item: InventoryItem; qrDataUrl: string }>,
  preset: StickerSizePreset = 'medium'
): boolean {
  const win = window.open('', '_blank', 'width=980,height=740');
  if (!win) return false;

  const spec = STICKER_PRESETS[preset];
  const isSmall = preset === 'small';
  const isLarge = preset === 'large';
  const logoSrc =
    typeof window !== 'undefined'
      ? `${window.location.origin}${URBANGAON_LOGO_PATH}`
      : URBANGAON_LOGO_PATH;

  const cardsHtml = entries
    .map(({ item, qrDataUrl }) => {
      const brandModel =
        isLarge && (item.brand || item.model)
          ? `<div class="meta-line">${escapeHtml([item.brand, item.model].filter(Boolean).join(' '))}</div>`
          : '';
      const serialLine =
        !isSmall && item.serialNumber
          ? `<div class="meta-line mono">S/N: ${escapeHtml(item.serialNumber)}</div>`
          : '';
      const locLine =
        !isSmall && item.location
          ? `<div class="meta-line">Loc: ${escapeHtml(item.location)}</div>`
          : '';
      return `
        <div class="sticker">
          <div class="sticker-top">
            <img class="brand-logo" src="${escapeHtml(logoSrc)}" alt="UrbanGaon" />
            <span class="brand-badge">ASSET TAG</span>
          </div>
          <div class="sticker-body">
            <img class="qr-img" src="${qrDataUrl}" alt="QR ${escapeHtml(item.assetTag)}" />
            <div class="sticker-info">
              <div class="asset-tag">${escapeHtml(item.assetTag)}</div>
              <div class="asset-name">${escapeHtml(item.name)}</div>
              <div class="meta-line">${escapeHtml(item.category)}</div>
              ${brandModel}${serialLine}${locLine}
              <div class="scan-hint">${isSmall ? 'Scan for details' : 'Scan QR (Works Offline)'}</div>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  win.document.open();
  win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>UrbanGaon Asset QR Stickers (${entries.length})</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 12mm;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10mm;
      padding: 10px 14px;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-size: 13px;
    }
    .toolbar button {
      background: #0f766e;
      color: #ffffff;
      border: none;
      padding: 8px 16px;
      border-radius: 6px;
      font-weight: 700;
      cursor: pointer;
    }
    .sheet {
      display: flex;
      flex-wrap: wrap;
      gap: 5mm;
      align-items: flex-start;
    }
    .sticker {
      width: ${spec.widthMm}mm;
      height: ${spec.heightMm}mm;
      background: #ffffff;
      border: 0.45mm solid #0f766e;
      border-radius: 2mm;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .sticker-top {
      background: #ffffff;
      border-bottom: 0.4mm solid #0f766e;
      padding: ${isSmall ? '1mm 1.8mm' : isLarge ? '1.8mm 3mm' : '1.4mm 2.4mm'};
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 2mm;
    }
    .brand-logo {
      height: ${isSmall ? '3.6mm' : isLarge ? '6.5mm' : '5mm'};
      width: auto;
      display: block;
      object-fit: contain;
    }
    .brand-badge {
      font-size: ${isSmall ? '4.5pt' : isLarge ? '6.8pt' : '5.8pt'};
      font-weight: 800;
      letter-spacing: 0.05em;
      color: #0f766e;
      background: #f0fdfa;
      border: 0.2mm solid #99f6e4;
      border-radius: 999px;
      padding: ${isSmall ? '0.3mm 1.4mm' : '0.6mm 2mm'};
      white-space: nowrap;
    }
    .sticker-body {
      flex: 1;
      display: flex;
      align-items: center;
      gap: ${isSmall ? '1.8mm' : '2.8mm'};
      padding: ${isSmall ? '1.4mm 1.8mm' : '2mm 2.4mm'};
      min-height: 0;
    }
    .qr-img {
      width: ${spec.qrMm}mm;
      height: ${spec.qrMm}mm;
      display: block;
      flex-shrink: 0;
      border: 0.2mm solid #e2e8f0;
      border-radius: 1mm;
    }
    .sticker-info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: ${isSmall ? '0.5mm' : '0.9mm'};
    }
    .asset-tag {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 800;
      font-size: ${isSmall ? '7.2pt' : isLarge ? '11.5pt' : '9.5pt'};
      color: #0f766e;
      line-height: 1.1;
    }
    .asset-name {
      font-weight: 700;
      font-size: ${isSmall ? '6.2pt' : isLarge ? '9.5pt' : '8pt'};
      color: #0f172a;
      line-height: 1.2;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .meta-line {
      font-size: ${isSmall ? '5pt' : isLarge ? '7.5pt' : '6.5pt'};
      color: #475569;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .scan-hint {
      font-size: ${isSmall ? '4.8pt' : isLarge ? '7pt' : '6pt'};
      font-weight: 700;
      color: #0f766e;
      margin-top: auto;
    }
    @media print {
      @page { margin: 8mm; }
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><strong>UrbanGaon Asset QR Stickers</strong> — ${entries.length} label${entries.length === 1 ? '' : 's'} (${escapeHtml(spec.label)})</div>
    <button onclick="window.print()">Print Now</button>
  </div>
  <div class="sheet">${cardsHtml}</div>
  <script>
    window.addEventListener('load', function() {
      var imgs = Array.from(document.images || []);
      Promise.all(imgs.map(function(img) {
        if (img.complete) return Promise.resolve();
        return new Promise(function(resolve) {
          img.addEventListener('load', resolve);
          img.addEventListener('error', resolve);
        });
      })).then(function() {
        setTimeout(function() { window.print(); }, 200);
      });
    });
  </script>
</body>
</html>`);
  win.document.close();
  return true;
}
