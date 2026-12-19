"use client";

import { useEffect, useState, type ComponentType } from "react";
import type { EventBus } from "../core/events";
import { getAdRuntime } from "../runtime";

/**
 * Shows the debug panel with ?adsdebug=1, and renders nothing otherwise. The
 * panel and web-vitals are imported on demand, so other readers never download them.
 */
export function AdDebugPanel({ siteId }: { siteId: string }) {
  const [panel, setPanel] = useState<{ View: ComponentType<{ bus: EventBus }>; bus: EventBus } | null>(null);

  useEffect(() => {
    const { flags, bus } = getAdRuntime(siteId);
    if (!flags.debug) return;
    let mounted = true;
    void import("./DebugPanelView").then(({ DebugPanelView }) => {
      if (mounted) setPanel({ View: DebugPanelView, bus });
    });
    return () => {
      mounted = false;
    };
  }, [siteId]);

  return panel && <panel.View bus={panel.bus} />;
}
