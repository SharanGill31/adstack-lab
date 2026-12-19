import { ledgerArticles } from "./articles/ledger";
import { pitchsideArticles } from "./articles/pitchside";
import { publications } from "./sites";
import type { Article, Publication } from "./types";

export type { Article, Publication, Section } from "./types";

const articles: Article[] = [...ledgerArticles, ...pitchsideArticles];

export function getPublications(): Publication[] {
  return publications;
}

export function getPublication(siteId: string): Publication | undefined {
  return publications.find((p) => p.id === siteId);
}

/** Newest first. */
export function getArticles(siteId: string): Article[] {
  return articles
    .filter((a) => a.siteId === siteId)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export function getArticle(siteId: string, slug: string): Article | undefined {
  return articles.find((a) => a.siteId === siteId && a.slug === slug);
}

export function getSectionName(pub: Publication, sectionId: string): string {
  return pub.sections.find((s) => s.id === sectionId)?.name ?? sectionId;
}
