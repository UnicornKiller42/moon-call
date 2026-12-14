import { Radio, levelOf } from "./audio.ts";
import { MoonLink } from "./call.ts";
import { barLine, bouncePhase, pruneFlights, renderLink, type Flight } from "./link.ts";
import { PERIGEE_KM, APOGEE_KM, oneWaySeconds, readoutLine } from "./physics.ts";
import { linkQualityLine } from "./quality.ts";

const distanceInput = must<HTMLInputElement>("distance");
const readout = must<HTMLParagraphElement>("readout");
const hearDelay = must<HTMLParagraphElement>("hear-delay");
const linkPre = must<HTMLPreElement>("link");
const linkHost = must<HTMLDivElement>("link-host");
const phaseEl = must<HTMLParagraphElement>("phase");
const speakerEl = must<HTMLParagraphElement>("speaker");
const barsEl = must<HTMLPreElement>("bars");
const soloBtn = must<HTMLButtonElement>("solo");
const filterBtn = must<HTMLButtonElement>("filter");
const beepBtn = must<HTMLButtonElement>("beep");
const soloStatus = must<HTMLParagraphElement>("solo-status");
const createBtn = must<HTMLButtonElement>("create");
const applyBtn = must<HTMLButtonElement>("apply");
const copyBtn = must<HTMLButtonElement>("copy");
const muteBtn = must<HTMLButtonElement>("mute");
const hangupBtn = must<HTMLButtonElement>("hangup");
const mine = must<HTMLTextAreaElement>("mine");
const theirs = must<HTMLTextAreaElement>("theirs");
const callStatus = must<HTMLParagraphElement>("call-status");
const linkQuality = must<HTMLParagraphElement>("link-quality");
const probeAscii = must<HTMLSpanElement>("probe-ascii");
const probeBox = must<HTMLSpanElement>("probe-box");

let radio: Radio | null = null;
let link: MoonLink | null = null;
let localStream: MediaStream | null = null;
let flights: Flight[] = [];
let flightId = 1;
let soloOn = false;
let filterOn = false;
let muted = false;
let sending = false;
let remoteOn = false;
let lastBounce = 0;
let lastUp = 0;
let lastDown = 0;
let qualityTimer = 0;
let qualityGeneration = 0;

distanceInput.min = String(PERIGEE_KM);
distanceInput.max = String(APOGEE_KM);
distanceInput.addEventListener("input", () => {
  publishDistance(currentKm());
  radio?.setDistance(currentKm());
});

soloBtn.addEventListener("click", () => {
  void toggleSolo().catch((err: unknown) => {
    soloStatus.textContent = err instanceof Error ? err.message : "Solo bounce could not start.";
  });
});
filterBtn.addEventListener("click", () => {
  void toggleFilter().catch((err: unknown) => {
    soloStatus.textContent = err instanceof Error ? err.message : "The filter could not start.";
  });
});
beepBtn.addEventListener("click", () => {
  void sendBeep();
});
createBtn.addEventListener("click", () => {
  void createOffer();
});
applyBtn.addEventListener("click", () => {
  void applyCode();
});
copyBtn.addEventListener("click", () => {
  void copyCode();
});
muteBtn.addEventListener("click", () => {
  toggleMute();
});
hangupBtn.addEventListener("click", () => {
  hangUp();
});

publishDistance(currentKm());
requestAnimationFrame(frame);

async function toggleSolo(): Promise<void> {
  const desk = await ensureRadio();
  if (soloOn) {
    soloOn = false;
    desk.setSolo(false);
    paintSolo();
    soloStatus.textContent = "Solo bounce off.";
    releaseMicIfIdle();
    return;
  }
  const stream = await ensureMic();
  soloOn = true;
  desk.setSolo(true);
  paintSolo();
  soloStatus.textContent = stream
    ? "Your voice returns after the Earth-Moon-Earth round trip."
    : "No microphone. The test beep still runs.";
}

async function toggleFilter(): Promise<void> {
  const desk = await ensureRadio();
  filterOn = !filterOn;
  desk.setFilter(filterOn);
  filterBtn.textContent = filterOn ? "[ RADIO FILTER ON ]" : "[ RADIO FILTER ]";
  filterBtn.classList.toggle("armed", filterOn);
  filterBtn.setAttribute("aria-pressed", filterOn ? "true" : "false");
}

async function sendBeep(): Promise<void> {
  try {
    const desk = await ensureRadio();
    const one = oneWaySeconds(currentKm());
    const startMs = performance.now();
    desk.playBeep(one * 2);
    flights.push({ id: flightId++, startMs, oneWayMs: one * 1000, mode: "bounce" });
    soloStatus.textContent = "Beep leaving Earth. The echo plays when it returns.";
  } catch (err) {
    soloStatus.textContent = err instanceof Error ? err.message : "The beep could not play.";
  }
}

async function createOffer(): Promise<void> {
  createBtn.disabled = true;
  try {
    callStatus.textContent = "Building offer...";
    await ensureRadio();
    const session = ensureLink();
    mine.value = await session.createOffer();
    sending = session.hasOutbound();
    mine.focus();
    mine.select();
    const micNote = sending ? "" : " No microphone on this station, so you can listen once connected.";
    callStatus.textContent =
      "Offer ready. Copy YOUR CODE and send it. Paste their reply below, then apply it." + micNote;
  } catch (err) {
    callStatus.textContent = err instanceof Error ? err.message : "Could not create an offer.";
  } finally {
    createBtn.disabled = false;
  }
}

async function applyCode(): Promise<void> {
  const code = theirs.value.trim();
  if (!code) {
    callStatus.textContent = "Paste their code first.";
    return;
  }
  applyBtn.disabled = true;
  try {
    await ensureRadio();
    const session = ensureLink();
    const reply = await session.apply(code);
    if (reply) {
      mine.value = reply;
      sending = session.hasOutbound();
      mine.focus();
      mine.select();
      callStatus.textContent = "Reply ready. Copy YOUR CODE and send it back.";
    } else {
      callStatus.textContent = "Reply applied. Connecting.";
    }
  } catch (err) {
    callStatus.textContent = err instanceof Error ? err.message : "Could not apply that code.";
  } finally {
    applyBtn.disabled = false;
  }
}

async function copyCode(): Promise<void> {
  const text = mine.value.trim();
  if (!text) {
    callStatus.textContent = "Nothing to copy yet.";
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    callStatus.textContent = "Copied.";
  } catch {
    mine.focus();
    mine.select();
    callStatus.textContent = "Code selected. Copy it from YOUR CODE.";
  }
}

function toggleMute(): void {
  muted = !muted;
  link?.setMuted(muted);
  radio?.setMicMuted(muted);
  muteBtn.textContent = muted ? "[ UNMUTE ]" : "[ MUTE ]";
  muteBtn.classList.toggle("armed", muted);
  muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
}

function hangUp(): void {
  link?.hangup();
  radio?.disconnectRemote();
  radio?.setMicMuted(false);
  sending = false;
  remoteOn = false;
  muted = false;
  muteBtn.textContent = "[ MUTE ]";
  muteBtn.classList.remove("armed");
  muteBtn.setAttribute("aria-pressed", "false");
  mine.value = "";
  theirs.value = "";
  callStatus.textContent = "Link closed.";
  releaseMicIfIdle();
}

function frame(now: number): void {
  flights = pruneFlights(flights, now);
  const cols = fittedColumns();
  setText(linkPre, renderLink(cols, now, flights));
  setText(phaseEl, bouncePhase(flights, now));
  if (radio) {
    const hearing = levelOf(radio.hear) > 0.02;
    setText(speakerEl, hearing ? "SPEAKER LIVE" : "SPEAKER IDLE");
    speakerEl.classList.toggle("live", hearing);
    const up = muted ? 0 : levelOf(radio.localAnalyser);
    const down = levelOf(radio.downlink);
    setText(barsEl, `${barLine("UPLINK", Math.min(1, up * 4))}\n${barLine("DOWNLINK", Math.min(1, down * 4))}`);
    spawnFromVoice(now, up, levelOf(radio.remoteSpawn));
  } else {
    setText(speakerEl, "SPEAKER IDLE");
    speakerEl.classList.remove("live");
    setText(barsEl, `${barLine("UPLINK", 0)}\n${barLine("DOWNLINK", 0)}`);
  }
  requestAnimationFrame(frame);
}

function spawnFromVoice(now: number, upLevel: number, remoteLevel: number): void {
  const oneMs = oneWaySeconds(currentKm()) * 1000;
  if (sending && !muted && upLevel > 0.05 && now - lastUp > 420) {
    flights.push({ id: flightId++, startMs: now, oneWayMs: oneMs, mode: "up" });
    lastUp = now;
  } else if (soloOn && !muted && upLevel > 0.05 && now - lastBounce > 480) {
    flights.push({ id: flightId++, startMs: now, oneWayMs: oneMs, mode: "bounce" });
    lastBounce = now;
  }
  if (remoteOn && remoteLevel > 0.04 && now - lastDown > 420) {
    flights.push({ id: flightId++, startMs: now, oneWayMs: oneMs, mode: "down" });
    lastDown = now;
  }
}

function publishDistance(km: number): void {
  const one = oneWaySeconds(km);
  const line = readoutLine(km);
  setText(readout, line);
  readout.dataset.oneWay = String(one);
  readout.dataset.roundTrip = String(one * 2);
  setText(
    hearDelay,
    `Incoming voice waits ${one.toFixed(2)} s. A reply takes ${(one * 2).toFixed(2)} s of light-time.`,
  );
}

function currentKm(): number {
  const km = Number(distanceInput.value);
  if (!Number.isFinite(km)) return 384_400;
  return Math.min(APOGEE_KM, Math.max(PERIGEE_KM, km));
}

async function ensureRadio(): Promise<Radio> {
  if (!radio) radio = new Radio(currentKm());
  radio.setDistance(currentKm());
  radio.setFilter(filterOn);
  radio.setSolo(soloOn);
  radio.setMicMuted(muted);
  await radio.resume();
  return radio;
}

async function ensureMic(): Promise<MediaStream | null> {
  if (localStream && localStream.getAudioTracks().some((track) => track.readyState === "live")) {
    return localStream;
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      video: false,
    });
  } catch {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch {
      return null;
    }
  }
  localStream = stream;
  (await ensureRadio()).connectMic(stream);
  return stream;
}

function releaseMicIfIdle(): void {
  if (soloOn || link?.isOpen()) return;
  if (!localStream) return;
  for (const track of localStream.getTracks()) track.stop();
  localStream = null;
  radio?.detachMic();
}

function ensureLink(): MoonLink {
  if (link) return link;
  const session = new MoonLink(() => ensureMic());
  session.onRemote = (stream) => {
    if (!radio) return;
    if (stream) {
      radio.connectRemote(stream);
      remoteOn = true;
    } else {
      radio.disconnectRemote();
      remoteOn = false;
    }
  };
  session.onState = (state) => {
    if (state === "connected") {
      const one = oneWaySeconds(currentKm());
      callStatus.textContent = `Connected. You hear them ${one.toFixed(2)} s after they speak.`;
      watchQuality(true);
    } else if (state === "disconnected") {
      watchQuality(false);
      callStatus.textContent = "Link dropped.";
    } else if (state === "failed") {
      watchQuality(false);
      callStatus.textContent = "Link failed. Create a new offer and try again.";
    } else if (state === "closed") {
      watchQuality(false);
    }
  };
  link = session;
  return session;
}

function watchQuality(live: boolean): void {
  window.clearInterval(qualityTimer);
  qualityTimer = 0;
  qualityGeneration += 1;
  const generation = qualityGeneration;
  if (!live) {
    setText(linkQuality, "");
    linkQuality.hidden = true;
    return;
  }
  linkQuality.hidden = false;
  setText(linkQuality, "Measuring the link.");
  const tick = (): void => {
    void paintQuality(generation);
  };
  tick();
  qualityTimer = window.setInterval(tick, 1000);
}

async function paintQuality(generation: number): Promise<void> {
  const session = link;
  if (!session || generation !== qualityGeneration) return;
  try {
    const sample = await session.linkSample();
    if (generation !== qualityGeneration) return;
    setText(linkQuality, sample ? linkQualityLine(sample) : "Measuring the link.");
  } catch {
    if (generation !== qualityGeneration) return;
    setText(linkQuality, "Measuring the link.");
  }
}

function paintSolo(): void {
  soloBtn.textContent = soloOn ? "[ SOLO MOON BOUNCE ON ]" : "[ SOLO MOON BOUNCE ]";
  soloBtn.classList.toggle("armed", soloOn);
  soloBtn.setAttribute("aria-pressed", soloOn ? "true" : "false");
}

function fittedColumns(): number {
  const ascii = probeAscii.getBoundingClientRect().width / (probeAscii.textContent?.length || 10);
  const box = probeBox.getBoundingClientRect().width / (probeBox.textContent?.length || 10);
  const charPx = Math.max(ascii, box, 1);
  const available = linkHost.clientWidth;
  if (!(available > 0)) return 36;
  return Math.max(20, Math.min(68, Math.floor(available / charPx)));
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function must<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}
