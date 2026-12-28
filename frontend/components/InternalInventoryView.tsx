'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useApp } from '@/context/AppContext';
import {
  Package,
  Plus,
  Search,
  RefreshCw,
  UserPlus,
  RotateCcw,
  Edit3,
  Trash2,
  History,
  X,
  Download,
  CheckCircle2,
  Wrench,
  Archive,
  ShieldCheck,
  QrCode,
} from 'lucide-react';
import { AssetQrModal, BulkQrPrintModal } from './AssetQrModal';
import type {
  InventoryCategory,
  InventoryCondition,
  InventoryItem,
  InventoryStatus,
  PersonRef,
  TeamMember,
} from '@/types';
import {
  canManageInventory,
  canDeleteInventory,
  isInventoryCustodian,
} from '@/shared/lib/modulePermissions';
import { CANONICAL_DEPARTMENTS } from '@/shared/lib/rosterData';

const CATEGORIES: InventoryCategory[] = [
  'IT & Electronics',
  'Furniture',
  'Office Equipment',
  'Vehicles',
  'Tools & Machinery',
  'Stationery & Consumables',
  'Software & Licenses',
  'Other',
];

const CONDITIONS: InventoryCondition[] = ['New', 'Good', 'Fair', 'Needs Repair', 'Damaged'];
const STATUSES: InventoryStatus[] = ['Available', 'Assigned', 'Under Maintenance', 'Retired', 'Lost'];

const STATUS_BADGE: Record<InventoryStatus, { bg: string; text: string; border: string }> = {
  Available: { bg: '#dcfce7', text: '#166534', border: '#86efac' },
  Assigned: { bg: '#dbeafe', text: '#1e40af', border: '#93c5fd' },
  'Under Maintenance': { bg: '#fef3c7', text: '#92400e', border: '#fcd34d' },
  Retired: { bg: '#f1f5f9', text: '#475569', border: '#cbd5e1' },
  Lost: { bg: '#fee2e2', text: '#991b1b', border: '#fca5a5' },
};

const CONDITION_COLOR: Record<InventoryCondition, string> = {
  New: '#15803d',
  Good: '#0f766e',
  Fair: '#b45309',
  'Needs Repair': '#c2410c',
  Damaged: '#b91c1c',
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

interface AssetFormState {
  id?: string;
  assetTag: string;
  name: string;
  category: InventoryCategory;
  brand: string;
  model: string;
  serialNumber: string;
  quantity: string;
  unit: string;
  location: string;
  department: string;
  condition: InventoryCondition;
  status: InventoryStatus;
  assignedToEmail: string;
  purchaseDate: string;
  purchaseCost: string;
  vendor: string;
  invoiceNumber: string;
  warrantyExpiry: string;
  notes: string;
}

function emptyAssetForm(): AssetFormState {
  return {
    assetTag: '',
    name: '',
    category: 'IT & Electronics',
    brand: '',
    model: '',
    serialNumber: '',
    quantity: '1',
    unit: 'pcs',
    location: 'Jaipur HQ',
    department: '',
    condition: 'Good',
    status: 'Available',
    assignedToEmail: '',
    purchaseDate: '',
    purchaseCost: '',
    vendor: '',
    invoiceNumber: '',
    warrantyExpiry: '',
    notes: '',
  };
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export const InternalInventoryView: React.FC = () => {
  const { currentUser, activeMembers, setBannerNotification } = useApp();

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | InventoryCategory>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | InventoryStatus>('ALL');

  // Modals
  const [isAssetModalOpen, setIsAssetModalOpen] = useState(false);
  const [form, setForm] = useState<AssetFormState>(emptyAssetForm);

  const [assignModalItem, setAssignModalItem] = useState<InventoryItem | null>(null);
  const [assignEmail, setAssignEmail] = useState('');
  const [assignNote, setAssignNote] = useState('');

  const [returnModalItem, setReturnModalItem] = useState<InventoryItem | null>(null);
  const [returnCondition, setReturnCondition] = useState<InventoryCondition>('Good');
  const [returnNote, setReturnNote] = useState('');

  const [historyItemId, setHistoryItemId] = useState<string | null>(null);
  const [qrModalItemId, setQrModalItemId] = useState<string | null>(null);
  const [isBulkQrOpen, setIsBulkQrOpen] = useState(false);

  const historyItem = useMemo(
    () => (historyItemId ? items.find((i) => i.id === historyItemId) || null : null),
    [historyItemId, items]
  );
  const qrModalItem = useMemo(
    () => (qrModalItemId ? items.find((i) => i.id === qrModalItemId) || null : null),
    [qrModalItemId, items]
  );

  const canManage = canManageInventory(currentUser);
  const canDelete = canDeleteInventory(currentUser);
  const isCustodian = isInventoryCustodian(currentUser);

  const memberByEmail = useMemo(() => {
    const map = new Map<string, TeamMember>();
    for (const m of activeMembers) {
      if (m?.email) map.set(m.email.toLowerCase().trim(), m);
    }
    return map;
  }, [activeMembers]);

  const fetchInventory = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`/api/inventory?_t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success && Array.isArray(json.data)) {
        setItems(json.data);
        setErrorMsg(null);
      } else if (!silent) {
        setErrorMsg(json.error || 'Failed to load inventory.');
      }
    } catch {
      if (!silent) setErrorMsg('Network error loading inventory.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchInventory(false);
  }, [fetchInventory]);

  // Real-time SSE sync
  useEffect(() => {
    const onSync = () => {
      void fetchInventory(true);
    };
    window.addEventListener('urbangaon:inventory-sync', onSync);
    return () => window.removeEventListener('urbangaon:inventory-sync', onSync);
  }, [fetchInventory]);

  const stats = useMemo(() => {
    let available = 0;
    let assigned = 0;
    let maintenance = 0;
    let totalUnits = 0;
    let totalValue = 0;
    for (const item of items) {
      if (item.status === 'Available') available++;
      else if (item.status === 'Assigned') assigned++;
      else if (item.status === 'Under Maintenance') maintenance++;
      totalUnits += Number(item.quantity || 0);
      if (item.purchaseCost && item.status !== 'Retired' && item.status !== 'Lost') {
        totalValue += Number(item.purchaseCost) * Math.max(1, Number(item.quantity || 1));
      }
    }
    return { total: items.length, available, assigned, maintenance, totalUnits, totalValue };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.assetTag.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.brand || '').toLowerCase().includes(q) ||
        (item.model || '').toLowerCase().includes(q) ||
        (item.serialNumber || '').toLowerCase().includes(q) ||
        (item.location || '').toLowerCase().includes(q) ||
        (item.vendor || '').toLowerCase().includes(q) ||
        (item.assignedTo?.name || '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, categoryFilter, statusFilter]);

  const openAddModal = () => {
    setForm(emptyAssetForm());
    setErrorMsg(null);
    setIsAssetModalOpen(true);
  };

  const openEditModal = (item: InventoryItem) => {
    setForm({
      id: item.id,
      assetTag: item.assetTag,
      name: item.name,
      category: item.category,
      brand: item.brand || '',
      model: item.model || '',
      serialNumber: item.serialNumber || '',
      quantity: String(item.quantity ?? 1),
      unit: item.unit || 'pcs',
      location: item.location || '',
      department: item.department || '',
      condition: item.condition,
      status: item.status,
      assignedToEmail: item.assignedTo?.email?.toLowerCase() || '',
      purchaseDate: item.purchaseDate || '',
      purchaseCost: item.purchaseCost !== undefined ? String(item.purchaseCost) : '',
      vendor: item.vendor || '',
      invoiceNumber: item.invoiceNumber || '',
      warrantyExpiry: item.warrantyExpiry || '',
      notes: item.notes || '',
    });
    setErrorMsg(null);
    setIsAssetModalOpen(true);
  };

  const handleSaveAsset = async () => {
    setErrorMsg(null);
    if (!form.name.trim()) {
      setErrorMsg('Item name is required.');
      return;
    }

    const assignedMember = !form.id && form.assignedToEmail ? memberByEmail.get(form.assignedToEmail) : undefined;
    const payload = {
      ...(form.id ? { op: 'update' } : { assetTag: form.assetTag.trim() || undefined }),
      name: form.name.trim(),
      category: form.category,
      brand: form.brand.trim(),
      model: form.model.trim(),
      serialNumber: form.serialNumber.trim(),
      quantity: Number(form.quantity) || 1,
      unit: form.unit.trim() || 'pcs',
      location: form.location.trim(),
      department: form.department || undefined,
      condition: form.condition,
      status: form.status,
      ...(!form.id && assignedMember ? { assignedTo: memberToRef(assignedMember) } : {}),
      purchaseDate: form.purchaseDate || undefined,
      purchaseCost: form.purchaseCost === '' ? '' : Number(form.purchaseCost),
      vendor: form.vendor.trim(),
      invoiceNumber: form.invoiceNumber.trim(),
      warrantyExpiry: form.warrantyExpiry || undefined,
      notes: form.notes.trim(),
    };

    setSaving(true);
    try {
      const url = form.id ? `/api/inventory/${encodeURIComponent(form.id)}` : '/api/inventory';
      const method = form.id ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Could not save asset.');
        return;
      }
      setIsAssetModalOpen(false);
      await fetchInventory(true);
      setBannerNotification({
        message: form.id
          ? `Asset ${json.data?.assetTag || ''} updated.`
          : `Asset ${json.data?.assetTag || ''} added to inventory.`,
        badge: 'Inventory Synced',
      });
    } catch {
      setErrorMsg('Network error saving asset.');
    } finally {
      setSaving(false);
    }
  };

  const handleAssignSubmit = async () => {
    if (!assignModalItem) return;
    const member = memberByEmail.get(assignEmail);
    if (!member) {
      setErrorMsg('Please select an employee.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/inventory/${encodeURIComponent(assignModalItem.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: 'assign',
          assignedTo: memberToRef(member),
          notes: assignNote.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Unable to assign asset.');
        return;
      }
      setAssignModalItem(null);
      setAssignEmail('');
      setAssignNote('');
      await fetchInventory(true);
      setBannerNotification({
        message: `${assignModalItem.assetTag} assigned to ${member.name}. Notification sent.`,
        badge: 'Asset Assigned',
      });
    } catch {
      setErrorMsg('Network error assigning asset.');
    } finally {
      setSaving(false);
    }
  };

  const handleReturnSubmit = async () => {
    if (!returnModalItem) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/inventory/${encodeURIComponent(returnModalItem.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: 'return',
          condition: returnCondition,
          notes: returnNote.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.error || 'Unable to return asset.');
        return;
      }
      setReturnModalItem(null);
      setReturnNote('');
      await fetchInventory(true);
      setBannerNotification({
        message: `${returnModalItem.assetTag} marked as returned (${returnCondition}).`,
        badge: 'Asset Returned',
      });
    } catch {
      setErrorMsg('Network error returning asset.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAsset = async (item: InventoryItem) => {
    if (!confirm(`Permanently delete ${item.assetTag} (${item.name})? This cannot be undone.`)) return;
    try {
      const res = await fetch(`/api/inventory/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.error || 'Could not delete asset.');
        return;
      }
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setBannerNotification({ message: `${item.assetTag} removed from register.`, badge: 'Asset Deleted' });
    } catch {
      alert('Network error deleting asset.');
    }
  };

  const handleExportCsv = () => {
    const safeCell = (v: unknown) => {
      const s = String(v ?? '');
      // Prevent CSV/Excel formula injection (OWASP)
      const sanitized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${sanitized.replace(/"/g, '""')}"`;
    };
    const headers = [
      'Asset Tag', 'Name', 'Category', 'Brand', 'Model', 'Serial No.',
      'Quantity', 'Unit', 'Location', 'Department', 'Condition', 'Status',
      'Assigned To', 'Assigned Date', 'Purchase Date', 'Purchase Cost (INR)',
      'Vendor', 'Invoice No.', 'Warranty Expiry', 'Notes',
    ];
    const rows = filteredItems.map((i) => [
      i.assetTag, i.name, i.category, i.brand || '', i.model || '', i.serialNumber || '',
      i.quantity, i.unit || 'pcs', i.location || '', i.department || '', i.condition, i.status,
      i.assignedTo?.name || '', i.assignedDate || '', i.purchaseDate || '', i.purchaseCost ?? '',
      i.vendor || '', i.invoiceNumber || '', i.warrantyExpiry || '', i.notes || '',
    ]);
    const csv = [headers, ...rows].map((r) => r.map(safeCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `UrbanGaon_Inventory_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', width: '100%' }}>
      {/* Header Banner */}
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
              background: 'linear-gradient(135deg, #0f766e 0%, #115e59 100%)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Package size={22} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#0f172a' }}>
                {canManage ? 'Internal Inventory & Asset Register' : 'My Assigned Company Assets'}
              </h1>
              {isCustodian && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', background: '#f0fdfa', color: '#0f766e', border: '1px solid #99f6e4' }}>
                  <ShieldCheck size={12} /> Inventory Custodian
                </span>
              )}
            </div>
            <p style={{ margin: '2px 0 0', fontSize: '0.82rem', color: '#64748b' }}>
              {canManage
                ? 'Track company equipment, asset tags, employee assignments, warranties, and audit history in real time.'
                : 'View all company assets currently issued to you.'}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void fetchInventory(false)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 12px', fontSize: '0.82rem' }}
          >
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
          {canManage && items.length > 0 && (
            <>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setIsBulkQrOpen(true)}
                title="Print QR sticker sheet for filtered assets"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 12px', fontSize: '0.82rem', color: '#0f766e', borderColor: '#99f6e4', background: '#f0fdfa' }}
              >
                <QrCode size={14} />
                <span>Print QR Sheet</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleExportCsv}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 12px', fontSize: '0.82rem' }}
              >
                <Download size={14} />
                <span>Export CSV</span>
              </button>
            </>
          )}
          {canManage && (
            <button
              type="button"
              className="btn-primary"
              onClick={openAddModal}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', fontSize: '0.84rem', fontWeight: 700, background: '#0f766e' }}
            >
              <Plus size={16} />
              <span>Add Asset</span>
            </button>
          )}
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
          { label: canManage ? 'Total Assets' : 'Assigned to Me', value: String(stats.total), color: '#0f172a', filter: 'ALL' as const },
          ...(canManage
            ? [
                { label: 'Available', value: String(stats.available), color: '#15803d', filter: 'Available' as const },
                { label: 'Assigned', value: String(stats.assigned), color: '#1d4ed8', filter: 'Assigned' as const },
                { label: 'Maintenance', value: String(stats.maintenance), color: '#b45309', filter: 'Under Maintenance' as const },
                { label: 'Active Value', value: formatInr(stats.totalValue), color: '#0f766e', filter: null },
              ]
            : []),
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
            }}
          >
            <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              {kpi.label}
            </div>
            <div style={{ fontSize: '1.45rem', fontWeight: 800, color: kpi.color, marginTop: '4px' }}>
              {kpi.value}
            </div>
          </button>
        ))}
      </div>

      {/* Filter Bar + Table */}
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
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: '380px' }}>
            <Search size={15} color="#94a3b8" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              className="form-input"
              placeholder="Search asset tag, name, serial, employee, location..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: '100%', paddingLeft: '36px' }}
            />
          </div>

          <select
            className="form-input"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | InventoryCategory)}
            style={{ width: 'auto', minWidth: '170px' }}
          >
            <option value="ALL">All Categories</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>

          {canManage && (
            <select
              className="form-input"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | InventoryStatus)}
              style={{ width: 'auto', minWidth: '155px' }}
            >
              <option value="ALL">All Statuses</option>
              {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
        </div>

        {loading ? (
          <div style={{ padding: '2.5rem', textAlign: 'center', color: '#64748b' }}>Loading inventory...</div>
        ) : filteredItems.length === 0 ? (
          <div style={{ padding: '3rem 1.5rem', textAlign: 'center', color: '#64748b' }}>
            <Package size={36} color="#cbd5e1" style={{ marginBottom: '10px' }} />
            <div style={{ fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
              {canManage ? 'No assets recorded yet' : 'No company assets assigned to you'}
            </div>
            <div style={{ fontSize: '0.84rem', marginBottom: canManage ? '1rem' : 0 }}>
              {canManage
                ? 'Start building the UrbanGaon asset register by adding laptops, furniture, vehicles, or office equipment.'
                : 'Assets issued to you by the inventory team will appear here automatically.'}
            </div>
            {canManage && (
              <button type="button" className="btn-primary" onClick={openAddModal} style={{ background: '#0f766e', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <Plus size={15} /> Add First Asset
              </button>
            )}
          </div>
        ) : (
          <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
              <thead>
                <tr style={{ background: '#f8fafc', textAlign: 'left', color: '#475569', fontSize: '0.73rem', textTransform: 'uppercase' }}>
                  <th style={{ padding: '10px 12px' }}>Asset Tag</th>
                  <th style={{ padding: '10px 12px' }}>Item & Specs</th>
                  <th style={{ padding: '10px 12px' }}>Category</th>
                  <th style={{ padding: '10px 12px' }}>Qty</th>
                  <th style={{ padding: '10px 12px' }}>Location</th>
                  <th style={{ padding: '10px 12px' }}>Condition</th>
                  <th style={{ padding: '10px 12px' }}>Status / Assignee</th>
                  {canManage && <th style={{ padding: '10px 12px' }}>Cost</th>}
                  <th style={{ padding: '10px 12px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const badge = STATUS_BADGE[item.status] || STATUS_BADGE.Available;
                  return (
                    <tr key={item.id} style={{ borderTop: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '10px 12px', fontWeight: 800, color: '#0f766e', whiteSpace: 'nowrap' }}>
                        {item.assetTag}
                      </td>
                      <td style={{ padding: '10px 12px', minWidth: '180px' }}>
                        <div style={{ fontWeight: 700, color: '#0f172a' }}>{item.name}</div>
                        {(item.brand || item.model || item.serialNumber) && (
                          <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '2px' }}>
                            {[item.brand, item.model].filter(Boolean).join(' ')}
                            {item.serialNumber ? ` • S/N: ${item.serialNumber}` : ''}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', color: '#334155' }}>{item.category}</td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', fontWeight: 700 }}>
                        {item.quantity} {item.unit || 'pcs'}
                      </td>
                      <td style={{ padding: '10px 12px', color: '#334155' }}>{item.location || '—'}</td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', fontWeight: 700, color: CONDITION_COLOR[item.condition] }}>
                        {item.condition}
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            fontSize: '0.71rem',
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: '999px',
                            background: badge.bg,
                            color: badge.text,
                            border: `1px solid ${badge.border}`,
                          }}
                        >
                          {item.status}
                        </span>
                        {item.assignedTo && (
                          <div style={{ fontSize: '0.75rem', color: '#334155', marginTop: '4px', fontWeight: 600 }}>
                            {item.assignedTo.name}
                            {item.assignedDate ? <span style={{ color: '#94a3b8', fontWeight: 400 }}> ({item.assignedDate})</span> : null}
                          </div>
                        )}
                      </td>
                      {canManage && (
                        <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', fontWeight: 600, color: '#0f172a' }}>
                          {item.purchaseCost !== undefined ? formatInr(item.purchaseCost) : '—'}
                        </td>
                      )}
                      <td style={{ padding: '10px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '5px', flexWrap: 'nowrap' }}>
                          <button
                            type="button"
                            onClick={() => setQrModalItemId(item.id)}
                            title="View, download, or print physical QR sticker"
                            style={{ height: '30px', padding: '0 9px', borderRadius: '6px', border: '1px solid #99f6e4', background: '#f0fdfa', color: '#0f766e', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '4px', fontSize: '0.74rem', fontWeight: 700 }}
                          >
                            <QrCode size={13} />
                            <span>QR</span>
                          </button>
                          {canManage && item.status !== 'Retired' && item.status !== 'Lost' && (
                            <button
                              type="button"
                              onClick={() => {
                                setAssignModalItem(item);
                                setAssignEmail(item.assignedTo?.email?.toLowerCase() || '');
                                setAssignNote('');
                                setErrorMsg(null);
                              }}
                              title={item.assignedTo ? 'Reassign asset' : 'Assign to employee'}
                              style={{ height: '30px', padding: '0 9px', borderRadius: '6px', border: '1px solid #bfdbfe', background: '#eff6ff', color: '#1d4ed8', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '4px', fontSize: '0.74rem', fontWeight: 700 }}
                            >
                              <UserPlus size={13} />
                              <span>{item.assignedTo ? 'Reassign' : 'Assign'}</span>
                            </button>
                          )}
                          {canManage && item.assignedTo && (
                            <button
                              type="button"
                              onClick={() => {
                                setReturnModalItem(item);
                                setReturnCondition(item.condition);
                                setReturnNote('');
                                setErrorMsg(null);
                              }}
                              title="Return asset to stock"
                              style={{ height: '30px', padding: '0 9px', borderRadius: '6px', border: '1px solid #fde68a', background: '#fffbeb', color: '#b45309', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '4px', fontSize: '0.74rem', fontWeight: 700 }}
                            >
                              <RotateCcw size={13} />
                              <span>Return</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setHistoryItemId(item.id)}
                            title="View audit history"
                            style={{ width: '30px', height: '30px', padding: 0, borderRadius: '6px', border: '1px solid #e2e8f0', background: '#ffffff', color: '#475569', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                          >
                            <History size={14} />
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title="Edit asset details"
                              style={{ width: '30px', height: '30px', padding: 0, borderRadius: '6px', border: '1px solid #e2e8f0', background: '#ffffff', color: '#334155', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              <Edit3 size={14} />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteAsset(item)}
                              title="Delete asset (CEO / Super Admin only)"
                              style={{ width: '30px', height: '30px', padding: 0, borderRadius: '6px', border: '1px solid #fca5a5', background: '#fef2f2', color: '#dc2626', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Asset Modal */}
      {isAssetModalOpen && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => !saving && setIsAssetModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#ffffff', borderRadius: '16px', width: '100%', maxWidth: '760px', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)' }}
          >
            <div style={{ padding: '1.1rem 1.4rem', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: 0, background: '#ffffff' }}>
              <h2 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: '#0f172a' }}>
                {form.id ? `Edit Asset (${form.assetTag})` : 'Add New Company Asset'}
              </h2>
              <button type="button" onClick={() => setIsAssetModalOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1.25rem 1.4rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              {errorMsg && (
                <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', color: '#b91c1c', padding: '0.65rem 0.85rem', borderRadius: '8px', fontSize: '0.82rem', fontWeight: 600 }}>
                  {errorMsg}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '0.75rem' }}>
                <div>
                  <label className="form-label">Item Name *</label>
                  <input type="text" className="form-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Dell Latitude 5440 Laptop" style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Category *</label>
                  <select className="form-input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as InventoryCategory })} style={{ width: '100%' }}>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                {!form.id && (
                  <div>
                    <label className="form-label">Asset Tag (Auto if blank)</label>
                    <input type="text" className="form-input" value={form.assetTag} onChange={(e) => setForm({ ...form, assetTag: e.target.value })} placeholder="e.g. UG-AST-0001" style={{ width: '100%' }} />
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '0.75rem' }}>
                <div>
                  <label className="form-label">Brand</label>
                  <input type="text" className="form-input" value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="Dell, HP, Apple..." style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Model</label>
                  <input type="text" className="form-input" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Model number" style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Serial / Chassis No.</label>
                  <input type="text" className="form-input" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} placeholder="Serial number" style={{ width: '100%' }} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: '0.75rem' }}>
                <div>
                  <label className="form-label">Quantity</label>
                  <input type="number" min={0} className="form-input" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Unit</label>
                  <input type="text" className="form-input" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="pcs / set / box" style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Condition</label>
                  <select className="form-input" value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value as InventoryCondition })} style={{ width: '100%' }}>
                    {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="form-label">Status</label>
                  <select
                    className="form-input"
                    value={form.status}
                    disabled={form.status === 'Assigned'}
                    onChange={(e) => setForm({ ...form, status: e.target.value as InventoryStatus })}
                    style={{ width: '100%' }}
                  >
                    {STATUSES.filter((s) => s !== 'Assigned' || form.status === 'Assigned').map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '0.75rem' }}>
                <div>
                  <label className="form-label">Location</label>
                  <input type="text" className="form-input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Jaipur HQ / Site Office" style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Department</label>
                  <select className="form-input" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} style={{ width: '100%' }}>
                    <option value="">General / Common</option>
                    {CANONICAL_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>
                {!form.id && (
                  <div>
                    <label className="form-label">Assign Immediately To (Optional)</label>
                    <select className="form-input" value={form.assignedToEmail} onChange={(e) => setForm({ ...form, assignedToEmail: e.target.value })} style={{ width: '100%' }}>
                      <option value="">Keep Available in Stock</option>
                      {activeMembers.map((m) => <option key={m.email} value={m.email.toLowerCase()}>{m.name}</option>)}
                    </select>
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: '0.75rem' }}>
                <div>
                  <label className="form-label">Purchase Date</label>
                  <input type="date" className="form-input" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Unit Cost (₹)</label>
                  <input type="number" min={0} className="form-input" value={form.purchaseCost} onChange={(e) => setForm({ ...form, purchaseCost: e.target.value })} placeholder="0" style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Vendor</label>
                  <input type="text" className="form-input" value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="Supplier name" style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Invoice No.</label>
                  <input type="text" className="form-input" value={form.invoiceNumber} onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })} placeholder="INV-..." style={{ width: '100%' }} />
                </div>
                <div>
                  <label className="form-label">Warranty Expiry</label>
                  <input type="date" className="form-input" value={form.warrantyExpiry} onChange={(e) => setForm({ ...form, warrantyExpiry: e.target.value })} style={{ width: '100%' }} />
                </div>
              </div>

              <div>
                <label className="form-label">Notes</label>
                <textarea className="form-input" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Accessories, warranty terms, maintenance notes..." style={{ width: '100%', resize: 'vertical' }} />
              </div>
            </div>

            <div style={{ padding: '1rem 1.4rem', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', position: 'sticky', bottom: 0, background: '#ffffff' }}>
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => setIsAssetModalOpen(false)}>Cancel</button>
              <button type="button" className="btn-primary" disabled={saving} onClick={() => void handleSaveAsset()} style={{ background: '#0f766e' }}>
                {saving ? 'Saving...' : form.id ? 'Save Changes' : 'Add to Inventory'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assign / Reassign Modal */}
      {assignModalItem && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => !saving && setAssignModalItem(null)}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#ffffff', borderRadius: '14px', width: '100%', maxWidth: '460px', padding: '1.3rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>
                {assignModalItem.assignedTo ? 'Reassign Asset' : 'Assign Asset'} — {assignModalItem.assetTag}
              </h3>
              <button type="button" onClick={() => setAssignModalItem(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}><X size={18} /></button>
            </div>
            <div style={{ fontSize: '0.84rem', color: '#475569' }}>
              <strong>{assignModalItem.name}</strong>
              {assignModalItem.assignedTo ? ` (currently with ${assignModalItem.assignedTo.name})` : ''}
            </div>
            {errorMsg && <div style={{ fontSize: '0.8rem', color: '#b91c1c', fontWeight: 600 }}>{errorMsg}</div>}
            <div>
              <label className="form-label">Select Employee *</label>
              <select className="form-input" value={assignEmail} onChange={(e) => setAssignEmail(e.target.value)} style={{ width: '100%' }}>
                <option value="">Choose employee...</option>
                {activeMembers.map((m) => (
                  <option key={m.email} value={m.email.toLowerCase()}>
                    {m.name} ({m.department})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="form-label">Handover Note (Optional)</label>
              <input type="text" className="form-input" value={assignNote} onChange={(e) => setAssignNote(e.target.value)} placeholder="e.g. Includes charger & laptop bag" style={{ width: '100%' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => setAssignModalItem(null)}>Cancel</button>
              <button type="button" className="btn-primary" disabled={saving} onClick={() => void handleAssignSubmit()}>
                {saving ? 'Assigning...' : 'Confirm Assignment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Return Asset Modal */}
      {returnModalItem && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => !saving && setReturnModalItem(null)}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#ffffff', borderRadius: '14px', width: '100%', maxWidth: '460px', padding: '1.3rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>Return Asset — {returnModalItem.assetTag}</h3>
              <button type="button" onClick={() => setReturnModalItem(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}><X size={18} /></button>
            </div>
            <div style={{ fontSize: '0.84rem', color: '#475569' }}>
              Returning <strong>{returnModalItem.name}</strong> from <strong>{returnModalItem.assignedTo?.name}</strong>.
            </div>
            <div>
              <label className="form-label">Condition on Return</label>
              <select className="form-input" value={returnCondition} onChange={(e) => setReturnCondition(e.target.value as InventoryCondition)} style={{ width: '100%' }}>
                {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '4px' }}>
                Assets marked &ldquo;Needs Repair&rdquo; or &ldquo;Damaged&rdquo; automatically move to Under Maintenance.
              </div>
            </div>
            <div>
              <label className="form-label">Return Notes (Optional)</label>
              <input type="text" className="form-input" value={returnNote} onChange={(e) => setReturnNote(e.target.value)} placeholder="Condition remarks..." style={{ width: '100%' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => setReturnModalItem(null)}>Cancel</button>
              <button type="button" className="btn-primary" disabled={saving} onClick={() => void handleReturnSubmit()} style={{ background: '#b45309' }}>
                {saving ? 'Updating...' : 'Confirm Return'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyItem && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => setHistoryItemId(null)}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#ffffff', borderRadius: '14px', width: '100%', maxWidth: '560px', maxHeight: '80vh', overflowY: 'auto', padding: '1.3rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.7rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>Asset History — {historyItem.assetTag}</h3>
                <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{historyItem.name}</div>
              </div>
              <button type="button" onClick={() => setHistoryItemId(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}><X size={18} /></button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {[...(historyItem.history || [])].reverse().map((h, i) => (
                <div key={i} style={{ padding: '0.7rem 0.9rem', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.82rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontWeight: 700, color: '#0f172a' }}>
                    <span>{h.action}</span>
                    <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 500 }}>{new Date(h.at).toLocaleString()}</span>
                  </div>
                  <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '2px' }}>By {h.by}</div>
                  {h.details && <div style={{ fontSize: '0.78rem', color: '#334155', marginTop: '4px' }}>{h.details}</div>}
                </div>
              ))}
              {(!historyItem.history || historyItem.history.length === 0) && (
                <div style={{ color: '#64748b', fontSize: '0.84rem' }}>No history entries recorded.</div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Asset QR Sticker Modal */}
      {qrModalItem && (
        <AssetQrModal item={qrModalItem} onClose={() => setQrModalItemId(null)} />
      )}

      {/* Bulk Print QR Sheet Modal */}
      {isBulkQrOpen && (
        <BulkQrPrintModal items={filteredItems} onClose={() => setIsBulkQrOpen(false)} />
      )}
    </div>
  );
};
