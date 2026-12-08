import { describe, expect, it } from "vitest";
import { errorPageHtml, errorPageUrl } from "./errorPage";

/**
 * The page shown when Hive cannot start.
 *
 * It is the only thing a person sees when something goes wrong, so it
 * has to say what happened and cannot be talked into saying something
 * else.
 */

/**
 * The HTML entities the page uses, built from character codes.
 *
 * Writing them out in source is a trap: an ampersand followed by "lt;"
 * reads as markup to anything that touches the file, and the test then
 * asserts against the wrong thing.
 */
const AMP = String.fromCharCode(38);
const LT = String.fromCharCode(60);
const GT = String.fromCharCode(62);

const escaped = (text: string) =>
  text
    .split(AMP)
    .join(`${AMP}amp;`)
    .split(LT)
    .join(`${AMP}lt;`)
    .split(GT)
    .join(`${AMP}gt;`);

describe("errorPageHtml", () => {
  it("says what went wrong", () => {
    const html = errorPageHtml("Hive could not start", "the CLI is missing");
    expect(html).toContain("Hive could not start");
    expect(html).toContain("the CLI is missing");
  });

  it("does not let the message become markup", () => {
    const html = errorPageHtml(
      "Hive could not start",
      "<script>alert('x')</script>",
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain(escaped("<script>"));
    // The text itself is still readable.
    expect(html).toContain("alert('x')");
  });

  it("does not let the title become markup", () => {
    const html = errorPageHtml("<img src=x onerror=alert(1)>", "detail");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain(escaped("<img src=x onerror=alert(1)>"));
  });

  it("escapes ampersands so entities are not mangled", () => {
    const html = errorPageHtml("title", "a & b");
    expect(html).not.toContain("a & b");
    expect(html).toContain(escaped("a & b"));
  });
});

describe("errorPageUrl", () => {
  it("is a URL the window can load", () => {
    const url = errorPageUrl("Hive could not start", "detail");
    expect(url.startsWith("data:text/html;charset=utf-8,")).toBe(true);
  });

  it("round-trips the message", () => {
    const url = errorPageUrl("Hive could not start", "a & b <c>");
    const decoded = decodeURIComponent(url.split(",").slice(1).join(","));
    expect(decoded).not.toContain("a & b <c>");
    expect(decoded).toContain(escaped("a & b <c>"));
  });
});
