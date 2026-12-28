'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Package,
  ShieldCheck,
  MapPin,
  Building2,
  User,
  Calendar,
  Tag,
  Hash,
  Layers,
  Wrench,
  AlertTriangle,
  RefreshCw,
  History,
  Lock,
  ExternalLink,
  CheckCircle2,
  Clock,
  FileText,
  IndianRupee,
} from 'lucide-react';
import type {
  InventoryCondition,
  InventoryStatus,
  ScannedInventoryAsset,
} from '@/types';

const STATUS_STYLE: Record<
  InventoryStatus,
  { bg: string; text: string; border: string; dot: string }
> = {
  Available: { bg: '#dcfce7', text: '#166534', border: '#86efac', dot: '#16a34a' },
  Assigned: { bg: '#dbeafe', text: '#1e40af', border: '#93c5fd', dot: '#2563eb' },
  'Under Maintenance': { bg: '#fef3c7', text: '#92400e', border: '#fcd34d', dot: '#d97706' },
  Retired: { bg: '#f1f5f9', text: '#475569', border: '#cbd5e1', dot: '#64748b' },
  Lost: { bg: '#fee2e2', text: '#991b1b', border: '#fca5a5', dot: '#dc2626' },
};

const CONDITION_COLOR: Record<InventoryCondition, string> = {
  New: '#15803d',
  Good: '#0f766e',
  Fair: '#b45309',
  'Needs Repair': '#c2410c',
  Damaged: '#b91c1c',
};

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function getWarrantyBadge(warrantyExpiry?: string): { label: string; expired: boolean } | null {
  if (!warrantyExpiry) return null;
  const today = new Date().toISOString().slice(0, 10);
  const expired = warrantyExpiry < today;
  return {
    label: expired ? `Expired (${warrantyExpiry})` : `Active till ${warrantyExpiry}`,
    expired,
  };
}

interface AssetQrLandingPageProps {
  token: string;
}

export const AssetQrLandingPage: React.FC<AssetQrLandingPageProps> = ({ token }) => {
  const [asset, setAsset] = useState<ScannedInventoryAsset | null>(null);
  const [accessLevel, setAccessLevel] = useState<'manager' | 'assignee' | 'public'>('public');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAsset = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/inventory/scan/${encodeURIComponent(token)}?_t=${Date.now()}`,
        { cache: 'no-store' }
      );
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success && json.data) {
        setAsset(json.data as ScannedInventoryAsset);
        setAccessLevel(json.accessLevel || 'public');
      } else {
        setAsset(null);
        setErrorMsg(json.error || 'Asset not found or invalid QR code.');
      }
    } catch {
      setAsset(null);
      setErrorMsg('Unable to connect to UrbanGaon Inventory. Please check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAsset();
  }, [loadAsset]);

  const statusStyle = asset ? STATUS_STYLE[asset.status] || STATUS_STYLE.Available : STATUS_STYLE.Available;
  const warranty = asset ? getWarrantyBadge(asset.warrantyExpiry) : null;

  return (
    <div
      style={{
        minHeight: '100dvh',
        background: 'linear-gradient(180deg, #f0fdfa 0%, #f8fafc 220px, #f8fafc 100%)',
        padding: '1rem 0.9rem 2.5rem',
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        color: '#0f172a',
      }}
    >
      <div style={{ maxWidth: '540px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
        {/* Top Brand Header */}
        <header
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '14px',
            padding: '0.85rem 1rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            boxShadow: '0 1px 4px rgba(15, 23, 42, 0.05)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <img
              src="/urbangaon-logo.png"
              alt="UrbanGaon"
              style={{ height: '32px', width: 'auto', objectFit: 'contain', display: 'block' }}
            />
            <div style={{ borderLeft: '1px solid #e2e8f0', paddingLeft: '0.75rem', minWidth: 0 }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0f766e', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <ShieldCheck size={14} />
                <span>Verified Asset Tag</span>
              </div>
              <div style={{ fontSize: '0.68rem', color: '#64748b' }}>Internal Inventory Register</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadAsset()}
            disabled={loading}
            title="Refresh live asset status"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              border: '1px solid #e2e8f0',
              background: '#f8fafc',
              color: '#475569',
              cursor: loading ? 'wait' : 'pointer',
              flexShrink: 0,
            }}
          >
            <RefreshCw size={15} />
          </button>
        </header>

        {/* Loading State */}
        {loading && (
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '16px',
              padding: '3rem 1.5rem',
              textAlign: 'center',
              color: '#64748b',
            }}
          >
            <Package size={36} color="#0f766e" style={{ marginBottom: '0.75rem', opacity: 0.7 }} />
            <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.95rem' }}>
              Fetching Live Asset Details...
            </div>
            <div style={{ fontSize: '0.8rem', marginTop: '4px' }}>
              Verifying asset tag against UrbanGaon Inventory
            </div>
          </div>
        )}

        {/* Error / Not Found State */}
        {!loading && errorMsg && (
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #fecaca',
              borderRadius: '16px',
              padding: '2rem 1.4rem',
              textAlign: 'center',
              boxShadow: '0 4px 16px rgba(15, 23, 42, 0.05)',
            }}
          >
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '12px',
                background: '#fef2f2',
                color: '#dc2626',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '0.85rem',
              }}
            >
              <AlertTriangle size={24} />
            </div>
            <h1 style={{ margin: '0 0 0.4rem', fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>
              Asset Record Unavailable
            </h1>
            <p style={{ margin: '0 0 1.15rem', fontSize: '0.84rem', color: '#64748b', lineHeight: 1.5 }}>
              {errorMsg}
            </p>
            <button
              type="button"
              onClick={() => void loadAsset()}
              style={{
                padding: '9px 18px',
                borderRadius: '8px',
                border: 'none',
                background: '#0f766e',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.84rem',
                cursor: 'pointer',
              }}
            >
              Try Again
            </button>
          </div>
        )}

        {/* Loaded Asset Details */}
        {!loading && asset && (
          <>
            {/* Hero Identity Card */}
            <section
              style={{
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '1.25rem',
                boxShadow: '0 4px 18px rgba(15, 23, 42, 0.05)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    padding: '4px 10px',
                    borderRadius: '8px',
                    background: '#f0fdfa',
                    color: '#0f766e',
                    border: '1px solid #99f6e4',
                  }}
                >
                  <Tag size={13} />
                  {asset.assetTag}
                </span>

                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '0.76rem',
                    fontWeight: 800,
                    padding: '4px 10px',
                    borderRadius: '999px',
                    background: statusStyle.bg,
                    color: statusStyle.text,
                    border: `1px solid ${statusStyle.border}`,
                  }}
                >
                  <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: statusStyle.dot }} />
                  {asset.status}
                </span>
              </div>

              <h1 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 800, color: '#0f172a', lineHeight: 1.25 }}>
                {asset.name}
              </h1>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.65rem', fontSize: '0.78rem' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '3px 9px',
                    borderRadius: '6px',
                    background: '#f1f5f9',
                    color: '#334155',
                    fontWeight: 600,
                  }}
                >
                  <Layers size={12} />
                  {asset.category}
                </span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '3px 9px',
                    borderRadius: '6px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    color: CONDITION_COLOR[asset.condition],
                    fontWeight: 700,
                  }}
                >
                  <Wrench size={12} />
                  Condition: {asset.condition}
                </span>
              </div>

              {/* Current Custody / Assignment Banner */}
              <div
                style={{
                  marginTop: '1rem',
                  padding: '0.9rem 1rem',
                  borderRadius: '12px',
                  background: asset.assignedTo ? '#eff6ff' : '#f8fafc',
                  border: asset.assignedTo ? '1px solid #bfdbfe' : '1px solid #e2e8f0',
                }}
              >
                {asset.assignedTo ? (
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                    <div
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '10px',
                        background: '#2563eb',
                        color: '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <User size={18} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#1d4ed8' }}>
                        Currently Assigned To
                      </div>
                      <div style={{ fontSize: '0.98rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                        {asset.assignedTo.name}
                      </div>
                      {(asset.assignedTo.designation || asset.assignedTo.department) && (
                        <div style={{ fontSize: '0.78rem', color: '#475569', marginTop: '2px' }}>
                          {[asset.assignedTo.designation, asset.assignedTo.department].filter(Boolean).join(' • ')}
                        </div>
                      )}
                      {asset.assignedDate && (
                        <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Calendar size={12} />
                          Issued on {asset.assignedDate}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <CheckCircle2 size={18} color={statusStyle.dot} style={{ flexShrink: 0 }} />
                    <div>
                      <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0f172a' }}>
                        {asset.status === 'Available'
                          ? 'Available in Company Stock'
                          : `Asset Status: ${asset.status}`}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '1px' }}>
                        Not currently issued to an individual employee.
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Specifications & Location Card */}
            <section
              style={{
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '1.15rem 1.25rem',
                boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
              }}
            >
              <h2 style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#475569' }}>
                Asset Specifications
              </h2>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.85rem' }}>
                <DetailCell icon={<Package size={13} />} label="Brand" value={asset.brand || '—'} />
                <DetailCell icon={<Tag size={13} />} label="Model" value={asset.model || '—'} />
                <DetailCell icon={<Hash size={13} />} label="Serial / Chassis No." value={asset.serialNumber || '—'} mono />
                <DetailCell
                  icon={<Layers size={13} />}
                  label="Quantity"
                  value={`${asset.quantity} ${asset.unit || 'pcs'}`}
                />
                <DetailCell icon={<MapPin size={13} />} label="Location" value={asset.location || '—'} />
                <DetailCell icon={<Building2 size={13} />} label="Department" value={asset.department || 'General / Common'} />
              </div>

              {warranty && (
                <div
                  style={{
                    marginTop: '0.9rem',
                    paddingTop: '0.85rem',
                    borderTop: '1px solid #f1f5f9',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    fontSize: '0.8rem',
                  }}
                >
                  <span style={{ color: '#64748b', fontWeight: 600 }}>Warranty</span>
                  <span
                    style={{
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '6px',
                      background: warranty.expired ? '#fef2f2' : '#f0fdf4',
                      color: warranty.expired ? '#b91c1c' : '#15803d',
                      border: `1px solid ${warranty.expired ? '#fecaca' : '#bbf7d0'}`,
                    }}
                  >
                    {warranty.label}
                  </span>
                </div>
              )}

              {asset.notes && (
                <div style={{ marginTop: '0.9rem', paddingTop: '0.85rem', borderTop: '1px solid #f1f5f9' }}>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <FileText size={12} /> Notes & Accessories
                  </div>
                  <div style={{ fontSize: '0.84rem', color: '#334155', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    {asset.notes}
                  </div>
                </div>
              )}
            </section>

            {/* Custodian Financial Details (Only when authenticated as Manager/Custodian/Admin/CEO) */}
            {accessLevel === 'manager' && (
              <section
                style={{
                  background: '#ffffff',
                  border: '1px solid #99f6e4',
                  borderRadius: '16px',
                  padding: '1.15rem 1.25rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.85rem' }}>
                  <h2 style={{ margin: 0, fontSize: '0.82rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#0f766e', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <IndianRupee size={14} /> Purchase & Financial Info
                  </h2>
                  <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#0f766e', background: '#f0fdfa', padding: '2px 7px', borderRadius: '999px' }}>
                    Custodian View
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.85rem' }}>
                  <DetailCell label="Purchase Date" value={asset.purchaseDate || '—'} />
                  <DetailCell
                    label="Unit Cost"
                    value={asset.purchaseCost !== undefined ? formatInr(asset.purchaseCost) : '—'}
                  />
                  <DetailCell label="Vendor" value={asset.vendor || '—'} />
                  <DetailCell label="Invoice No." value={asset.invoiceNumber || '—'} mono />
                </div>
              </section>
            )}

            {/* Audit History (Manager or Assignee) */}
            {asset.history && asset.history.length > 0 && (
              <section
                style={{
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '16px',
                  padding: '1.15rem 1.25rem',
                }}
              >
                <h2 style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#475569', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <History size={14} /> Asset Activity Log
                </h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                  {[...asset.history].reverse().slice(0, 10).map((h, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: '0.65rem 0.8rem',
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        borderRadius: '8px',
                        fontSize: '0.78rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontWeight: 700, color: '#0f172a' }}>
                        <span>{h.action}</span>
                        <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 500 }}>
                          {new Date(h.at).toLocaleDateString()}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '2px' }}>By {h.by}</div>
                      {h.details && <div style={{ fontSize: '0.76rem', color: '#334155', marginTop: '3px' }}>{h.details}</div>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Footer Actions */}
            <footer
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '0.65rem',
                paddingTop: '0.25rem',
                textAlign: 'center',
              }}
            >
              {accessLevel === 'public' ? (
                <Link
                  href="/employee-login"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '9px 16px',
                    borderRadius: '10px',
                    background: '#ffffff',
                    border: '1px solid #cbd5e1',
                    color: '#334155',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                    textDecoration: 'none',
                  }}
                >
                  <Lock size={13} />
                  <span>Sign in as Custodian for Financial & Audit Details</span>
                </Link>
              ) : (
                <Link
                  href="/"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '9px 18px',
                    borderRadius: '10px',
                    background: '#0f766e',
                    color: '#ffffff',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    textDecoration: 'none',
                  }}
                >
                  <span>Open UrbanGaon Inventory</span>
                  <ExternalLink size={13} />
                </Link>
              )}

              <div style={{ fontSize: '0.71rem', color: '#94a3b8', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <Clock size={11} />
                <span>Last synced: {new Date(asset.updatedAt).toLocaleString()}</span>
              </div>
              <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
                Property of UrbanGaon • If found unattended, please return to Admin / Accounts Desk.
              </div>
            </footer>
          </>
        )}
      </div>
    </div>
  );
};

function DetailCell({
  icon,
  label,
  value,
  mono = false,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div style={{ minWidth: 0 }}>
      <div
        style={{
          fontSize: '0.7rem',
          fontWeight: 700,
          color: '#64748b',
          textTransform: 'uppercase',
          letterSpacing: '0.03em',
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
        }}
      >
        {icon}
        <span>{label}</span>
      </div>
      <div
        style={{
          fontSize: '0.86rem',
          fontWeight: 700,
          color: '#0f172a',
          marginTop: '3px',
          wordBreak: 'break-word',
          fontFamily: mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined,
        }}
      >
        {value}
      </div>
    </div>
  );
}
