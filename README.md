# Moon Call

A two-person voice call with the real Earth-Moon light-time delay, shown as an ASCII radio link.

Light travels at 299,792 km/s. The mean Earth-Moon distance is 384,400 km, so a signal takes about 1.28 seconds one way and 2.56 seconds to come back. The distance slider runs from perigee (363,300 km, about 1.21 s) to apogee (405,500 km, about 1.35 s) and the delay follows live.

Audio stays peer-to-peer or on this device. Nothing is uploaded or recorded.

## Solo Moon Bounce

Open the page over localhost or HTTPS (GitHub Pages works). Press **[ SEND TEST BEEP ]** with no microphone: a short chirp leaves Earth, crosses the link, reflects off the Moon, and the echo plays when it returns.

Press **[ SOLO MOON BOUNCE ]** and allow the microphone. Your voice is delayed on this device by the round trip through a Web Audio delay. **[ RADIO FILTER ]** adds a narrow voice-band filter and soft static.

## Two-person call

There is no account and no call server. Voice goes browser to browser. A public STUN lookup is used only to discover a network route; the voice is not uploaded.

1. One person presses **[ CREATE CALL LINK / OFFER ]**, then **[ COPY ]**, and sends that code to the other person.
2. The other person pastes it into **THEIR CODE** and presses **[ APPLY THEIR CODE ]**. A reply appears in **YOUR CODE**. They send that reply back.
3. The first person pastes the reply into **THEIR CODE** and presses **[ APPLY THEIR CODE ]**.

Each side plays the incoming voice through the one-way delay, so a reply takes about 2.56 seconds of light-time plus however long you take to answer. **[ MUTE ]** and **[ HANG UP ]** control the call.

For a local check, serve this folder (`python3 -m http.server`) and open it on localhost. Microphones and calls need localhost or HTTPS.

## Rebuild

`app.js` next to `index.html` is the page script, so the site runs with no build step. To recompile the TypeScript in `src/`:

```bash
./build.sh
```

That typechecks `src/*.ts` and writes a new `app.js`.
