# CLK Remote Camera · WeChat Mini Program

The WeChat side of [RmtCameraX](https://github.com/lzzyha/RmtCameraX) (Android camera node "CLK相机"): **BLE connect, shutter, record, status**, with no domain, no App Store and no Apple signing.

AppID: `wxc6aafb9c7465e6e4`

Background and system design: [requirements](https://github.com/lzzyha/RmtCameraX/blob/main/docs/REQUIREMENTS.en.md) · [design](https://github.com/lzzyha/RmtCameraX/blob/main/docs/DESIGN.en.md)

## Why BLE plus image components

In a released Mini Program `wx.request` may only reach registered HTTPS domains, so `http://192.168.x.x:8765` cannot be called at all. `<image>`, `wx.previewImage` and `<video>` are exempt. Hence:

- **BLE**: pairing, shutter, record start/stop, status (battery, free space, recording, session counts), album metadata.
- **Web address**: one tap copies `http://<ip>:<port>/ui` to a browser for the live view and the full album (the web console needs no pairing code).

There is deliberately **no album inside the Mini Program**: domain restrictions and slow large-image loads make the web page the better place for it.

## Using it

1. The camera shows two QR codes; scan the lower one, "bind with WeChat" (`rcam://pair?...`).
2. Join the camera hotspot (or the same Wi-Fi) and turn Bluetooth on.
3. Tap "bind a new camera" and scan — no PIN typing.
4. The device stays in "my cameras": tap **Connect** on the far right to control it, **Unbind** on the left to remove it.
5. Once connected you see battery, link state with signal strength, and how many photos/clips this session produced. A status line above the capture buttons shows the current mode.
6. For the live view, use "copy web address".

Several cameras can be bound; the list sorts by last use. Connect sits at the far right on purpose: the frequent action belongs under the thumb, the destructive one stays inboard.

## Connection and reconnect

- A badge beside battery: `已连接 -62dBm` / `信号弱` / `重连中…` / `已断开`.
- The Mini Program is suspended in the background and loses BLE. On return it probes with `STATUS` (4.5s without a reply means dead) and reconnects on a 1s → 2.5s → 5s → 8s → 12s ladder, restoring only on `AUTH OK`.
- Capture buttons stay greyed out while reconnecting, so a tap never silently fails.
- Explicit disconnect or unbind disables auto-reconnect.
- Cold start never auto-connects; you tap Connect yourself.

## Development

```bash
# Import this folder in WeChat DevTools (project.config.json already carries the AppID)
# Real-device preview: "Preview" then scan; BLE needs a real phone, the simulator has none
```

```
app.js / app.json / app.wxss
pages/control/            device list, connect, control, status
utils/ble.js              BLE transport (discover, connect, line framing)
project.config.json       AppID and build settings (urlCheck off)
```

The BLE protocol is defined in section 6 of `docs/PROTOCOL.md` in the camera repository.

## Known limits

- iOS Mini Programs cannot join Wi-Fi automatically (`wx.connectWifi` is Android-only); join the hotspot by hand.
- Background suspension drops BLE; the camera keeps recording and the app reconnects on return.
- The BLE link has only been tested in short sessions, not through long continuous recordings.
