import assert from "node:assert/strict";
import test from "node:test";
import {
  APOGEE_KM,
  MEAN_KM,
  PERIGEE_KM,
  oneWaySeconds,
  readoutLine,
} from "../src/physics.ts";
import { barLine, bouncePhase, renderLink, trackLine, type Flight } from "../src/link.ts";
import { decodeSignal, encodeSignal } from "../src/signal.ts";

test("mean Earth-Moon light time is 1.28 s one way and 2.56 s round trip", () => {
  const one = oneWaySeconds(MEAN_KM);
  assert.equal(one.toFixed(2), "1.28");
  assert.equal((one * 2).toFixed(2), "2.56");
  assert.equal(MEAN_KM, 384_400);
});

test("perigee and apogee span 1.21 s to 1.35 s", () => {
  assert.equal(PERIGEE_KM, 363_300);
  assert.equal(APOGEE_KM, 405_500);
  assert.equal(oneWaySeconds(PERIGEE_KM).toFixed(2), "1.21");
  assert.equal((oneWaySeconds(PERIGEE_KM) * 2).toFixed(2), "2.42");
  assert.equal(oneWaySeconds(APOGEE_KM).toFixed(2), "1.35");
  assert.equal((oneWaySeconds(APOGEE_KM) * 2).toFixed(2), "2.71");
});

test("readout names distance and both delays", () => {
  assert.equal(
    readoutLine(MEAN_KM),
    "384,400 km · 1.28 s each way · 2.56 s round trip",
  );
  assert.equal(
    readoutLine(PERIGEE_KM),
    "363,300 km · 1.21 s each way · 2.42 s round trip",
  );
  assert.equal(
    readoutLine(APOGEE_KM),
    "405,500 km · 1.35 s each way · 2.71 s round trip",
  );
});

test("a moon-bounce beep travels out, reflects, returns, and arrives", () => {
  const ow = oneWaySeconds(MEAN_KM) * 1000;
  const flight: Flight = { id: 1, startMs: 0, oneWayMs: ow, mode: "bounce" };
  const flights = [flight];

  assert.equal(bouncePhase(flights, -20), "STANDBY");
  assert.equal(bouncePhase(flights, 300), "OUTBOUND");
  const early = trackLine(41, 300, flights);
  const outboundAt = early.indexOf(">");
  assert.ok(outboundAt >= 0 && outboundAt < 16, early);

  assert.equal(bouncePhase(flights, ow), "MOON REFLECTION");
  const atMoon = trackLine(41, ow, flights);
  assert.equal(atMoon[atMoon.length - 1], "*");

  assert.equal(bouncePhase(flights, ow * 1.5), "RETURN");
  const comingBack = trackLine(41, ow * 1.5, flights);
  assert.ok(comingBack.includes("<"), comingBack);

  assert.equal(bouncePhase(flights, ow * 2 + 80), "ECHO ARRIVED");
  const home = trackLine(41, ow * 2 + 80, flights);
  assert.equal(home[0], "#");
});

test("uplink travels toward the moon and downlink travels toward earth", () => {
  const ow = 1000;
  const up: Flight = { id: 2, startMs: 0, oneWayMs: ow, mode: "up" };
  const down: Flight = { id: 3, startMs: 0, oneWayMs: ow, mode: "down" };
  const upLine = trackLine(21, 0, [up]);
  const downLine = trackLine(21, 0, [down]);
  assert.equal(upLine[0], ">");
  assert.equal(downLine[downLine.length - 1], "<");
  const upLater = trackLine(21, ow, [up]);
  const downLater = trackLine(21, ow, [down]);
  assert.equal(upLater[upLater.length - 1], ">");
  assert.equal(downLater[0], "<");
});

test("link frame is a box and signal bars stay narrow", () => {
  const frame = renderLink(36, 0, []);
  const lines = frame.split("\n");
  assert.equal(lines.length, 4);
  for (const line of lines) assert.equal(line.length, 36);
  assert.equal(lines[0][0], "╔");
  assert.equal(lines[0][35], "╗");
  assert.ok(lines[1].includes("EARTH"));
  assert.ok(lines[1].includes("MOON"));
  assert.equal(barLine("UPLINK", 0), "UPLINK  [................]");
  assert.equal(barLine("DOWNLINK", 1), "DOWNLINK[################]");
  assert.equal(barLine("UPLINK", 0.5).length, barLine("DOWNLINK", 0).length);
});

test("offer codes round-trip and reject junk", () => {
  const sdp = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n";
  const code = encodeSignal({ t: "offer", sdp });
  assert.ok(code.startsWith("MOON1."));
  assert.equal(decodeSignal(code).t, "offer");
  assert.equal(decodeSignal(`\n${code.slice(0, 12)}\n${code.slice(12)}\n`).sdp, sdp);
  assert.throws(() => decodeSignal("hello"));
});
