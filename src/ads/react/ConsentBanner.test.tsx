import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeConsent } from "../testing/fakes";

let consent: FakeConsent;
vi.mock("../runtime", () => ({ getAdRuntime: () => ({ consent }) }));

const { ConsentBanner } = await import("./ConsentBanner");

describe("ConsentBanner", () => {
  beforeEach(() => {
    consent = new FakeConsent("pending");
  });

  it("shows after init when no decision is stored, naming the partners", async () => {
    render(<ConsentBanner siteId="daily-ledger" />);
    expect(await screen.findByRole("dialog", { name: "Your privacy choices" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Google Advertising Products and Xandr, Inc.");
    expect(consent.calls).toEqual(["init"]);
  });

  it.each([
    ["Accept all", "acceptAll"],
    ["Reject all", "rejectAll"],
  ])("%s records the choice and hides the banner", async (label, call) => {
    render(<ConsentBanner siteId="daily-ledger" />);
    fireEvent.click(await screen.findByRole("button", { name: label }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(consent.calls).toContain(call);
  });

  it("never shows for a returning reader", async () => {
    consent = new FakeConsent("accepted");
    render(<ConsentBanner siteId="daily-ledger" />);
    await act(async () => {});
    expect(consent.calls).toEqual(["init"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reappears when the decision is reset", async () => {
    consent = new FakeConsent("accepted");
    render(<ConsentBanner siteId="daily-ledger" />);
    await act(async () => {});
    act(() => consent.reset());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
