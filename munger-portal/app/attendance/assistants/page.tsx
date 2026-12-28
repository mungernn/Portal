"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, Loader2, LogIn, LogOut, UserX, Truck, ScanFace } from "lucide-react";
import { AttendanceHeader } from "@/components/attendance/attendance-header";
import { FaceCaptureDialog } from "@/components/attendance/face-capture-dialog";
import { fetchFaceConfig } from "@/lib/face-attendance-api";
import { useAttendanceGuard } from "@/lib/use-attendance-guard";
import { fetchWardAssistantsToday, markAssistantIn, markAssistantAbsent, markAssistantOut, type WardAssistantToday } from "@/lib/attendance-api";

function statusBadge(status: string | null) {
  if (!status) return null;
  const map: Record<string, { label: string; className: string }> = {
    present: { label: "Present", className: "bg-green-100 text-green-700" },
    half_day: { label: "Half Day", className: "bg-amber-100 text-amber-700" },
    absent_informed: { label: "Absent (Informed)", className: "bg-slate-200 text-slate-700" },
    absent_not_informed: { label: "Absent (Not Informed)", className: "bg-red-100 text-red-700" },
    absent: { label: "Absent", className: "bg-red-100 text-red-700" },
  };
  const entry = map[status];
  if (!entry) return null;
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${entry.className}`}>
      {entry.label}
    </span>
  );
}

export default function DriverSupervisorAssistantAttendancePage() {
  const user = useAttendanceGuard(["driver_supervisor"]);
  const [assistants, setAssistants] = useState<WardAssistantToday[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<number | null>(null);
  // Face attendance: an enrolled person is marked through the camera (face match + head-turn), or by hand with a reason.
  const [faceEnabled, setFaceEnabled] = useState(false);
  const [faceFor, setFaceFor] = useState<{ id: number; name: string; purpose: "in" | "out" } | null>(null);
  useEffect(() => {
    fetchFaceConfig()
      .then((c) => setFaceEnabled(c.enabled))
      .catch(() => setFaceEnabled(false));
  }, []);

  async function loadAssistants() {
    if (!user?.wardId) return;
    try {
      const list = await fetchWardAssistantsToday(user.wardId);
      setAssistants(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the assistant list.");
    }
  }

  useEffect(() => {
    if (!user) return;
    loadAssistants();
    // user is stable after the guard resolves - intentionally not re-running on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  async function handleMarkIn(assistantId: number) {
    const fp = faceEnabled ? assistants?.find((x) => Number(x.assistantId) === Number(assistantId) && x.faceEnrolled) : undefined;
    if (fp) {
      setFaceFor({ id: Number(assistantId), name: fp.name, purpose: "in" });
      return;
    }
    setActingId(assistantId);
    setError(null);
    try {
      await markAssistantIn(assistantId);
      await loadAssistants();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark in-time.");
    } finally {
      setActingId(null);
    }
  }

  async function handleMarkAbsent(assistantId: number, informed: boolean) {
    setActingId(assistantId);
    setError(null);
    try {
      await markAssistantAbsent(assistantId, informed);
      await loadAssistants();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark absence.");
    } finally {
      setActingId(null);
    }
  }

  async function handleMarkOut(assistantId: number) {
    const fp = faceEnabled ? assistants?.find((x) => Number(x.assistantId) === Number(assistantId) && x.faceEnrolled) : undefined;
    if (fp) {
      setFaceFor({ id: Number(assistantId), name: fp.name, purpose: "out" });
      return;
    }
    setActingId(assistantId);
    setError(null);
    try {
      await markAssistantOut(assistantId);
      await loadAssistants();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mark out-time.");
    } finally {
      setActingId(null);
    }
  }

  if (!user) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-slate-400">Loading...</div>;
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <AttendanceHeader user={user} />

      <main className="mx-auto max-w-3xl px-6 py-10">
        <div className="mb-1 flex items-center justify-between">
          <h1 className="text-2xl font-semibold text-slate-900">Today&apos;s Assistant Attendance - {user.wardName}</h1>
          <div className="flex items-center gap-4">
            <Link href="/attendance/drivers" className="inline-flex items-center gap-1.5 text-sm font-medium text-nnm-blue hover:underline">
              <Truck className="h-4 w-4" />
              Driver Attendance
            </Link>
            {faceEnabled && user.role === "driver_supervisor" && (
              <Link href="/attendance/face-attendance" className="inline-flex items-center gap-1.5 text-sm font-medium text-nnm-blue hover:underline">
                <ScanFace className="h-4 w-4" />
                Register faces
              </Link>
            )}
          </div>
        </div>
        <p className="mb-6 text-sm text-slate-500">Mark each assistant in as they arrive, or mark them absent.</p>

        {error && (
          <div role="alert" className="mb-5 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        {!assistants ? (
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading assistants...
          </div>
        ) : assistants.length === 0 ? (
          <p className="text-sm text-slate-400">No assistants on file for your ward yet.</p>
        ) : (
          <div className="space-y-3">
            {assistants.map((a) => (
              <div key={a.assistantId} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{a.name}</span>
                    {faceEnabled && a.faceEnrolled && (
                      <span className="ml-1 inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-nnm-blue">Face</span>
                    )}
                    {statusBadge(a.status)}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    {a.shiftName ?? "No shift assigned"}
                    {a.inTime && ` - In: ${a.inTime}`}
                    {a.outTime && ` - Out: ${a.outTime}`}
                  </div>
                </div>

                <div className="flex gap-2">
                  {!a.status && (
                    <>
                      <button
                        onClick={() => handleMarkIn(a.assistantId)}
                        disabled={actingId === a.assistantId}
                        className="inline-flex items-center gap-1.5 rounded-md bg-nnm-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-nnm-blue-dark disabled:opacity-60"
                      >
                        {actingId === a.assistantId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                        Mark In
                      </button>
                      <button
                        onClick={() => handleMarkAbsent(a.assistantId, true)}
                        disabled={actingId === a.assistantId}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        Absent (Informed)
                      </button>
                      <button
                        onClick={() => handleMarkAbsent(a.assistantId, false)}
                        disabled={actingId === a.assistantId}
                        className="inline-flex items-center gap-1.5 rounded-md border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        Absent (Not Informed)
                      </button>
                    </>
                  )}
                  {a.status && (a.status === "present" || a.status === "half_day") && !a.outTime && (
                    <button
                      onClick={() => handleMarkOut(a.assistantId)}
                      disabled={actingId === a.assistantId}
                      className="inline-flex items-center gap-1.5 rounded-md border border-nnm-blue px-3 py-1.5 text-xs font-semibold text-nnm-blue hover:bg-blue-50 disabled:opacity-60"
                    >
                      {actingId === a.assistantId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
                      Mark Out
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
      {faceFor && (
        <FaceCaptureDialog
          staffId={faceFor.id}
          personType="assistant"
          staffName={faceFor.name}
          purpose={faceFor.purpose}
          onClose={() => {
            setFaceFor(null);
            void loadAssistants();
          }}
          onDone={() => {
            setFaceFor(null);
            void loadAssistants();
          }}
          onManual={async (reason) => {
            if (faceFor.purpose === "in") await markAssistantIn(faceFor.id, reason);
            else await markAssistantOut(faceFor.id, reason);
          }}
        />
      )}
    </div>
  );
}
