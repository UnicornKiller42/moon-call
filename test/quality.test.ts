import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { linkQualityLine, sampleFromStats, type StatReport } from "../src/quality.ts";

test("a quiet link says the round trip and that nothing was lost", () => {
  assert.equal(
    linkQualityLine({ roundTripSeconds: 0.042, packetsReceived: 800, packetsLost: 0 }),
    "Round trip 42 milliseconds. No packets lost.",
  );
  assert.equal(
    linkQualityLine({ roundTripSeconds: 0.001, packetsReceived: 10, packetsLost: 0 }),
    "Round trip 1 millisecond. No packets lost.",
  );
  assert.equal(
    linkQualityLine({ roundTripSeconds: 0, packetsReceived: 4, packetsLost: 0 }),
    "Round trip 0 milliseconds. No packets lost.",
  );
});

test("packet loss is a plain count of audio packets", () => {
  assert.equal(
    linkQualityLine({ roundTripSeconds: 0.08, packetsReceived: 97, packetsLost: 3 }),
    "Round trip 80 milliseconds. 3 of 100 packets lost.",
  );
  assert.equal(
    linkQualityLine({ roundTripSeconds: 0.08, packetsReceived: 49, packetsLost: 1 }),
    "Round trip 80 milliseconds. 1 of 50 packets lost.",
  );
  assert.equal(
    linkQualityLine({ roundTripSeconds: 0.015, packetsReceived: 1_200, packetsLost: 12 }),
    "Round trip 15 milliseconds. 12 of 1,212 packets lost.",
  );
});

test("a long round trip is spoken in seconds", () => {
  assert.equal(
    linkQualityLine({ roundTripSeconds: 1.25, packetsReceived: 20, packetsLost: 0 }),
    "Round trip 1.25 seconds. No packets lost.",
  );
  assert.equal(
    linkQualityLine({ roundTripSeconds: 0.9996, packetsReceived: 20, packetsLost: 0 }),
    "Round trip 1.00 seconds. No packets lost.",
  );
});

test("missing measurements stay in plain words", () => {
  assert.equal(
    linkQualityLine({ roundTripSeconds: null, packetsReceived: 0, packetsLost: 0 }),
    "Round trip not measured yet. No audio packets yet.",
  );
  assert.equal(
    linkQualityLine({ roundTripSeconds: null, packetsReceived: 12, packetsLost: 0 }),
    "Round trip not measured yet. No packets lost.",
  );
  assert.equal(
    linkQualityLine({ roundTripSeconds: Number.NaN, packetsReceived: 3, packetsLost: -2 }),
    "Round trip not measured yet. No packets lost.",
  );
});

test("stats use the selected pair round trip and inbound audio packets", () => {
  const stats: StatReport[] = [
    { type: "transport", selectedCandidatePairId: "pair-a" },
    {
      id: "pair-b",
      type: "candidate-pair",
      state: "succeeded",
      nominated: true,
      currentRoundTripTime: 0.5,
    },
    { id: "pair-a", type: "candidate-pair", state: "succeeded", currentRoundTripTime: 0.042 },
    { type: "inbound-rtp", kind: "video", packetsReceived: 9, packetsLost: 9 },
    { type: "inbound-rtp", kind: "audio", packetsReceived: 100, packetsLost: 2 },
    { type: "remote-inbound-rtp", kind: "audio", roundTripTime: 0.9, packetsLost: 7 },
  ];
  assert.deepEqual(sampleFromStats(stats), {
    roundTripSeconds: 0.042,
    packetsReceived: 100,
    packetsLost: 2,
  });
});

test("stats fall back to a nominated pair, then to the remote audio round trip", () => {
  const nominated: StatReport[] = [
    { type: "candidate-pair", state: "in-progress", nominated: true, currentRoundTripTime: 0.8 },
    { type: "candidate-pair", state: "succeeded", nominated: true, currentRoundTripTime: 0.033 },
    { type: "remote-inbound-rtp", kind: "audio", roundTripTime: 0.2 },
  ];
  assert.equal(sampleFromStats(nominated).roundTripSeconds, 0.033);

  const remote: StatReport[] = [
    { type: "candidate-pair", state: "succeeded", nominated: true },
    { type: "remote-inbound-rtp", kind: "video", roundTripTime: 0.4 },
    { type: "remote-inbound-rtp", kind: "audio", roundTripTime: 0.028 },
    { type: "inbound-rtp", mediaType: "audio", packetsReceived: 40, packetsLost: -3 },
    { type: "inbound-rtp", kind: "audio", packetsReceived: 10, packetsLost: 1 },
  ];
  assert.deepEqual(sampleFromStats(remote), {
    roundTripSeconds: 0.028,
    packetsReceived: 50,
    packetsLost: 1,
  });
});

test("empty stats have nothing to report", () => {
  assert.deepEqual(sampleFromStats([]), {
    roundTripSeconds: null,
    packetsReceived: 0,
    packetsLost: 0,
  });
});

test("the page says the WebRTC connection uses Google's STUN server only to find a route", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const call = readFileSync(new URL("../src/call.ts", import.meta.url), "utf8");
  assert.match(html, /id="stun-notice"/);
  assert.match(
    html,
    /The WebRTC connection uses Google's public STUN server \(stun\.l\.google\.com:19302\) only to discover a network route\. No audio goes through it\./,
  );
  assert.match(call, /stun:stun\.l\.google\.com:19302/);
});

test("a live call shows link quality and refreshes it every second", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const call = readFileSync(new URL("../src/call.ts", import.meta.url), "utf8");
  assert.match(html, /id="link-quality"/);
  assert.match(main, /linkQualityLine/);
  assert.match(main, /setInterval\([\s\S]*?1000\)/);
  assert.match(call, /sampleFromStats/);
});
