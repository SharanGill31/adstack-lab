import { describe, expect, it } from "vitest";
import { getArticles, getPublications } from ".";

const pubs = getPublications();
const all = pubs.flatMap((p) => getArticles(p.id).map((a) => ({ pub: p, a })));

describe("mock content", () => {
  it("has the two demo publications", () => {
    expect(pubs.map((p) => p.id)).toEqual(["daily-ledger", "pitchside"]);
  });

  it("has an Elections section with articles on The Daily Ledger", () => {
    expect(getArticles("daily-ledger").filter((a) => a.section === "elections").length).toBeGreaterThan(0);
  });

  it.each(all.map(({ pub, a }) => [`${pub.id}/${a.slug}`, pub, a] as const))("%s is valid", (_, pub, a) => {
    expect(a.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(pub.sections.map((s) => s.id)).toContain(a.section);
    // The in-article slot goes after paragraph 3, with body text after it.
    expect(a.paragraphs.length).toBeGreaterThanOrEqual(5);
    for (const tag of a.tags) expect(tag).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(Number.isNaN(Date.parse(a.publishedAt))).toBe(false);
  });

  it("slugs are unique per publication", () => {
    for (const p of pubs) {
      const slugs = getArticles(p.id).map((a) => a.slug);
      expect(new Set(slugs).size).toBe(slugs.length);
    }
  });
});
