import { Fragment, type ReactNode } from "react";

interface Props {
  paragraphs: string[];
  /** Rendered after paragraph `insertAfter` (1-based), e.g. the in-article ad slot. */
  insert?: ReactNode;
  insertAfter?: number;
}

export function ArticleBody({ paragraphs, insert, insertAfter = 3 }: Props) {
  return (
    <div className="space-y-5 text-lg leading-8">
      {paragraphs.map((text, i) => (
        <Fragment key={i}>
          <p>{text}</p>
          {insert && i + 1 === insertAfter ? insert : null}
        </Fragment>
      ))}
    </div>
  );
}
