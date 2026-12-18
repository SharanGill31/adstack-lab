export interface Section {
  id: string;
  name: string;
}

export interface Publication {
  id: string;
  name: string;
  tagline: string;
  sections: Section[];
  /** Static Tailwind class names so the compiler can see them. */
  theme: { masthead: string; accentText: string; accentBorder: string };
}

export interface Article {
  slug: string;
  siteId: string;
  section: string;
  title: string;
  standfirst: string;
  author: string;
  /** ISO 8601, UTC. */
  publishedAt: string;
  /** Lowercase, hyphenated. Become GAM key-values later. */
  tags: string[];
  paragraphs: string[];
}
