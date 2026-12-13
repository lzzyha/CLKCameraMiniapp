# CLK遥控相机 · 微信小程序端

配合 [RmtCameraX](https://github.com/lzzyha/RmtCameraX)（Android 相机端）使用的微信小程序：**蓝牙控制拍照/录像、看状态、浏览相册**，不依赖任何域名，不需要 App Store 或 Apple 签名。

AppID：`wxc6aafb9c7465e6e4`

## 为什么是蓝牙 + 图片组件

小程序的 `wx.request` 只能访问已备案的 HTTPS 域名，局域网 `http://192.168.x.x:8765` 在正式版里根本发不出去。但 `<image>`、`wx.previewImage`、`<video>`、`wx.previewMedia` 加载 http 资源不受这个限制。

所以分工是：

- **蓝牙**：配对、拍照、录像启停、状态（电量/剩余空间/正在录像/已录时长）、相册列表元数据。
- **图片组件 + 相机 HTTP 服务**：缩略图、原图、视频，地址由蓝牙下发的 IP/端口拼出来，带 `?t=<token>` 鉴权。
- **实时取景**：小程序里没有 MJPEG 播放能力，请用「复制网页地址」把 `http://<ip>:<port>/ui` 丢到 Safari 打开，那里是完整的实时预览。

## 使用步骤

1. 相机端 App 启动服务，屏幕上会出现 6 位配对码。
2. 手机连上相机热点（或在同一 Wi-Fi），打开蓝牙。
3. 小程序 → 搜索相机 → 连接 → 输入配对码。
4. 拍照、录像、看相册；要看实时画面就点「复制网页地址」到 Safari 粘贴。

## 开发

```bash
# 用微信开发者工具导入本目录即可（project.config.json 已填好 AppID）
# 真机预览：工具里点「预览」，用微信扫码；蓝牙必须真机，模拟器没有 BLE
```

代码结构：

```
app.js / app.json / app.wxss
pages/control/            连接、配对、控制、相册
utils/ble.js              BLE 传输层（发现、连接、按行收发）
project.config.json       AppID 与构建配置（urlCheck 已关）
```

蓝牙协议的完整定义见相机端仓库的 `docs/PROTOCOL.md` 第 6 节。

## 已知限制

- iOS 上小程序无法自动加入 Wi-Fi（`wx.connectWifi` 只有 Android 支持），热点要手动连。
- 小程序切到后台会被挂起，蓝牙断开；相机端仍在录像，回前台重连即可。
- `wx.previewImage` 用的是局域网 http 地址，iOS 首次会弹本地网络权限，选允许。