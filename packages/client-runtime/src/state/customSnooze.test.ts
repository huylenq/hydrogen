// oxlint-disable effecttsgo/global-date -- Tests exercise local calendar and elapsed-time snooze input.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  resolveCustomSnooze,
  resolveSnoozePreset,
  resolveSnoozeDuration,
} from "./threadSettled.ts";

const now = new Date(2026, 8, 14, 14, 30);

afterEach(() => vi.unstubAllEnvs());

describe("custom snooze", () => {
  it.each([["2026-09-14", "14:30"]])(
    "rejects invalid or non-future calendar input %s %s",
    (date, time) => {
      expect(resolveCustomSnooze({ mode: "date", date, time }, now)).toBeNull();
    },
  );

  it.each([
    ["minutes", "45", 45 * 60_000],
    ["minutes", "125", 125 * 60_000],
    ["minutes", "0.5", 30_000],
    ["hours", "1.5", 90 * 60_000],
    ["days", "2", 48 * 3_600_000],
  ] as const)("resolves %s from the confirmation time", (unit, amount, elapsed) => {
    const confirmedAt = new Date(now.getTime() + 5 * 60_000);
    expect(resolveCustomSnooze({ mode: "duration", amount, unit }, confirmedAt)).toBe(
      new Date(confirmedAt.getTime() + elapsed).toISOString(),
    );
  });

  it.each(["0"])("rejects invalid duration %s", (amount) => {
    expect(resolveCustomSnooze({ mode: "duration", amount, unit: "hours" }, now)).toBeNull();
  });

  it("rejects nonexistent local times at the spring DST transition", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(
      resolveCustomSnooze(
        { mode: "date", date: "2027-03-14", time: "02:30" },
        new Date("2027-03-01T00:00:00Z"),
      ),
    ).toBeNull();
  });

  it("uses the second occurrence of a repeated time once the first has passed", () => {
    vi.stubEnv("TZ", "America/Toronto");
    const now = new Date("2027-11-07T01:15:00-05:00");
    const wake = "2027-11-07T06:30:00.000Z";
    expect(resolveCustomSnooze({ mode: "date", date: "2027-11-07", time: "01:30" }, now)).toBe(
      wake,
    );
    expect(
      resolveSnoozePreset({ kind: "at", day: "today", time: "01:30" }, now)?.snoozedUntil,
    ).toBe(wake);
  });

  it("treats duration days as 24 hours across DST", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const before = new Date(2027, 2, 13, 12);
    const wake = resolveCustomSnooze({ mode: "duration", amount: "1", unit: "days" }, before);
    expect(wake).toBe(new Date(2027, 2, 14, 13).toISOString());
  });
});

describe("snooze duration shorthand", () => {
  it.each([
    ["30s", 30_000],
    ["15m", 900_000],
    ["24h", 86_400_000],
    ["2d", 172_800_000],
    ["15", 900_000],
    ["1.5h", 5_400_000],
    [".5m", 30_000],
    [" 30 S ", 30_000],
  ])("resolves %s from confirmation time", (input, elapsed) => {
    expect(resolveSnoozeDuration(input, now)).toBe(new Date(now.getTime() + elapsed).toISOString());
  });

  it.each([
    "",
    "0",
    "0s",
    "-1m",
    "NaN",
    "Infinity",
    "1e300",
    "2w",
    "1h30m",
    "15minutes",
    "1..5m",
    "9".repeat(400),
  ])("rejects invalid duration %s", (input) =>
    expect(resolveSnoozeDuration(input, now)).toBeNull(),
  );
});
