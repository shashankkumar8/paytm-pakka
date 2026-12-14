import { useCallback, useEffect, useRef, useState } from "react";

export interface CoercionTelemetrySnapshot {
  keystroke_flight_cv: number;
  paste_to_pay_ms: number;
  app_switch_count: number;
  amount_edit_count: number;
  inter_digit_hesitation_ms: number;
  vpa_pasted_flag: boolean;
}

export function useCoercionTelemetry() {
  const [appSwitchCount, setAppSwitchCount] = useState(0);
  const [amountEditCount, setAmountEditCount] = useState(0);
  const [vpaPastedFlag, setVpaPastedFlag] = useState(false);

  const keyTsRef = useRef<number | null>(null);
  const intervalsRef = useRef<number[]>([]);
  const pasteTsRef = useRef<number | null>(null);
  const hesitationAvgRef = useRef<number>(210);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        setAppSwitchCount((c) => c + 1);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const recordKeystroke = useCallback(() => {
    const now = performance.now();
    if (keyTsRef.current !== null) {
      const delta = Math.min(2200, Math.max(35, now - keyTsRef.current));
      hesitationAvgRef.current = Math.round(hesitationAvgRef.current * 0.7 + delta * 0.3);
      intervalsRef.current.push(delta);
      if (intervalsRef.current.length > 24) {
        intervalsRef.current.shift();
      }
    }
    keyTsRef.current = now;
  }, []);

  const recordPaste = useCallback(() => {
    setVpaPastedFlag(true);
    pasteTsRef.current = performance.now();
  }, []);

  const recordAmountEdit = useCallback(() => {
    setAmountEditCount((c) => c + 1);
  }, []);

  const computeSnapshot = useCallback(
    (overrides?: {
      appSwitches?: number;
      vpaPasted?: boolean;
      amountEdits?: number;
    }): CoercionTelemetrySnapshot => {
      const intervals = intervalsRef.current;
      let cv = 0.0;
      if (intervals.length >= 3) {
        const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
        const variance =
          intervals.reduce((acc, x) => acc + (x - mean) * (x - mean), 0) / intervals.length;
        cv = mean > 0 ? Math.min(1.5, Math.sqrt(variance) / mean) : 0.0;
      }
      const pasteElapsed =
        pasteTsRef.current !== null ? Math.round(performance.now() - pasteTsRef.current) : 0;

      return {
        keystroke_flight_cv: Number(cv.toFixed(4)),
        paste_to_pay_ms: pasteElapsed,
        app_switch_count: overrides?.appSwitches ?? appSwitchCount,
        amount_edit_count: overrides?.amountEdits ?? amountEditCount,
        inter_digit_hesitation_ms: hesitationAvgRef.current,
        vpa_pasted_flag: overrides?.vpaPasted ?? vpaPastedFlag,
      };
    },
    [appSwitchCount, amountEditCount, vpaPastedFlag]
  );

  const resetTelemetry = useCallback(() => {
    setAppSwitchCount(0);
    setAmountEditCount(0);
    setVpaPastedFlag(false);
    keyTsRef.current = null;
    intervalsRef.current = [];
    pasteTsRef.current = null;
    hesitationAvgRef.current = 210;
  }, []);

  return {
    appSwitchCount,
    setAppSwitchCount,
    amountEditCount,
    setAmountEditCount,
    vpaPastedFlag,
    setVpaPastedFlag,
    recordKeystroke,
    recordPaste,
    recordAmountEdit,
    computeSnapshot,
    resetTelemetry,
  };
}
