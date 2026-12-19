import { GVL, TCString } from "@iabtechlabtcf/core";
import { describe, expect, it, vi } from "vitest";
import snapshot from "../../../../public/gvl/vendor-list.json";
import type { ConsentSiteConfig } from "../../core/types";
import { DISCLOSED_VENDORS, IabTcfConsent, TCF_POLICY_VERSION } from "./iab-tcf-consent";
import { memoryStorage } from "./storage";

const config: ConsentSiteConfig = { cmpId: 4095, cmpVersion: 1, gdprApplies: true, publisherCC: "GB" };
const GOOGLE = 755;
const XANDR = 32;

function makeConsent(stored: string | null = null, overrides: Partial<ConsentSiteConfig> = {}) {
  const storage = memoryStorage(stored);
  const loadGvl = vi.fn(async () => {
    const gvl = new GVL(structuredClone(snapshot) as never);
    await gvl.readyPromise;
    return gvl;
  });
  const consent = new IabTcfConsent({ ...config, ...overrides }, { storage, loadGvl });
  return { consent, storage, loadGvl };
}

type TCData = { tcString: string; eventStatus: string; gdprApplies: boolean; cmpStatus: string; cmpId: number };

function getTCData(): Promise<TCData> {
  return new Promise((resolve) =>
    (window as unknown as { __tcfapi: (...a: unknown[]) => void }).__tcfapi("getTCData", 2, (d: TCData) => resolve(d)),
  );
}

describe("IabTcfConsent", () => {
  it("starts pending with the UI shown and does not load the vendor list", async () => {
    const { consent, loadGvl } = makeConsent();
    expect((await consent.init()).status).toBe("pending");
    expect(loadGvl).not.toHaveBeenCalled();
    const data = await getTCData();
    expect(data.eventStatus).toBe("cmpuishown");
    expect(data.tcString).toBe("");
  });

  it("encodes a TCF v2.2 string consenting to the disclosed partners on Accept all", async () => {
    const { consent, storage } = makeConsent();
    await consent.init();
    const state = await consent.acceptAll();

    expect(state).toMatchObject({ status: "accepted", gdprApplies: true, vendorListVersion: snapshot.vendorListVersion });
    expect(storage.read()).toBe(state.tcString);

    const model = TCString.decode(state.tcString!);
    expect(model.cmpId).toBe(4095);
    expect(Number(model.policyVersion)).toBe(TCF_POLICY_VERSION);
    expect(Number(model.vendorListVersion)).toBe(snapshot.vendorListVersion);
    expect(model.isServiceSpecific).toBe(true);
    expect(model.publisherCountryCode).toBe("GB");
    expect(model.purposeConsents.has(1)).toBe(true);
    expect(model.vendorConsents.has(GOOGLE)).toBe(true);
    expect(model.vendorConsents.has(XANDR)).toBe(true);
    // TCF 2.2: no legitimate interest for purposes 1 and 3–6.
    for (const p of [1, 3, 4, 5, 6]) expect(model.purposeLegitimateInterests.has(p)).toBe(false);
    expect(model.vendorsDisclosed.has(GOOGLE)).toBe(true);
  });

  it("encodes no consents and no legitimate interests on Reject all, with partners disclosed", async () => {
    const { consent } = makeConsent();
    await consent.init();
    const state = await consent.rejectAll();
    expect(state.status).toBe("rejected");

    const model = TCString.decode(state.tcString!);
    expect(model.purposeConsents.size).toBe(0);
    expect(model.vendorConsents.size).toBe(0);
    expect(model.purposeLegitimateInterests.size).toBe(0);
    expect(model.vendorLegitimateInterests.size).toBe(0);
    expect(model.vendorsDisclosed.has(GOOGLE)).toBe(true);
    expect(model.vendorsDisclosed.has(XANDR)).toBe(true);
  });

  it("exposes the decision through __tcfapi", async () => {
    const { consent } = makeConsent();
    await consent.init();
    const { tcString } = await consent.acceptAll();
    const data = await getTCData();
    expect(data).toMatchObject({ tcString, eventStatus: "useractioncomplete", gdprApplies: true, cmpId: 4095 });
  });

  it("resolves whenDecided and notifies listeners once the reader decides", async () => {
    const { consent } = makeConsent();
    await consent.init();
    const seen: string[] = [];
    consent.onChange((s) => seen.push(s.status));
    const decided = consent.whenDecided();
    await consent.rejectAll();
    await expect(decided).resolves.toMatchObject({ status: "rejected" });
    expect(seen).toEqual(["rejected"]);
  });

  it("restores a stored decision without showing the UI or loading the vendor list", async () => {
    const first = makeConsent();
    await first.consent.init();
    const { tcString } = await first.consent.acceptAll();

    const second = makeConsent(tcString!);
    const state = await second.consent.init();
    expect(state).toMatchObject({ status: "accepted", tcString });
    await expect(second.consent.whenDecided()).resolves.toMatchObject({ status: "accepted" });
    expect(second.loadGvl).not.toHaveBeenCalled();
    // eventStatus "tcloaded" on a fresh page is checked in e2e/consent.spec.ts: __tcfapi state is page-global here.
  });

  it("restores a stored rejection as rejected", async () => {
    const first = makeConsent();
    await first.consent.init();
    const { tcString } = await first.consent.rejectAll();
    expect((await makeConsent(tcString!).consent.init()).status).toBe("rejected");
  });

  it("discards an unreadable stored string and asks again", async () => {
    const { consent, storage } = makeConsent("not-a-tc-string");
    expect((await consent.init()).status).toBe("pending");
    expect(storage.read()).toBeNull();
  });

  it("discards a string written by a different CMP", async () => {
    const first = makeConsent();
    await first.consent.init();
    const { tcString } = await first.consent.acceptAll();
    const { consent } = makeConsent(tcString!, { cmpId: 300 });
    expect((await consent.init()).status).toBe("pending");
  });

  it("forgets the decision on reset", async () => {
    const { consent, storage } = makeConsent();
    await consent.init();
    await consent.acceptAll();
    consent.reset();
    expect(consent.getState().status).toBe("pending");
    expect(storage.read()).toBeNull();
    expect((await getTCData()).eventStatus).toBe("cmpuishown");
  });

  it("treats the decision as made when GDPR does not apply", async () => {
    const { consent } = makeConsent(null, { gdprApplies: false });
    expect(await consent.init()).toEqual({ status: "accepted", gdprApplies: false });
    expect((await getTCData()).gdprApplies).toBe(false);
  });

  it("only calls init once", async () => {
    const { consent } = makeConsent();
    await consent.init();
    await consent.acceptAll();
    expect((await consent.init()).status).toBe("accepted");
  });
});

describe("GVL snapshot", () => {
  it("is a v3 list for TCF policy 5 containing exactly the disclosed partners", () => {
    expect(snapshot.gvlSpecificationVersion).toBe(3);
    expect(snapshot.tcfPolicyVersion).toBe(TCF_POLICY_VERSION);
    expect(Object.keys(snapshot.vendors).map(Number).sort()).toEqual(DISCLOSED_VENDORS.map((v) => v.id).sort());
    expect(Object.keys(snapshot.purposes)).toHaveLength(11);
  });
});
