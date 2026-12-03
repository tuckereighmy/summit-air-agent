/** The brain for the emergency call to the on-call phone. Plain code, no AI. */
import { timingSafeEqual } from "node:crypto";
import { acceptAlert, declineAlert } from "@/lib/alerts";

export async function POST(request: Request) {
  const want = process.env.BRAIN_TOKEN ?? "", got = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (want.length < 20 || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body: any = await request.json().catch(() => ({}));
  const vars = body.cartesia_extra_body?.dynamic_variables ?? {};
  const last = [...(body.messages ?? [])].reverse().find((m: any) => m.role === "user");
  const said = typeof last?.content === "string" ? last.content : (last?.content ?? []).map((p: any) => p?.text ?? "").join(" ");
  const canEnd = (body.tools ?? []).some((t: any) => t.function?.name === "end_call");

  let text = "Say accept to take this emergency, or repeat to hear it again.", end = false;
  if (/\b(don'?t|do not|can'?t|cannot|won'?t)\b[^.]{0,12}\baccept/i.test(said) || /^\W*(decline|reject|no)\W*$/i.test(said)) { if (vars.alert_id) await declineAlert(String(vars.alert_id)); text = "Okay, not accepted. It stays open on the dashboard."; end = true; }
  // Only a short, plain "accept". A voicemail saying "unable to accept your call" doesn't count.
  else if (/^\W*(yes|yeah|okay|ok|sure)?\W*(i|i'll|i will)?\s*accept(ed|\s+it)?\W*$/i.test(said) && vars.alert_id) { await acceptAlert(String(vars.alert_id)); text = "Accepted. It's marked as yours on the dashboard."; end = true; }
  else if (/\b(repeat|again|what)\b/i.test(said)) text = `${vars.summary ?? "There is an emergency."} Say accept to take it.`;

  const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: "alert", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "alert", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  let out = chunk({ role: "assistant", content: text });
  if (end && canEnd) out += chunk({ tool_calls: [{ index: 0, id: "end", type: "function", function: { name: "end_call", arguments: "{}" } }] }) + chunk({}, "tool_calls");
  else out += chunk({}, "stop");
  return new Response(`${out}data: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
}
