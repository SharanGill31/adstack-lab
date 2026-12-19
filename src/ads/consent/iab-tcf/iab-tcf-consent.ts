import { CmpApi } from "@iabtechlabtcf/cmpapi";
import { GVL, TCModel, TCString } from "@iabtechlabtcf/core";
import type { ConsentProvider, ConsentSiteConfig, ConsentState, Unsubscribe } from "../../core/types";
import { browserStorage, type ConsentStorage } from "./storage";
import vendors from "./vendors.json";

/** TCF policy version this CMP implements (TCF v2.2). Stored strings for other versions re-prompt. */
export const TCF_POLICY_VERSION = 5;

/** The publisher's partners, shown in the banner and kept in the GVL snapshot. */
export const DISCLOSED_VENDORS: ReadonlyArray<{ id: number; name: string; role: string }> = vendors;

export interface IabTcfConsentOptions {
  storage?: ConsentStorage;
  /** Loads the vendor list. Default: same-origin snapshot at /gvl/vendor-list.json, only when the reader decides. */
  loadGvl?: () => Promise<GVL>;
}

async function loadLocalGvl(): Promise<GVL> {
  GVL.baseUrl = "/gvl/";
  const gvl = new GVL("LATEST");
  await gvl.readyPromise;
  return gvl;
}

// __tcfapi is page-global, so there is one CmpApi per page whatever the number of providers.
let cmpApi: CmpApi | undefined;

function getCmpApi(config: ConsentSiteConfig): CmpApi {
  cmpApi ??= new CmpApi(config.cmpId, config.cmpVersion, true);
  return cmpApi;
}

/**
 * ConsentProvider backed by the IAB TCF libraries: exposes window.__tcfapi and
 * encodes a TCF v2.2 TC string when the reader accepts or rejects.
 */
export class IabTcfConsent implements ConsentProvider {
  private state: ConsentState;
  private readonly listeners = new Set<(s: ConsentState) => void>();
  private readonly storage: ConsentStorage;
  private readonly loadGvl: () => Promise<GVL>;
  private initialised = false;

  constructor(
    private readonly config: ConsentSiteConfig,
    options: IabTcfConsentOptions = {},
  ) {
    this.storage = options.storage ?? browserStorage;
    this.loadGvl = options.loadGvl ?? loadLocalGvl;
    this.state = { status: "pending", gdprApplies: config.gdprApplies };
  }

  async init(): Promise<ConsentState> {
    if (this.initialised) return this.state;
    this.initialised = true;
    const api = getCmpApi(this.config);

    if (!this.config.gdprApplies) {
      // No TCF signal needed: report gdprApplies=false and treat the decision as made.
      api.update(null);
      this.setState({ status: "accepted", gdprApplies: false });
      return this.state;
    }

    const restored = this.restore();
    if (restored) {
      api.update(restored.tcString!, false);
      this.setState(restored);
    } else {
      api.update("", true); // UI shown, no string yet
      this.notify();
    }
    return this.state;
  }

  getState(): ConsentState {
    return this.state;
  }

  whenDecided(): Promise<ConsentState> {
    if (this.state.status !== "pending") return Promise.resolve(this.state);
    return new Promise((resolve) => {
      const off = this.onChange((s) => {
        if (s.status === "pending") return;
        off();
        resolve(s);
      });
    });
  }

  acceptAll(): Promise<ConsentState> {
    return this.decide("accepted");
  }

  rejectAll(): Promise<ConsentState> {
    return this.decide("rejected");
  }

  reset(): void {
    this.storage.clear();
    if (this.config.gdprApplies) getCmpApi(this.config).update("", true);
    this.setState({ status: "pending", gdprApplies: this.config.gdprApplies });
  }

  onChange(cb: (s: ConsentState) => void): Unsubscribe {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private async decide(status: "accepted" | "rejected"): Promise<ConsentState> {
    const gvl = await this.loadGvl();
    const model = new TCModel(gvl);
    model.cmpId = this.config.cmpId;
    model.cmpVersion = this.config.cmpVersion;
    model.consentScreen = 1;
    model.consentLanguage = "EN";
    model.publisherCountryCode = this.config.publisherCC;
    model.isServiceSpecific = true;
    // Both choices were made after disclosing the same partners.
    model.setAllVendorsDisclosed();
    if (status === "accepted") model.setAll();
    else model.unsetAll();

    const tcString = TCString.encode(model);
    this.storage.write(tcString);
    getCmpApi(this.config).update(tcString, false);
    this.setState({ status, gdprApplies: true, tcString, vendorListVersion: Number(model.vendorListVersion) });
    return this.state;
  }

  /** A stored decision, if it is readable, ours and for the current policy version. */
  private restore(): ConsentState | null {
    const tcString = this.storage.read();
    if (!tcString) return null;
    try {
      const model = TCString.decode(tcString);
      if (model.cmpId !== this.config.cmpId || Number(model.policyVersion) !== TCF_POLICY_VERSION) throw new Error("stale");
      const accepted = model.vendorConsents.size > 0 || model.purposeConsents.size > 0;
      return {
        status: accepted ? "accepted" : "rejected",
        gdprApplies: true,
        tcString,
        vendorListVersion: Number(model.vendorListVersion),
      };
    } catch {
      this.storage.clear();
      return null;
    }
  }

  private setState(next: ConsentState) {
    this.state = next;
    this.notify();
  }

  private notify() {
    for (const cb of [...this.listeners]) cb(this.state);
  }
}
