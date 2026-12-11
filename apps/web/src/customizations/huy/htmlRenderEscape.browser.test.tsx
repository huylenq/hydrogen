import { injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { HtmlRenderDocument } from "../../components/files/BrowserDocumentFrame";

it("releases the focused inline figure when its page only stops Escape propagation", async () => {
  const html = injectHtmlRenderBootstrap(
    '<!doctype html><html><body><button onkeydown="event.stopPropagation()">Figure item</button></body></html>',
  );
  const src = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  using _url = { [Symbol.dispose]: () => URL.revokeObjectURL(src) };
  await using screen = await render(<HtmlRenderDocument src={src} title="Figure" />);
  const frame = screen.getByTitle("Figure");
  await page.frameLocator(frame).getByRole("button", { name: "Figure item" }).click();
  await expect.element(frame).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(frame).not.toHaveFocus();
});
