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
