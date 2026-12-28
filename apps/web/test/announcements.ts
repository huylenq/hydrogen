import { vi } from "vite-plus/test";
import { act, fakeTimers } from "./render";

// Polite announcements can outlive the component that requested them.
export function captureAnnouncements() {
  const timers = fakeTimers();
  const regions = () => document.querySelectorAll('body > [aria-live="polite"]');
  const clear = () => {
    for (const region of regions()) region.textContent = "";
  };
  return {
    clear,
    async spoken() {
      await act(async () => vi.advanceTimersByTime(250));
      return Array.from(regions(), (region) => region.textContent).join("");
    },
    async [Symbol.asyncDispose]() {
      using _timers = timers;
      await act(() => vi.runAllTimers());
      clear();
    },
  };
}
