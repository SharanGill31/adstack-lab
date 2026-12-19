import { useEffect } from "react";
import { onCLS, onINP, onLCP, type Metric } from "web-vitals";
import type { EventBus } from "../core/events";

/** web-vitals cannot be unsubscribed, so each bus is connected once and kept for the session. */
const connected = new WeakSet<EventBus>();

/**
 * Sends LCP, CLS and INP to the bus on every change, so the panel shows them
 * live. The browser buffers earlier entries, so starting after load is fine.
 */
export function useWebVitals(bus: EventBus): void {
  useEffect(() => {
    if (connected.has(bus)) return;
    connected.add(bus);
    const report = ({ name, value, rating }: Metric) => {
      if (name === "LCP" || name === "CLS" || name === "INP") bus.emit("vitals:metric", { name, value, rating });
    };
    onLCP(report, { reportAllChanges: true });
    onCLS(report, { reportAllChanges: true });
    onINP(report, { reportAllChanges: true });
  }, [bus]);
}
