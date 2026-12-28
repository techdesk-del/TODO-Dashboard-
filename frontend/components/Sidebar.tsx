'use client';

import React, { useState, useEffect } from 'react';
import { useApp } from '@/context/AppContext';
import { 
  LayoutDashboard, 
  Calendar as CalendarIcon, 
  CheckSquare, 
  Users, 
  ShieldCheck, 
  Sliders, 
  Layers, 
  BookOpen,
  ArrowRight,
  LogIn,
  LogOut,
  Trash2,
  CalendarDays,
  Globe,
  Mic,
  FileText,
  Package
} from 'lucide-react';
import { getTodayStr, getTomorrowStr, formatDateDisplay, formatDateDayMonth, isTaskForDate, getTaskDates } from '@/shared/lib/dateUtils';
import { isCeoUser, isStrictCeo, canAccessWorkflows, canAccessAdminHr, canViewAuditTrail } from '@/shared/lib/rosterData';
import { computeMultiAssigneeStatus } from '@/shared/lib/multiAssignee';
import type { Task } from '@/types';

export const Sidebar: React.FC = () => {
  const {
    selectedDate,
    setSelectedDate,
    viewScope,
    setViewScope,
    activeView,
    setActiveView,
    tasks,
    setSelectedMemberFilter,
    isMobileNavOpen,
    setIsMobileNavOpen,
    clearAllTasks,
    currentUser,
    logoutUser,
    setBannerNotification,
    setIsAuthModalOpen,
    setAuthModalInitialMode,
    setIsCeoVoiceModalOpen,
    refreshFromDB
  } = useApp();

  const closeSidebar = () => setIsMobileNavOpen(false);

  // ── Hydration safety & live midnight rollover clock ──────────────
  const [isMounted, setIsMounted] = useState(false);
  const [, setLiveClockTick] = useState(0);
  useEffect(() => {
    setIsMounted(true);
    const timer = setInterval(() => setLiveClockTick(t => t + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  // Today & Tomorrow dynamic strings
  const todayStr = getTodayStr();
  const tomorrowStr = getTomorrowStr();

  // Dynamic Month & Year Calculation
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth(); // 0-indexed
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const monthName = now.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const monthLabel = now.toLocaleString('en-US', { month: 'short', year: 'numeric' });

  // First day of month (Monday = 0)
  const firstDayRaw = new Date(currentYear, currentMonth, 1).getDay(); // Sunday = 0
  const firstDayIndex = (firstDayRaw + 6) % 7; // Monday = 0, Sunday = 6

  const monthDays = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const isCeo = isMounted && isCeoUser(currentUser);
  const isAdmin = isMounted && (isCeo || currentUser.role === 'ADMIN' || currentUser.role === 'SUPER_ADMIN');
  const isManager = isMounted && (isAdmin || currentUser.role === 'MANAGER');
  const isTalentOrAdmin = isMounted && canAccessAdminHr(currentUser);
  const canViewFlows = isMounted && canAccessWorkflows(currentUser);
  const canAccessAudit = isMounted && canViewAuditTrail(currentUser);

  const isStrictCeoUser = isMounted && isStrictCeo(currentUser);

  const userVisibleTasks = isStrictCeoUser
    ? tasks.filter(t => t.status !== 'Cancelled')
    : tasks.filter(t => {
        if (t.status === 'Cancelled') return false;
        const currentCleanEmail = (currentUser.email || '').toLowerCase().trim();
        const currentCleanName = (currentUser.name || '').toLowerCase().trim();
        const isAssignee = t.assignees?.some(a =>
          a.id === currentUser.id ||
          (a.email && a.email.toLowerCase().trim() === currentCleanEmail) ||
          (a.name && currentCleanName && a.name.toLowerCase().trim() === currentCleanName)
        );
        return Boolean(isAssignee);
      });

  // Filter tasks for today & tomorrow & overdue (Completed deliverables excluded from overdue)
  const isDoneTask = (t: Task) => t.status === 'Done' || computeMultiAssigneeStatus(t).status === 'Done';
  const todayCount = isMounted ? userVisibleTasks.filter(t => isTaskForDate(t, todayStr)).length : 0;
  const tomorrowCount = isMounted ? userVisibleTasks.filter(t => isTaskForDate(t, tomorrowStr)).length : 0;
  const overdueCount = isMounted ? userVisibleTasks.filter(t => {
    if (isDoneTask(t)) return false;
    const effectiveDeadline = (t.dueDate && t.dueDate.trim().length > 0) ? t.dueDate.trim() : t.scheduledDate;
    return Boolean(t.isOverdue || (effectiveDeadline && effectiveDeadline < todayStr));
  }).length : 0;

  const currentYearMonthStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
  const daysWithTasks: Set<number> = isMounted
    ? new Set(
        userVisibleTasks
          .flatMap(t => {
            return getTaskDates(t)
              .map(d => {
                const parts = d.split('-');
                if (parts[0] === String(currentYear) && parts[1] === String(currentMonth + 1).padStart(2, '0')) {
                  return parseInt(parts[2], 10);
                }
                return null;
              })
              .filter((d): d is number => d !== null);
          })
          .filter((d): d is number => d !== null)
      )
    : new Set<number>();

  const selectedParts = selectedDate.split('-');
  const isSelectedThisMonth = selectedParts[0] === String(currentYear) && selectedParts[1] === String(currentMonth + 1).padStart(2, '0');
  const selectedDayNum = isSelectedThisMonth ? parseInt(selectedParts[2], 10) : null;

  const handleDateClick = (day: number) => {
    const dayPadded = day.toString().padStart(2, '0');
    const monthPadded = String(currentMonth + 1).padStart(2, '0');
    const newDate = `${currentYear}-${monthPadded}-${dayPadded}`;
    setSelectedDate(newDate);
    setViewScope('selected');
    if (activeView !== 'workspace' && activeView !== 'calendar') {
      setActiveView('workspace');
    }
  };

  const handleCeoAccessClick = () => {
    if (!isCeo) {
      setBannerNotification({
        message: `Access Denied: The Executive CEO Portal is strictly restricted to Mr. Sukh Sagar Singh Bhati (Founder). You are currently logged in as ${currentUser.name} (${currentUser.designation}).`,
        badge: "Founder Only"
      });
      return;
    }
    setSelectedMemberFilter(null);
    setActiveView('ceo_portal');
    closeSidebar();
  };

  const handleClearData = async () => {
    if (!isCeo) {
      alert("Access Restricted: Only Founder Mr. Sukh Sagar Singh Bhati can clear company deliverables.");
      return;
    }
    const isConfirmed = confirm(
      'Are you sure you want to permanently clear all deliverables?\n\nThis action cannot be undone.'
    );
    if (isConfirmed) {
      await clearAllTasks();
    }
  };

  const isGuest = !isMounted || currentUser.id === 'guest';

  return (
    <>
      {/* Mobile backdrop overlay */}
      <div
        className={`sidebar-backdrop ${isMobileNavOpen ? 'mobile-open' : ''}`}
        onClick={closeSidebar}
        aria-hidden="true"
      />

      <aside 
        className={`app-sidebar ${isMobileNavOpen ? 'mobile-open' : ''}`}
        style={{ paddingTop: 0, marginTop: 0 }}
      >
        {/* Founder Access Portal Card - Gated strictly for CEO */}
        {isCeo && (
          <div 
            className="ceo-access-card"
            onClick={handleCeoAccessClick}
            style={{
              marginTop: 0,
              borderTop: 'none',
              borderLeft: 'none',
              borderRight: 'none',
              borderBottom: activeView === 'ceo_portal' ? '2px solid #d97706' : '1.5px solid #fcd34d',
              borderRadius: '0 0 var(--radius-sm) var(--radius-sm)',
              marginLeft: 'calc(-1 * clamp(0.75rem, 3vw, 1rem))',
              marginRight: 'calc(-1 * clamp(0.75rem, 3vw, 1rem))',
              boxShadow: activeView === 'ceo_portal' ? '0 0 15px rgba(217, 119, 6, 0.45)' : '0 2px 5px rgba(217, 119, 6, 0.08)',
              cursor: 'pointer',
            }}
            title="Click to open Founder Executive Command Center"
          >
            <div className="ceo-title-group">
              
              <span className="ceo-title-text">
                Founder Access
              </span>
            </div>
            <span className="ceo-view-badge">
              Founder View
            </span>
          </div>
        )}

        {/* Calendar Date Picker - Dynamically synchronized to current month */}
        <div className="calendar-widget">
          <div className="calendar-header">
            <span className="calendar-label">Calendar Date Picker</span>
            <span style={{ fontSize: '0.7rem', color: '#2563eb', fontWeight: 700 }}>{monthLabel}</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
            <span className="calendar-month-selector">{monthName}</span>
            <span style={{ fontSize: '0.65rem', background: '#eff6ff', color: '#2563eb', padding: '2px 6px', borderRadius: '4px', fontWeight: 700 }}>
              Live
            </span>
          </div>

          {/* Days of week */}
          <div className="calendar-grid-header">
            <span>Mo</span>
            <span>Tu</span>
            <span>We</span>
            <span>Th</span>
            <span>Fr</span>
            <span>Sa</span>
            <span>Su</span>
          </div>

          {/* Days grid for current month */}
          <div className="calendar-grid-days">
            {/* Previous month padding cells */}
            {Array.from({ length: firstDayIndex }).map((_, idx) => (
              <div key={`pad-${idx}`} className="cal-day-cell other-month">•</div>
            ))}

            {monthDays.map(day => {
              const isSelected = isSelectedThisMonth && day === selectedDayNum;
              const hasTask = daysWithTasks.has(day);
              const dayStrFormatted = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const isToday = dayStrFormatted === todayStr;

              return (
                <div
                  key={day}
                  className={`cal-day-cell ${isSelected ? 'selected' : ''} ${hasTask ? 'has-task' : ''} ${isToday ? 'today-highlight' : ''}`}
                  onClick={() => handleDateClick(day)}
                  style={{
                    fontWeight: isToday ? 800 : isSelected ? 700 : undefined,
                    outline: isToday && !isSelected ? '1.5px solid #2563eb' : undefined,
                    cursor: 'pointer'
                  }}
                  title={isToday ? 'Today' : `Select ${day} ${monthName}`}
                >
                  {day}
                </div>
              );
            })}
          </div>
        </div>

        {/* CEO Voice Assign Task Button (Strictly Mr. Sukh Sagar, directly below Calendar) */}
        {isStrictCeoUser && (
          <button
            type="button"
            onClick={() => {
              setIsCeoVoiceModalOpen(true);
              closeSidebar();
            }}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              padding: '10px 12px',
              marginBottom: '0.75rem',
              borderRadius: '10px',
              border: '1px solid #d97757',
              background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
              color: '#ffffff',
              fontSize: '0.8rem',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 2px 8px rgba(37, 99, 235, 0.25)',
              transition: 'all 0.15s ease',
            }}
            title="Open AI Voice & Text Assistant to assign tasks in real time"
          >
            <Mic size={15} />
            <span>Voice Assign a Task</span>
          </button>
        )}

        {/* Filter Shortcuts: Synchronized to Today, Tomorrow & Pending/Overdue in real time */}
        {(() => {
          const isOverdueActive = viewScope === 'overdue' && activeView === 'workspace';
          const isTodayActive = viewScope === 'selected' && selectedDate === todayStr && activeView === 'workspace';
          const isTomorrowActive = viewScope === 'selected' && selectedDate === tomorrowStr && activeView === 'workspace';
          const isAllActive = isStrictCeoUser
            ? activeView === 'workspace' && !isOverdueActive
            : viewScope === 'all' && activeView === 'workspace';

          return (
            <div className="filter-shortcuts-group">
              <span className="filter-group-heading">Live Date Shortcuts</span>

              <button
                type="button"
                className={`filter-shortcut-btn ${isAllActive ? 'active' : ''}`}
                onClick={() => {
                  setViewScope('all');
                  setActiveView('workspace');
                  void refreshFromDB();
                  closeSidebar();
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Globe size={13} color={isAllActive ? '#2563eb' : '#64748b'} />
                    <span style={{ fontWeight: 700 }}>All Tasks</span>
                  </div>
                  <span style={{ fontSize: '0.68rem', opacity: 0.75 }}>{userVisibleTasks.length} Total Deliverables (All Dates)</span>
                </div>
                <span className="filter-badge-count">{userVisibleTasks.length}</span>
              </button>

              {!isStrictCeoUser && (
                <>
                  <button
                    type="button"
                    className={`filter-shortcut-btn ${isTodayActive ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedDate(todayStr);
                      setViewScope('selected');
                      setActiveView('workspace');
                      void refreshFromDB();
                      closeSidebar();
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                      <span>Today ({formatDateDayMonth(todayStr)})</span>
                      <span style={{ fontSize: '0.68rem', opacity: 0.75 }}>{todayCount} Active Deliverables</span>
                    </div>
                    <span className="filter-badge-count">{todayCount}</span>
                  </button>

                  <button
                    type="button"
                    className={`filter-shortcut-btn ${isTomorrowActive ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedDate(tomorrowStr);
                      setViewScope('selected');
                      setActiveView('workspace');
                      void refreshFromDB();
                      closeSidebar();
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                      <span>Tomorrow ({formatDateDayMonth(tomorrowStr)})</span>
                      <span style={{ fontSize: '0.68rem', opacity: 0.75 }}>{tomorrowCount} Scheduled Deliverables</span>
                    </div>
                    <span className="filter-badge-count">{tomorrowCount}</span>
                  </button>
                </>
              )}

              {overdueCount > 0 && (
                <button
                  type="button"
                  className={`filter-shortcut-btn ${isOverdueActive ? 'active' : ''}`}
                  style={{
                    background: isOverdueActive ? '#ffe4e6' : '#fff1f2',
                    borderColor: isOverdueActive ? '#e11d48' : '#fecdd3',
                    color: '#e11d48'
                  }}
                  onClick={() => {
                    setViewScope('overdue');
                    setActiveView('workspace');
                    void refreshFromDB();
                    closeSidebar();
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                    <span style={{ fontWeight: 800, color: '#be123c' }}>Pending / Overdue</span>
                    <span style={{ fontSize: '0.68rem', color: '#e11d48' }}>{overdueCount} Unfinished Tasks</span>
                  </div>
                  <span className="filter-badge-count" style={{ background: '#e11d48', color: '#ffffff' }}>
                    {overdueCount}
                  </span>
                </button>
              )}
            </div>
          );
        })()}

        {/* Primary Navigation Links */}
        <nav className="sidebar-nav-links">
          <button
            className={`nav-link-item ${activeView === 'company_dashboard' ? 'active' : ''}`}
            onClick={() => { setActiveView('company_dashboard'); closeSidebar(); }}
          >
            <Layers size={16} />
            <span>Live Company Tasks</span>
          </button>

          <button
            className={`nav-link-item ${activeView === 'workspace' ? 'active' : ''}`}
            onClick={() => { setActiveView('workspace'); closeSidebar(); }}
          >
            <CheckSquare size={16} />
            <span>Daily Task Register</span>
          </button>

          <button
            className={`nav-link-item ${activeView === 'calendar' ? 'active' : ''}`}
            onClick={() => { setActiveView('calendar'); closeSidebar(); }}
          >
            <CalendarIcon size={16} />
            <span>Calendar Grid View</span>
          </button>

          <button
            className={`nav-link-item ${activeView === 'mom' ? 'active' : ''}`}
            onClick={() => { setActiveView('mom'); closeSidebar(); }}
          >
            <FileText size={16} />
            <span>Minutes of Meeting</span>
          </button>

          <button
            className={`nav-link-item ${activeView === 'inventory' ? 'active' : ''}`}
            onClick={() => { setActiveView('inventory'); closeSidebar(); }}
          >
            <Package size={16} />
            <span>Internal Inventory</span>
          </button>

          {isCeo && (
            <button
              className={`nav-link-item ${activeView === 'ceo_portal' ? 'active' : ''}`}
              onClick={handleCeoAccessClick}
            >
              <LayoutDashboard size={16} />
              <span>Executive Command Center</span>
            </button>
          )}

          {isTalentOrAdmin && (
            <button
              className={`nav-link-item ${activeView === 'admin_hr' ? 'active' : ''}`}
              onClick={() => { setActiveView('admin_hr'); closeSidebar(); }}
            >
              <Users size={16} />
              <span>Admin & HR Portal</span>
            </button>
          )}

          {isManager && (
            <button
              className={`nav-link-item ${activeView === 'team_view' ? 'active' : ''}`}
              onClick={() => { setActiveView('team_view'); closeSidebar(); }}
            >
              <Layers size={16} />
              <span>Manager "My Team"</span>
            </button>
          )}

          {/* Immutable Audit Log strictly restricted to CEO Sir & Aakash Das */}
          {canAccessAudit && (
            <button
              className={`nav-link-item ${activeView === 'audit_trail' ? 'active' : ''}`}
              onClick={() => { setActiveView('audit_trail'); closeSidebar(); }}
            >
              <ShieldCheck size={16} />
              <span>Audit Log</span>
            </button>
          )}

          {isAdmin && (
            <button
              className={`nav-link-item ${activeView === 'system_config' ? 'active' : ''}`}
              onClick={() => { setActiveView('system_config'); closeSidebar(); }}
            >
              <Sliders size={16} />
              <span>System Config</span>
            </button>
          )}
        </nav>

        {/* Clear Data & Authentication Actions */}
        <div style={{
          marginTop: 'auto',
          padding: '0.75rem 0',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.5rem'
        }}>
          {isGuest ? (
            <button
              className="btn-primary"
              style={{ width: '100%', justifyContent: 'center', fontSize: '0.75rem', gap: '6px' }}
              onClick={() => { setAuthModalInitialMode('LOGIN'); setIsAuthModalOpen(true); closeSidebar(); }}
            >
              <LogIn size={14} />
              <span>Employee Sign In</span>
            </button>
          ) : !isCeo ? (
            /* Non-CEO Users (Employees, Managers & Admins): Strictly no switch button, only direct Log Out */
            <button
              className="btn-secondary"
              style={{ width: '100%', justifyContent: 'center', fontSize: '0.75rem', gap: '6px', color: '#dc2626', borderColor: '#fca5a5' }}
              onClick={() => { logoutUser(); closeSidebar(); }}
              title="Sign out of current account"
            >
              <LogOut size={13} />
              <span>Log Out</span>
            </button>
          ) : (
            /* Strictly CEO / Director Leadership: Switch & Log Out options */
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              <button
                className="btn-secondary"
                style={{ flex: 1, justifyContent: 'center', fontSize: '0.72rem', gap: '4px' }}
                onClick={() => { setAuthModalInitialMode('LOGIN'); setIsAuthModalOpen(true); closeSidebar(); }}
                title="Switch login credentials"
              >
                <LogIn size={12} />
                <span>Switch</span>
              </button>
              <button
                className="btn-secondary"
                style={{ flex: 1, justifyContent: 'center', fontSize: '0.72rem', gap: '4px', color: '#dc2626', borderColor: '#fca5a5' }}
                onClick={() => { logoutUser(); closeSidebar(); }}
                title="Sign out of current account"
              >
                <LogOut size={12} />
                <span>Log Out</span>
              </button>
            </div>
          )}


          {/* Clear All Data Button (Strictly Founder Mr. Sukh Sagar Singh Bhati Only) */}
          {isCeo && (
            <button
              className="btn-secondary"
              style={{ width: '100%', justifyContent: 'center', fontSize: '0.72rem', color: '#dc2626', borderColor: '#fca5a5', background: '#fef2f2', gap: '6px' }}
              onClick={handleClearData}
              title="Permanently clear all tasks (Founder access only)"
            >
              <Trash2 size={13} color="#dc2626" />
              <span>Clear All Data ({tasks.length})</span>
            </button>
          )}
        </div>
      </aside>
    </>
  );
};
