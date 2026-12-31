import { describe, expect, it, vi } from "vite-plus/test";
import ChatMarkdown from "~/components/ChatMarkdown";
import { act, render } from "../../../test/render";
import "~/index.css";

describe("ChatMarkdown favicon privacy", () => {
  it("shows site icons and leaves private links, missing icons and Google's default globe text-only", async () => {
    using requests = vi
      .spyOn(HTMLImageElement.prototype, "src", "set")
      .mockImplementation(function (this: HTMLImageElement, src: string) {
        const size = new URL(src).searchParams.get("url") === "http://example.com" ? 32 : 16;
        this.setAttribute(
          "src",
          `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"/>`)}`,
        );
      });
    const markdown = (url: string) => <ChatMarkdown cwd="/tmp/project" text={`[Link](${url})`} />;
    await using screen = await render(
      markdown("https://example.com:8443/report?filter=private#notes"),
    );
    const { container, rerender } = screen;
    await vi.waitFor(() => expect(container.querySelector("a img")).toBeVisible());
    expect(container.querySelector("a img")?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(requests).toHaveBeenCalledExactlyOnceWith(
      "https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&nfrp=2&url=http%3A%2F%2Fexample.com&size=32",
    );
    requests.mockClear();
    for (const url of [
      "http://192.168.1.10:8080",
      "http://localhost:3000",
      "http://home.arpa",
      "https://docs.tailnet.ts.net",
      "http://100.64.0.42/private",
    ]) {
      await rerender(markdown(url));
      expect(container.querySelectorAll("a img, a svg")).toHaveLength(0);
    }
    expect(requests).not.toHaveBeenCalled();
    await rerender(markdown("https://example.org"));
    await vi.waitFor(() => expect(container.querySelectorAll("a img, a svg")).toHaveLength(0));
    await rerender(markdown("https://example.com"));
    await vi.waitFor(() => expect(container.querySelector("a img")).toBeVisible());
    await act(() => {
      container.querySelector("a img")!.dispatchEvent(new Event("error"));
    });
    expect(container.querySelectorAll("a img, a svg")).toHaveLength(0);
    requests.mockClear();
    await rerender(markdown("https://github.com/pingdotgg/t3code/pull/1"));
    expect(requests).not.toHaveBeenCalled();
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.querySelector("a svg")).not.toBeNull();
  });
});
