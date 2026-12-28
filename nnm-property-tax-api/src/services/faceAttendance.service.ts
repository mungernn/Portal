import { isTotoLabel } from "../utils/totoVehicle";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pool } from "../config/db";
import { env } from "../config/env";
import { ApiError } from "../utils/ApiError";
import { istDateString } from "../utils/istDate";
import { fieldStaffRepository } from "../repositories/fieldStaff.repository";
import { fieldStaffAttendanceRepository } from "../repositories/fieldStaffAttendance.repository";
import { markStaffIn, markStaffOut } from "./fieldStaffAttendance.service";
import { fieldDriverRepository } from "../repositories/fieldDriver.repository";
import { fieldAssistantRepository } from "../repositories/fieldAssistant.repository";
import { fieldDriverAttendanceRepository } from "../repositories/fieldDriverAttendance.repository";
import { fieldAssistantAttendanceRepository } from "../repositories/fieldAssistantAttendance.repository";
import { assertWardAccess as assertDriverAccess, markDriverIn, markDriverOut } from "./fieldDriverAttendance.service";
import { assertWardAccess as assertAssistantAccess, markAssistantIn, markAssistantOut } from "./fieldAssistantAttendance.service";
import { addExample, deleteExample, deleteSubject, DET_PROB_TURNED, recognizeTop, verifyAgainst, type FaceResult } from "./compreface";
import type { AttendanceRole, AttendanceTokenPayload } from "../types/attendance.types";

/**
 * Face-verified attendance for Safai field staff, and (Dec 2026, migration 223) drivers and their assistants. Every
 * face table carries a person_type ('staff' | 'driver' | 'assistant'); staff_id is the id in that person's own table.
 * Drivers / assistants are marked by whoever marks them by hand (Driver Supervisor; ward Jamadar for Toto vehicles;
 * Attendance Admin) and enrolled by the same officers as Safai staff.
 *
 * Marking: the Jamadar (own ward), Sanitation Prabhari or APSWMO selects the worker and photographs them twice -
 * once looking straight, once with the head turned the way the server asked (random left/right, single-use,
 * 2-minute challenge). Both photos must match the worker's enrolled face 1:1, and the head must actually have
 * turned: a held-up photo or a phone screen showing a still picture cannot do that on demand.
 *
 * Enrolment: by Sanitation Prabhari / APSWMO / Sanitation Officer / Attendance Admin only - not the Jamadar who
 * marks the same worker every day - with the same liveness check, a recorded consent, and a check that the face is
 * not already enrolled as a different worker.
 *
 * An enrolled worker can still be marked by hand (face server down, injury, poor light), but only with a written
 * reason; those marks are flagged for officer review. Workers not yet enrolled are marked by hand as before.
 */

export const FACE_MARK_ROLES: AttendanceRole[] = ["jamadar", "driver_supervisor", "sanitation_prabhari", "apswmo", "attendance_admin"];

export type PersonType = "staff" | "driver" | "assistant";
export const PERSON_TYPES: PersonType[] = ["staff", "driver", "assistant"];
const PERSON_LABEL: Record<PersonType, string> = { staff: "worker", driver: "driver", assistant: "assistant" };
/** Who registers faces. The Driver Supervisor registers drivers and assistants only - those he marks (his ward, not Toto). */
export const FACE_ENROL_ROLES: AttendanceRole[] = ["sanitation_prabhari", "apswmo", "attendance_admin", "driver_supervisor"];
export const FACE_REVIEW_ROLES: AttendanceRole[] = ["apswmo", "sanitation_prabhari", "attendance_admin"];

const CHALLENGE_TTL_MS = 2 * 60 * 1000;
/** Registration: the consent is read out first, so the photo session stays open longer. */
const ENROL_CHALLENGE_TTL_MS = 10 * 60 * 1000;
/** Registration: one tap sends up to this many frames; every usable one is kept. */
const MAX_ENROL_FRAMES = 3;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;

export function faceConfig() {
  return { enabled: env.FACE_ATTENDANCE_ENABLED };
}

function assertEnabled(): void {
  if (!env.FACE_ATTENDANCE_ENABLED) throw ApiError.badRequest("Face attendance is not switched on.");
}

interface EnrolmentRow {
  id: string;
  staff_id: string;
  subject: string;
  image_ids: string[];
  photo_path: string | null;
  enrolled_by_username: string;
  enrolled_at: Date;
}

async function activeEnrolment(staffId: number, type: PersonType = "staff"): Promise<EnrolmentRow | null> {
  const { rows } = await pool.query<EnrolmentRow>(`SELECT * FROM face_enrolments WHERE person_type = $2 AND staff_id = $1 AND active`, [staffId, type]);
  return rows[0] ?? null;
}

/** Ids of workers / drivers / assistants (of a ward, or all) with an active face enrolment. */
export async function enrolledStaffIds(wardId?: number, type: PersonType = "staff"): Promise<Set<number>> {
  const { rows } = await pool.query<{ staff_id: string }>(
    `SELECT e.staff_id FROM face_enrolments e JOIN face_people s ON s.person_type = e.person_type AND s.id = e.staff_id
      WHERE e.active AND e.person_type = $2 AND ($1::bigint IS NULL OR s.ward_id = $1)`,
    [wardId ?? null, type],
  );
  return new Set(rows.map((r) => Number(r.staff_id)));
}

interface Person {
  id: number;
  name: string;
  ward_id: number | null;
  suspended: boolean;
}

/**
 * The person being marked or enrolled, with the same access rules as marking by hand: Safai staff - not the Driver
 * Supervisor, the Jamadar only in his ward; drivers / assistants - the Driver Supervisor, or the ward Jamadar for Toto
 * vehicles (enrolment by the officers, any ward).
 */
async function loadPerson(user: AttendanceTokenPayload, type: PersonType, id: number, forEnrol = false): Promise<Person> {
  if (type === "staff") {
    const staff = await fieldStaffRepository.findById(id);
    if (!staff || !staff.active) throw ApiError.notFound("Worker not found.");
    if (user.role === "driver_supervisor") throw new ApiError(403, "The Driver Supervisor marks drivers and assistants only.");
    if (user.role === "jamadar" && Number(user.wardId) !== Number(staff.ward_id)) throw ApiError.badRequest("This worker is not in your ward.");
    return { id, name: staff.name, ward_id: staff.ward_id === null ? null : Number(staff.ward_id), suspended: Boolean(staff.suspended) };
  }
  if (type === "driver") {
    const d = await fieldDriverRepository.findById(id);
    if (!d || !d.active) throw ApiError.notFound("Driver not found.");
    // Marking - and the Driver Supervisor's registration - follow the driver marking rules.
    if (!forEnrol || user.role === "driver_supervisor") await assertDriverAccess(user, d);
    return { id, name: d.name, ward_id: d.ward_id === null ? null : Number(d.ward_id), suspended: false };
  }
  const a = await fieldAssistantRepository.findById(id);
  if (!a || !a.active) throw ApiError.notFound("Assistant not found.");
  if (!forEnrol || user.role === "driver_supervisor") await assertAssistantAccess(user, a);
  return { id, name: a.name, ward_id: a.ward_id === null ? null : Number(a.ward_id), suspended: false };
}

async function todaysRecord(type: PersonType, id: number): Promise<{ out_time: unknown } | null> {
  const d = istDateString();
  if (type === "driver") return fieldDriverAttendanceRepository.findForDriverOnDate(id, d);
  if (type === "assistant") return fieldAssistantAttendanceRepository.findForAssistantOnDate(id, d);
  return fieldStaffAttendanceRepository.findForStaffOnDate(id, d);
}

function markIn(user: AttendanceTokenPayload, type: PersonType, id: number) {
  return type === "driver" ? markDriverIn(user, id) : type === "assistant" ? markAssistantIn(user, id) : markStaffIn(user, id);
}
function markOut(user: AttendanceTokenPayload, type: PersonType, id: number) {
  return type === "driver" ? markDriverOut(user, id) : type === "assistant" ? markAssistantOut(user, id) : markStaffOut(user, id);
}

function decodeImage(b64: string, label: string): Buffer {
  const clean = b64.replace(/^data:image\/[a-z]+;base64,/, "");
  const buf = Buffer.from(clean, "base64");
  if (buf.length < 2000) throw ApiError.badRequest(`The ${label} photo is empty or too small. Take it again.`);
  if (buf.length > MAX_IMAGE_BYTES) throw ApiError.badRequest(`The ${label} photo is too large.`);
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw ApiError.badRequest(`The ${label} photo must be a JPEG from the camera.`);
  return buf;
}

async function savePhoto(kind: "punch" | "enrol", staffId: number, buf: Buffer): Promise<string> {
  const day = istDateString();
  const rel = path.join("face", kind, day, `${staffId}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.jpg`);
  const full = path.join(env.PHOTO_UPLOAD_DIR, rel);
  await fs.promises.mkdir(path.dirname(full), { recursive: true });
  await fs.promises.writeFile(full, buf);
  return rel;
}

export async function readPhotoDataUrl(rel: string | null): Promise<string | null> {
  if (!rel) return null;
  const root = path.resolve(env.PHOTO_UPLOAD_DIR);
  const full = path.resolve(root, rel);
  if (!full.startsWith(root + path.sep)) return null;
  try {
    return `data:image/jpeg;base64,${(await fs.promises.readFile(full)).toString("base64")}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------- challenge

export async function createChallenge(user: AttendanceTokenPayload, staffId: number, purpose: "in" | "out" | "enrol", type: PersonType = "staff") {
  assertEnabled();
  if (purpose === "enrol" ? !FACE_ENROL_ROLES.includes(user.role) : !FACE_MARK_ROLES.includes(user.role)) {
    throw new ApiError(403, purpose === "enrol" ? "Your login cannot enrol faces." : "Your login cannot mark face attendance.");
  }
  const staff = await loadPerson(user, type, staffId, purpose === "enrol");
  if (purpose !== "enrol") {
    if (!(await activeEnrolment(staffId, type))) {
      throw ApiError.badRequest(`This ${PERSON_LABEL[type]}'s face is not enrolled yet. Mark manually, and ask the Prabhari/APSWMO to enrol the face.`);
    }
    // Fail early (before taking photos) when the mark itself would be refused.
    const rec = await todaysRecord(type, staffId);
    if (purpose === "in" && rec) throw ApiError.badRequest("Attendance already marked for today.");
    if (purpose === "out" && !rec) throw ApiError.badRequest("Mark in-time first.");
    if (purpose === "out" && rec?.out_time) throw ApiError.badRequest("Out-time already marked.");
    if (staff.suspended && purpose === "in") throw ApiError.badRequest("This worker is suspended - attendance cannot be marked.");
  }
  const id = crypto.randomUUID();
  const direction = crypto.randomInt(0, 2) === 0 ? "left" : "right";
  const expiresAt = new Date(Date.now() + (purpose === "enrol" ? ENROL_CHALLENGE_TTL_MS : CHALLENGE_TTL_MS));
  await pool.query(
    `INSERT INTO face_challenges (id, username, staff_id, purpose, direction, expires_at, person_type) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, user.username, staffId, purpose, direction, expiresAt, type],
  );
  return { challengeId: id, direction, expiresAt: expiresAt.toISOString(), staffName: staff.name };
}

async function claimChallenge(user: AttendanceTokenPayload, challengeId: string, purpose: "punch" | "enrol") {
  const { rows } = await pool.query<{ staff_id: string; purpose: "in" | "out" | "enrol"; direction: "left" | "right"; person_type: PersonType }>(
    `UPDATE face_challenges SET used_at = now()
      WHERE id = $1 AND username = $2 AND used_at IS NULL AND expires_at > now()
        AND (CASE WHEN $3 = 'enrol' THEN purpose = 'enrol' ELSE purpose IN ('in', 'out') END)
      RETURNING staff_id, purpose, direction, person_type`,
    [challengeId, user.username, purpose],
  );
  if (!rows[0]) throw ApiError.badRequest("This photo session has expired or was already used. Start again.");
  return { staffId: Number(rows[0].staff_id), action: rows[0].purpose, direction: rows[0].direction, type: rows[0].person_type };
}

// ---------------------------------------------------------------------------------------------- liveness

interface LivenessOutcome {
  ok: boolean;
  reason: string | null;
  similarityFront: number | null;
  similarityTurn: number | null;
  yawFront: number | null;
  yawTurn: number | null;
}

function single(faces: FaceResult[], label: string): FaceResult | string {
  if (faces.length === 0)
    return label === "second"
      ? "No face found in the second photo - turn the head only part-way (both eyes still visible), not fully sideways, and keep the face in the frame."
      : `No face found in the ${label} photo.`;
  if (faces.length > 1) return `More than one face in the ${label} photo - only the worker should be in the frame.`;
  const f = faces[0]!;
  if (f.yaw == null) {
    console.error("[face] CompreFace reply has no pose - enable the 'pose' face plugin (see FACE_ATTENDANCE_SETUP.md)");
    return "Face server is missing the head-pose plugin - inform the Attendance Admin.";
  }
  return f;
}

/** Judges a straight + turned photo pair already matched against an example. */
function judge(front: FaceResult, turn: FaceResult, direction: "left" | "right", requireMatch: boolean): LivenessOutcome {
  const out: LivenessOutcome = {
    ok: false,
    reason: null,
    similarityFront: front.similarity,
    similarityTurn: turn.similarity,
    yawFront: front.yaw,
    yawTurn: turn.yaw,
  };
  const yf = front.yaw ?? 0;
  const yt = turn.yaw ?? 0;
  if (requireMatch && (front.similarity ?? 0) < env.FACE_MATCH_THRESHOLD) out.reason = "Face does not match the enrolled worker.";
  else if (requireMatch && (turn.similarity ?? 0) < env.FACE_MATCH_THRESHOLD_TURNED) out.reason = "Head-turned photo does not match the enrolled worker.";
  else if (Math.abs(yf) > env.FACE_FRONT_MAX_YAW)
    out.reason = `In the first photo the worker must look straight at the camera (head measured ${Math.round(Math.abs(yf))}° to one side; up to ${env.FACE_FRONT_MAX_YAW}° allowed). Hold the phone straight in front of the face.`;
  else if (Math.abs(yt - yf) < env.FACE_TURN_MIN_YAW)
    out.reason = `Head was not turned ${direction} enough in the second photo (turned ${Math.round(Math.abs(yt - yf))}°, needs ${env.FACE_TURN_MIN_YAW}°) - liveness check.`;
  else if (env.FACE_YAW_SIGN !== 0 && Math.sign(yt - yf) * env.FACE_YAW_SIGN !== (direction === "left" ? 1 : -1)) {
    out.reason = `Head was turned the wrong way - the worker had to turn ${direction} (liveness check).`;
  } else out.ok = true;
  if (!out.ok) console.warn(`[face] check failed: yawFront=${yf.toFixed(1)} yawTurn=${yt.toFixed(1)} asked=${direction} - ${out.reason}`);
  return out;
}

// ---------------------------------------------------------------------------------------------- punch

export async function facePunch(user: AttendanceTokenPayload, challengeId: string, frontB64: string, turnB64: string) {
  assertEnabled();
  const front = decodeImage(frontB64, "first");
  const turn = decodeImage(turnB64, "second");
  const ch = await claimChallenge(user, challengeId, "punch");
  const action = ch.action as "in" | "out";
  const staff = await loadPerson(user, ch.type, ch.staffId);
  const enrol = await activeEnrolment(ch.staffId, ch.type);
  if (!enrol) throw ApiError.badRequest(`This ${PERSON_LABEL[ch.type]}'s face is not enrolled.`);

  let verdict: LivenessOutcome;
  if (crypto.createHash("sha256").update(front).digest("hex") === crypto.createHash("sha256").update(turn).digest("hex")) {
    verdict = { ok: false, reason: "The two photos are identical - take a fresh second photo with the head turned.", similarityFront: null, similarityTurn: null, yawFront: null, yawTurn: null };
  } else {
    // Straight photo against every stored example; the turned one against the best match.
    let best: { id: string; r: FaceResult } | null = null;
    let problem: string | null = null;
    for (const id of enrol.image_ids) {
      const f = single(await verifyAgainst(id, front), "first");
      if (typeof f === "string") {
        problem = f;
        break;
      }
      if (!best || (f.similarity ?? 0) > (best.r.similarity ?? 0)) best = { id, r: f };
    }
    if (problem || !best) {
      verdict = { ok: false, reason: problem ?? "No enrolled photo to compare with.", similarityFront: null, similarityTurn: null, yawFront: null, yawTurn: null };
    } else {
      const t = single(await verifyAgainst(best.id, turn, DET_PROB_TURNED), "second");
      verdict = typeof t === "string"
        ? { ok: false, reason: t, similarityFront: best.r.similarity, similarityTurn: null, yawFront: best.r.yaw, yawTurn: null }
        : judge(best.r, t, ch.direction, true);
    }
  }

  const photoPath = await savePhoto("punch", ch.staffId, front);
  let marked: { inTime?: string; outTime?: string; status?: string } | null = null;
  if (verdict.ok) {
    try {
      marked = action === "in" ? await markIn(user, ch.type, ch.staffId) : await markOut(user, ch.type, ch.staffId);
    } catch (err) {
      verdict = { ...verdict, ok: false, reason: (err as Error).message };
    }
  }
  await pool.query(
    `INSERT INTO face_punches (staff_id, ward_id, attendance_date, action, outcome, similarity_front, similarity_turn, yaw_front, yaw_turn,
                               challenge_direction, reject_reason, photo_path, marked_by_username, marked_by_role, person_type)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      ch.staffId, staff.ward_id, istDateString(), action, verdict.ok ? "verified" : "rejected",
      verdict.similarityFront, verdict.similarityTurn, verdict.yawFront, verdict.yawTurn,
      ch.direction, verdict.reason, photoPath, user.username, user.role, ch.type,
    ],
  );
  console.log(`[face] ${action} ${ch.type} ${ch.staffId} by ${user.username}: ${verdict.ok ? "verified" : "rejected"} sim=${verdict.similarityFront}/${verdict.similarityTurn} yaw=${verdict.yawFront}/${verdict.yawTurn} asked=${ch.direction}`);
  if (!verdict.ok) {
    return { verified: false as const, reason: verdict.reason, similarity: verdict.similarityFront };
  }
  return { verified: true as const, action, ...marked, similarity: verdict.similarityFront };
}

/**
 * Called by the ordinary (non-face) mark-in / mark-out endpoints. With face attendance on, an enrolled worker can
 * only be marked by hand with a written reason, and the mark is flagged for review. Returns a recorder to call
 * once the mark has gone through.
 */
export async function guardManualMark(
  user: AttendanceTokenPayload,
  staffId: number,
  action: "in" | "out",
  overrideReason: string | null | undefined,
  type: PersonType = "staff",
): Promise<() => Promise<void>> {
  if (!env.FACE_ATTENDANCE_ENABLED) return async () => undefined;
  const enrolled = await activeEnrolment(staffId, type);
  const reason = (overrideReason ?? "").trim();
  if (enrolled && reason.length < 5) {
    throw ApiError.badRequest(
      `This ${PERSON_LABEL[type]}'s face is enrolled - use face verification, or give a reason (at least 5 characters) for marking manually.`,
    );
  }
  return async () => {
    const { rows } = await pool.query<{ ward_id: string | null }>(`SELECT ward_id FROM face_people WHERE person_type = $1 AND id = $2`, [type, staffId]);
    await pool.query(
      `INSERT INTO face_punches (staff_id, ward_id, attendance_date, action, outcome, override_reason, marked_by_username, marked_by_role, review_status, person_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [staffId, rows[0]?.ward_id ?? null, istDateString(), action, enrolled ? "manual_override" : "manual_not_enrolled", enrolled ? reason : null, user.username, user.role, enrolled ? "pending" : "none", type],
    );
  };
}

// ---------------------------------------------------------------------------------------------- enrolment

/**
 * Registration is done by an officer standing with the worker, so it is kept simple: one "look straight" step, and one
 * tap sends 2-3 frames taken a moment apart. Every frame with exactly one clear, roughly straight face is kept as an
 * example (more examples = better daily matching); the registration is refused only if no frame is usable. The head-turn
 * liveness check stays on the daily In/Out punch.
 */
export async function enrolFace(
  user: AttendanceTokenPayload,
  challengeId: string,
  imagesB64: string[],
  consent: boolean,
  /** "Enrol anyway": the officer confirms the face is a different person from the look-alike (e.g. brothers), at any
   *  level of similarity; the reason is optional. The enrolment is flagged for review with the officer's name. */
  differentFrom?: { staffId: number; reason: string; personType?: PersonType },
) {
  assertEnabled();
  if (!FACE_ENROL_ROLES.includes(user.role)) throw new ApiError(403, "Your login cannot enrol faces.");
  if (!consent) throw ApiError.badRequest("Record the worker's consent before enrolling the face.");
  if (imagesB64.length === 0) throw ApiError.badRequest("No photo received. Take the photo again.");
  const frames = imagesB64.slice(0, MAX_ENROL_FRAMES).map((b, i) => decodeImage(b, imagesB64.length > 1 ? `photo ${i + 1}` : "photo"));
  const ch = await claimChallenge(user, challengeId, "enrol");
  const staff = await loadPerson(user, ch.type, ch.staffId, true);

  // Same person already enrolled as somebody else? (ghost / duplicate worker) - the closest match over all frames.
  let duplicate: { staffId: number; personType: PersonType; similarity: number; reason: string } | null = null;
  let top: { subject: string; similarity: number } | null = null;
  for (const f of frames) {
    const t = await recognizeTop(f);
    if (t && (!top || t.similarity > top.similarity)) top = t;
  }
  if (top && top.similarity >= env.FACE_MATCH_THRESHOLD) {
    const { rows } = await pool.query<{
      id: string;
      staff_id: string;
      person_type: PersonType;
      name: string;
      ward_name: string | null;
      staff_active: boolean;
      subject: string;
      photo_path: string | null;
    }>(
      `SELECT e.id, e.staff_id, e.person_type, s.name, w.ward_name, s.active AS staff_active, e.subject, e.photo_path
         FROM face_enrolments e JOIN face_people s ON s.person_type = e.person_type AND s.id = e.staff_id
         LEFT JOIN attendance_wards w ON w.id = s.ward_id WHERE e.active AND e.subject = $1`,
      [top.subject],
    );
    const other = rows[0];
    if (other && !(Number(other.staff_id) === ch.staffId && other.person_type === ch.type)) {
      if (!other.staff_active) {
        // The look-alike has left service (removed from the roster) - e.g. the same person re-added as a new entry.
        // Their face record is no longer needed: retire it, and go on.
        await pool.query(`UPDATE face_enrolments SET active = FALSE, removed_at = now(), removed_by_username = $2 WHERE id = $1`, [other.id, user.username]);
        await deleteSubject(other.subject);
        console.log(`[face] enrolment of ${other.person_type} ${other.staff_id} (left service) retired - same face enrolled for ${ch.type} ${ch.staffId} by ${user.username}`);
      } else if (differentFrom) {
        // Holds for whichever look-alike is found now, even if it is not the one first shown.
        duplicate = {
          staffId: Number(other.staff_id),
          personType: other.person_type,
          similarity: top.similarity,
          reason: differentFrom.reason.trim() || `Enrolled anyway by ${user.username} (no reason given)`,
        };
      } else {
        // Let the officer look at both faces and decide, with the same photos (the session is kept open for 5 minutes).
        await pool.query(`UPDATE face_challenges SET used_at = NULL, expires_at = GREATEST(expires_at, now() + interval '5 minutes') WHERE id = $1`, [challengeId]);
        throw new ApiError(
          409,
          `This face looks like ${other.name}${other.ward_name ? ` (${other.ward_name})` : ""}, who is already enrolled (match ${Math.round(top.similarity * 100)}%). One person cannot be enrolled as two workers.`,
          {
            code: "possible_duplicate",
            other: { staffId: Number(other.staff_id), personType: other.person_type, name: other.name, ward: other.ward_name },
            similarity: top.similarity,
          },
        );
      }
    }
  }

  const subject = `${ch.type}-${ch.staffId}-${Date.now()}`;
  const kept: { id: string; frame: Buffer; yaw: number }[] = [];
  let lastProblem: string | null = null;
  try {
    // 1. The first frame CompreFace accepts with exactly one, roughly straight face becomes the anchor.
    let anchor: { id: string; index: number } | null = null;
    for (let i = 0; i < frames.length && !anchor; i++) {
      let id: string;
      try {
        id = await addExample(subject, frames[i]!, env.FACE_ENROL_DET_PROB);
      } catch (err) {
        lastProblem = (err as Error).message;
        continue;
      }
      const f = single(await verifyAgainst(id, frames[i]!, env.FACE_ENROL_DET_PROB), "photo");
      const problem = typeof f === "string" ? f : enrolFrameProblem(f);
      if (problem) {
        lastProblem = problem;
        await deleteExample(id);
        continue;
      }
      anchor = { id, index: i };
      kept.push({ id, frame: frames[i]!, yaw: (f as FaceResult).yaw ?? 0 });
    }
    if (!anchor) throw ApiError.badRequest(lastProblem ?? "No clear face found in the photo. Take it again in good light, face filling the frame.");

    // 2. Every other usable frame of the same person is kept as an extra example.
    for (let i = anchor.index + 1; i < frames.length; i++) {
      const f = single(await verifyAgainst(anchor.id, frames[i]!, env.FACE_ENROL_DET_PROB), "photo");
      if (typeof f === "string" || enrolFrameProblem(f)) continue;
      if ((f.similarity ?? 0) < env.FACE_MATCH_THRESHOLD_TURNED) continue; // somebody else moved into the frame
      try {
        kept.push({ id: await addExample(subject, frames[i]!, env.FACE_ENROL_DET_PROB), frame: frames[i]!, yaw: f.yaw ?? 0 });
      } catch {
        /* frame not accepted - the anchor is enough */
      }
    }
  } catch (err) {
    await deleteSubject(subject);
    throw err;
  }
  const added = kept.map((k) => k.id);
  // The straightest frame is the photo shown to officers.
  const best = kept.reduce((a, b) => (Math.abs(b.yaw) < Math.abs(a.yaw) ? b : a));

  const photoPath = await savePhoto("enrol", ch.staffId, best.frame);
  const previous = await activeEnrolment(ch.staffId, ch.type);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (previous) {
      await client.query(`UPDATE face_enrolments SET active = FALSE, removed_at = now(), removed_by_username = $2 WHERE id = $1`, [previous.id, user.username]);
    }
    await client.query(
      `INSERT INTO face_enrolments (staff_id, subject, image_ids, photo_path, consent_recorded, enrolled_by_username, enrolled_by_role,
                                    duplicate_of_staff_id, duplicate_similarity, duplicate_reason, person_type, duplicate_of_person_type)
       VALUES ($1, $2, $3, $4, TRUE, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ch.staffId, subject, added, photoPath, user.username, user.role, duplicate?.staffId ?? null, duplicate?.similarity ?? null,
        duplicate?.reason ?? null, ch.type, duplicate?.personType ?? null,
      ],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    await deleteSubject(subject);
    throw err;
  } finally {
    client.release();
  }
  if (previous) await deleteSubject(previous.subject);
  if (duplicate) {
    console.log(`[face] ${ch.type} ${ch.staffId} enrolled by ${user.username} although it looks like ${duplicate.personType} ${duplicate.staffId} (${duplicate.similarity}): ${duplicate.reason}`);
  }
  console.log(`[face] ${ch.type} ${ch.staffId} enrolled by ${user.username}: ${added.length} of ${frames.length} frames kept`);
  return { enrolled: true, staffId: ch.staffId, name: staff.name, reEnrolled: Boolean(previous), flagged: Boolean(duplicate), framesKept: added.length };
}

/** Registration frame check: only a head turned well to one side is refused. */
function enrolFrameProblem(f: FaceResult): string | null {
  const yaw = Math.abs(f.yaw ?? 0);
  if (yaw > env.FACE_ENROL_MAX_YAW) {
    return `The worker must look straight at the camera (head measured ${Math.round(yaw)}° to one side). Hold the phone straight in front of the face and take the photo again.`;
  }
  return null;
}

export async function removeEnrolment(user: AttendanceTokenPayload, staffId: number, type: PersonType = "staff") {
  if (!FACE_ENROL_ROLES.includes(user.role)) throw new ApiError(403, "Your login cannot remove face enrolments.");
  await loadPerson(user, type, staffId, true).catch((err) => {
    // A person who has left can still have the enrolment removed; a person outside the officer's charge cannot.
    if (err instanceof ApiError && err.statusCode === 404) return;
    throw err;
  });
  const e = await activeEnrolment(staffId, type);
  if (!e) throw ApiError.notFound(`No face enrolled for this ${PERSON_LABEL[type]}.`);
  await pool.query(`UPDATE face_enrolments SET active = FALSE, removed_at = now(), removed_by_username = $2 WHERE id = $1`, [e.id, user.username]);
  await deleteSubject(e.subject);
  if (e.photo_path) await fs.promises.rm(path.join(env.PHOTO_UPLOAD_DIR, e.photo_path), { force: true });
  return { removed: true };
}

export async function wardEnrolmentStatus(wardId: number, type: PersonType = "staff") {
  const { rows } = await pool.query(
    `SELECT s.id::int AS "staffId", s.person_type AS "personType", s.name, s.name_hi AS "nameHi", e.enrolled_at AS "enrolledAt", e.enrolled_by_username AS "enrolledBy",
            CASE WHEN e.duplicate_of_staff_id IS NOT NULL THEN json_build_object(
              'staffId', e.duplicate_of_staff_id::int, 'personType', COALESCE(e.duplicate_of_person_type, 'staff'), 'name', d.name, 'ward', dw.ward_name,
              'similarity', e.duplicate_similarity::float, 'reason', e.duplicate_reason) END AS "lookAlike"
       FROM face_people s LEFT JOIN face_enrolments e ON e.person_type = s.person_type AND e.staff_id = s.id AND e.active
       LEFT JOIN face_people d ON d.person_type = COALESCE(e.duplicate_of_person_type, 'staff') AND d.id = e.duplicate_of_staff_id
       LEFT JOIN attendance_wards dw ON dw.id = d.ward_id
      WHERE s.person_type = $2 AND s.ward_id = $1 AND s.active ORDER BY s.name`,
    [wardId, type],
  );
  return rows;
}

/**
 * Every vehicle's drivers (or assistants), across all wards, with the vehicle and whether the face is registered - for
 * registering the crews of all vehicles in one list. The Driver Supervisor gets those he marks (his ward, not Toto).
 */
export async function vehicleCrewEnrolmentStatus(user: AttendanceTokenPayload, type: "driver" | "assistant") {
  const crew =
    type === "driver"
      ? `SELECT p.id, p.name, p.name_hi, p.ward_id, p.active, a.vehicle_number, a.label FROM field_drivers p LEFT JOIN assets a ON a.id = p.asset_id`
      : `SELECT p.id, p.name, p.name_hi, p.ward_id, p.active, a.vehicle_number, a.label
           FROM field_assistants p LEFT JOIN field_drivers dr ON dr.id = p.driver_id LEFT JOIN assets a ON a.id = dr.asset_id`;
  const args: unknown[] = [type];
  let scope = "";
  if (user.role === "driver_supervisor") {
    args.push(user.wardId ?? -1);
    scope = `AND c.ward_id = $${args.length}`;
  }
  const { rows } = await pool.query<{
    staffId: number;
    personType: PersonType;
    name: string;
    nameHi: string | null;
    ward: string | null;
    wardId: number;
    vehicleNumber: string | null;
    vehicleLabel: string | null;
    enrolledAt: string | null;
    enrolledBy: string | null;
    lookAlike: unknown;
  }>(
    `WITH c AS (${crew})
     SELECT c.id::int AS "staffId", $1::varchar AS "personType", c.name, c.name_hi AS "nameHi", w.ward_name AS ward, c.ward_id::int AS "wardId",
            c.vehicle_number AS "vehicleNumber", c.label AS "vehicleLabel", e.enrolled_at AS "enrolledAt", e.enrolled_by_username AS "enrolledBy",
            CASE WHEN e.duplicate_of_staff_id IS NOT NULL THEN json_build_object(
              'staffId', e.duplicate_of_staff_id::int, 'personType', COALESCE(e.duplicate_of_person_type, 'staff'), 'name', d.name, 'ward', dw.ward_name,
              'similarity', e.duplicate_similarity::float, 'reason', e.duplicate_reason) END AS "lookAlike"
       FROM c
       LEFT JOIN attendance_wards w ON w.id = c.ward_id
       LEFT JOIN face_enrolments e ON e.person_type = $1 AND e.staff_id = c.id AND e.active
       LEFT JOIN face_people d ON d.person_type = COALESCE(e.duplicate_of_person_type, 'staff') AND d.id = e.duplicate_of_staff_id
       LEFT JOIN attendance_wards dw ON dw.id = d.ward_id
      WHERE c.active ${scope}
      ORDER BY c.vehicle_number NULLS LAST, c.name`,
    args,
  );
  const list = user.role === "driver_supervisor" ? rows.filter((r) => !isTotoLabel(r.vehicleLabel)) : rows;
  return { staff: list, enrolled: list.filter((r) => r.enrolledAt).length, total: list.length };
}

export async function enrolmentPhoto(staffId: number, type: PersonType = "staff") {
  const e = await activeEnrolment(staffId, type);
  return { photo: await readPhotoDataUrl(e?.photo_path ?? null) };
}

// ---------------------------------------------------------------------------------------------- review

export async function listForReview(filter: { kind: "pending" | "rejected" | "all"; date?: string; wardId?: number }) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (filter.kind === "pending") where.push(`p.review_status = 'pending'`);
  else if (filter.kind === "rejected") where.push(`p.outcome = 'rejected'`);
  else where.push(`p.outcome IN ('manual_override', 'rejected')`);
  if (filter.date) {
    args.push(filter.date);
    where.push(`p.attendance_date = $${args.length}`);
  }
  if (filter.wardId) {
    args.push(filter.wardId);
    where.push(`p.ward_id = $${args.length}`);
  }
  const { rows } = await pool.query(
    `SELECT p.id::int AS id, p.staff_id::int AS "staffId", p.person_type AS "personType", s.name, w.ward_name AS "wardName", p.attendance_date::text AS date, p.action,
            p.outcome, p.similarity_front::float AS "similarity", p.reject_reason AS "rejectReason", p.override_reason AS "overrideReason",
            p.marked_by_username AS "markedBy", p.marked_by_role AS "markedByRole", p.review_status AS "reviewStatus",
            p.reviewed_by AS "reviewedBy", p.review_remarks AS "reviewRemarks", p.created_at AS "createdAt", (p.photo_path IS NOT NULL) AS "hasPhoto"
       FROM face_punches p JOIN face_people s ON s.person_type = p.person_type AND s.id = p.staff_id LEFT JOIN attendance_wards w ON w.id = p.ward_id
      WHERE ${where.join(" AND ")}
      ORDER BY p.created_at DESC LIMIT 300`,
    args,
  );
  return rows;
}

export async function punchPhoto(id: number) {
  const { rows } = await pool.query<{ photo_path: string | null; staff_id: string; person_type: PersonType }>(
    `SELECT photo_path, staff_id, person_type FROM face_punches WHERE id = $1`,
    [id],
  );
  if (!rows[0]) throw ApiError.notFound("Not found.");
  const e = await activeEnrolment(Number(rows[0].staff_id), rows[0].person_type);
  return { photo: await readPhotoDataUrl(rows[0].photo_path), enrolledPhoto: await readPhotoDataUrl(e?.photo_path ?? null) };
}

export async function reviewPunch(user: AttendanceTokenPayload, id: number, decision: "accepted" | "rejected", remarks: string | null) {
  if (!FACE_REVIEW_ROLES.includes(user.role)) throw new ApiError(403, "Your login cannot review face attendance.");
  const { rows } = await pool.query<{ marked_by_username: string; review_status: string }>(`SELECT marked_by_username, review_status FROM face_punches WHERE id = $1`, [id]);
  const p = rows[0];
  if (!p) throw ApiError.notFound("Not found.");
  if (p.review_status !== "pending") throw ApiError.badRequest("This entry is not awaiting review.");
  if (p.marked_by_username === user.username) throw ApiError.badRequest("You cannot review a manual mark you made yourself.");
  if (decision === "rejected" && !(remarks ?? "").trim()) throw ApiError.badRequest("Give remarks when rejecting.");
  await pool.query(
    `UPDATE face_punches SET review_status = $2, reviewed_by = $3, reviewed_at = now(), review_remarks = $4 WHERE id = $1 AND review_status = 'pending'`,
    [id, decision, user.username, remarks?.trim() || null],
  );
  return { ok: true };
}

/** Per-ward share of today's (or a date's) in-marks that were face verified. */
export async function faceSummary(date?: string) {
  const d = date || istDateString();
  const { rows } = await pool.query(
    `SELECT w.id::int AS "wardId", w.ward_name AS "wardName",
            (SELECT count(*)::int FROM face_people s WHERE s.ward_id = w.id AND s.active) AS "activeStaff",
            (SELECT count(*)::int FROM face_enrolments e JOIN face_people s ON s.person_type = e.person_type AND s.id = e.staff_id
              WHERE e.active AND s.ward_id = w.id AND s.active) AS enrolled,
            count(*) FILTER (WHERE p.action = 'in' AND p.outcome = 'verified')::int AS "faceIn",
            count(*) FILTER (WHERE p.action = 'in' AND p.outcome = 'manual_override')::int AS "manualIn",
            count(*) FILTER (WHERE p.outcome = 'rejected')::int AS "failedAttempts"
       FROM attendance_wards w LEFT JOIN face_punches p ON p.ward_id = w.id AND p.attendance_date = $1
      GROUP BY w.id, w.ward_name ORDER BY w.ward_name`,
    [d],
  );
  return { date: d, wards: rows };
}

/** Housekeeping: punch photos past the retention period, and spent challenges. */
export async function purgeOldFaceData(): Promise<void> {
  const { rows } = await pool.query<{ id: string; photo_path: string }>(
    `SELECT id, photo_path FROM face_punches WHERE photo_path IS NOT NULL AND created_at < now() - make_interval(days => $1) LIMIT 2000`,
    [env.FACE_PHOTO_RETENTION_DAYS],
  );
  for (const r of rows) {
    await fs.promises.rm(path.join(env.PHOTO_UPLOAD_DIR, r.photo_path), { force: true }).catch(() => undefined);
    await pool.query(`UPDATE face_punches SET photo_path = NULL WHERE id = $1`, [r.id]);
  }
  await pool.query(`DELETE FROM face_challenges WHERE created_at < now() - interval '1 day'`);
  if (rows.length) console.log(`[face] removed ${rows.length} punch photos older than ${env.FACE_PHOTO_RETENTION_DAYS} days`);
}
