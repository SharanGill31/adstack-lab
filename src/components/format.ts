const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** Deterministic (UTC) so server and client output always match. */
export function formatDate(iso: string): string {
  return dateFormat.format(new Date(iso));
}
