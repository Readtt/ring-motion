// Adapted from Nosh118/colmi-ring-tools (MIT). Pruned to streaming-only.
// See LICENSES.md.

export const UART_SERVICE_UUID = "6e40fff0-b5a3-f393-e0a9-e50e24dcca9e";
export const UART_RX_CHAR_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
export const UART_TX_CHAR_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
export const DEVICE_INFO_SERVICE_UUID = "0000180a-0000-1000-8000-00805f9b34fb";
export const DEVICE_MODEL_CHAR_UUID = "00002a24-0000-1000-8000-00805f9b34fb";
export const DEVICE_HW_CHAR_UUID = "00002a27-0000-1000-8000-00805f9b34fb";
export const DEVICE_FW_CHAR_UUID = "00002a26-0000-1000-8000-00805f9b34fb";
export const DEVICE_MANUFACTURER_CHAR_UUID = "00002a29-0000-1000-8000-00805f9b34fb";

const RAW_ON_HEX = "A10404";
const RAW_OFF_HEX = "A102";

const SUPPORTED_RING_NAME_PREFIXES = ["R02", "COLMI R02", "Colmi R02", "TR-R02"];

export interface RingPacket {
  bytes: Uint8Array;
  timestamp: number;
}

export interface DeviceInfo {
  name: string;
  manufacturer?: string;
  model?: string;
  hardware?: string;
  firmware?: string;
}

export interface BatteryInfo {
  level: number;
  charging: boolean;
}

type PacketListener = (packet: RingPacket) => void;
type DisconnectListener = () => void;

export class RingBleClient {
  private device: BluetoothDevice | null = null;
  private server: BluetoothRemoteGATTServer | null = null;
  private rxChar: BluetoothRemoteGATTCharacteristic | null = null;
  private txChar: BluetoothRemoteGATTCharacteristic | null = null;
  private readonly packetListeners = new Set<PacketListener>();
  private readonly disconnectListeners = new Set<DisconnectListener>();

  private readonly handlePacket = (event: Event) => {
    const characteristic = event.currentTarget as BluetoothRemoteGATTCharacteristic;
    if (!characteristic.value) return;
    const view = characteristic.value;
    const bytes = new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
    const packet: RingPacket = { bytes, timestamp: performance.now() };
    this.packetListeners.forEach((listener) => listener(packet));
  };

  private readonly handleDisconnect = () => {
    this.server = null;
    this.rxChar = null;
    this.txChar = null;
    this.disconnectListeners.forEach((listener) => listener());
  };

  get connected(): boolean {
    return this.server?.connected ?? false;
  }

  get deviceName(): string {
    return this.device?.name ?? "";
  }

  onPacket(listener: PacketListener): () => void {
    this.packetListeners.add(listener);
    return () => {
      this.packetListeners.delete(listener);
    };
  }

  onDisconnect(listener: DisconnectListener): () => void {
    this.disconnectListeners.add(listener);
    return () => {
      this.disconnectListeners.delete(listener);
    };
  }

  async connect(): Promise<DeviceInfo> {
    if (!navigator.bluetooth) {
      throw new Error("Web Bluetooth is unavailable. Use Chrome / Edge / Brave, or Bluefy on iOS.");
    }
    const device = await navigator.bluetooth.requestDevice({
      filters: SUPPORTED_RING_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
      optionalServices: [UART_SERVICE_UUID, DEVICE_INFO_SERVICE_UUID],
    });
    if (!isSupportedRingName(device.name)) {
      throw new Error(`Selected device does not look like an R02: ${device.name ?? "unnamed"}`);
    }
    this.device = device;
    device.addEventListener("gattserverdisconnected", this.handleDisconnect);

    if (!device.gatt) throw new Error("Selected device has no GATT.");
    this.server = await device.gatt.connect();

    const uart = await this.server.getPrimaryService(UART_SERVICE_UUID);
    this.rxChar = await uart.getCharacteristic(UART_RX_CHAR_UUID);
    this.txChar = await uart.getCharacteristic(UART_TX_CHAR_UUID);

    this.txChar.addEventListener("characteristicvaluechanged", this.handlePacket);
    await this.txChar.startNotifications();

    return this.readDeviceInfo();
  }

  async disconnect(): Promise<void> {
    if (this.txChar) {
      this.txChar.removeEventListener("characteristicvaluechanged", this.handlePacket);
      try {
        await this.txChar.stopNotifications();
      } catch {
        /* already gone */
      }
    }
    this.server?.disconnect();
    this.handleDisconnect();
  }

  async enableRaw(): Promise<void> {
    await this.writePacket(packetFromHex(RAW_ON_HEX));
  }

  async disableRaw(): Promise<void> {
    const packet = packetFromHex(RAW_OFF_HEX);
    await this.writePacket(packet);
    await delay(120);
    await this.writePacket(packet);
  }

  async probeBattery(timeoutMs = 1400): Promise<BatteryInfo | null> {
    if (!this.rxChar) return null;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        unsubscribe();
        resolve(null);
      }, timeoutMs);
      const unsubscribe = this.onPacket((packet) => {
        if (packet.bytes[0] !== 0x03 || packet.bytes.byteLength < 3) return;
        window.clearTimeout(timer);
        unsubscribe();
        resolve({ level: packet.bytes[1] ?? 0, charging: (packet.bytes[2] ?? 0) !== 0 });
      });
      this.writePacket(packetFromBytes([0x03])).catch(() => {
        window.clearTimeout(timer);
        unsubscribe();
        resolve(null);
      });
    });
  }

  private async readDeviceInfo(): Promise<DeviceInfo> {
    const info: DeviceInfo = { name: this.device?.name ?? "Unknown ring" };
    if (!this.server?.connected) return info;
    try {
      const service = await this.server.getPrimaryService(DEVICE_INFO_SERVICE_UUID);
      const [manufacturer, model, hardware, firmware] = await Promise.all([
        tryReadUtf8(service, DEVICE_MANUFACTURER_CHAR_UUID),
        tryReadUtf8(service, DEVICE_MODEL_CHAR_UUID),
        tryReadUtf8(service, DEVICE_HW_CHAR_UUID),
        tryReadUtf8(service, DEVICE_FW_CHAR_UUID),
      ]);
      info.manufacturer = manufacturer;
      info.model = model;
      info.hardware = hardware;
      info.firmware = firmware;
    } catch {
      /* device info service not exposed; that's fine */
    }
    return info;
  }

  private async writePacket(packet: Uint8Array): Promise<void> {
    if (!this.rxChar) throw new Error("Ring is not connected.");
    const buffer = new ArrayBuffer(packet.byteLength);
    new Uint8Array(buffer).set(packet);
    if (this.rxChar.properties.writeWithoutResponse && this.rxChar.writeValueWithoutResponse) {
      await this.rxChar.writeValueWithoutResponse(buffer);
      return;
    }
    if (this.rxChar.writeValueWithResponse) {
      await this.rxChar.writeValueWithResponse(buffer);
      return;
    }
    if (this.rxChar.writeValue) {
      await this.rxChar.writeValue(buffer);
      return;
    }
    throw new Error("RX characteristic refuses writes.");
  }
}

function checksum(packet: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < 15; i += 1) sum = (sum + (packet[i] ?? 0)) & 0xff;
  return sum;
}

export function packetFromBytes(bytes: Iterable<number>): Uint8Array {
  const packet = new Uint8Array(16);
  let i = 0;
  for (const byte of bytes) {
    if (i >= 15) throw new Error("Ring command exceeds 15 bytes before checksum.");
    packet[i] = byte & 0xff;
    i += 1;
  }
  packet[15] = checksum(packet);
  return packet;
}

export function packetFromHex(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-f]/gi, "");
  if (clean.length % 2 !== 0) throw new Error(`Invalid hex command: ${hex}`);
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    bytes.push(Number.parseInt(clean.slice(i, i + 2), 16));
  }
  return packetFromBytes(bytes);
}

export function isSupportedRingName(name: string | undefined): boolean {
  return (name ?? "").toUpperCase().includes("R02");
}

async function tryReadUtf8(
  service: BluetoothRemoteGATTService,
  characteristicUuid: string,
): Promise<string | undefined> {
  try {
    const characteristic = await service.getCharacteristic(characteristicUuid);
    const value = await characteristic.readValue();
    const bytes = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    return new TextDecoder().decode(bytes).replace(/\0/g, "").trim();
  } catch {
    return undefined;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}
