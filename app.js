// CLK遥控相机 · 小程序端
// 只负责蓝牙控制与状态显示；照片、视频和大画面通过相机自带的 HTTP 服务加载。
App({
  globalData: {
    device: null,
    token: '',
    ip: '',
    port: 0
  }
})