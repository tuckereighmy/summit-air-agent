/**
 * The address Cartesia calls every time the caller finishes a sentence.
 * It speaks the Chat Completions format, so Cartesia treats our code as the model.
 */
import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { type Msg, type PassThroughTool, REPLY_MODEL, runTurn } from "@/lib/brain";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request) {
  const want = process.env.BRAIN_TOKEN ?? "";
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  return want.length > 20 && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((p: any) => p?.text ?? "").join(" ") : "";

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body: any = await request.json().catch(() => null);
  if (!body || !Array.isArray(body.messages)) return Response.json({ error: "Bad request" }, { status: 400 });

  const vars = body.cartesia_extra_body?.dynamic_variables ?? {};
  // Without an id, every turn looks like a new call: safety still works, but nothing can be remembered or booked.
  if (!vars.system__conversation_id) console.error("no conversation id from Cartesia: this turn can't be tied to a call");
  const rawId = String(vars.system__conversation_id ?? `no-id-${Date.now()}`);
  // "channel" is set by our own server when it starts a voice test or a browser call.
  const voiceTest = vars.channel === "voice_test";
  const callId = voiceTest && !rawId.startsWith("test-") ? `test-voice-${rawId}` : rawId;
  const messages: Msg[] = body.messages
    .filter((m: any) => (m.role === "user" || m.role === "assistant") && textOf(m.content).trim())
    .map((m: any) => ({ role: m.role, content: textOf(m.content) }));
  // Phone tools (like a language switch) already used since the caller last spoke. Offering one again makes the AI use it forever.
  const lastUser = body.messages.map((m: any) => m.role).lastIndexOf("user");
  const alreadyUsed = new Set(body.messages.slice(lastUser + 1).flatMap((m: any) => (m.tool_calls ?? []).map((t: any) => t.function?.name)));
  const passThrough: PassThroughTool[] = body.tool_choice === "none" ? [] : (body.tools ?? []).map((t: any) => t.function).filter((f: any) => f && !alreadyUsed.has(f.name));

  const id = `chatcmpl-${Date.now()}`;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true, calledTool = false;
      const send = (delta: object, finish: string | null = null) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model ?? REPLY_MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)); } catch { open = false; }
      };
      // Tell Cartesia we're here (it gives up after 3 seconds), and keep the line warm during tools.
      send({ role: "assistant", content: "" });
      const warm = setInterval(() => send({}), 2000);
      try {
        const work = runTurn(
          { callId, source: callId.startsWith("test-") ? "test" : vars.channel === "web" ? "web" : "phone", callerId: vars.system__caller_id ? String(vars.system__caller_id) : null, messages, passThrough, signal: request.signal },
          {
            text: (t) => send({ content: t }),
            toolCall: (name, args) => { calledTool = true; send({ tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name, arguments: JSON.stringify(args ?? {}) } }] }); },
            // Close the reply as soon as the words are done. Notes finish afterward.
            done: () => {
              clearInterval(warm); send({}, calledTool ? "tool_calls" : "stop");
              if (open) { try { controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close(); } catch {} open = false; }
            },
          }
        );
        after(() => work.catch(() => {}));
        await work;
      } catch (error) {
        console.error("turn failed", error);
        // End without words so Cartesia switches to the backup model.
        if (open) { clearInterval(warm); open = false; try { controller.error(error); } catch {} }
      } finally { clearInterval(warm); if (open) { try { controller.close(); } catch {} } }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
