const UNHANDLED_ESCAPE_METHOD = "t3/notifications/unhandled-escape";

// Inline figures release focus only after the page has had its chance to handle Escape.
// Prefer an equivalent upstream inline-frame escape bridge when available.
export const HTML_RENDER_UNHANDLED_ESCAPE_SCRIPT = `
if (window.parent !== window && document.getElementById("t3-theme")) {
  window.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !event.isTrusted || event.isComposing) return;
    setTimeout(function () {
      if (!event.defaultPrevented) {
        window.parent.postMessage({ jsonrpc: "2.0", method: ${JSON.stringify(UNHANDLED_ESCAPE_METHOD)} }, "*");
      }
    }, 0);
  }, true);
}
`;

/** Whether a framed page reports an Escape it left alone. */
export function isHtmlRenderUnhandledEscape(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const { jsonrpc, method } = data as Record<string, unknown>;
  return jsonrpc === "2.0" && method === UNHANDLED_ESCAPE_METHOD;
}
