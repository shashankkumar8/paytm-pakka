import { useCallback, useEffect, useRef, useState } from "react";

export interface CoercionTelemetrySnapshot {
  keystroke_flight_cv: number;
  paste_to_pay_ms: number;
  app_switch_count: number;
  amount_edit_count: number;
}

/**
 * RAM-only Behavioral Coercion Telemetry Hook (DPDP Compliant: 0 keystrokes persisted,
 * 0 call audio recorded). Captures inter-keystroke flight-time CV, clipboard paste-to-pay
 * latency, window/tab focus switches (document.visibilitychange), and amount backtracking.
 */
export function useCoercionTelemetry() {
  const lastKeyTs = useRef<number | null>(null);
  const flightIntervals = useRef<number[]>([]);
  const pasteTs = useRef<number | null>(null);
  const [appSwitchCount, setAppSwitchCount] = useState(0);
  const [amountEditCount, setAmountEditCount] = useState(0);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        setAppSwitchCount((c) => c + 1);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const recordKeyDown = useCallback(() => {
    const now = performance.now();
    if (lastKeyTs.current !== null) {
      const delta = now - lastKeyTs.current;
      if (delta >= 25 && delta <= 4000) {
        flightIntervals.current.push(delta);
        if (flightIntervals.current.length > 40) {
          flightIntervals.current.shift();
        }
      }
    }
    lastKeyTs.current = now;
  }, []);

  const recordPaste = useCallback(() => {
    pasteTs.current = performance.now();
  }, []);

  const recordAmountEdit = useCallback(() => {
    setAmountEditCount((c) => c + 1);
  }, []);

  const getSnapshot = useCallback((): CoercionTelemetrySnapshot => {
    const arr = flightIntervals.current;
    let cv = 0;
    if (arr.length >= 4) {
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      const variance = arr.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / arr.length;
      cv = mean > 0 ? Math.min(1.5, Math.sqrt(variance) / mean) : 0;
    }
    const pasteMs = pasteTs.current !== null ? Math.max(1, performance.now() - pasteTs.current) : 0;
    return {
      keystroke_flight_cv: Number(cv.toFixed(4)),
      paste_to_pay_ms: Number(pasteMs.toFixed(1)),
      app_switch_count: appSwitchCount,
      amount_edit_count: amountEditCount,
    };
  }, [appSwitchCount, amountEditCount]);

  const resetSession = useCallback(() => {
    lastKeyTs.current = null;
    flightIntervals.current = [];
    pasteTs.current = null;
    setAppSwitchCount(0);
    setAmountEditCount(0);
  }, []);

  return { recordKeyDown, recordPaste, recordAmountEdit, getSnapshot, resetSession };
}
