import { apiUrl, getStoredToken } from "./api";

export type VoicePersona = "Aoede" | "Zephyr" | "Puck" | "Charon";

let activeAudioCtx: AudioContext | null = null;
let activeSource: AudioBufferSourceNode | null = null;
let activeAbort: AbortController | null = null;

export function stopHumanVoice(): void {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (activeSource) {
    try {
      activeSource.stop();
      activeSource.disconnect();
    } catch {
      // ignore already stopped
    }
    activeSource = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function fallbackBrowserSpeak(text: string, hinglish = false, onEnd?: () => void): void {
  if (!("speechSynthesis" in window)) {
    onEnd?.();
    return;
  }
  window.speechSynthesis.cancel();
  const stripped = text.replace(/[*_`#]/g, "").replace(/₹/g, "rupees ").trim();
  const words = stripped.split(/\s+/);
  const shortRecap =
    words.length <= 9 ? stripped : hinglish ? "Check kar lo, update ready hai." : "Done, check the screen!";
  const utter = new SpeechSynthesisUtterance(shortRecap);
  const voices = window.speechSynthesis.getVoices();
  const hiVoice = hinglish ? voices.find((v) => /hi-in/i.test(v.lang)) : undefined;
  const enInVoice =
    voices.find((v) => /natural|google/i.test(v.name) && /en-in|en-gb|en-us/i.test(v.lang)) ||
    voices.find((v) => /en-in/i.test(v.lang)) ||
    voices[0];
  const preferred = hiVoice || enInVoice;
  if (preferred) utter.voice = preferred;
  utter.lang = hiVoice ? "hi-IN" : "en-IN";
  utter.rate = 1.12;
  utter.onend = () => onEnd?.();
  utter.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utter);
}

/**
 * Plays natural human neural speech via Gemini TTS (/api/voice/tts),
 * returning an optional AnalyserNode so the Gemini Live orb can animate in real-time sync.
 */
export async function speakWithHumanVoice(
  text: string,
  options: {
    voice?: VoicePersona;
    hinglish?: boolean;
    ttsText?: string;
    userPrompt?: string;
    skipSummarize?: boolean;
    onSpokenText?: (spoken: string) => void;
    onAnalyserReady?: (analyser: AnalyserNode) => void;
    onStart?: () => void;
    onEnd?: () => void;
  } = {},
): Promise<void> {
  stopHumanVoice();
  const clean = (text || "").trim();
  if (!clean) {
    options.onEnd?.();
    return;
  }

  const token = getStoredToken();
  const controller = new AbortController();
  activeAbort = controller;

  try {
    const resp = await fetch(apiUrl("/api/voice/tts"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        text: clean,
        tts_text: options.ttsText || undefined,
        voice: options.voice || "Zephyr",
        hinglish: Boolean(options.hinglish),
        user_prompt: options.userPrompt || undefined,
        skip_summarize: Boolean(options.skipSummarize),
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      throw new Error(`TTS HTTP ${resp.status}`);
    }

    const spokenHdr = resp.headers.get("X-Spoken-Text");
    if (spokenHdr) {
      try {
        options.onSpokenText?.(decodeURIComponent(spokenHdr));
      } catch {
        // ignore header decode error
      }
    }

    const arrayBuf = await resp.arrayBuffer();
    if (controller.signal.aborted) return;

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!activeAudioCtx || activeAudioCtx.state === "closed") {
      activeAudioCtx = new AudioCtx();
    }
    if (activeAudioCtx.state === "suspended") {
      await activeAudioCtx.resume();
    }

    const audioBuffer = await activeAudioCtx.decodeAudioData(arrayBuf);
    if (controller.signal.aborted) return;

    const source = activeAudioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = 1.06;

    const analyser = activeAudioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.78;

    source.connect(analyser);
    analyser.connect(activeAudioCtx.destination);

    activeSource = source;
    options.onAnalyserReady?.(analyser);
    options.onStart?.();

    await new Promise<void>((resolve) => {
      source.onended = () => {
        if (activeSource === source) activeSource = null;
        options.onEnd?.();
        resolve();
      };
      source.start(0);
    });
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return;
    }
    options.onStart?.();
    fallbackBrowserSpeak(clean, Boolean(options.hinglish), options.onEnd);
  }
}

function pickSupportedAudioMimeType(): string {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

let activeTranscribeAbort: AbortController | null = null;

export async function transcribeVoiceAudio(blob: Blob, hinglish: boolean): Promise<string> {
  if (activeTranscribeAbort) {
    activeTranscribeAbort.abort();
  }
  const controller = new AbortController();
  activeTranscribeAbort = controller;

  const form = new FormData();
  const ext = blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
  form.append("audio", blob, `mic.${ext}`);
  form.append("hinglish", String(hinglish));

  const token = getStoredToken();
  const resp = await fetch(apiUrl("/api/voice/transcribe"), {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
    signal: controller.signal,
  });
  if (activeTranscribeAbort === controller) {
    activeTranscribeAbort = null;
  }
  if (!resp.ok) {
    let msg = `Transcribe HTTP ${resp.status}`;
    try {
      const errData = await resp.json();
      if (errData?.detail) msg = String(errData.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const data = await resp.json();
  return String(data?.text || "").trim();
}

export interface WhisperRecorderHandle {
  stop: (action: "send" | "discard") => void;
}

/**
 * Records microphone audio via MediaRecorder, monitors silence via Web Audio VAD,
 * and sends captured speech to backend Whisper (/api/voice/transcribe).
 */
export async function startWhisperRecorder(options: {
  hinglish: boolean;
  autoStopOnSilence?: boolean;
  silenceMs?: number;
  maxRecordMs?: number;
  noSpeechTimeoutMs?: number;
  onAnalyserReady?: (analyser: AnalyserNode) => void;
  onTranscribing?: () => void;
  onTranscript: (text: string) => void;
  onCancel?: (reason?: string) => void;
  onError?: (msg: string) => void;
}): Promise<WhisperRecorderHandle> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Microphone recording is not supported in this browser.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });

  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  const audioCtx = new AudioCtx();
  const src = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.72;
  src.connect(analyser);
  options.onAnalyserReady?.(analyser);

  const mimeType = pickSupportedAudioMimeType();
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: Blob[] = [];
  let pendingAction: "send" | "discard" = "send";
  let stopped = false;
  let vadTimer: number | null = null;

  const cleanupMedia = () => {
    if (vadTimer !== null) {
      window.clearInterval(vadTimer);
      vadTimer = null;
    }
    stream.getTracks().forEach((t) => t.stop());
    if (audioCtx.state !== "closed") {
      audioCtx.close().catch(() => {});
    }
  };

  const stop = (action: "send" | "discard") => {
    if (stopped) return;
    stopped = true;
    pendingAction = action;
    if (vadTimer !== null) {
      window.clearInterval(vadTimer);
      vadTimer = null;
    }
    if (recorder.state !== "inactive") {
      try {
        recorder.stop();
        return;
      } catch {
        // fall through
      }
    }
    cleanupMedia();
    if (action === "discard") options.onCancel?.();
  };

  recorder.ondataavailable = (evt: BlobEvent) => {
    if (evt.data && evt.data.size > 0) chunks.push(evt.data);
  };

  recorder.onerror = () => {
    cleanupMedia();
    options.onError?.("Microphone recording failed.");
  };

  recorder.onstop = async () => {
    cleanupMedia();
    if (pendingAction === "discard") {
      options.onCancel?.();
      return;
    }
    if (chunks.length === 0) {
      options.onCancel?.("No audio captured.");
      return;
    }
    const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
    if (blob.size < 1200) {
      options.onCancel?.("Clip too short — hold or speak a bit longer.");
      return;
    }
    options.onTranscribing?.();
    try {
      const text = await transcribeVoiceAudio(blob, options.hinglish);
      if (text) {
        options.onTranscript(text);
      } else {
        options.onCancel?.("Didn't catch any words — tap to speak again.");
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      options.onError?.(err instanceof Error ? err.message : "Whisper transcription failed");
    }
  };

  recorder.start(150);

  if (options.autoStopOnSilence !== false) {
    const timeBuf = new Float32Array(analyser.fftSize);
    const startedAt = performance.now();
    let speechStarted = false;
    let lastVoiceAt = startedAt;
    const silenceMs = options.silenceMs ?? 850;
    const maxRecordMs = options.maxRecordMs ?? 12000;
    const noSpeechTimeoutMs = options.noSpeechTimeoutMs ?? 9000;

    vadTimer = window.setInterval(() => {
      if (stopped) return;
      analyser.getFloatTimeDomainData(timeBuf);
      let sq = 0;
      for (let i = 0; i < timeBuf.length; i++) sq += timeBuf[i] * timeBuf[i];
      const rms = Math.sqrt(sq / timeBuf.length);
      const now = performance.now();
      const elapsed = now - startedAt;

      if (rms > 0.022) {
        speechStarted = true;
        lastVoiceAt = now;
      }
      if (speechStarted && now - lastVoiceAt > silenceMs && elapsed > 650) {
        stop("send");
      } else if (!speechStarted && elapsed > noSpeechTimeoutMs) {
        pendingAction = "discard";
        stop("discard");
      } else if (elapsed > maxRecordMs) {
        stop(speechStarted ? "send" : "discard");
      }
    }, 70);
  }

  return { stop };
}
