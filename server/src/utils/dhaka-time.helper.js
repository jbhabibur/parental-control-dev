/**
 * Bangladesh Standard Time (Asia/Dhaka, UTC+6) helpers.
 * Ensures 24-hour daily screen time and per-app session totals
 * reset consistently at 12:00 AM Bangladesh time regardless of server timezone.
 */

export const DHAKA_TIMEZONE = "Asia/Dhaka";

export const getDhakaIsoDate = (input = new Date()) => {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: DHAKA_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DHAKA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
};

export const getDhakaHour = (input = new Date()) => {
  const date = input instanceof Date ? input : new Date(input);
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: DHAKA_TIMEZONE,
    hour: "2-digit",
    hour12: false,
  }).format(date);
  const h = Number.parseInt(hourStr, 10);
  return Number.isFinite(h) ? h % 24 : 0;
};

export const getDhakaShortDateLabel = (input = new Date()) => {
  const date = input instanceof Date ? input : new Date(input);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: DHAKA_TIMEZONE,
    month: "short",
    day: "numeric",
  }).format(date);
};

export const getDhakaTimeLabel = (input = new Date()) => {
  const date = input instanceof Date ? input : new Date(input);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: DHAKA_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
};

export const getDhakaMidnightMs = (input = new Date()) => {
  const iso = getDhakaIsoDate(input);
  const ms = new Date(`${iso}T00:00:00+06:00`).getTime();
  return Number.isFinite(ms) ? ms : Date.now();
};

/**
 * Aggregates today's usage sessions cleanly since 12:00 AM Asia/Dhaka (UTC+6),
 * merging overlapping intervals per package and capping grand total <= elapsed Dhaka seconds (max 24h).
 */
export const aggregateTodayUsageFromSessions = (sessions = []) => {
  const nowMs = Date.now();
  const dhakaMidnightMs = getDhakaMidnightMs(nowMs);
  const maxDaySecs = Math.min(
    86400,
    Math.max(0, Math.floor((nowMs - dhakaMidnightMs) / 1000)),
  );

  const intervalsByPkg = new Map();
  for (const s of sessions || []) {
    const pkg = s?.packageName;
    if (!pkg || pkg === "com.android.systemui" || pkg === "android") continue;
    const rawStart = s.startTime ? new Date(s.startTime).getTime() : 0;
    const rawEnd = s.endTime ? new Date(s.endTime).getTime() : 0;
    const startMs = Math.max(dhakaMidnightMs, rawStart);
    const endMs = Math.min(nowMs, rawEnd);
    if (endMs - startMs < 1000) continue;
    if (!intervalsByPkg.has(pkg)) intervalsByPkg.set(pkg, []);
    intervalsByPkg.get(pkg).push([startMs, endMs]);
  }

  const todayUsageSecondsByPackage = {};
  let grandTotalSecs = 0;

  for (const [pkg, intervals] of intervalsByPkg.entries()) {
    intervals.sort((a, b) => a[0] - b[0]);
    let mergedStart = intervals[0][0];
    let mergedEnd = intervals[0][1];
    let pkgMs = 0;
    for (let i = 1; i < intervals.length; i++) {
      const [s, e] = intervals[i];
      if (s <= mergedEnd) {
        if (e > mergedEnd) mergedEnd = e;
      } else {
        pkgMs += mergedEnd - mergedStart;
        mergedStart = s;
        mergedEnd = e;
      }
    }
    pkgMs += mergedEnd - mergedStart;
    const secs = Math.floor(pkgMs / 1000);
    if (secs > 0) {
      todayUsageSecondsByPackage[pkg] = secs;
      grandTotalSecs += secs;
    }
  }

  if (grandTotalSecs > maxDaySecs && maxDaySecs > 0) {
    const ratio = maxDaySecs / grandTotalSecs;
    for (const pkg of Object.keys(todayUsageSecondsByPackage)) {
      todayUsageSecondsByPackage[pkg] = Math.floor(
        todayUsageSecondsByPackage[pkg] * ratio,
      );
    }
  } else if (maxDaySecs === 0) {
    for (const pkg of Object.keys(todayUsageSecondsByPackage)) {
      delete todayUsageSecondsByPackage[pkg];
    }
  }

  const todayUsageByPackage = {};
  for (const [pkg, secs] of Object.entries(todayUsageSecondsByPackage)) {
    todayUsageByPackage[pkg] = Math.floor(secs / 60);
  }

  return { todayUsageSecondsByPackage, todayUsageByPackage };
};
