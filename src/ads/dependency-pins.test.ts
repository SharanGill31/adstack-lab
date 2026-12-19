import { describe, expect, it } from "vitest";
import pkg from "../../package.json";

// The ad stack's behaviour depends on exact vendor versions (Prebid module
// names, TCF encoding). A caret range here would silently change it.
const PINNED = ["prebid.js", "@iabtechlabtcf/core", "@iabtechlabtcf/cmpapi"] as const;

describe("vendor dependency pins", () => {
  it.each(PINNED)("%s is pinned to an exact version", (name) => {
    const deps: Record<string, string> = pkg.dependencies;
    expect(deps[name]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
