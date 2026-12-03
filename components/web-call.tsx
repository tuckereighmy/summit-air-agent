"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

const RATE = 24_000;
const WORKLET = `class M extends AudioWorkletProcessor{process(i){const c=i[0]?.[0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor("mic",M)`;
type Line = { id: number; who: "You" | "Casey"; text: string };

function toPcm(input: Float32Array, rate: number) {
  const ratio = rate / RATE, out = new Int16Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) { const p = i * ratio, a = Math.floor(p), b = Math.min(a + 1, input.length - 1); const v = Math.max(-1, Math.min(1, input[a] + (input[b] - input[a]) * (p - a))); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
  return out;
}
function base64(bytes: Uint8Array) { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }

export function WebCall() {
  const [status, setStatus] = useState<"idle" | "connecting" | "live" | "ended">("idle");
  const [error, setError] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [phase, setPhase] = useState("");
  const [headphones, setHeadphones] = useState(false);
  const [callId, setCallId] = useState("");
  const [seconds, setSeconds] = useState(0);
  const phones = useRef(headphones); phones.current = headphones;
  const stopRef = useRef<() => void>(() => {});
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [lines]);
  useEffect(() => () => stopRef.current(), []);

  const start = useCallback(async () => {
    setError(""); setLines([]); setStatus("connecting"); setSeconds(0); setCallId("");
    let ended = false, ws: WebSocket | undefined, stream: MediaStream | undefined, ctx: AudioContext | undefined, timer: number | undefined, ready = false, head = 0;
    const playing = new Set<AudioBufferSourceNode>();
    const silence = () => { for (const p of playing) { try { p.stop(); } catch {} } playing.clear(); head = 0; };
    const stop = () => { if (ended) return; ended = true; window.clearInterval(timer); silence(); try { ws?.close(1000, "done"); } catch {} stream?.getTracks().forEach((t) => t.stop()); ctx?.close().catch(() => {}); setStatus("ended"); setPhase(""); };
    stopRef.current = stop;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const ac = new AudioContext(); ctx = ac; if (ac.state === "suspended") await ac.resume();
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" })); await ac.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      const r = await fetch("/api/web-call", { method: "POST" }); const s = await r.json(); if (!r.ok) throw new Error(s.error);
      if (ended) return;
      setCallId(s.callId);
      const socket = new WebSocket(`${s.url}?cartesia_version=2026-08-14&access_token=${encodeURIComponent(s.token)}`); ws = socket;
      const mic = ac.createMediaStreamSource(stream), node = new AudioWorkletNode(ac, "mic"), mute = ac.createGain(); mute.gain.value = 0; mic.connect(node); node.connect(mute); mute.connect(ac.destination);
      let buf: Float32Array[] = [], n = 0;
      node.port.onmessage = (m: MessageEvent<Float32Array>) => {
        buf.push(m.data); n += m.data.length; if (n < ac.sampleRate * 0.04) return;
        const all = new Float32Array(n); let o = 0; for (const b of buf) { all.set(b, o); o += b.length; } buf = []; n = 0;
        if (!ready || socket.readyState !== WebSocket.OPEN) return;
        // Without headphones, go silent while Casey talks so she doesn't hear herself.
        const hush = ac.currentTime < head && !phones.current;
        socket.send(JSON.stringify({ type: "audio_input", audio: base64(new Uint8Array((hush ? new Int16Array(Math.floor(all.length / (ac.sampleRate / RATE))) : toPcm(all, ac.sampleRate)).buffer)) }));
      };
      socket.onopen = () => socket.send(JSON.stringify({ type: "session_create", audio: { input_format: "pcm_24000", output_delivery: "speaking_pace", continuous_input: true } }));
      socket.onmessage = (m) => {
        const e = JSON.parse(m.data);
        if (e.type === "session_ready") { ready = true; setStatus("live"); }
        else if (e.type === "audio_output") {
          const bin = atob(e.audio), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1); if (!pcm.length) return;
          const ab = ac.createBuffer(1, pcm.length, RATE), ch = ab.getChannelData(0); for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
          const src = ac.createBufferSource(); src.buffer = ab; src.connect(ac.destination); const at = Math.max(ac.currentTime + 0.06, head); src.start(at); head = at + ab.duration; playing.add(src); src.onended = () => playing.delete(src);
        }
        else if (e.type === "audio_output_clear") silence();
        else if (e.type === "turn_ended" && String(e.text ?? "").trim()) setLines((l) => [...l, { id: l.length, who: e.role === "user" ? "You" : "Casey", text: String(e.text).trim() }]);
        else if (e.type === "error" && e.fatal) setError(String(e.message ?? "The call dropped."));
      };
      socket.onclose = () => stop();
      const began = Date.now();
      timer = window.setInterval(() => { setSeconds(Math.floor((Date.now() - began) / 1000)); setPhase(ac.currentTime < head ? "Casey is talking" : "Your turn"); if (Date.now() - began > 8 * 60_000) stop(); }, 200);
    } catch (e: any) { stop(); setStatus("idle"); setError(e?.name === "NotAllowedError" ? "Your browser blocked the microphone. Allow it, then try again." : e?.message ?? "The call couldn't start."); }
  }, []);

  const live = status === "live" || status === "connecting";
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5">
      <div className="flex flex-wrap items-center gap-4">
        <button className={`h-12 rounded-full px-6 font-medium text-white ${live ? "bg-red-600 hover:bg-red-700" : "bg-emerald-700 hover:bg-emerald-800"}`} onClick={() => (live ? stopRef.current() : start())} type="button">{live ? "Hang up" : "Call Summit Air"}</button>
        <span aria-live="polite" className="text-zinc-600">{status === "connecting" ? "Connecting" : status === "live" ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} · ${phase}` : status === "ended" ? "Call ended" : ""}</span>
        <label className="ml-auto flex items-center gap-2 text-sm text-zinc-600"><input checked={headphones} onChange={(e) => setHeadphones(e.target.checked)} type="checkbox" />I'm wearing headphones (lets you talk over Casey)</label>
      </div>
      {error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}
      <div className="mt-4 max-h-96 min-h-40 space-y-2 overflow-y-auto" ref={box}>{lines.length === 0 && <p className="text-sm text-zinc-500">{live ? "Listening." : "What you both say shows up here."}</p>}{lines.map((l) => <p key={l.id}><span className={`mr-2 font-medium ${l.who === "You" ? "text-sky-800" : "text-emerald-800"}`}>{l.who}</span>{l.text}</p>)}</div>
      {callId && <Link className="mt-3 inline-block text-sm underline" href={`/ops/calls/${callId}`}>See every step of this call</Link>}
    </section>
  );
}
