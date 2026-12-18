/**
 * web/lib/auth.ts · รหัสผ่าน bcrypt · เซสชันคุกกี้ HttpOnly ลงนาม HMAC-SHA256 ด้วย SESSION_SECRET
 * · ตารางสิทธิ์ G12 (ใช้ร่วมกันใน middleware.ts) · requireRole สำหรับ API · requirePageRole สำหรับหน้าเว็บ
 *
 * G12 (REQUIREMENTS BR-G12 · DESIGN §7.4)
 *   staff    : /submit · /results (เฉพาะแผนกตัวเอง → ใช้ unitScope(user) กรอง query)
 *   reviewer : /results (ทุกแผนก) · /report · แก้ผล (override)
 *   admin    : /telemetry อย่างเดียว
 *   ไม่ได้เข้าสู่ระบบ: หน้า → redirect /login · API → 401
 *   ไม่มีสิทธิ์     : หน้า → redirect /login · API → 403
 *
 * ใช้ใน route handler:
 *   const user = await requireRole(["reviewer"]);
 *   if (user instanceof Response) return user;      // 401 / 403 แล้ว
 * ใช้ใน server component (page.tsx):
 *   const user = await requirePageRole(["staff", "reviewer"]);   // ไม่มีสิทธิ์ → redirect("/login")
 *
 * โค้ดเซสชันใช้ Web Crypto (globalThis.crypto.subtle) จึงทำงานได้ทั้ง Node และ Edge
 */
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";

export type Role = "staff" | "reviewer" | "admin";
export type Unit = "U1" | "U2";

export interface SessionUser {
  uid: number;
  username: string;
  role: Role;
  unit: Unit | null;
}

export const ROLES: readonly Role[] = ["staff", "reviewer", "admin"];
export const SESSION_COOKIE = "if_session";
export const SESSION_TTL_S = 12 * 60 * 60; // 12 ชั่วโมง
export const LOGIN_PATH = "/login";
export const LOGIN_ERROR_TEXT = "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง";

const DEV_SECRET = "local-demo-only-change-before-deployment";
const BCRYPT_COST = 10;

// ---------- รหัสผ่าน (bcrypt) ----------

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

// hash ของสตริงสุ่ม ใช้เทียบเมื่อไม่พบผู้ใช้ เพื่อให้เวลาตอบใกล้กันกับกรณีรหัสผิด
const DUMMY_HASH = "$2a$10$CZjZaIxHKel6RyWqB7ZzAeO/DdavGXaMAWReziMEvfVTWZ7rF1iku";

/** ตรวจชื่อผู้ใช้ + รหัสผ่านกับตาราง users · ผ่าน → SessionUser · ไม่ผ่าน → null */
export async function authenticate(username: string, password: string): Promise<SessionUser | null> {
  const name = String(username ?? "").trim();
  const pass = String(password ?? "");
  if (!name || !pass || name.length > 100 || pass.length > 200) return null;
  const { findUserByUsername } = await import("./db");
  const row = await findUserByUsername(name);
  const ok = await verifyPassword(pass, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) return null;
  return { uid: row.id, username: row.username, role: row.role, unit: row.unit };
}

// ---------- เซสชันลงนาม ----------

interface Payload {
  uid: number;
  u: string;
  r: Role;
  unit: Unit | null;
  exp: number; // epoch วินาที
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(str: string): Uint8Array {
  const s = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function sessionSecret(): string {
  return process.env.SESSION_SECRET || DEV_SECRET;
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
      "verify",
    ]);
    keyCache.set(secret, k);
  }
  return k;
}

/** สร้างค่าคุกกี้ `<payload b64url>.<hmac b64url>` */
export async function signSession(
  user: SessionUser,
  opts: { ttlSec?: number; now?: number; secret?: string } = {},
): Promise<string> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const p: Payload = { uid: user.uid, u: user.username, r: user.role, unit: user.unit, exp: now + (opts.ttlSec ?? SESSION_TTL_S) };
  const body = b64urlEncode(enc.encode(JSON.stringify(p)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(opts.secret ?? sessionSecret()), enc.encode(body));
  return `${body}.${b64urlEncode(new Uint8Array(sig))}`;
}

/** ตรวจค่าคุกกี้ · ลายเซ็นผิด / หมดอายุ / รูปแบบผิด → null */
export async function verifySession(
  token: string | undefined | null,
  opts: { now?: number; secret?: string } = {},
): Promise<SessionUser | null> {
  if (!token || token.length > 2048) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const body = token.slice(0, dot);
  try {
    const sig = b64urlDecode(token.slice(dot + 1));
    const ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(opts.secret ?? sessionSecret()),
      sig as unknown as BufferSource,
      enc.encode(body),
    );
    if (!ok) return null;
    const p = JSON.parse(dec.decode(b64urlDecode(body))) as Payload;
    const now = opts.now ?? Math.floor(Date.now() / 1000);
    if (typeof p.exp !== "number" || p.exp <= now) return null;
    if (!ROLES.includes(p.r) || typeof p.uid !== "number" || typeof p.u !== "string") return null;
    if (p.unit !== null && p.unit !== "U1" && p.unit !== "U2") return null;
    if (p.r === "staff" && !p.unit) return null;
    return { uid: p.uid, username: p.u, role: p.r, unit: p.r === "staff" ? p.unit : null };
  } catch {
    return null;
  }
}

/** ตัวเลือกคุกกี้: HttpOnly · SameSite=Lax · path / · Secure เมื่อ COOKIE_SECURE=1 */
export function sessionCookieOptions(maxAge = SESSION_TTL_S) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.COOKIE_SECURE === "1",
    maxAge,
  };
}

/** ใส่คุกกี้เซสชันลงใน response */
export async function setSessionCookie(res: NextResponse, user: SessionUser): Promise<NextResponse> {
  res.cookies.set(SESSION_COOKIE, await signSession(user), sessionCookieOptions());
  return res;
}

/** ลบคุกกี้เซสชัน */
export function clearSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return res;
}

/** อ่านเซสชันจาก Cookie header ของ request ใด ๆ (Request / NextRequest) */
export async function getSessionFromRequest(req: Request): Promise<SessionUser | null> {
  const anyReq = req as Request & { cookies?: { get(n: string): { value: string } | undefined } };
  const fromApi = anyReq.cookies?.get?.(SESSION_COOKIE)?.value;
  if (fromApi !== undefined) return verifySession(fromApi);
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) {
      return verifySession(decodeURIComponent(part.slice(i + 1).trim()));
    }
  }
  return null;
}

/** อ่านเซสชันของคำขอปัจจุบัน (server component / route handler / server action) */
export async function getSession(): Promise<SessionUser | null> {
  const store = await cookies();
  return verifySession(store.get(SESSION_COOKIE)?.value);
}

// ---------- สิทธิ์ G12 ----------

export type Access = "public" | "allow" | "unauthenticated" | "forbidden";

/** เส้นทางที่ไม่ต้องเข้าสู่ระบบ (/api/test/* ตรวจ X-Test-Key เอง) */
const PUBLIC_PREFIXES = ["/login", "/api/auth", "/api/health", "/api/test", "/_next", "/favicon.ico", "/logo.png", "/robots.txt"];

/** prefix → บทบาทที่เข้าได้ (ตรวจตามลำดับ · ตัวแรกที่ตรงชนะ) */
export const ROUTE_ROLES: ReadonlyArray<readonly [string, readonly Role[]]> = [
  // หน้าเว็บ
  ["/submit", ["staff"]],
  ["/results", ["staff", "reviewer"]],
  ["/report", ["reviewer"]],
  ["/telemetry", ["admin"]],
  // API
  ["/api/batches", ["staff"]],
  ["/api/results", ["staff", "reviewer"]],
  ["/api/items", ["staff", "reviewer"]],
  ["/api/override", ["reviewer"]],
  ["/api/report.csv", ["reviewer"]],
  ["/api/report", ["reviewer"]],
  ["/api/telemetry", ["admin"]],
  ["/api/me", ["staff", "reviewer", "admin"]],
  ["/forbidden", ["staff", "reviewer", "admin"]],
];

/** เส้นทางที่ไม่อยู่ในตาราง: ผู้เข้าสู่ระบบที่เป็น staff/reviewer เข้าได้ · admin ไม่ได้ (เห็นเฉพาะ /telemetry) ยกเว้นหน้าแรก "/" */
const DEFAULT_ROLES: readonly Role[] = ["staff", "reviewer"];

function matchPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((p) => matchPrefix(pathname, p));
}

export function rolesFor(pathname: string): readonly Role[] {
  if (pathname === "/") return ROLES; // หน้าแรกพาไปหน้าตามบทบาท
  for (const [prefix, roles] of ROUTE_ROLES) if (matchPrefix(pathname, prefix)) return roles;
  return DEFAULT_ROLES;
}

/** ตัดสินสิทธิ์ของเส้นทาง (ใช้ใน middleware และ test) */
export function accessFor(user: Pick<SessionUser, "role"> | null, pathname: string): Access {
  if (isPublicPath(pathname)) return "public";
  if (!user) return "unauthenticated";
  return rolesFor(pathname).includes(user.role) ? "allow" : "forbidden";
}

export function isApiPath(pathname: string): boolean {
  return matchPrefix(pathname, "/api");
}

/** หน้าแรกของแต่ละบทบาท */
export function homeFor(role: Role): string {
  return role === "staff" ? "/submit" : role === "reviewer" ? "/results" : "/telemetry";
}

/** แผนกที่มองเห็น: staff → แผนกตัวเอง · reviewer → null (ทุกแผนก) · admin → throw (ไม่มีสิทธิ์เห็นใบ) */
export function unitScope(user: SessionUser): Unit | null {
  if (user.role === "staff") {
    if (!user.unit) throw new Error("staff without unit");
    return user.unit;
  }
  if (user.role === "reviewer") return null;
  throw new Error("admin cannot read invoice data (G12)");
}

/** ปลายทางหลังเข้าสู่ระบบ: ใช้ next ถ้าเป็น path ภายในที่บทบาทนี้เข้าได้ ไม่เช่นนั้นใช้ homeFor */
export function safeNext(role: Role, next: unknown): string {
  if (typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\")) {
    const pathname = next.split(/[?#]/)[0];
    if (!isApiPath(pathname) && pathname !== LOGIN_PATH && accessFor({ role }, pathname) === "allow") return next;
  }
  return homeFor(role);
}

export function jsonError(status: 401 | 403, message?: string): NextResponse {
  return NextResponse.json(
    { error: status === 401 ? "unauthorized" : "forbidden", message: message ?? (status === 401 ? "กรุณาเข้าสู่ระบบ" : "ไม่มีสิทธิ์") },
    { status },
  );
}

/**
 * สำหรับ API route handler: คืน SessionUser ถ้ามีบทบาทตรง · ไม่ได้เข้าสู่ระบบ → Response 401 · บทบาทไม่ตรง → 403
 * ส่ง req มาก็ได้ (อ่านคุกกี้จาก request) หรือไม่ส่ง (อ่านจาก next/headers)
 */
export async function requireRole(
  roles: Role | readonly Role[],
  req?: Request,
): Promise<SessionUser | NextResponse> {
  const allowed: readonly Role[] = typeof roles === "string" ? [roles] : roles;
  const user = req ? await getSessionFromRequest(req) : await getSession();
  if (!user) return jsonError(401);
  if (!allowed.includes(user.role)) return jsonError(403);
  return user;
}

/** สำหรับหน้าเว็บ (server component): ไม่ได้เข้าสู่ระบบหรือไม่มีสิทธิ์ → redirect("/login") */
export async function requirePageRole(roles: Role | readonly Role[]): Promise<SessionUser> {
  const allowed: readonly Role[] = typeof roles === "string" ? [roles] : roles;
  const user = await getSession();
  if (!user) redirect(LOGIN_PATH);
  if (!allowed.includes(user.role)) redirect(`${LOGIN_PATH}?denied=1`);
  return user;
}

export function isResponse(x: unknown): x is Response {
  return x instanceof Response;
}
