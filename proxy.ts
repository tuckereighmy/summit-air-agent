import { type NextRequest, NextResponse } from "next/server";

/** Callers' names and addresses are in here, so every screen needs the password. */
export function proxy(request: NextRequest) {
  if (process.env.NODE_ENV === "development") return NextResponse.next();
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) return new NextResponse("The dashboard is locked until DASHBOARD_PASSWORD is set.", { status: 503 });
  const given = request.headers.get("authorization") ?? "";
  if (given.startsWith("Basic ")) {
    try { if (atob(given.slice(6)).split(":").slice(1).join(":") === password) return NextResponse.next(); } catch {}
  }
  return new NextResponse("Password needed", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Summit Air"' } });
}

export const config = { matcher: ["/ops/:path*", "/schedule/:path*", "/call/:path*", "/api/web-call/:path*"] };
