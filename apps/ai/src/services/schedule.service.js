/**
 * Converts a local wall-clock date+time in an IANA timezone to a UTC Date.
 */
function zonedDateTimeToUtc({ year, month, day, hour, minute }, timeZone = "UTC") {
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  const parts = {};
  for (const p of dtf.formatToParts(new Date(naiveUtc))) {
    parts[p.type] = p.value;
  }

  const zonedAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    0,
    0,
  );
  const offsetMs = zonedAsUtc - naiveUtc;
  return new Date(naiveUtc - offsetMs);
}

function getZonedYmd(date, timeZone = "UTC") {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = {};
  for (const p of dtf.formatToParts(date)) {
    parts[p.type] = p.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
  };
}

/**
 * Computes evenly divided or daily/interval time-bound execution timestamps
 * for splitting a larger task into scheduled PR subtasks.
 *
 * @param {object | undefined} schedule
 * @param {Date} [now=new Date()]
 * @returns {Array<{ dayNumber: number, scheduledAt: string }>}
 */
export function computeTimeBoundSlots(schedule, now = new Date()) {
  if (!schedule) return [];

  const mode = schedule.mode || "daily";
  const timeZone = schedule.timezone || "Asia/Kolkata";

  if (mode === "interval") {
    const count = Math.max(1, Math.min(30, Number(schedule.taskCount || schedule.totalDays || 4)));
    const intervalMs = Math.max(1, Number(schedule.intervalMinutes || 60)) * 60_000;
    const startMs = schedule.startAt ? Date.parse(schedule.startAt) : now.getTime() + intervalMs;
    const baseMs = Number.isFinite(startMs) ? startMs : now.getTime() + intervalMs;

    return Array.from({ length: count }, (_, idx) => ({
      dayNumber: idx + 1,
      scheduledAt: new Date(baseMs + idx * intervalMs).toISOString(),
    }));
  }

  if (mode === "window" && schedule.startAt && schedule.endAt) {
    const startMs = Date.parse(schedule.startAt);
    const endMs = Date.parse(schedule.endAt);
    const count = Math.max(1, Math.min(30, Number(schedule.taskCount || schedule.totalDays || 5)));

    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const span = endMs - startMs;
      const step = count === 1 ? 0 : Math.floor(span / (count - 1));
      return Array.from({ length: count }, (_, idx) => ({
        dayNumber: idx + 1,
        scheduledAt: new Date(startMs + idx * step).toISOString(),
      }));
    }
  }

  // Default "daily" mode: 1 subtask per day at `dailyTime` (default 09:00) in `timezone`
  const count = Math.max(1, Math.min(60, Number(schedule.taskCount || schedule.totalDays || 5)));
  const [hourStr, minStr] = String(schedule.dailyTime || "09:00").split(":");
  const hour = Number(hourStr) || 9;
  const minute = Number(minStr) || 0;

  const anchorDate = schedule.startAt ? new Date(schedule.startAt) : now;
  const startYmd = getZonedYmd(Number.isNaN(anchorDate.getTime()) ? now : anchorDate, timeZone);

  let firstUtc = zonedDateTimeToUtc({ ...startYmd, hour, minute }, timeZone);
  if (!schedule.startAt && firstUtc.getTime() <= now.getTime()) {
    firstUtc = new Date(firstUtc.getTime() + 24 * 60 * 60_000);
  }

  return Array.from({ length: count }, (_, idx) => {
    const slotDate = new Date(firstUtc.getTime() + idx * 24 * 60 * 60_000);
    return {
      dayNumber: idx + 1,
      scheduledAt: slotDate.toISOString(),
    };
  });
}
