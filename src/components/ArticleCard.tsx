import Link from "next/link";
import type { Article, Publication } from "@/content";
import { getSectionName } from "@/content";
import { formatDate } from "./format";

interface Props {
  pub: Publication;
  article: Article;
  lead?: boolean;
}

export function ArticleCard({ pub, article, lead = false }: Props) {
  return (
    <article className={lead ? "border-b border-zinc-200 pb-6" : "border-t border-zinc-200 pt-4"}>
      <p className={`text-xs font-semibold uppercase tracking-wide ${pub.theme.accentText}`}>
        {getSectionName(pub, article.section)}
      </p>
      <h2 className={lead ? "mt-1 text-3xl font-bold leading-tight" : "mt-1 text-lg font-semibold leading-snug"}>
        <Link href={`/${pub.id}/${article.slug}`} className="hover:underline">
          {article.title}
        </Link>
      </h2>
      {lead ? <p className="mt-2 text-lg text-zinc-600">{article.standfirst}</p> : null}
      <p className="mt-2 text-sm text-zinc-500">
        {article.author} · <time dateTime={article.publishedAt}>{formatDate(article.publishedAt)}</time>
      </p>
    </article>
  );
}
