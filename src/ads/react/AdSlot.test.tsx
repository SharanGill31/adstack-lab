import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AdSlot } from "./AdSlot";

describe("AdSlot", () => {
  it("reserves the height for each breakpoint and hides where not served", () => {
    const { container } = render(<AdSlot siteId="daily-ledger" pageKey="front" slot="rail-halfpage" />);
    const el = container.firstElementChild as HTMLElement;
    expect(el).toHaveAttribute("id", "ad-daily-ledger-front-rail-halfpage");
    expect(el).toHaveClass("ad-slot");
    expect(el.dataset.adSlot).toBe("rail-halfpage");
    expect(el.style.getPropertyValue("--ad-h-desktop")).toBe("600px");
    expect(el.style.getPropertyValue("--ad-d-mobile")).toBe("none");
    expect(el.style.getPropertyValue("--ad-d-desktop")).toBe("flex");
  });

  it("labels the slot without adding content height", () => {
    const { getByText } = render(<AdSlot siteId="pitchside" pageKey="x" slot="top-leaderboard" />);
    expect(getByText("Advertisement")).toHaveClass("ad-slot__label");
  });

  it("throws for an unknown slot", () => {
    expect(() => render(<AdSlot siteId="pitchside" pageKey="x" slot="nope" />)).toThrow(/Unknown ad slot/);
  });
});
