"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
/** Keeps a screen live by asking for fresh data every few seconds. */
export function Refresh({ seconds = 3 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) router.refresh(); }, seconds * 1000); return () => clearInterval(t); }, [router, seconds]);
  return null;
}
