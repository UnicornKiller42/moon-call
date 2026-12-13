export type FlightMode = "bounce" | "up" | "down";

export type Flight = {
  id: number;
  startMs: number;
  oneWayMs: number;
  mode: FlightMode;
};

export function bouncePhase(flights: Flight[], nowMs: number): string {
  let latest: Flight | null = null;
  for (const flight of flights) {
    if (flight.mode !== "bounce") continue;
    if (!latest || flight.startMs > latest.startMs) latest = flight;
  }
  if (!latest) return "STANDBY";
  const elapsed = nowMs - latest.startMs;
  const oneWay = latest.oneWayMs;
  if (elapsed < 0) return "STANDBY";
  if (elapsed < oneWay - 100) return "OUTBOUND";
  if (elapsed < oneWay + 160) return "MOON REFLECTION";
  if (elapsed < oneWay * 2) return "RETURN";
  if (elapsed < oneWay * 2 + 500) return "ECHO ARRIVED";
  return "STANDBY";
}

export function trackLine(width: number, nowMs: number, flights: Flight[]): string {
  const cols = Math.max(8, width);
  const chars = new Array<string>(cols);
  const shift = Math.floor(nowMs / 140);
  for (let i = 0; i < cols; i++) {
    chars[i] = (i + shift) % 5 === 0 ? "~" : ".";
  }
  let moonFlash = false;
  let arriveFlash = false;
  for (const flight of flights) {
    const elapsed = nowMs - flight.startMs;
    const oneWay = Math.max(1, flight.oneWayMs);
    if ((flight.mode === "bounce" || flight.mode === "up") && elapsed >= 0 && elapsed <= oneWay) {
      const col = Math.min(cols - 1, Math.round((elapsed / oneWay) * (cols - 1)));
      chars[col] = ">";
    }
    if (flight.mode === "bounce" && Math.abs(elapsed - oneWay) <= 140) moonFlash = true;
    const returning =
      flight.mode === "down" || (flight.mode === "bounce" && elapsed > oneWay && elapsed <= oneWay * 2);
    if (returning) {
      const local = flight.mode === "bounce" ? elapsed - oneWay : elapsed;
      if (local >= 0 && local <= oneWay) {
        const col = Math.min(cols - 1, Math.max(0, Math.round((1 - local / oneWay) * (cols - 1))));
        chars[col] = "<";
      }
    }
    if (flight.mode === "bounce" && elapsed >= oneWay * 2 && elapsed <= oneWay * 2 + 420) {
      arriveFlash = true;
    }
  }
  if (moonFlash) chars[cols - 1] = "*";
  if (arriveFlash) chars[0] = "#";
  return chars.join("");
}

function fitLabel(inner: number): string {
  const left = inner >= 12 ? "EARTH" : "E";
  const right = inner >= 12 ? "MOON" : "M";
  const gap = inner - left.length - right.length;
  if (gap < 1) return (left + right).slice(0, inner).padEnd(inner, " ");
  return left + " ".repeat(gap) + right;
}

export function renderLink(width: number, nowMs: number, flights: Flight[]): string {
  const cols = Math.max(16, width);
  const inner = cols - 2;
  const top = "╔" + "═".repeat(inner) + "╗";
  const label = "║" + fitLabel(inner) + "║";
  const track = "║" + trackLine(inner, nowMs, flights) + "║";
  const bottom = "╚" + "═".repeat(inner) + "╝";
  return [top, label, track, bottom].join("\n");
}

export function pruneFlights(flights: Flight[], nowMs: number): Flight[] {
  return flights.filter((flight) => {
    const age = nowMs - flight.startMs;
    const keep = flight.mode === "bounce" ? flight.oneWayMs * 2 + 560 : flight.oneWayMs + 120;
    return age <= keep;
  });
}

export function barLine(label: string, level: number, cells = 16): string {
  const name = label.padEnd(8, " ").slice(0, 8);
  const clamped = Math.max(0, Math.min(1, level));
  const filled = Math.round(clamped * cells);
  return `${name}[${"#".repeat(filled)}${".".repeat(cells - filled)}]`;
}
