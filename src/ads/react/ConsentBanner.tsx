"use client";

import { useEffect, useState } from "react";
import { DISCLOSED_VENDORS } from "../consent/iab-tcf/iab-tcf-consent";
import type { ConsentState } from "../core/types";
import { getAdRuntime } from "../runtime";

/**
 * Accept all / Reject all banner. Fixed to the viewport bottom, so showing or
 * hiding it never shifts the page. Renders nothing on the server and until the
 * stored decision has been checked, so returning readers never see it flash.
 */
export function ConsentBanner({ siteId }: { siteId: string }) {
  const [state, setState] = useState<ConsentState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const { consent } = getAdRuntime(siteId);
    const off = consent.onChange(setState);
    void consent.init().then(setState);
    return off;
  }, [siteId]);

  if (state?.status !== "pending") return null;

  const decide = (choice: "accept" | "reject") => async () => {
    setBusy(true);
    const { consent } = getAdRuntime(siteId);
    try {
      await (choice === "accept" ? consent.acceptAll() : consent.rejectAll());
    } finally {
      setBusy(false);
    }
  };

  const partners = DISCLOSED_VENDORS.map((v) => v.name).join(" and ");

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="consent-title"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-zinc-200 bg-white shadow-[0_-4px_24px_rgba(0,0,0,0.08)]"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-5 md:flex-row md:items-end md:justify-between">
        <div className="max-w-3xl text-sm leading-6 text-zinc-700">
          <h2 id="consent-title" className="text-base font-semibold text-zinc-900">
            Your privacy choices
          </h2>
          <p className="mt-1">
            We and our {DISCLOSED_VENDORS.length} advertising partners ({partners}) would like to store and access
            information on your device, and use it for personalised advertising, ad measurement and audience research.
            If you reject, we still show limited, non-personalised ads.
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Demo IAB TCF v2.2 consent manager. You can change your choice from the page footer.
          </p>
        </div>
        <div className="flex shrink-0 gap-3">
          <button
            type="button"
            onClick={decide("reject")}
            disabled={busy}
            className="rounded-md border border-zinc-300 px-5 py-2.5 text-sm font-semibold text-zinc-900 hover:bg-zinc-50 disabled:opacity-50"
          >
            Reject all
          </button>
          <button
            type="button"
            onClick={decide("accept")}
            disabled={busy}
            className="rounded-md border border-zinc-900 bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-zinc-700 disabled:opacity-50"
          >
            Accept all
          </button>
        </div>
      </div>
    </div>
  );
}

/** Forgets the decision and reloads, so no ad already loaded keeps the old consent. */
export function ConsentSettingsButton({ siteId }: { siteId: string }) {
  return (
    <button
      type="button"
      className="underline"
      onClick={() => {
        getAdRuntime(siteId).consent.reset();
        window.location.reload();
      }}
    >
      Privacy settings
    </button>
  );
}
