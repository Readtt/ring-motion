# Flashing the Colmi R02 with low-latency firmware

The Colmi R02 ships with a firmware that exposes accelerometer samples at
about 1 Hz, which is far too slow for activity recognition. The community
modded firmware `rt02r-low-latency.bin` flips a flag that lets the ring stream
raw 3-axis acceleration at a steady ~50 Hz over a Web Bluetooth UART channel.

`ring-motion` will not connect to a stock-firmware R02 in any useful way —
**you must flash the ring first.**

## The flasher

The friendliest path is the in-browser flasher at:

https://nosh118.github.io/colmi-ring-tools

It runs entirely in your browser, asks for Web Bluetooth permission, and
walks you through OTA flashing. It also keeps a manifest of which current
hardware / firmware combinations each modded binary is officially compatible
with.

## The "stock dropdown only offers restore" problem

A common gotcha (documented in
[atc1441/ATC_RF03_Ring#40](https://github.com/atc1441/ATC_RF03_Ring/issues/40)):
when you bring a brand-new ring out of the box, the flasher dropdown only
offers `rt02r-stock-restore` and **hides** the `rt02r-low-latency.bin`
option. The flasher filters by `compatibleCurrentHardware` in its manifest,
and at the time of writing that list does not include the literal hardware
string `RT02R_V3.1` (no `12`) that brand-new stock units report.

### Workaround that works (tested on RT02R_V3.1 / RT02R_3.11.00_250611)

1. Download `rt02r-low-latency.bin` directly:
   https://nosh118.github.io/colmi-ring-tools/firmware/rt02r-low-latency.bin
2. Verify SHA-256 matches the manifest entry
   (`971acab711cdec7c4a3e5357f54471ccd568a89b373d0438dbc0892c70ccc9a4`).
3. In the flasher, choose **Custom firmware upload**, pick the file via
   *Choose File*, leave mode on *Normal*, and type `CUSTOM FIRMWARE` in the
   confirmation prompt.
4. Flash. The ring will reboot.

After reboot the ring reports:

- Hardware: `RT02R12_V3.1`
- Firmware: `RT02R12_3.12.67_260514`

This is the post-flash hardware string that future flasher versions filter on,
so subsequent firmware swaps via the dropdown work normally from this point.

## Sanity check

Once flashed, open `ring-motion` in Chrome / Edge, click **Pair**, and you
should see the **Hz** metric climb to ~50 within two seconds and stay there.
If you only ever see 1–2 Hz, the flash didn't take effect; reflash and try
again.

## A note on battery life

Streaming raw at 50 Hz drains the R02 in hours rather than days. Plan on
charging the ring whenever you're done with a session, and don't leave
*Detecting* on indefinitely. A future hardening pass will auto-suspend the
stream if Detecting is off for >5 minutes.
