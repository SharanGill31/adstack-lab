#!/usr/bin/env node
/**
 * Refreshes public/gvl/vendor-list.json from the official IAB Global Vendor
 * List (v3). Run by hand (`npm run gvl:update`), never at runtime: CMPs must
 * serve their own copy of the list.
 *
 * The snapshot keeps every purpose, feature, stack and text, but only the
 * vendors in src/ads/consent/iab-tcf/vendors.json: the publisher's own
 * partners. Adding a bidder means adding its GVL id there and re-running this.
 */
import { readFile, writeFile } from "node:fs/promises";

const SOURCE = "https://vendor-list.consensu.org/v3/vendor-list.json";
const VENDORS = new URL("../src/ads/consent/iab-tcf/vendors.json", import.meta.url);
const OUT = new URL("../public/gvl/vendor-list.json", import.meta.url);

const wanted = JSON.parse(await readFile(VENDORS, "utf8"));
const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`GET ${SOURCE} → ${res.status}`);
const gvl = await res.json();

if (gvl.gvlSpecificationVersion !== 3) throw new Error(`Expected GVL v3, got ${gvl.gvlSpecificationVersion}`);

const vendors = {};
for (const { id, name } of wanted) {
  const vendor = gvl.vendors[id];
  if (!vendor) throw new Error(`Vendor ${id} (${name}) is not in the GVL`);
  if (vendor.deletedDate) throw new Error(`Vendor ${id} (${name}) was deleted on ${vendor.deletedDate}`);
  vendors[id] = vendor;
}

await writeFile(OUT, `${JSON.stringify({ ...gvl, vendors })}\n`);
console.log(
  `Wrote GVL v${gvl.vendorListVersion} (policy ${gvl.tcfPolicyVersion}, ${gvl.lastUpdated}) with vendors ${Object.keys(vendors).join(", ")}`,
);
