var ble = require('../../utils/ble.js')

Page({
  data: {
    adapterReady: false,
    scanning: false,
    devices: [],
    connectingId: '',
    connected: false,
    deviceLabel: '',
    pin: '',
    pinNeeded: false,
    paired: false,
    ip: '',
    port: 0,
    token: '',
    statusText: '待机',
    battery: -1,
    recording: false,
    recText: '00:00',
    media: [],
    total: 0,
    webUrl: '',
    busy: false
  },

  onLoad: function () {
    var self = this
    this.mediaBuffer = []
    this.recStartAt = 0
    this.ble = new ble.BleClient({
      onLine: function (line) { self.handleLine(line) },
      onState: function (state) {
        if (state === 'disconnected') self.handleDisconnected()
      }
    })
    this.initAdapter()
  },

  onUnload: function () {
    this.clearTimers()
    if (this.ble) this.ble.close()
  },

  clearTimers: function () {
    if (this.statusTimer) {
      clearInterval(this.statusTimer)
      this.statusTimer = null
    }
    if (this.recTimer) {
      clearInterval(this.recTimer)
      this.recTimer = null
    }
  },

  initAdapter: function () {
    var self = this
    this.ble.openAdapter().then(function () {
      self.setData({ adapterReady: true })
      self.scan()
    }).catch(function (err) {
      var msg = err && err.errCode === 10001 ? '手机蓝牙没开，请先打开蓝牙' : '蓝牙初始化失败，请检查微信的蓝牙权限'
      self.setData({ adapterReady: false })
      wx.showToast({ title: msg, icon: 'none', duration: 2600 })
    })
  },

  scan: function () {
    var self = this
    if (!this.data.adapterReady) {
      this.initAdapter()
      return
    }
    this.setData({ scanning: true, devices: [] })
    this.ble.startScan(function (d) {
      var list = self.data.devices.slice()
      var hit = -1
      for (var i = 0; i < list.length; i++) {
        if (list[i].deviceId === d.deviceId) { hit = i; break }
      }
      if (hit >= 0) {
        list[hit].RSSI = d.RSSI
        if (d.name && !list[hit].name) list[hit].name = d.name
      } else {
        list.push(d)
      }
      list.sort(function (a, b) { return b.RSSI - a.RSSI })
      self.setData({ devices: list })
    }).catch(function () {
      self.setData({ scanning: false })
      wx.showToast({ title: '搜索失败，检查蓝牙权限', icon: 'none' })
    })
    setTimeout(function () {
      if (self.data.scanning) self.stopScan()
    }, 12000)
  },

  stopScan: function () {
    var self = this
    this.ble.stopScan().then(function () {
      self.setData({ scanning: false })
    })
  },

  connect: function (e) {
    var self = this
    var id = e.currentTarget.dataset.id
    var name = e.currentTarget.dataset.name || '相机'
    if (this.data.connectingId) return
    this.setData({ connectingId: id })
    this.stopScan()
    this.ble.connect(id).then(function () {
      self.setData({
        connected: true,
        connectingId: '',
        deviceLabel: name,
        devices: []
      })
      wx.showToast({ title: '已连接', icon: 'success' })
      self.ble.writeLine('HELLO').catch(function () {})
    }).catch(function (err) {
      self.setData({ connectingId: '' })
      var msg = '连接失败'
      if (err && err.errCode === 10003) msg = '连接失败：设备不在范围内'
      if (err && err.errMsg && err.errMsg.indexOf('service') >= 0) msg = '连上了，但没找到相机服务'
      wx.showToast({ title: msg, icon: 'none', duration: 2400 })
      self.ble.close()
    })
  },

  handleDisconnected: function () {
    this.clearTimers()
    this.setData({
      connected: false,
      paired: false,
      pinNeeded: false,
      token: '',
      recording: false,
      statusText: '已断开',
      media: []
    })
  },

  handleLine: function (line) {
    if (line.indexOf('HELLO ') === 0) {
      this.onHello(this.parseJson(line.substring(6)))
      return
    }
    if (line.indexOf('AUTH OK') === 0) {
      var token = line.substring(7).trim()
      if (token) this.onPaired(token)
      return
    }
    if (line.indexOf('AUTH BAD') === 0) {
      wx.showToast({ title: '配对码不对', icon: 'none' })
      return
    }
    if (line.indexOf('AUTH WAIT') === 0) {
      wx.showToast({ title: '尝试过多，等一分钟', icon: 'none' })
      return
    }
    if (line.indexOf('ST ') === 0) {
      this.onStatus(this.parseJson(line.substring(3)))
      return
    }
    if (line.indexOf('OK PHOTO') === 0) {
      wx.showToast({ title: '已拍照', icon: 'success' })
      this.requestMedia()
      return
    }
    if (line.indexOf('OK RECSTART') === 0) {
      wx.showToast({ title: '开始录像', icon: 'none' })
      return
    }
    if (line.indexOf('OK RECSTOP') === 0) {
      wx.showToast({ title: '录像已保存', icon: 'success' })
      this.requestMedia()
      return
    }
    if (line.indexOf('OK MEDIA ') === 0) {
      this.mediaBuffer = []
      this.mediaTotal = parseInt(line.substring(9), 10) || 0
      if (this.mediaTotal === 0) this.flushMedia()
      return
    }
    if (line.indexOf('MI ') === 0) {
      var item = this.parseJson(line.substring(3))
      if (item) this.mediaBuffer.push(item)
      if (this.mediaBuffer.length >= Math.min(this.mediaTotal || 0, 20)) this.flushMedia()
      return
    }
    if (line.indexOf('OK DEL') === 0) {
      wx.showToast({ title: '已删除', icon: 'none' })
      this.requestMedia()
      return
    }
    if (line.indexOf('ERR ') === 0) {
      this.onError(line.substring(4).trim())
    }
  },

  parseJson: function (text) {
    try {
      return JSON.parse(text)
    } catch (e) {
      return null
    }
  },

  onHello: function (info) {
    if (!info) return
    var label = this.data.deviceLabel || info.n || '相机'
    this.setData({
      deviceLabel: label,
      ip: info.ip || '',
      port: info.p || 0,
      pinNeeded: true,
      webUrl: info.ip ? 'http://' + info.ip + ':' + info.p + '/ui' : ''
    })
  },

  onPaired: function (token) {
    var self = this
    this.setData({
      paired: true,
      pinNeeded: false,
      token: token,
      statusText: '已配对'
    })
    wx.showToast({ title: '配对成功', icon: 'success' })
    this.clearTimers()
    this.ble.writeLine('STATUS').catch(function () {})
    this.statusTimer = setInterval(function () {
      self.ble.writeLine('STATUS').catch(function () {})
    }, 2500)
    this.requestMedia()
  },

  onStatus: function (s) {
    if (!s) return
    var recording = s.state === 'recording'
    var patch = {
      recording: recording,
      battery: s.bat,
      statusText: recording ? '正在录像' : (s.err ? s.err : '待机')
    }
    var self = this
    if (recording) {
      this.recStartAt = Date.now() - (s.ms || 0)
      if (!this.recTimer) {
        this.recTimer = setInterval(function () { self.tickRec() }, 500)
      }
      this.tickRec()
    } else if (this.recTimer) {
      clearInterval(this.recTimer)
      this.recTimer = null
      patch.recText = '00:00'
    }
    this.setData(patch)
  },

  tickRec: function () {
    var sec = Math.max(0, Math.floor((Date.now() - this.recStartAt) / 1000))
    var mm = ('0' + Math.floor(sec / 60)).slice(-2)
    var ss = ('0' + (sec % 60)).slice(-2)
    this.setData({ recText: mm + ':' + ss })
  },

  onError: function (code) {
    var map = {
      AUTH: '还没配对',
      BUSY: '录像中不能拍照，或相机忙',
      CAMERA: '相机出错了',
      NOREC: '当前没有在录像',
      NOTFOUND: '文件不存在',
      PIN: '配对码为空',
      CMD: '指令不支持'
    }
    wx.showToast({ title: map[code] || ('错误：' + code), icon: 'none' })
  },

  onPinInput: function (e) {
    this.setData({ pin: e.detail.value })
  },

  pair: function () {
    if (!this.data.connected) {
      wx.showToast({ title: '先连接设备', icon: 'none' })
      return
    }
    var pin = (this.data.pin || '').trim()
    if (!/^[0-9]{6}$/.test(pin)) {
      wx.showToast({ title: '输入相机屏幕上的 6 位配对码', icon: 'none' })
      return
    }
    this.ble.writeLine('AUTH ' + pin).catch(function () {
      wx.showToast({ title: '发送失败，重连试试', icon: 'none' })
    })
  },

  shoot: function () {
    if (!this.data.paired) {
      wx.showToast({ title: '先配对', icon: 'none' })
      return
    }
    if (this.data.busy) return
    var self = this
    this.setData({ busy: true })
    this.ble.writeLine('PHOTO').catch(function () {}).then(function () {
      setTimeout(function () { self.setData({ busy: false }) }, 1200)
    })
  },

  toggleRecord: function () {
    if (!this.data.paired) {
      wx.showToast({ title: '先配对', icon: 'none' })
      return
    }
    var line = this.data.recording ? 'REC STOP' : 'REC START'
    this.ble.writeLine(line).catch(function () {
      wx.showToast({ title: '发送失败', icon: 'none' })
    })
  },

  requestMedia: function () {
    if (!this.data.token) return
    this.mediaBuffer = []
    this.mediaTotal = 0
    this.ble.writeLine('MEDIA 0 20').catch(function () {})
  },

  flushMedia: function () {
    var ip = this.data.ip
    var port = this.data.port
    var token = this.data.token
    var list = this.mediaBuffer.map(function (m) {
      var base = 'http://' + ip + ':' + port + '/api/v1/media/' + m.i
      return {
        id: m.i,
        video: m.t === 'v',
        size: m.s || 0,
        duration: m.d || 0,
        thumbUrl: base + '/thumb?t=' + token,
        fileUrl: base + '/file?t=' + token
      }
    })
    this.setData({ media: list, total: this.mediaTotal || list.length })
  },

  preview: function (e) {
    var index = e.currentTarget.dataset.index
    var item = this.data.media[index]
    if (!item) return
    if (item.video) {
      wx.previewMedia({
        sources: [{ url: item.fileUrl, type: 'video', poster: item.thumbUrl }],
        current: 0
      })
      return
    }
    var urls = this.data.media.filter(function (m) { return !m.video }).map(function (m) { return m.fileUrl })
    wx.previewImage({ urls: urls, current: item.fileUrl })
  },

  deleteMedia: function (e) {
    var self = this
    var index = e.currentTarget.dataset.index
    var item = this.data.media[index]
    if (!item) return
    wx.showModal({
      title: '删除文件',
      content: item.id,
      confirmText: '删除',
      confirmColor: '#c0269a',
      success: function (res) {
        if (!res.confirm) return
        self.ble.writeLine('DEL ' + item.id).catch(function () {
          wx.showToast({ title: '发送失败', icon: 'none' })
        })
      }
    })
  },

  copyWebUrl: function () {
    var url = this.data.webUrl
    if (!url) {
      wx.showToast({ title: '还没拿到相机地址，先配对', icon: 'none' })
      return
    }
    wx.setClipboardData({
      data: url,
      success: function () {
        wx.showToast({ title: '已复制，去 Safari 粘贴打开', icon: 'none', duration: 2600 })
      }
    })
  },

  disconnect: function () {
    this.clearTimers()
    this.ble.close()
    this.setData({
      connected: false,
      paired: false,
      pinNeeded: false,
      devices: [],
      media: [],
      statusText: '已断开',
      pin: ''
    })
  },

  formatSize: function (bytes) {
    if (!bytes) return ''
    if (bytes > 1048576) return (bytes / 1048576).toFixed(1) + 'M'
    return Math.max(1, Math.round(bytes / 1024)) + 'K'
  }
})