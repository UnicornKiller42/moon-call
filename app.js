"use strict";
(() => {
  // src/physics.ts
  var SPEED_OF_LIGHT_KM_S = 299792.458;
  var PERIGEE_KM = 363300;
  var APOGEE_KM = 405500;
  function oneWaySeconds(distanceKm) {
    return distanceKm / SPEED_OF_LIGHT_KM_S;
  }
  function roundTripSeconds(distanceKm) {
    return oneWaySeconds(distanceKm) * 2;
  }
  function formatKm(km) {
    return Math.round(km).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function readoutLine(km) {
    const one = oneWaySeconds(km);
    const trip = one * 2;
    return `${formatKm(km)} km \xB7 ${one.toFixed(2)} s each way \xB7 ${trip.toFixed(2)} s round trip`;
  }

  // src/audio.ts
  function levelOf(analyser) {
    const buf = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const sample = (buf[i] - 128) / 128;
      sum += sample * sample;
    }
    return Math.sqrt(sum / buf.length);
  }
  function tone(ctx, dest, start, end, frequency, peak, type) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    if (typeof frequency === "number") osc.frequency.setValueAtTime(frequency, start);
    else frequency(osc);
    gain.gain.setValueAtTime(1e-4, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(1e-4, end);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(start);
    osc.stop(end + 0.02);
  }
  var Radio = class {
    constructor(distanceKm) {
      this.micSource = null;
      this.remoteSource = null;
      this.filterOn = false;
      this.soloOn = false;
      this.distanceKm = distanceKm;
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.hear = this.ctx.createAnalyser();
      this.hear.fftSize = 1024;
      this.master.connect(this.hear);
      this.hear.connect(this.ctx.destination);
      this.soloDelay = this.ctx.createDelay(8);
      this.callDelay = this.ctx.createDelay(8);
      this.soloOut = this.ctx.createGain();
      this.soloOut.gain.value = 0;
      this.soloDelay.connect(this.soloOut);
      this.soloOut.connect(this.master);
      this.micGate = this.ctx.createGain();
      this.dry = this.ctx.createGain();
      this.wet = this.ctx.createGain();
      this.wet.gain.value = 0;
      this.band = this.ctx.createBiquadFilter();
      this.band.type = "bandpass";
      this.band.frequency.value = 1400;
      this.band.Q.value = 0.7;
      this.localAnalyser = this.ctx.createAnalyser();
      this.localAnalyser.fftSize = 1024;
      this.micGate.connect(this.localAnalyser);
      this.micGate.connect(this.dry);
      this.micGate.connect(this.band);
      this.dry.connect(this.soloDelay);
      this.band.connect(this.wet);
      this.wet.connect(this.soloDelay);
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.makeNoise();
      noise.loop = true;
      const noiseBand = this.ctx.createBiquadFilter();
      noiseBand.type = "bandpass";
      noiseBand.frequency.value = 1800;
      noiseBand.Q.value = 0.55;
      this.noiseGain = this.ctx.createGain();
      this.noiseGain.gain.value = 0;
      noise.connect(noiseBand);
      noiseBand.connect(this.noiseGain);
      this.noiseGain.connect(this.soloDelay);
      noise.start();
      this.remoteSpawn = this.ctx.createAnalyser();
      this.remoteSpawn.fftSize = 1024;
      this.downlink = this.ctx.createAnalyser();
      this.downlink.fftSize = 1024;
      this.remoteGate = this.ctx.createGain();
      this.remoteGate.gain.value = 0;
      this.callDelay.connect(this.remoteGate);
      this.remoteGate.connect(this.downlink);
      this.downlink.connect(this.master);
      this.applyDistance();
    }
    async resume() {
      if (this.ctx.state === "suspended") await this.ctx.resume();
    }
    setDistance(km) {
      if (!Number.isFinite(km) || km <= 0) return;
      this.distanceKm = km;
      this.applyDistance();
    }
    setFilter(on) {
      this.filterOn = on;
      this.syncGains();
    }
    setSolo(on) {
      this.soloOn = on;
      this.syncGains();
    }
    setMicMuted(muted2) {
      this.micGate.gain.value = muted2 ? 0 : 1;
    }
    connectMic(stream) {
      this.detachMic();
      this.micSource = this.ctx.createMediaStreamSource(stream);
      this.micSource.connect(this.micGate);
    }
    detachMic() {
      this.micSource?.disconnect();
      this.micSource = null;
    }
    connectRemote(stream) {
      this.disconnectRemote();
      this.remoteSource = this.ctx.createMediaStreamSource(stream);
      this.remoteSource.connect(this.remoteSpawn);
      this.remoteSource.connect(this.callDelay);
      this.remoteGate.gain.value = 1;
    }
    disconnectRemote() {
      this.remoteSource?.disconnect();
      this.remoteSource = null;
      this.remoteGate.gain.value = 0;
    }
    playBeep(roundTrip) {
      const delaySeconds = Math.max(0, Math.min(7.5, roundTrip));
      const now = this.ctx.currentTime;
      const side = this.ctx.createGain();
      side.gain.value = 0.85;
      side.connect(this.master);
      const echoDelay = this.ctx.createDelay(8);
      echoDelay.delayTime.value = delaySeconds;
      const echoGain = this.ctx.createGain();
      echoGain.gain.value = 1;
      echoDelay.connect(echoGain);
      echoGain.connect(this.master);
      this.chirp(side, now);
      this.chirp(echoDelay, now);
      window.setTimeout(() => {
        side.disconnect();
        echoDelay.disconnect();
        echoGain.disconnect();
      }, (delaySeconds + 2) * 1e3);
    }
    applyDistance() {
      this.soloDelay.delayTime.value = roundTripSeconds(this.distanceKm);
      this.callDelay.delayTime.value = oneWaySeconds(this.distanceKm);
    }
    syncGains() {
      this.dry.gain.value = this.filterOn ? 0 : 1;
      this.wet.gain.value = this.filterOn ? 1 : 0;
      this.noiseGain.gain.value = this.filterOn && this.soloOn ? 0.02 : 0;
      this.soloOut.gain.value = this.soloOn ? 0.95 : 0;
    }
    chirp(dest, when) {
      tone(this.ctx, dest, when, when + 0.08, 880, 0.32, "sine");
      tone(this.ctx, dest, when + 0.12, when + 0.2, 880, 0.32, "sine");
      tone(this.ctx, dest, when + 0.24, when + 0.4, 660, 0.32, "sine");
      tone(this.ctx, dest, when + 0.46, when + 0.7, (osc) => {
        osc.frequency.setValueAtTime(480, when + 0.46);
        osc.frequency.exponentialRampToValueAtTime(2200, when + 0.68);
      }, 0.18, "sawtooth");
      tone(this.ctx, dest, when + 0.74, when + 0.9, 2525, 0.24, "sine");
    }
    makeNoise() {
      const length = this.ctx.sampleRate * 2;
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      return buffer;
    }
  };

  // src/quality.ts
  function linkQualityLine(sample) {
    return `${roundTripWords(sample.roundTripSeconds)} ${lossWords(sample.packetsReceived, sample.packetsLost)}`;
  }
  function sampleFromStats(stats) {
    const reports = [];
    stats.forEach((report) => {
      if (report && typeof report.type === "string") reports.push(report);
    });
    let roundTripSeconds2 = selectedRoundTrip(reports);
    if (roundTripSeconds2 === null) roundTripSeconds2 = nominatedRoundTrip(reports);
    if (roundTripSeconds2 === null) roundTripSeconds2 = remoteAudioRoundTrip(reports);
    let packetsReceived = 0;
    let packetsLost = 0;
    for (const report of reports) {
      if (report.type !== "inbound-rtp" || !isAudio(report)) continue;
      packetsReceived += count(report.packetsReceived);
      packetsLost += count(report.packetsLost);
    }
    return { roundTripSeconds: roundTripSeconds2, packetsReceived, packetsLost };
  }
  function selectedRoundTrip(reports) {
    let selectedId = "";
    for (const report of reports) {
      if (report.type === "transport" && typeof report.selectedCandidatePairId === "string") {
        selectedId = report.selectedCandidatePairId;
      }
    }
    if (!selectedId) return null;
    for (const report of reports) {
      if (report.type === "candidate-pair" && report.id === selectedId) {
        return nonNegative(report.currentRoundTripTime);
      }
    }
    return null;
  }
  function nominatedRoundTrip(reports) {
    for (const report of reports) {
      if (report.type !== "candidate-pair" || report.state !== "succeeded" || report.nominated !== true) continue;
      const roundTrip = nonNegative(report.currentRoundTripTime);
      if (roundTrip !== null) return roundTrip;
    }
    return null;
  }
  function remoteAudioRoundTrip(reports) {
    for (const report of reports) {
      if (report.type !== "remote-inbound-rtp" || !isAudio(report)) continue;
      const roundTrip = nonNegative(report.roundTripTime);
      if (roundTrip !== null) return roundTrip;
    }
    return null;
  }
  function isAudio(report) {
    return report.kind === "audio" || report.mediaType === "audio";
  }
  function nonNegative(value) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
    return value;
  }
  function count(value) {
    const number = nonNegative(value);
    if (number === null) return 0;
    return Math.floor(number);
  }
  function grouped(value) {
    return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function roundTripWords(seconds) {
    const roundTrip = nonNegative(seconds);
    if (roundTrip === null) return "Round trip not measured yet.";
    const milliseconds = Math.round(roundTrip * 1e3);
    if (milliseconds < 1e3) {
      const unit = milliseconds === 1 ? "millisecond" : "milliseconds";
      return `Round trip ${grouped(milliseconds)} ${unit}.`;
    }
    return `Round trip ${(Math.round(roundTrip * 100) / 100).toFixed(2)} seconds.`;
  }
  function lossWords(received, lost) {
    const got = count(received);
    const dropped = count(lost);
    const total = got + dropped;
    if (total === 0) return "No audio packets yet.";
    if (dropped === 0) return "No packets lost.";
    return `${grouped(dropped)} of ${grouped(total)} packets lost.`;
  }

  // src/signal.ts
  function encodeSignal(signal) {
    const bytes = new TextEncoder().encode(JSON.stringify(signal));
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return "MOON1." + btoa(binary);
  }
  function decodeSignal(code) {
    const trimmed = code.trim().replace(/\s+/g, "");
    if (!trimmed.startsWith("MOON1.")) {
      throw new Error("That code is not a Moon Call code.");
    }
    let binary = "";
    try {
      binary = atob(trimmed.slice("MOON1.".length));
    } catch {
      throw new Error("That code could not be read.");
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) & 255;
    let parsed;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new Error("That code could not be read.");
    }
    if (!parsed || typeof parsed !== "object") {
      throw new Error("That code could not be read.");
    }
    const record = parsed;
    if (record.t !== "offer" && record.t !== "answer" || typeof record.sdp !== "string") {
      throw new Error("That code could not be read.");
    }
    if (!record.sdp.includes("v=0")) {
      throw new Error("That code could not be read.");
    }
    return { t: record.t, sdp: record.sdp };
  }

  // src/call.ts
  var ICE = {
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
  };
  var MoonLink = class {
    constructor(mic) {
      this.mic = mic;
      this.pc = null;
      this.role = "idle";
      this.outbound = [];
      this.muted = false;
      this.onRemote = () => {
      };
      this.onState = () => {
      };
    }
    isOpen() {
      return this.pc !== null;
    }
    hasOutbound() {
      return this.outbound.length > 0;
    }
    async linkSample() {
      const pc = this.pc;
      if (!pc || pc.connectionState !== "connected") return null;
      return sampleFromStats(await pc.getStats());
    }
    async createOffer() {
      this.resetPc();
      const pc = this.makePc();
      await this.attachMic(pc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIce(pc);
      this.role = "offerer";
      return encodeSignal({ t: "offer", sdp: localSdp(pc) });
    }
    async apply(code) {
      const signal = decodeSignal(code);
      if (signal.t === "offer") return this.answer(signal);
      await this.accept(signal);
      return null;
    }
    setMuted(muted2) {
      this.muted = muted2;
      for (const track of this.outbound) track.enabled = !muted2;
    }
    hangup() {
      this.muted = false;
      this.resetPc();
      this.onState("closed");
    }
    async answer(signal) {
      this.resetPc();
      const pc = this.makePc();
      await this.attachMic(pc);
      await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIce(pc);
      this.role = "answerer";
      return encodeSignal({ t: "answer", sdp: localSdp(pc) });
    }
    async accept(signal) {
      if (!this.pc || this.role !== "offerer") {
        throw new Error("Create an offer before applying a reply.");
      }
      await this.pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
    }
    async attachMic(pc) {
      this.stopOutbound();
      const stream = await this.mic();
      if (!stream) {
        pc.addTransceiver("audio", { direction: "recvonly" });
        return;
      }
      for (const track of stream.getAudioTracks()) {
        const clone = track.clone();
        clone.enabled = !this.muted;
        this.outbound.push(clone);
        pc.addTrack(clone, new MediaStream([clone]));
      }
    }
    makePc() {
      const pc = new RTCPeerConnection(ICE);
      this.pc = pc;
      pc.ontrack = (event) => {
        const [first] = event.streams;
        this.onRemote(first ?? new MediaStream([event.track]));
      };
      pc.onconnectionstatechange = () => {
        if (this.pc !== pc) return;
        this.onState(pc.connectionState);
      };
      return pc;
    }
    stopOutbound() {
      for (const track of this.outbound) track.stop();
      this.outbound = [];
    }
    resetPc() {
      this.stopOutbound();
      if (this.pc) {
        this.pc.ontrack = null;
        this.pc.close();
        this.pc = null;
      }
      this.role = "idle";
      this.onRemote(null);
    }
  };
  function localSdp(pc) {
    const sdp = pc.localDescription?.sdp;
    if (!sdp) throw new Error("The session description was empty.");
    return sdp;
  }
  function waitForIce(pc) {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      const timer = window.setTimeout(finish, 2500);
      function finish() {
        window.clearTimeout(timer);
        pc.removeEventListener("icegatheringstatechange", onChange);
        resolve();
      }
      function onChange() {
        if (pc.iceGatheringState === "complete") finish();
      }
      pc.addEventListener("icegatheringstatechange", onChange);
    });
  }

  // src/link.ts
  function bouncePhase(flights2, nowMs) {
    let latest = null;
    for (const flight of flights2) {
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
  function trackLine(width, nowMs, flights2) {
    const cols = Math.max(8, width);
    const chars = new Array(cols);
    const shift = Math.floor(nowMs / 140);
    for (let i = 0; i < cols; i++) {
      chars[i] = (i + shift) % 5 === 0 ? "~" : ".";
    }
    let moonFlash = false;
    let arriveFlash = false;
    for (const flight of flights2) {
      const elapsed = nowMs - flight.startMs;
      const oneWay = Math.max(1, flight.oneWayMs);
      if ((flight.mode === "bounce" || flight.mode === "up") && elapsed >= 0 && elapsed <= oneWay) {
        const col = Math.min(cols - 1, Math.round(elapsed / oneWay * (cols - 1)));
        chars[col] = ">";
      }
      if (flight.mode === "bounce" && Math.abs(elapsed - oneWay) <= 140) moonFlash = true;
      const returning = flight.mode === "down" || flight.mode === "bounce" && elapsed > oneWay && elapsed <= oneWay * 2;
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
  function fitLabel(inner) {
    const left = inner >= 12 ? "EARTH" : "E";
    const right = inner >= 12 ? "MOON" : "M";
    const gap = inner - left.length - right.length;
    if (gap < 1) return (left + right).slice(0, inner).padEnd(inner, " ");
    return left + " ".repeat(gap) + right;
  }
  function renderLink(width, nowMs, flights2) {
    const cols = Math.max(16, width);
    const inner = cols - 2;
    const top = "\u2554" + "\u2550".repeat(inner) + "\u2557";
    const label = "\u2551" + fitLabel(inner) + "\u2551";
    const track = "\u2551" + trackLine(inner, nowMs, flights2) + "\u2551";
    const bottom = "\u255A" + "\u2550".repeat(inner) + "\u255D";
    return [top, label, track, bottom].join("\n");
  }
  function pruneFlights(flights2, nowMs) {
    return flights2.filter((flight) => {
      const age = nowMs - flight.startMs;
      const keep = flight.mode === "bounce" ? flight.oneWayMs * 2 + 560 : flight.oneWayMs + 120;
      return age <= keep;
    });
  }
  function barLine(label, level, cells = 16) {
    const name = label.padEnd(8, " ").slice(0, 8);
    const clamped = Math.max(0, Math.min(1, level));
    const filled = Math.round(clamped * cells);
    return `${name}[${"#".repeat(filled)}${".".repeat(cells - filled)}]`;
  }

  // src/main.ts
  var distanceInput = must("distance");
  var readout = must("readout");
  var hearDelay = must("hear-delay");
  var linkPre = must("link");
  var linkHost = must("link-host");
  var phaseEl = must("phase");
  var speakerEl = must("speaker");
  var barsEl = must("bars");
  var soloBtn = must("solo");
  var filterBtn = must("filter");
  var beepBtn = must("beep");
  var soloStatus = must("solo-status");
  var createBtn = must("create");
  var applyBtn = must("apply");
  var copyBtn = must("copy");
  var muteBtn = must("mute");
  var hangupBtn = must("hangup");
  var mine = must("mine");
  var theirs = must("theirs");
  var callStatus = must("call-status");
  var linkQuality = must("link-quality");
  var probeAscii = must("probe-ascii");
  var probeBox = must("probe-box");
  var radio = null;
  var link = null;
  var localStream = null;
  var flights = [];
  var flightId = 1;
  var soloOn = false;
  var filterOn = false;
  var muted = false;
  var sending = false;
  var remoteOn = false;
  var lastBounce = 0;
  var lastUp = 0;
  var lastDown = 0;
  var qualityTimer = 0;
  var qualityGeneration = 0;
  distanceInput.min = String(PERIGEE_KM);
  distanceInput.max = String(APOGEE_KM);
  distanceInput.addEventListener("input", () => {
    publishDistance(currentKm());
    radio?.setDistance(currentKm());
  });
  soloBtn.addEventListener("click", () => {
    void toggleSolo().catch((err) => {
      soloStatus.textContent = err instanceof Error ? err.message : "Solo bounce could not start.";
    });
  });
  filterBtn.addEventListener("click", () => {
    void toggleFilter().catch((err) => {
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
  async function toggleSolo() {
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
    soloStatus.textContent = stream ? "Your voice returns after the Earth-Moon-Earth round trip." : "No microphone. The test beep still runs.";
  }
  async function toggleFilter() {
    const desk = await ensureRadio();
    filterOn = !filterOn;
    desk.setFilter(filterOn);
    filterBtn.textContent = filterOn ? "[ RADIO FILTER ON ]" : "[ RADIO FILTER ]";
    filterBtn.classList.toggle("armed", filterOn);
    filterBtn.setAttribute("aria-pressed", filterOn ? "true" : "false");
  }
  async function sendBeep() {
    try {
      const desk = await ensureRadio();
      const one = oneWaySeconds(currentKm());
      const startMs = performance.now();
      desk.playBeep(one * 2);
      flights.push({ id: flightId++, startMs, oneWayMs: one * 1e3, mode: "bounce" });
      soloStatus.textContent = "Beep leaving Earth. The echo plays when it returns.";
    } catch (err) {
      soloStatus.textContent = err instanceof Error ? err.message : "The beep could not play.";
    }
  }
  async function createOffer() {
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
      callStatus.textContent = "Offer ready. Copy YOUR CODE and send it. Paste their reply below, then apply it." + micNote;
    } catch (err) {
      callStatus.textContent = err instanceof Error ? err.message : "Could not create an offer.";
    } finally {
      createBtn.disabled = false;
    }
  }
  async function applyCode() {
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
  async function copyCode() {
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
  function toggleMute() {
    muted = !muted;
    link?.setMuted(muted);
    radio?.setMicMuted(muted);
    muteBtn.textContent = muted ? "[ UNMUTE ]" : "[ MUTE ]";
    muteBtn.classList.toggle("armed", muted);
    muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
  }
  function hangUp() {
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
  function frame(now) {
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
      setText(barsEl, `${barLine("UPLINK", Math.min(1, up * 4))}
${barLine("DOWNLINK", Math.min(1, down * 4))}`);
      spawnFromVoice(now, up, levelOf(radio.remoteSpawn));
    } else {
      setText(speakerEl, "SPEAKER IDLE");
      speakerEl.classList.remove("live");
      setText(barsEl, `${barLine("UPLINK", 0)}
${barLine("DOWNLINK", 0)}`);
    }
    requestAnimationFrame(frame);
  }
  function spawnFromVoice(now, upLevel, remoteLevel) {
    const oneMs = oneWaySeconds(currentKm()) * 1e3;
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
  function publishDistance(km) {
    const one = oneWaySeconds(km);
    const line = readoutLine(km);
    setText(readout, line);
    readout.dataset.oneWay = String(one);
    readout.dataset.roundTrip = String(one * 2);
    setText(
      hearDelay,
      `Incoming voice waits ${one.toFixed(2)} s. A reply takes ${(one * 2).toFixed(2)} s of light-time.`
    );
  }
  function currentKm() {
    const km = Number(distanceInput.value);
    if (!Number.isFinite(km)) return 384400;
    return Math.min(APOGEE_KM, Math.max(PERIGEE_KM, km));
  }
  async function ensureRadio() {
    if (!radio) radio = new Radio(currentKm());
    radio.setDistance(currentKm());
    radio.setFilter(filterOn);
    radio.setSolo(soloOn);
    radio.setMicMuted(muted);
    await radio.resume();
    return radio;
  }
  async function ensureMic() {
    if (localStream && localStream.getAudioTracks().some((track) => track.readyState === "live")) {
      return localStream;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
        video: false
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
  function releaseMicIfIdle() {
    if (soloOn || link?.isOpen()) return;
    if (!localStream) return;
    for (const track of localStream.getTracks()) track.stop();
    localStream = null;
    radio?.detachMic();
  }
  function ensureLink() {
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
  function watchQuality(live) {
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
    const tick = () => {
      void paintQuality(generation);
    };
    tick();
    qualityTimer = window.setInterval(tick, 1e3);
  }
  async function paintQuality(generation) {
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
  function paintSolo() {
    soloBtn.textContent = soloOn ? "[ SOLO MOON BOUNCE ON ]" : "[ SOLO MOON BOUNCE ]";
    soloBtn.classList.toggle("armed", soloOn);
    soloBtn.setAttribute("aria-pressed", soloOn ? "true" : "false");
  }
  function fittedColumns() {
    const ascii = probeAscii.getBoundingClientRect().width / (probeAscii.textContent?.length || 10);
    const box = probeBox.getBoundingClientRect().width / (probeBox.textContent?.length || 10);
    const charPx = Math.max(ascii, box, 1);
    const available = linkHost.clientWidth;
    if (!(available > 0)) return 36;
    return Math.max(20, Math.min(68, Math.floor(available / charPx)));
  }
  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }
  function must(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing #${id}`);
    return el;
  }
})();
