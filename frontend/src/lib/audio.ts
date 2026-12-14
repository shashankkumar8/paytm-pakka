export function playSuccessChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    // Paytm-style pleasant 2-note ascending confirmation chime (E5 -> B5)
    [659.25, 987.77].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.15, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.3);
    });
  } catch {
    // Non-fatal in headless or muted browser contexts
  }
}

export function playPakkaChime(severity: "HIGH" | "MEDIUM" | "SAFE"): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes =
      severity === "HIGH"
        ? [587.33, 440.0] // Calm firm descending alert (D5 -> A4)
        : severity === "MEDIUM"
          ? [523.25, 659.25] // Gentle deliberative nudge (C5 -> E5)
          : [523.25, 783.99]; // Clean confirmation (C5 -> G5)

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = severity === "HIGH" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.24);
    });
  } catch {
    // Non-fatal in headless or muted browser contexts
  }
}

export function speakVernacular(text: string): { spoken: boolean; note: string } {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return { spoken: false, note: "Browser speech synthesis unavailable; synchronized captions active." };
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const hindiVoice = voices.find((v) => v.lang.toLowerCase().startsWith("hi"));
    utterance.lang = hindiVoice ? hindiVoice.lang : "en-IN";
    if (hindiVoice) utterance.voice = hindiVoice;
    utterance.rate = 0.96;
    window.speechSynthesis.speak(utterance);
    return {
      spoken: true,
      note: hindiVoice
        ? `Voice active (${hindiVoice.name})`
        : "hi-IN voice pack absent on device; using en-IN fallback + synchronized captions.",
    };
  } catch {
    return { spoken: false, note: "Voice playback blocked; synchronized captions active." };
  }
}
