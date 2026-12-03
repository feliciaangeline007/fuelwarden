"use client";

// The one place the dashboard gets its state from. By default it runs the
// simulation in the browser; pass another DashboardSource factory (for
// example a live stream) and every component keeps working unchanged.

import { useEffect, useState, useSyncExternalStore } from "react";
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
  const [source] = useState(createSource);
  const state = useSyncExternalStore(source.subscribe, source.getState, source.getState);
  useEffect(() => {
    source.start();
    return () => source.stop();
  }, [source]);
  return { state, source };
}
