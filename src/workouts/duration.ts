/** `52:30` is 3150 seconds and `1:52:30` is 6750; anything else is null. */
export function parseDuration(text: string): number | null {
  const match = /^(?:(\d+):([0-5]\d)|(\d+)):([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  const [, hours, minutesOfHour, minutes, seconds] = match;
  return hours !== undefined
    ? Number(hours) * 3600 + Number(minutesOfHour) * 60 + Number(seconds)
    : Number(minutes) * 60 + Number(seconds);
}

/** 3150 seconds is `52:30`, and 6750 is `1:52:30`. */
export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

/** 3150 seconds over 10 km is `5:15/km`. */
export function formatPace(durationS: number, distanceM: number): string {
  return `${formatDuration(Math.round((durationS * 1000) / distanceM))}/km`;
}
