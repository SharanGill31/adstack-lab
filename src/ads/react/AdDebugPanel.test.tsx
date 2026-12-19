import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "../core/events";
import type { BidInfo } from "../core/types";

let bus: EventBus;
let debug: boolean;
vi.mock("../runtime", () => ({ getAdRuntime: () => ({ bus, flags: { debug, mockBids: false } }) }));

const vitals = vi.hoisted(() => ({ report: new Map<string, (metric: object) => void>(), calls: 0 }));
vi.mock("web-vitals", () => {
  const on = (name: string) => (report: (metric: object) => void) => {
    vitals.calls += 1;
    vitals.report.set(name, report);
  };
  return { onLCP: on("LCP"), onCLS: on("CLS"), onINP: on("INP") };
});

const { AdDebugPanel } = await import("./AdDebugPanel");
await import("./DebugPanelView"); // warm the lazy chunk, so tests do not wait for its first import

/** Renders the panel and waits until it has subscribed to the bus. */
async function openPanel() {
  const view = render(<AdDebugPanel siteId="daily-ledger" />);
  const panel = await screen.findByRole("region", { name: "Ad debug panel" });
  await act(async () => {});
  return { ...view, panel };
}

function emitAuction(bid: BidInfo) {
  const won = bid.status === "bid";
  const divId = "ad-x-top";
  bus.emit("slot:defined", {
    divId,
    slotId: "top",
    adUnitPath: "/1/x",
    sizes: [[728, 90]],
    breakpoint: "desktop",
    targeting: { pos: "top" },
  });
  bus.emit("auction:start", { bidder: "prebid", divIds: [divId], timeoutMs: 1000 });
  const targeting: Record<string, string> = won ? { hb_pb: "2.35" } : {};
  const result = {
    auctionId: "1",
    durationMs: 84,
    timedOut: false,
    bySlot: { [divId]: { bids: [bid], ...(won ? { winner: bid } : {}), targeting } },
  };
  bus.emit("auction:end", { bidder: "prebid", divIds: [divId], result, mocked: bid.mocked });
  bus.emit("targeting:set", { scope: "slot", divId, targeting });
}

describe("AdDebugPanel", () => {
  beforeEach(() => {
    bus = new EventBus({ now: () => 1234 });
    debug = true;
    vitals.calls = 0;
    vitals.report.clear();
  });

  it("renders nothing and measures nothing without the flag", async () => {
    debug = false;
    const { container } = render(<AdDebugPanel siteId="daily-ledger" />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    expect(vitals.calls).toBe(0);
  });

  it("replays what happened before it opened, then follows live events", async () => {
    bus.emit("consent:changed", { status: "pending", gdprApplies: true });
    const { panel } = await openPanel();
    expect(panel).toHaveTextContent("Consentpending");
    act(() => bus.emit("consent:changed", { status: "accepted", gdprApplies: true, tcString: "TC123" }));
    expect(panel).toHaveTextContent("Consentaccepted");
    expect(panel).toHaveTextContent("TC123");
  });

  it("shows the bid, its price, the winner, the MOCKED label and the slot's targeting", async () => {
    const { panel } = await openPanel();
    act(() => emitAuction({ bidder: "appnexus", cpm: 2.37, currency: "USD", size: [728, 90], status: "bid", mocked: true }));
    expect(panel).toHaveTextContent("appnexus: bid 2.37 USD 728x90 winnerMOCKED");
    expect(panel).toHaveTextContent("prebid auction: 84 ms");
    expect(within(panel).getByText("pos=top")).toBeInTheDocument();
    expect(within(panel).getByText("hb_pb=2.35")).toBeInTheDocument();
  });

  it("does not label a bidder blocked by consent as mocked", async () => {
    const { panel } = await openPanel();
    act(() => emitAuction({ bidder: "appnexus", cpm: 0, currency: "USD", status: "blocked-consent", mocked: true }));
    expect(panel).toHaveTextContent("appnexus: blocked-consent");
    expect(panel).not.toHaveTextContent("MOCKED");
  });

  it("shows vitals from the bus, connecting web-vitals once even if remounted", async () => {
    const first = await openPanel();
    expect(screen.getAllByText("not measured yet")).toHaveLength(3);
    act(() => vitals.report.get("CLS")!({ name: "CLS", value: 0, rating: "good" }));
    expect(screen.getByText("0.000 (good)")).toBeInTheDocument();
    first.unmount();
    await openPanel();
    expect(screen.getByText("0.000 (good)")).toBeInTheDocument();
    expect(vitals.calls).toBe(3);
  });

  it("switches to the event log", async () => {
    bus.emit("stage", { stage: "ready" });
    const { panel } = await openPanel();
    const button = screen.getByRole("button", { name: "Event log" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(panel).toHaveTextContent("1.23s stage ready");
    expect(screen.queryByText("Page targeting")).not.toBeInTheDocument();
  });

  it("collapses", async () => {
    await openPanel();
    const toggle = screen.getByRole("button", { name: "Ad debug" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Page targeting")).not.toBeInTheDocument();
  });
});
