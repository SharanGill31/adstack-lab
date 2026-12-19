"use client";

import { useEffect, useReducer, useState, type ReactNode } from "react";
import type { AdEvent, EventBus } from "../core/events";
import type { BidInfo, Size } from "../core/types";
import {
  describeEvent,
  formatKeyValues,
  formatVital,
  initialDebugState,
  reduceDebugState,
  type DebugSlot,
  type DebugState,
} from "../features/debug-state";
import { useWebVitals } from "./useWebVitals";

type Action = { replay: readonly AdEvent[] } | { event: AdEvent };

function reducer(state: DebugState, action: Action): DebugState {
  if ("event" in action) return reduceDebugState(state, action.event);
  return replay(action.replay);
}

const replay = (events: readonly AdEvent[]) => events.reduce(reduceDebugState, initialDebugState);

const RATING_COLOR = { good: "text-emerald-400", "needs-improvement": "text-amber-400", poor: "text-red-400" };

const formatSize = ([width, height]: Size) => `${width}x${height}`;

/**
 * Everything here comes from the event bus. Fixed to the viewport, and below the
 * consent banner, so it never covers the choice.
 *
 * Content that moves inside a fixed panel still counts as layout shift, and would
 * spoil the CLS shown here. So the body is re-created on every event (its key):
 * new elements have no earlier position to shift from. Keep controls out of it,
 * because they would lose focus.
 */
export function DebugPanelView({ bus }: { bus: EventBus }) {
  const [state, dispatch] = useReducer(reducer, bus, (b) => replay(b.history()));
  const [open, setOpen] = useState(true);
  const [showLog, setShowLog] = useState(false);
  useWebVitals(bus);

  useEffect(() => {
    dispatch({ replay: bus.history() }); // again: events may have arrived since the first render
    return bus.onAny((event) => dispatch({ event }));
  }, [bus]);

  return (
    <section
      aria-label="Ad debug panel"
      className="fixed right-2 top-2 z-40 flex max-h-[45vh] w-[calc(100vw-1rem)] max-w-sm flex-col overflow-hidden rounded-md bg-zinc-900 font-mono text-[11px] leading-4 text-zinc-200 shadow-xl md:max-h-[calc(100vh-1rem)]"
    >
      <div className="flex shrink-0 font-semibold text-white">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex-1 px-3 py-2 text-left hover:bg-zinc-800"
        >
          <span aria-hidden="true">{open ? "−" : "+"} </span>
          Ad debug
        </button>
        {open && (
          <button
            type="button"
            aria-pressed={showLog}
            onClick={() => setShowLog(!showLog)}
            className="px-3 py-2 hover:bg-zinc-800 aria-pressed:bg-zinc-700"
          >
            Event log
          </button>
        )}
      </div>
      {open && (
        // Focusable, so it can be scrolled with the keyboard.
        <div tabIndex={0} role="group" aria-label="Details" className="overflow-y-auto overscroll-contain border-t border-zinc-700 px-3 py-2">
          <div key={state.eventCount}>{showLog ? <Log state={state} /> : <Summary state={state} />}</div>
        </div>
      )}
    </section>
  );
}

function Log({ state: { log } }: { state: DebugState }) {
  return (
    <ol>
      {log.map((event, i) => (
        <li key={i} className="break-words">
          <span className="text-zinc-400">{(event.at / 1000).toFixed(2)}s</span> {event.type}{" "}
          <span className="text-zinc-400">{describeEvent(event)}</span>
        </li>
      ))}
    </ol>
  );
}

function Summary({ state }: { state: DebugState }) {
  return (
    <div className="flex flex-col gap-3">
      <Overview state={state} />
      {state.errors.length > 0 && (
        <Group title="Errors">
          {state.errors.map((error, i) => (
            <p key={i} className="break-words text-red-400">
              {error.source}: {error.message}
            </p>
          ))}
        </Group>
      )}
      <Group title="Page targeting">
        <KeyValueList items={state.page ? formatKeyValues(state.page.targeting) : []} />
      </Group>
      <Group title="Slots">
        {state.slots.length === 0 && <p className="text-zinc-400">none yet</p>}
        <ul className="flex flex-col gap-2">
          {state.slots.map((slot) => (
            <SlotRow key={slot.divId} slot={slot} />
          ))}
        </ul>
      </Group>
    </div>
  );
}

function Overview({ state: { consent, stage, vitals } }: { state: DebugState }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3">
      <dt className="text-zinc-400">Consent</dt>
      <dd>{consent?.status ?? "unknown"}</dd>
      {consent?.tcString && (
        <>
          <dt className="text-zinc-400">TC string</dt>
          <dd className="truncate" title={consent.tcString}>
            {consent.tcString}
          </dd>
        </>
      )}
      <dt className="text-zinc-400">Stage</dt>
      <dd>{stage ?? "starting"}</dd>
      {(["LCP", "CLS", "INP"] as const).map((name) => {
        const metric = vitals[name];
        return (
          <div key={name} className="contents">
            <dt className="text-zinc-400">{name}</dt>
            <dd data-vital={name} className={metric && RATING_COLOR[metric.rating]}>
              {metric ? `${formatVital(name, metric.value)} (${metric.rating})` : "not measured yet"}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="font-semibold text-zinc-400">{title}</h2>
      {children}
    </div>
  );
}

function KeyValueList({ items }: { items: string[] }) {
  if (items.length === 0) return <p className="text-zinc-400">none yet</p>;
  return (
    <ul className="flex flex-wrap gap-1">
      {items.map((item) => (
        <li key={item} className="max-w-full break-all rounded bg-zinc-800 px-1">
          {item}
        </li>
      ))}
    </ul>
  );
}

function SlotRow({ slot }: { slot: DebugSlot }) {
  const { slotId, status, sizes, renderedSize, lazyPhase, refreshCount, auction, targeting, note } = slot;
  const facts = [
    sizes.map(formatSize).join(", "),
    renderedSize && `filled ${formatSize(renderedSize)}`,
    lazyPhase && `lazy: ${lazyPhase} margin reached`,
    refreshCount > 0 && `refreshed ${refreshCount}×`,
  ].filter(Boolean);
  const result = auction?.result;

  return (
    <li data-debug-slot={slotId} className="border-l-2 border-zinc-600 pl-2">
      <p className="flex justify-between gap-2">
        <span className="font-semibold text-white">{slotId}</span>
        <span>{status}</span>
      </p>
      {facts.length > 0 && <p className="text-zinc-400">{facts.join(" · ")}</p>}
      {note && <p className="text-amber-400">{note}</p>}
      {auction && (
        <p>
          {auction.bidder} auction:{" "}
          {result ? `${result.durationMs} ms${result.timedOut ? ", timed out" : ""}` : `running, limit ${auction.timeoutMs} ms`}
        </p>
      )}
      {result?.bids.map((bid) => (
        <Bid key={bid.bidder} bid={bid} won={bid.bidder === result.winner?.bidder} />
      ))}
      {Object.keys(targeting).length > 0 && <KeyValueList items={formatKeyValues(targeting)} />}
    </li>
  );
}

function Bid({ bid, won }: { bid: BidInfo; won: boolean }) {
  const { bidder, status, cpm, currency, size, timeToRespondMs, mocked } = bid;
  // Only these two statuses have a price. A blocked bidder was never asked, mocked or not.
  const priced = status === "bid" || status === "rejected-floor";
  return (
    <p>
      {bidder}: {status}
      {priced && ` ${cpm.toFixed(2)} ${currency}`}
      {size && ` ${formatSize(size)}`}
      {timeToRespondMs !== undefined && ` in ${timeToRespondMs} ms`}
      {won && <span className="text-emerald-400"> winner</span>}
      {priced && mocked && <span className="ml-1 rounded bg-amber-400 px-1 font-semibold text-zinc-900">MOCKED</span>}
    </p>
  );
}
