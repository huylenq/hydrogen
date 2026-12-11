import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { CustomSnoozeDialogHost } from "../../components/LazyRootDialogs";
import { requestCustomSnooze } from "../../components/customSnoozeDialogStore";

function freezeDate(at: Date): Disposable {
  vi.setSystemTime(at);
  return { [Symbol.dispose]: () => vi.useRealTimers() };
}

it("starts the selected arbitrary duration at confirmation", async () => {
  using _clock = freezeDate(new Date(2026, 8, 27, 3));
  await using _screen = await render(<CustomSnoozeDialogHost />);
  const choice = requestCustomSnooze();
  const amount = page.getByLabelText("Snooze for");
  await expect.element(amount).toHaveValue("30");
  await expect.element(amount).toHaveFocus();
  await amount.fill("12345.5");
  const confirmed = new Date(2026, 8, 27, 4);
  vi.setSystemTime(confirmed);
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  expect(await choice).toEqual({
    snoozedUntil: new Date(confirmed.getTime() + 12345.5 * 60_000).toISOString(),
  });
});

it.each(["-1", "0"])("rejects duration %s without completing the form", async (invalid) => {
  await using _screen = await render(<CustomSnoozeDialogHost />);
  const choice = requestCustomSnooze();
  await page.getByLabelText("Snooze for").fill(invalid);
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("Enter a positive duration.");
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(await choice).toBeNull();
});

it("opens quick snooze empty and focused, accepts a seconds suffix on Enter", async () => {
  using _clock = freezeDate(new Date("2026-09-27T03:00:00Z"));
  await using _screen = await render(<CustomSnoozeDialogHost />);
  const choice = requestCustomSnooze(true);
  const amount = page.getByRole("textbox", { name: "Duration" });
  await expect.element(amount).toHaveValue("");
  await expect.element(amount).toHaveFocus();
  await amount.fill("45s");
  await userEvent.keyboard("{Enter}");
  expect(await choice).toEqual({ snoozedUntil: "2026-09-27T03:00:45.000Z" });
});

it("cancels an invalid quick duration with Escape", async () => {
  await using _screen = await render(<CustomSnoozeDialogHost />);
  const choice = requestCustomSnooze(true);
  await page.getByRole("textbox", { name: "Duration" }).fill("0h");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("alert")).toHaveTextContent("Enter a positive duration.");
  await userEvent.keyboard("{Escape}");
  expect(await choice).toBeNull();
});

it("schedules the selected local date and time", async () => {
  using _clock = freezeDate(new Date(2026, 9, 1, 3));
  await using _screen = await render(<CustomSnoozeDialogHost />);
  const choice = requestCustomSnooze();
  await page.getByText("Date and time", { exact: true }).click();
  await page.getByLabelText("Date", { exact: true }).click();
  await page.getByRole("button", { name: /October 2nd, 2026/ }).click();
  await page.getByLabelText("Time", { exact: true }).fill("14:30");
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  expect(await choice).toEqual({ snoozedUntil: new Date(2026, 9, 2, 14, 30).toISOString() });
});
