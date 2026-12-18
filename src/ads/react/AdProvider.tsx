"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { AdManager } from "../core/ad-manager";
import type { PageContext } from "../core/types";
import { getAdRuntime } from "../runtime";

/**
 * Collects slot registrations for the page. Child effects run before the
 * provider's own effect, so slots register here first and are handed to the
 * AdManager once it exists. Also survives React's mount/unmount/mount in dev.
 */
class SlotRegistry {
  private readonly slots = new Map<string, string>();
  private manager: AdManager | undefined;

  register(slotId: string, divId: string) {
    this.slots.set(divId, slotId);
    this.manager?.registerSlot(slotId, divId);
  }

  unregister(divId: string) {
    this.slots.delete(divId);
    this.manager?.unregisterSlot(divId);
  }

  attach(manager: AdManager) {
    this.manager = manager;
    for (const [divId, slotId] of this.slots) manager.registerSlot(slotId, divId);
  }

  detach() {
    this.manager = undefined;
  }
}

const SlotRegistryContext = createContext<SlotRegistry | null>(null);

interface Props {
  page: PageContext;
  children: ReactNode;
}

/**
 * One AdManager per page view. On client navigation the old page's effects
 * are cleaned up (Next keeps the route mounted but hidden), destroying its
 * manager and slots; the new page creates a fresh manager.
 */
export function AdProvider({ page, children }: Props) {
  const [registry] = useState(() => new SlotRegistry());
  const pageRef = useRef(page);
  const pageKey = `${page.siteId}/${page.slug ?? page.pageType}`;

  useEffect(() => {
    pageRef.current = page;
  });

  useEffect(() => {
    const runtime = getAdRuntime(pageRef.current.siteId);
    void runtime.consent.init();
    const manager = runtime.createManager(pageRef.current);
    registry.attach(manager);
    void manager.start();
    return () => {
      registry.detach();
      manager.destroy();
    };
  }, [registry, pageKey]);

  return <SlotRegistryContext value={registry}>{children}</SlotRegistryContext>;
}

/** Registers a server-rendered slot container with the page's AdManager. Renders nothing. */
export function AdSlotRegistrar({ slotId, divId }: { slotId: string; divId: string }) {
  const registry = useContext(SlotRegistryContext);
  useEffect(() => {
    if (!registry) return;
    registry.register(slotId, divId);
    return () => registry.unregister(divId);
  }, [registry, slotId, divId]);
  return null;
}
