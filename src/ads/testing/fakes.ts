/**
 * Test doubles for the vendor interfaces. Vitest only: never import from app code.
 */
import type { ConsentProvider, ConsentState, ConsentStatus, Unsubscribe } from "../core/types";

export class FakeConsent implements ConsentProvider {
  readonly calls: string[] = [];
  private state: ConsentState;
  private readonly listeners = new Set<(s: ConsentState) => void>();

  /** `initial` is what init() resolves to, e.g. a stored decision. */
  constructor(private readonly initial: ConsentStatus = "pending") {
    this.state = { status: "pending", gdprApplies: true };
  }

  async init(): Promise<ConsentState> {
    this.calls.push("init");
    if (this.initial !== "pending") this.set(this.initial);
    return this.state;
  }

  getState(): ConsentState {
    return this.state;
  }

  whenDecided(): Promise<ConsentState> {
    if (this.state.status !== "pending") return Promise.resolve(this.state);
    return new Promise((resolve) => {
      const off = this.onChange((s) => {
        if (s.status !== "pending") {
          off();
          resolve(s);
        }
      });
    });
  }

  async acceptAll(): Promise<ConsentState> {
    this.calls.push("acceptAll");
    this.set("accepted");
    return this.state;
  }

  async rejectAll(): Promise<ConsentState> {
    this.calls.push("rejectAll");
    this.set("rejected");
    return this.state;
  }

  reset(): void {
    this.calls.push("reset");
    this.set("pending");
  }

  onChange(cb: (s: ConsentState) => void): Unsubscribe {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Test helper: change state as the real CMP would. */
  set(status: ConsentStatus): void {
    this.state = {
      status,
      gdprApplies: true,
      tcString: status === "pending" ? undefined : `fake-tc-${status}`,
    };
    for (const cb of [...this.listeners]) cb(this.state);
  }
}
