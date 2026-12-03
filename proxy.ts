import { createHash, timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";

const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/**
 * Callers' names and addresses are in here, so every screen needs a password.
 * The customer's schedule and our internal pages use different ones.
 */
export async function proxy(request: NextRequest) {
  if (process.env.NODE_ENV === "development") return NextResponse.next();
  const internal = request.nextUrl.pathname.startsWith("/ops");
  const password = internal ? process.env.OPS_PASSWORD : process.env.DASHBOARD_PASSWORD;
  if (!password) return new NextResponse(`This page is locked until ${internal ? "OPS_PASSWORD" : "DASHBOARD_PASSWORD"} is set.`, { status: 503 });
  const given = request.headers.get("authorization") ?? "";
  if (given.startsWith("Basic ")) {
    try { if (same(atob(given.slice(6)).split(":").slice(1).join(":"), password)) return NextResponse.next(); } catch {}
    await new Promise((r) => setTimeout(r, 800)); // slows down guessing
  }
  return new NextResponse("Password needed", { status: 401, headers: { "WWW-Authenticate": `Basic realm="Summit Air ${internal ? "internal" : "schedule"}"` } });
}

export const config = { matcher: ["/ops/:path*", "/schedule/:path*", "/call/:path*", "/api/web-call/:path*"] };
