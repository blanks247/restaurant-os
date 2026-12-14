# RestaurantOS — ESC/POS Thermal Printer Compatibility Matrix

## Supported Transports & Platform Status

| Transport | Android | iOS | Implementation & Verification Status |
| :--- | :--- | :--- | :--- |
| **LAN / Wi-Fi (Raw TCP Port 9100)** | **Supported** | **Supported** | Implemented via `dart:io` `Socket.connect` (`LanTcpEscPosTransport`). **Verified end-to-end against a real local TCP `ServerSocket` simulated ESC/POS printer** in automated tests (receipt/KOT bytes, disconnect failure, reconnect retry, duplicate-print prevention). |
| **Bluetooth (Classic SPP / BLE)** | **Bridge Ready** | **MFi / BLE Bridge Ready** | Implemented via `MethodChannel('com.restaurantos/printer')` (`PlatformChannelEscPosTransport`) with Android `BLUETOOTH_SCAN`/`BLUETOOTH_CONNECT` manifest permissions and iOS `NSBluetoothAlwaysUsageDescription`. **Not yet tested on physical Bluetooth thermal printer hardware** — requires physical hardware validation during CHAPTER pilot. |
| **USB (Android OTG)** | **Bridge Ready** | **Not Supported** | Android `android.hardware.usb.host` declared; iOS explicitly rejects `USB` with `IOS_USB_UNSUPPORTED` and directs operators to LAN/Wi-Fi (TCP 9100) or MFi Bluetooth. **Not yet tested on physical USB thermal printer hardware.** |

## Paper Widths & Ticket Formats
- **58mm Thermal Roll:** 32 characters/line (`EscPosEncoder(paperWidthMm: 58)`)
- **80mm Thermal Roll:** 48 characters/line (`EscPosEncoder(paperWidthMm: 80)`)
- **Customer Receipts:** Restaurant name, outlet, GSTIN, bill number, order type, timestamp, line items, subtotal, discount, GST, grand total, payment summary, `*** DUPLICATE / REPRINT ***` watermark when reprinted, ESC/POS init (`0x1B 0x40`) and feed+cut (`0x1D 0x56 0x00`).
- **KOT Tickets:** Double-size KOT number, `*** RUSH PRIORITY ***` banner, station, table label, item quantities & special notes.

## Print Reliability & Audit Trail
- Every print job uses a unique `idempotencyKey` in SQLite (`local_print_jobs`) and PostgreSQL (`print_jobs`, protected by `FORCE RLS` and a `BEFORE DELETE` immutability trigger).
- A job is **never** marked `COMPLETED` merely for being queued; `COMPLETED` is recorded only after the transport write succeeds.
- Accidental retries of a completed job are deduplicated without double-printing.
- Reprints require a mandatory reason (`>= 3` characters) enforced both on-device and server-side.
