"use client";

// The one place the dashboard gets its state from. By default it runs the
// simulation in the browser; pass another DashboardSource factory (for
// example a live stream) and every component keeps working unchanged.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Engine } from "@/lib/fw/engine.ts";
import type { EngineState } from "@/lib/fw/engine.ts";
import type { DashboardSource } from "@/lib/fw/source.ts";

export function createSimulationSource(): DashboardSource {
  return new Engine();
}

export function useDashboardState(createSource: () => DashboardSource = createSimulationSource): {
  state: EngineState;
  source: DashboardSource;
} {
  // One source per mount; the factory runs once.
  const [source] = useState(createSource);
  // Bound here so a source may implement subscribe/getState as plain methods.
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source]);
  const getState = useCallback(() => source.getState(), [source]);
  const state = useSyncExternalStore(subscribe, getState, getState);
  // start() is idempotent, so Strict Mode's second mount only resumes the stream.
  useEffect(() => {
    source.start();
    return () => source.stop();
  }, [source]);
  return { state, source };
}
