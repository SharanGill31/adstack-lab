import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ArticleBody } from "./ArticleBody";

describe("ArticleBody", () => {
  it("inserts content after paragraph 3", () => {
    const { container } = render(
      <ArticleBody paragraphs={["a", "b", "c", "d", "e"]} insert={<div data-testid="slot" />} />,
    );
    const children = Array.from(container.firstElementChild!.children);
    expect(children.map((el) => el.tagName)).toEqual(["P", "P", "P", "DIV", "P", "P"]);
  });

  it("renders only paragraphs when nothing is inserted", () => {
    const { container } = render(<ArticleBody paragraphs={["a", "b"]} />);
    expect(container.querySelectorAll("p")).toHaveLength(2);
    expect(container.firstElementChild!.children).toHaveLength(2);
  });
});
