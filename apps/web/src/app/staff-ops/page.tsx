"use client";

import React, { useCallback, useEffect, useState } from "react";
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
  status: string;
  user: { id: string; fullName: string };
}

interface RosterRow {
  id: string;
  shiftDate: string;
  startTime: string;
  endTime: string;
  roleLabel: string;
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

export default function StaffOpsPage() {
  const { locale, t } = useLocale();
  const [outletId, setOutletId] = useState("");
  const [tab, setTab] = useState<TabId>("attendance");
  const [attendances, setAttendances] = useState<AttendanceRow[]>([]);
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [rosters, setRosters] = useState<RosterRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [payroll, setPayroll] = useState<PayrollRow[]>([]);
  const [staffList, setStaffList] = useState<Array<{ id: string; fullName: string }>>([]);

  // Forms
  const [leaveReason, setLeaveReason] = useState("");
  const [leaveDate, setLeaveDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedUserId, setSelectedUserId] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [rosterRole, setRosterRole] = useState("Cashier");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fmt = (p: string) => formatCurrency(Number(p || "0") / 100, locale);

  const loadAll = useCallback(async (oid: string) => {
    setError("");
    try {
      const [att, lv, ros, tsk, pay, stf] = await Promise.all([
        apiRequest<{ attendances: AttendanceRow[] }>(`/api/v1/staff-ops/attendance?outletId=${oid}`),
        apiRequest<{ leaves: LeaveRow[] }>(`/api/v1/staff-ops/leaves?outletId=${oid}`),
        apiRequest<{ rosters: RosterRow[] }>(`/api/v1/staff-ops/rosters?outletId=${oid}`),
        apiRequest<{ tasks: TaskRow[] }>(`/api/v1/staff-ops/tasks?outletId=${oid}`),
        apiRequest<{ payroll: PayrollRow[] }>(`/api/v1/staff-ops/payroll?outletId=${oid}`).catch(
          () => ({ payroll: [] }),
        ),
        apiRequest<Array<{ id: string; fullName: string }> | { staff?: Array<{ id: string; fullName: string }> }>(
          `/api/v1/staff?outletId=${oid}`,
        ).catch(() => []),
      ]);
      setAttendances(att.attendances);
      setLeaves(lv.leaves);
      setRosters(ros.rosters);
      setTasks(tsk.tasks);
      setPayroll(pay.payroll);
      const staffArr = Array.isArray(stf) ? stf : stf.staff ?? [];
      setStaffList(staffArr);
      if (staffArr[0]) setSelectedUserId((prev) => prev || staffArr[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load staff operations");
    }
  }, []);

  useEffect(() => {
    (async () => {
      const oid = await ensureActiveOutletId();
      if (oid) {
        setOutletId(oid);
        await loadAll(oid);
      }
    })();
  }, [loadAll]);

  async function handleClock(action: "clock-in" | "clock-out") {
    if (!outletId) return;
    setError("");
    try {
      await apiRequest(`/api/v1/staff-ops/attendance/${action}`, {
        method: "POST",
        body: { outletId },
      });
      setNotice(action === "clock-in" ? "Clocked in successfully." : "Clocked out successfully.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action}`);
    }
  }

  async function handleLeaveSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId) return;
    setError("");
    try {
      await apiRequest("/api/v1/staff-ops/leaves", {
        method: "POST",
        body: {
          outletId,
          leaveType: "CASUAL",
          fromDate: leaveDate,
          toDate: leaveDate,
          reason: leaveReason,
        },
      });
      setLeaveReason("");
      setNotice("Leave request submitted.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Leave request failed");
    }
  }

  async function handleReviewLeave(id: string, status: "APPROVED" | "REJECTED") {
    setError("");
    try {
      await apiRequest(`/api/v1/staff-ops/leaves/${id}/review`, {
        method: "PATCH",
        body: { status },
      });
      setNotice(`Leave ${status.toLowerCase()}.`);
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review failed");
    }
  }

  async function handleCreateRoster(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !selectedUserId) return;
    setError("");
    try {
      await apiRequest("/api/v1/staff-ops/rosters", {
        method: "POST",
        body: {
          outletId,
          userId: selectedUserId,
          shiftDate: leaveDate,
          startTime: "09:00",
          endTime: "18:00",
          roleLabel: rosterRole,
        },
      });
      setNotice("Shift scheduled.");
      await loadAll(outletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to schedule shift");
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !selectedUserId) return;
    setError("");
    try {
      await apiRequest("/api/v1/staff-ops/tasks", {
        method: "POST",
        body: {
          outletId,
          assignedToUserId: selectedUserId,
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
      a.download = `restaurantos-payroll.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice("Payroll CSV exported.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payroll export failed");
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">{t("staffOps.title")}</h1>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleClock("clock-in")}
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white"
            >
              {t("staffOps.clockIn")}
            </button>
            <button
              type="button"
              onClick={() => handleClock("clock-out")}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700"
            >
              {t("staffOps.clockOut")}
            </button>
          </div>
        </div>

        {notice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          {(
            [
              ["attendance", t("staffOps.tabAttendance")],
              ["leaves", t("staffOps.tabLeaves")],
              ["rosters", t("staffOps.tabRosters")],
              ["tasks", t("staffOps.tabTasks")],
              ["payroll", t("staffOps.tabPayroll")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
                tab === id
                  ? "bg-brand text-white"
                  : "bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "attendance" && (
          <div className="space-y-2">
            {attendances.map((a) => (
              <div
                key={a.id}
                className="flex flex-wrap items-center justify-between rounded-xl border border-slate-200 bg-white p-4 text-xs"
              >
                <div>
                  <span className="font-bold text-slate-900">{a.user.fullName}</span> ·{" "}
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold">{a.status}</span>
                </div>
                <div className="text-slate-600">
                  In: {a.clockInAt.slice(0, 16).replace("T", " ")} · Worked:{" "}
                  <strong>{a.workedMinutes} mins</strong>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "leaves" && (
          <div className="space-y-4">
            <form
              onSubmit={handleLeaveSubmit}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-3"
            >
              <input
                type="date"
                value={leaveDate}
                onChange={(e) => setLeaveDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                placeholder="Reason for leave"
                value={leaveReason}
                onChange={(e) => setLeaveReason(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                {t("staffOps.requestLeave")}
              </button>
            </form>
            <div className="space-y-2">
              {leaves.map((l) => (
                <div
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4 text-xs"
                >
                  <div>
                    <span className="font-bold">{l.user.fullName}</span> · {l.leaveType} (
                    {l.fromDate.slice(0, 10)}) · {l.reason}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold">
                      {l.status}
                    </span>
                    {l.status === "PENDING" && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleReviewLeave(l.id, "APPROVED")}
                          className="rounded bg-emerald-600 px-2 py-1 font-semibold text-white"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewLeave(l.id, "REJECTED")}
                          className="rounded border border-red-300 px-2 py-1 font-semibold text-red-700"
                        >
                          Reject
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "rosters" && (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateRoster}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"
            >
              <select
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={leaveDate}
                onChange={(e) => setLeaveDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                placeholder="Role Label"
                value={rosterRole}
                onChange={(e) => setRosterRole(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                {t("staffOps.addRoster")}
              </button>
            </form>
            <div className="space-y-2">
              {rosters.map((r) => (
                <div
                  key={r.id}
                  className="flex justify-between rounded-xl border border-slate-200 bg-white p-3 text-xs"
                >
                  <span className="font-bold">
                    {r.user.fullName} ({r.roleLabel})
                  </span>
                  <span>
                    {r.shiftDate.slice(0, 10)} · {r.startTime}–{r.endTime}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "tasks" && (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateTask}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-3"
            >
              <select
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Task title (e.g. Sanitize espresso machine)"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
              >
                {t("staffOps.addTask")}
              </button>
            </form>
            <div className="space-y-2">
              {tasks.map((tk) => (
                <div
                  key={tk.id}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3 text-xs"
                >
                  <span>
                    <strong>{tk.title}</strong> · {tk.assignee.fullName}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/v1/staff-ops/tasks/${tk.id}/status`, {
                        method: "PATCH",
                        body: { status: tk.status === "DONE" ? "TODO" : "DONE" },
                      });
                      await loadAll(outletId);
                    }}
                    className="rounded border border-slate-300 px-2 py-1 font-semibold"
                  >
                    {tk.status}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "payroll" && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Monthly Attendance & Payroll</h2>
              <button
                type="button"
                onClick={handleExportPayroll}
                className="rounded-lg border border-brand px-3 py-1.5 text-xs font-semibold text-brand"
              >
                {t("staffOps.exportPayroll")}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Employee</th>
                    <th className="px-3 py-2">Days Present</th>
                    <th className="px-3 py-2">Worked Mins</th>
                    <th className="px-3 py-2">Approved Leaves</th>
                    <th className="px-3 py-2">Estimated Pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payroll.map((p) => (
                    <tr key={p.userId}>
                      <td className="px-3 py-2 font-bold">{p.fullName}</td>
                      <td className="px-3 py-2">{p.daysPresent}</td>
                      <td className="px-3 py-2">{p.workedMinutes}</td>
                      <td className="px-3 py-2">{p.approvedLeaves}</td>
                      <td className="px-3 py-2 font-semibold">{fmt(p.estimatedPayPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
