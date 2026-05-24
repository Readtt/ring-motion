# Third-party attributions

## colmi-ring-tools (MIT)

`src/ble/ringBle.ts` and `src/ble/motion.ts` are adapted from
[`Nosh118/colmi-ring-tools`](https://github.com/Nosh118/colmi-ring-tools), specifically the
files `site/src/ringBle.ts` and `site/src/motion.ts`. That project is licensed under MIT.

We use:

- UART service / characteristic UUIDs for the Colmi R02 / RT02R BLE protocol.
- The `RAW_ON` / `RAW_OFF` UART command bytes used to start and stop the 50 Hz raw
  accelerometer stream that the **rt02r-low-latency** modded firmware enables.
- The 12-bit signed packet decoder (`int12`, `rawToG`, `decodeMotionPacket`) and the
  `MotionStats` connection-quality helper.

Original credit for the reverse-engineered packet layout traces back further to
[`tahnok/colmi_r02_client`](https://github.com/tahnok/colmi_r02_client) and
[`atc1441/ATC_RF03_Ring`](https://github.com/atc1441/ATC_RF03_Ring).
