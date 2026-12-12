/**
 * The page shown when Hive cannot start.
 *
 * A blank window with no explanation is the one outcome nobody can act
 * on. This page says what went wrong, in the app's own colours, and
 * gives the one command that fixes it.
 */

/**
 * Escapes text for HTML.
 *
 * The entities are built from character codes rather than written out:
 * an ampersand followed by "amp;" in source is easy to mangle, and a
 * mangled escape is an injection hole in an error page.
 */
const AMP = String.fromCharCode(38);
const LT = String.fromCharCode(60);
const GT = String.fromCharCode(62);
const QUOTE = String.fromCharCode(34);

function escape(text: string): string {
  return text
    .split(AMP)
    .join(`${AMP}amp;`)
    .split(LT)
    .join(`${AMP}lt;`)
    .split(GT)
    .join(`${AMP}gt;`)
    .split(QUOTE)
    .join(`${AMP}quot;`);
}

/** The HTML of the failure page. */
export function errorPageHtml(title: string, detail: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escape(title)}</title>
    <style>
      :root { color-scheme: dark; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background: #0e1013;
        color: #e7e9ec;
        font: 15px/1.6 "Segoe UI", system-ui, -apple-system, sans-serif;
      }
      main { max-width: 620px; padding: 48px 32px; }
      h1 {
        margin: 0 0 12px;
        font-size: 22px;
        font-weight: 600;
        letter-spacing: -0.01em;
      }
      p { margin: 0 0 20px; color: #a7adb6; }
      pre {
        margin: 0;
        padding: 16px 18px;
        border: 1px solid #23272e;
        border-radius: 8px;
        background: #15181d;
        color: #d8dce2;
        white-space: pre-wrap;
        word-break: break-word;
        font: 13px/1.65 ui-monospace, "Cascadia Mono", Consolas, monospace;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>${escape(title)}</h1>
      <p>Hive could not start its server.</p>
      <pre>${escape(detail)}</pre>
    </main>
  </body>
</html>`;
}

/** The failure page as a URL the window can load. */
export function errorPageUrl(title: string, detail: string): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    errorPageHtml(title, detail),
  )}`;
}
