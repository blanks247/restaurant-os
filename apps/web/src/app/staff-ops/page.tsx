"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { formatCurrency } from "@restaurant-os/utils";
import { AppShell } from "../../components/app-shell";
import { useLocale } from "../../components/locale-provider";
import {
  API_BASE,
  apiRequest,
  ensureActiveOutletId,
  getSessionToken,
} from "../../lib/api";

type TabId = "attendance" | "leaves" | "rosters" | "tasks" | "payroll";

interface AttendanceRow {
  id: string;
  clockInAt: string;
  clockOutAt: string | null;
  workedMinutes: number;
  status: string;
  user: { id: string; fullName: string; email: string };
}

interface LeaveRow {
  id: string;
  leaveType: string;
  fromDate: string;
  toDate: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewNotes?: string | null;
  createdAt?: string;
  user: { id: string; fullName: string; email?: string };
}

interface RosterRow {
  id: string;
  shiftDate: string;
  startTime: string;
  endTime: string;
  roleLabel: string;
  isWeeklyOff?: boolean;
  notes?: string | null;
  user: { id: string; fullName: string };
}

interface TaskRow {
  id: string;
  title: string;
  priority: string;
  status: string;
  assignee: { id: string; fullName: string };
}

interface PayrollRow {
  userId: string;
  fullName: string;
  email: string;
  daysPresent: number;
  workedMinutes: number;
  approvedLeaves: number;
  estimatedPayPaise: string;
}

function getMondayOfWeek(offsetWeeks = 0): Date {
  const now = new Date();
  const day = now.getDay();
  const diff = (day === 0 ? -6 : 1 - day) + offsetWeeks * 7;
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(now.getDate() + diff);
  return monday;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatWorkedHours(minutes: number): string {
  if (!minutes || minutes <= 0) return "In progress";
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hrs}h ${mins}m`;
}

export default function StaffOpsPage() {
  const { t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [tab, setTab] = useState<TabId>("attendance");

  // Attendance state
  const [attendances, setAttendances] = useState<AttendanceRow[]>([]);
  const [activeSession, setActiveSession] = useState<AttendanceRow | null>(null);
  const [lastSessionToday, setLastSessionToday] = useState<AttendanceRow | null>(null);
  const [attDate, setAttDate] = useState("");
  const [attUserId, setAttUserId] = useState("");
  const [attStatus, setAttStatus] = useState("");
  const [attPage, setAttPage] = useState(1);
  const [attTotalPages, setAttTotalPages] = useState(1);
  const [attTotal, setAttTotal] = useState(0);

  // Leave state
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [leaveType, setLeaveType] = useState<"CASUAL" | "SICK" | "EARNED" | "UNPAID">("CASUAL");
  const [leaveFrom, setLeaveFrom] = useState(() => toIsoDate(new Date()));
  const [leaveTo, setLeaveTo] = useState(() => toIsoDate(new Date()));
  const [leaveReason, setLeaveReason] = useState("");
  const [leaveStatusFilter, setLeaveStatusFilter] = useState<string>("ALL");
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");

  // Roster state
  const [rosters, setRosters] = useState<RosterRow[]>([]);
  const [weekOffset, setWeekOffset] = useState(0);
  const [editingRosterId, setEditingRosterId] = useState<string | null>(null);
  const [rosterUserId, setRosterUserId] = useState("");
  const [rosterDate, setRosterDate] = useState(() => toIsoDate(new Date()));
  const [rosterStart, setRosterStart] = useState("09:00");
  const [rosterEnd, setRosterEnd] = useState("17:00");
  const [rosterRole, setRosterRole] = useState("Cashier");
  const [rosterWeeklyOff, setRosterWeeklyOff] = useState(false);

  // Tasks & Payroll
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [payroll, setPayroll] = useState<PayrollRow[]>([]);
  const [staffList, setStaffList] = useState<Array<{ id: string; fullName: string }>>([]);
  const [taskAssigneeId, setTaskAssigneeId] = useState("");
  const [taskTitle, setTaskTitle] = useState("");

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fmt = (p: string) => formatCurrency(Number(p || "0") / 100, "en-IN");

  const loadAttendance = useCallback(
    async (oid: string, pageNum = attPage) => {
      const qs = new URLSearchParams({ outletId: oid, page: String(pageNum), limit: "15" });
      if (attDate) qs.set("date", attDate);
      if (attUserId) qs.set("userId", attUserId);
      if (attStatus) qs.set("status", attStatus);
      const att = await apiRequest<{
        attendances: AttendanceRow[];
        total: number;
        totalPages: number;
        activeSession: AttendanceRow | null;
        lastSessionToday: AttendanceRow | null;
      }>(`/api/v1/staff-ops/attendance?${qs.toString()}`);
      setAttendances(att.attendances);
      setActiveSession(att.activeSession ?? null);
      setLastSessionToday(att.lastSessionToday ?? null);
      setAttTotal(att.total ?? att.attendances.length);
      setAttTotalPages(att.totalPages ?? 1);
    },
    [attDate, attUserId, attStatus, attPage],
  );

  const loadAll = useCallback(
    async (oid: string) => {
      setError("");
      try {
        const [, lv, ros, tsk, pay, stf] = await Promise.all([
          loadAttendance(oid, 1),
          apiRequest<{ leaves: LeaveRow[] }>(`/api/v1/staff-ops/leaves?outletId=${oid}`),
          apiRequest<{ rosters: RosterRow[] }>(`/api/v1/staff-ops/rosters?outletId=${oid}`),
          apiRequest<{ tasks: TaskRow[] }>(`/api/v1/staff-ops/tasks?outletId=${oid}`),
          apiRequest<{ payroll: PayrollRow[] }>(
            `/api/v1/staff-ops/payroll?outletId=${oid}`,
          ).catch(() => ({ payroll: [] })),
          apiRequest<
            Array<{ id: string; fullName: string }> | { staff?: Array<{ id: string; fullName: string }> }
          >(`/api/v1/staff?outletId=${oid}`).catch(() => []),
        ]);
        setLeaves(lv.leaves);
        setRosters(ros.rosters);
        setTasks(tsk.tasks);
        setPayroll(pay.payroll);
        const staffArr = Array.isArray(stf) ? stf : stf.staff ?? [];
        setStaffList(staffArr);
        if (staffArr[0]) {
          setRosterUserId((prev) => prev || staffArr[0].id);
          setTaskAssigneeId((prev) => prev || staffArr[0].id);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load staff operations");
      }
    },
    [loadAttendance],
  );

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await loadAll(oid);
      }
    })();
  }, [loadAll]);

  useEffect(() => {
    if (outletId) void loadAttendance(outletId, attPage);
  }, [outletId, attDate, attUserId, attStatus, attPage, loadAttendance]);

  async function handleClock(action: "clock-in" | "clock-out") {
    if (!outletId) return;
    setError("");
    setNotice("");
    try {
      await apiRequest(`/api/v1/staff-ops/attendance/${action}`, {
        method: "POST",
        body: { outletId },
      });
      setNotice(
        action === "clock-in"
          ? "Clocked in successfully. Your shift timer has started."
          : "Clocked out successfully. Working hours have been recorded.",
      );
      await loadAttendance(outletId, 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action}`);
    }
  }

  async function handleLeaveSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId) return;
    setError("");
    setNotice("");
    try {
      await apiRequest("/api/v1/staff-ops/leaves", {
        method: "POST",
        body: {
          outletId,
          leaveType,
          fromDate: leaveFrom,
          toDate: leaveTo,
          reason: leaveReason,
        },
      });
      setLeaveReason("");
      setNotice("Leave request submitted and added to the Leave Approval Inbox.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Leave request failed");
    }
  }

  async function handleApproveLeave(id: string) {
    setError("");
    try {
      await apiRequest(`/api/v1/staff-ops/leaves/${id}/review`, {
        method: "PATCH",
        body: { status: "APPROVED" },
      });
      setNotice("Leave request approved.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
    }
  }

  async function handleConfirmRejectLeave(id: string) {
    if (rejectionReason.trim().length < 3) {
      setError("Please enter a rejection reason (minimum 3 characters).");
      return;
    }
    setError("");
    try {
      await apiRequest(`/api/v1/staff-ops/leaves/${id}/review`, {
        method: "PATCH",
        body: { status: "REJECTED", reviewNotes: rejectionReason.trim() },
      });
      setRejectingId(null);
      setRejectionReason("");
      setNotice("Leave request rejected with recorded reason.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rejection failed");
    }
  }

  async function handleSaveRoster(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !rosterUserId) return;
    setError("");
    setNotice("");
    try {
      if (editingRosterId) {
        await apiRequest(`/api/v1/staff-ops/rosters/${editingRosterId}`, {
          method: "PATCH",
          body: {
            shiftDate: rosterDate,
            startTime: rosterWeeklyOff ? "00:00" : rosterStart,
            endTime: rosterWeeklyOff ? "00:00" : rosterEnd,
            roleLabel: rosterWeeklyOff ? "Weekly OFF" : rosterRole,
            isWeeklyOff: rosterWeeklyOff,
          },
        });
        setEditingRosterId(null);
        setNotice("Shift roster updated.");
      } else {
        await apiRequest("/api/v1/staff-ops/rosters", {
          method: "POST",
          body: {
            outletId,
            userId: rosterUserId,
            shiftDate: rosterDate,
            startTime: rosterWeeklyOff ? "00:00" : rosterStart,
            endTime: rosterWeeklyOff ? "00:00" : rosterEnd,
            roleLabel: rosterWeeklyOff ? "Weekly OFF" : rosterRole,
            isWeeklyOff: rosterWeeklyOff,
          },
        });
        setNotice(rosterWeeklyOff ? "Weekly OFF assigned." : "Shift scheduled.");
      }
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save shift schedule");
    }
  }

  async function handleDeleteRoster(id: string) {
    setError("");
    try {
      await apiRequest(`/api/v1/staff-ops/rosters/${id}`, { method: "DELETE" });
      if (editingRosterId === id) setEditingRosterId(null);
      setNotice("Shift removed from roster.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete shift");
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !taskAssigneeId) return;
    setError("");
    try {
      await apiRequest("/api/v1/staff-ops/tasks", {
        method: "POST",
        body: {
          outletId,
          assignedToUserId: taskAssigneeId,
          title: taskTitle,
          priority: "NORMAL",
        },
      });
      setTaskTitle("");
      setNotice("Task assigned.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign task");
    }
  }

  async function handleExportPayroll() {
    setError("");
    try {
      const token = getSessionToken();
      const res = await fetch(
        `${API_BASE}/api/v1/staff-ops/payroll/export-csv?outletId=${outletId}`,
        {
          credentials: "include",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(outletId ? { "X-Outlet-Id": outletId } : {}),
          },
        },
      );
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "restaurantos-payroll.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice("Payroll CSV exported.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payroll export failed");
    }
  }

  const pendingLeaves = useMemo(
    () => leaves.filter((l) => l.status === "PENDING"),
    [leaves],
  );
  const filteredHistoryLeaves = useMemo(
    () =>
      leaves.filter(
        (l) => leaveStatusFilter === "ALL" || l.status === leaveStatusFilter,
      ),
    [leaves, leaveStatusFilter],
  );

  // Build 7-day Monday–Sunday calendar columns for Shift Roster
  const weekDays = useMemo(() => {
    const mon = getMondayOfWeek(weekOffset);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(mon);
      d.setDate(mon.getDate() + i);
      return {
        iso: toIsoDate(d),
        label: d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }),
      };
    });
  }, [weekOffset]);

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Header with Smart State-Aware Attendance Button */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t("staffOps.title")}</h1>
            <p className="text-xs text-slate-500">
              Manage daily employee attendance, review leave requests, and plan weekly work shift schedules.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {activeSession ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                  <span className="h-2 w-2 rounded-full bg-emerald-600" />
                  Clocked In since{" "}
                  {new Date(activeSession.clockInAt).toLocaleTimeString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                <button
                  type="button"
                  onClick={() => handleClock("clock-out")}
                  className="min-h-[42px] rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-red-700"
                >
                  {t("staffOps.clockOut")}
                </button>
              </>
            ) : (
              <>
                {lastSessionToday?.clockOutAt && (
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                    Last shift completed ({formatWorkedHours(lastSessionToday.workedMinutes)})
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleClock("clock-in")}
                  className="min-h-[42px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
                >
                  {t("staffOps.clockIn")}
                </button>
              </>
            )}
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          {(
            [
              ["attendance", t("staffOps.tabAttendance")],
              [
                "leaves",
                `${t("staffOps.tabLeaves")}${pendingLeaves.length > 0 ? ` (${pendingLeaves.length} Pending)` : ""}`,
              ],
              ["rosters", t("staffOps.tabRosters")],
              ["tasks", t("staffOps.tabTasks")],
              ["payroll", t("staffOps.tabPayroll")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
                tab === id
                  ? "bg-brand text-white shadow-sm"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* TAB 1: ATTENDANCE MANAGEMENT */}
        {tab === "attendance" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={attDate}
                  onChange={(e) => {
                    setAttDate(e.target.value);
                    setAttPage(1);
                  }}
                  aria-label="Filter attendance by date"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <select
                  value={attUserId}
                  onChange={(e) => {
                    setAttUserId(e.target.value);
                    setAttPage(1);
                  }}
                  aria-label="Filter attendance by employee"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                >
                  <option value="">All Employees</option>
                  {staffList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName}
                    </option>
                  ))}
                </select>
                <select
                  value={attStatus}
                  onChange={(e) => {
                    setAttStatus(e.target.value);
                    setAttPage(1);
                  }}
                  aria-label="Filter attendance by status"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                >
                  <option value="">All Statuses</option>
                  <option value="CLOCKED_IN">Currently Clocked In</option>
                  <option value="CLOCKED_OUT">Clocked Out</option>
                </select>
                {(attDate || attUserId || attStatus) && (
                  <button
                    type="button"
                    onClick={() => {
                      setAttDate("");
                      setAttUserId("");
                      setAttStatus("");
                      setAttPage(1);
                    }}
                    className="text-xs font-semibold text-brand hover:underline"
                  >
                    Clear Filters
                  </button>
                )}
              </div>
              <div className="text-xs text-slate-500">
                Showing {attendances.length} of {attTotal} record(s)
              </div>
            </div>

            {attendances.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                No attendance records found for the selected filters.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-sm">
                {attendances.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-xs"
                  >
                    <div>
                      <span className="text-sm font-bold text-slate-900">
                        {a.user.fullName}
                      </span>{" "}
                      <span
                        className={`ml-2 rounded-full px-2.5 py-0.5 font-semibold ${
                          a.status === "CLOCKED_IN"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {a.status === "CLOCKED_IN" ? "Clocked In" : "Clocked Out"}
                      </span>
                    </div>
                    <div className="text-slate-600">
                      In: {new Date(a.clockInAt).toLocaleString("en-IN")}
                      {a.clockOutAt && (
                        <> · Out: {new Date(a.clockOutAt).toLocaleTimeString("en-IN")}</>
                      )}{" "}
                      · Worked: <strong>{formatWorkedHours(a.workedMinutes)}</strong>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {attTotalPages > 1 && (
              <div className="flex items-center justify-end gap-2 text-xs">
                <button
                  type="button"
                  disabled={attPage <= 1}
                  onClick={() => setAttPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold disabled:opacity-50"
                >
                  Previous
                </button>
                <span className="text-slate-600">
                  Page {attPage} of {attTotalPages}
                </span>
                <button
                  type="button"
                  disabled={attPage >= attTotalPages}
                  onClick={() => setAttPage((p) => Math.min(attTotalPages, p + 1))}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            )}
          </section>
        )}

        {/* TAB 2: LEAVE APPROVAL INBOX & REQUESTS */}
        {tab === "leaves" && (
          <section className="space-y-6">
            {/* Pending Leave Approval Inbox */}
            <div className="rounded-2xl border-2 border-amber-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Leave Approval Inbox ({pendingLeaves.length} Pending)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Review employee leave requests for your outlet. Rejecting a request requires a mandatory reason.
                  </p>
                </div>
              </div>

              {pendingLeaves.length === 0 ? (
                <p className="mt-4 rounded-xl bg-slate-50 p-4 text-center text-xs text-slate-500">
                  All caught up! No pending leave requests awaiting approval.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {pendingLeaves.map((l) => (
                    <div
                      key={l.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">
                              {l.user.fullName}
                            </span>
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-bold text-amber-800">
                              {l.leaveType} LEAVE
                            </span>
                            <span className="text-slate-500">
                              {l.fromDate.slice(0, 10)} → {l.toDate.slice(0, 10)}
                            </span>
                          </div>
                          <p className="text-slate-700">
                            <strong>Reason:</strong> {l.reason}
                          </p>
                          {l.createdAt && (
                            <p className="text-[11px] text-slate-500">
                              Submitted {new Date(l.createdAt).toLocaleString("en-IN")}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleApproveLeave(l.id)}
                            className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(l.id);
                              setRejectionReason("");
                            }}
                            className="rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-50"
                          >
                            Reject
                          </button>
                        </div>
                      </div>

                      {rejectingId === l.id && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                          <input
                            required
                            value={rejectionReason}
                            onChange={(e) => setRejectionReason(e.target.value)}
                            placeholder="Enter mandatory rejection reason (min 3 characters)"
                            className="flex-1 rounded-lg border border-red-300 px-3 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleConfirmRejectLeave(l.id)}
                            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white"
                          >
                            Confirm Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejectingId(null)}
                            className="text-xs font-semibold text-slate-500"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Submit New Leave Request + Leave History */}
            <div className="grid gap-6 lg:grid-cols-12">
              <form
                onSubmit={handleLeaveSubmit}
                className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5"
              >
                <h3 className="text-sm font-bold text-slate-900">Apply for Leave</h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  <select
                    value={leaveType}
                    onChange={(e) =>
                      setLeaveType(
                        e.target.value as "CASUAL" | "SICK" | "EARNED" | "UNPAID",
                      )
                    }
                    className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  >
                    <option value="CASUAL">Casual Leave</option>
                    <option value="SICK">Sick Leave</option>
                    <option value="EARNED">Earned Leave</option>
                    <option value="UNPAID">Unpaid Leave</option>
                  </select>
                  <input
                    type="date"
                    required
                    value={leaveFrom}
                    onChange={(e) => setLeaveFrom(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  />
                  <input
                    type="date"
                    required
                    value={leaveTo}
                    onChange={(e) => setLeaveTo(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
                <textarea
                  required
                  minLength={3}
                  rows={2}
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Reason for leave..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="min-h-[42px] rounded-xl bg-brand px-4 py-2 text-xs font-bold text-white hover:bg-brand-hover"
                >
                  Submit Leave Request
                </button>
              </form>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">Leave History</h3>
                  <select
                    value={leaveStatusFilter}
                    onChange={(e) => setLeaveStatusFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="PENDING">Pending</option>
                    <option value="APPROVED">Approved</option>
                    <option value="REJECTED">Rejected</option>
                  </select>
                </div>
                <div className="divide-y divide-slate-200 text-xs">
                  {filteredHistoryLeaves.map((l) => (
                    <div
                      key={l.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <div>
                        <span className="font-bold text-slate-900">{l.user.fullName}</span>{" "}
                        · {l.leaveType} ({l.fromDate.slice(0, 10)} → {l.toDate.slice(0, 10)})
                        <div className="text-slate-500">{l.reason}</div>
                        {l.reviewNotes && (
                          <div className="text-red-700">Note: {l.reviewNotes}</div>
                        )}
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-bold ${
                          l.status === "APPROVED"
                            ? "bg-emerald-50 text-emerald-700"
                            : l.status === "REJECTED"
                              ? "bg-red-50 text-red-700"
                              : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {l.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: WEEKLY SHIFT ROSTER CALENDAR */}
        {tab === "rosters" && (
          <section className="space-y-5">
            <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-slate-700">
              <strong className="text-slate-900">What is Shift Roster?</strong> Plan each employee&apos;s working hours (e.g., Cashier 09:00–17:00, Chef 10:00–19:00, Waiter 17:00–23:00) and assign Weekly OFF days across the week. Overlapping shifts for the same employee are automatically prevented.
            </div>

            {/* Assign / Edit Shift Form */}
            <form
              onSubmit={handleSaveRoster}
              className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">
                  {editingRosterId ? "Edit Scheduled Shift" : "Assign Shift / Weekly OFF"}
                </h2>
                {editingRosterId && (
                  <button
                    type="button"
                    onClick={() => setEditingRosterId(null)}
                    className="text-xs font-semibold text-slate-500"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                <select
                  value={rosterUserId}
                  onChange={(e) => setRosterUserId(e.target.value)}
                  disabled={Boolean(editingRosterId)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  {staffList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  required
                  value={rosterDate}
                  onChange={(e) => setRosterDate(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="time"
                  disabled={rosterWeeklyOff}
                  value={rosterStart}
                  onChange={(e) => setRosterStart(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:opacity-40"
                />
                <input
                  type="time"
                  disabled={rosterWeeklyOff}
                  value={rosterEnd}
                  onChange={(e) => setRosterEnd(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:opacity-40"
                />
                <input
                  disabled={rosterWeeklyOff}
                  value={rosterWeeklyOff ? "Weekly OFF" : rosterRole}
                  onChange={(e) => setRosterRole(e.target.value)}
                  placeholder="Role (Cashier / Chef / Waiter)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:opacity-40"
                />
                <label className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={rosterWeeklyOff}
                    onChange={(e) => setRosterWeeklyOff(e.target.checked)}
                  />
                  Weekly OFF
                </label>
              </div>
              <button
                type="submit"
                className="rounded-xl bg-brand px-4 py-2 text-xs font-bold text-white hover:bg-brand-hover"
              >
                {editingRosterId ? "Update Shift" : "Assign to Roster"}
              </button>
            </form>

            {/* Weekly Calendar Grid */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Weekly Schedule ({weekDays[0].label} – {weekDays[6].label})
                </h3>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setWeekOffset((w) => w - 1)}
                    className="rounded-lg border border-slate-300 px-3 py-1 font-semibold hover:bg-slate-50"
                  >
                    ← Prev Week
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeekOffset(0)}
                    className="rounded-lg border border-slate-300 px-3 py-1 font-semibold hover:bg-slate-50"
                  >
                    This Week
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeekOffset((w) => w + 1)}
                    className="rounded-lg border border-slate-300 px-3 py-1 font-semibold hover:bg-slate-50"
                  >
                    Next Week →
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50">
                      <th className="p-2.5 font-bold text-slate-700">Employee</th>
                      {weekDays.map((d) => {
                        const workingCount = rosters.filter(
                          (r) => r.shiftDate.slice(0, 10) === d.iso && !r.isWeeklyOff,
                        ).length;
                        return (
                          <th key={d.iso} className="p-2.5 font-bold text-slate-700">
                            <div>{d.label}</div>
                            <div
                              className={`text-[10px] font-semibold ${
                                workingCount === 0 ? "text-amber-600" : "text-emerald-600"
                              }`}
                            >
                              {workingCount === 0
                                ? "Understaffed (0)"
                                : `${workingCount} on duty`}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {staffList.map((emp) => (
                      <tr key={emp.id}>
                        <td className="p-2.5 font-bold text-slate-900">{emp.fullName}</td>
                        {weekDays.map((d) => {
                          const cellRosters = rosters.filter(
                            (r) =>
                              r.user.id === emp.id &&
                              r.shiftDate.slice(0, 10) === d.iso,
                          );
                          return (
                            <td key={d.iso} className="p-2 align-top">
                              {cellRosters.length === 0 ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingRosterId(null);
                                    setRosterUserId(emp.id);
                                    setRosterDate(d.iso);
                                    setRosterWeeklyOff(false);
                                  }}
                                  className="w-full rounded-lg border border-dashed border-slate-200 py-2 text-[11px] text-slate-400 hover:border-brand hover:text-brand"
                                >
                                  + Assign
                                </button>
                              ) : (
                                <div className="space-y-1">
                                  {cellRosters.map((r) => (
                                    <div
                                      key={r.id}
                                      className={`rounded-lg p-1.5 ${
                                        r.isWeeklyOff
                                          ? "bg-slate-100 text-slate-600"
                                          : "bg-orange-50 text-slate-800"
                                      }`}
                                    >
                                      <div className="font-bold">
                                        {r.isWeeklyOff
                                          ? "Weekly OFF"
                                          : `${r.startTime}–${r.endTime}`}
                                      </div>
                                      <div className="text-[10px]">{r.roleLabel}</div>
                                      <div className="mt-1 flex gap-1.5 text-[10px]">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingRosterId(r.id);
                                            setRosterUserId(r.user.id);
                                            setRosterDate(r.shiftDate.slice(0, 10));
                                            setRosterStart(r.startTime);
                                            setRosterEnd(r.endTime);
                                            setRosterRole(r.roleLabel);
                                            setRosterWeeklyOff(Boolean(r.isWeeklyOff));
                                          }}
                                          className="font-semibold text-blue-600 hover:underline"
                                        >
                                          Edit
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteRoster(r.id)}
                                          className="font-semibold text-red-600 hover:underline"
                                        >
                                          Del
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* TAB 4: TASKS */}
        {tab === "tasks" && (
          <section className="space-y-4">
            <form
              onSubmit={handleCreateTask}
              className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <select
                value={taskAssigneeId}
                onChange={(e) => setTaskAssigneeId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
              </select>
              <input
                required
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Assign task (e.g., Clean espresso machine)"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-xs font-bold text-white"
              >
                Assign Task
              </button>
            </form>
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-sm">
              {tasks.map((tk) => (
                <div
                  key={tk.id}
                  className="flex items-center justify-between px-4 py-3 text-xs"
                >
                  <div>
                    <span className="font-bold text-slate-900">{tk.title}</span> ·{" "}
                    <span className="text-slate-500">{tk.assignee.fullName}</span>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold">
                    {tk.status}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* TAB 5: PAYROLL */}
        {tab === "payroll" && (
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Payroll Summary</h2>
              <button
                type="button"
                onClick={handleExportPayroll}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
              >
                Export CSV
              </button>
            </div>
            <div className="divide-y divide-slate-200 text-xs">
              {payroll.map((p) => (
                <div
                  key={p.userId}
                  className="flex flex-wrap items-center justify-between py-3"
                >
                  <div>
                    <span className="font-bold text-slate-900">{p.fullName}</span> ·{" "}
                    {p.daysPresent} days · {formatWorkedHours(p.workedMinutes)}
                  </div>
                  <span className="font-bold text-slate-900">
                    {fmt(p.estimatedPayPaise)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
