var ble = require('../../utils/ble.js')

var STORE_DEVICES = 'rcam.devices'

Page({
  data: {
    adapterReady: false,
    bound: [],
    connecting: false,
    connectingId: '',
    binding: false,
    bindingText: '',
    connected: false,
    paired: false,
    deviceLabel: '',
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
    this.bindPending = null
    this.helloInfo = null
    this.activeDeviceId = ''
    this.bindSeq = 0
    this.adapterPromise = null
    this.ble = new ble.BleClient({
      onLine: function (line) { self.handleLine(line) },
      onState: function (state) {
        if (state === 'disconnected') self.handleDisconnected()
      }
    })
    this.setData({ bound: this.readDevices() })
    this.ensureAdapter(true).catch(function () {})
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

  // ---------- 已绑定设备列表（本地保存） ----------

  /**
   * 同一台相机可能因为旧版本遗留、BLE 标识变化而存成多条：按 deviceId、IP、或
   * 「同名且都没有 IP」判重，保留较新的凭证。
   */
  mergeDevices: function (list) {
    var out = []
    for (var i = 0; i < list.length; i++) {
      var d = list[i]
      if (!d || !d.deviceId || !d.token) continue
      var hit = -1
      for (var j = 0; j < out.length; j++) {
        var o = out[j]
        var sameId = o.deviceId === d.deviceId
        var sameToken = !!(o.token && d.token && o.token === d.token)
        var sameIp = !!(d.ip && o.ip && d.ip === o.ip)
        var sameNameNoIp = !!(d.name && o.name && d.name === o.name && (!d.ip || !o.ip))
        if (sameId || sameToken || sameIp || sameNameNoIp) { hit = j; break }
      }
      if (hit < 0) { out.push(d); continue }
      var keep = out[hit]
      if (!keep.ip && d.ip) { keep.ip = d.ip; keep.port = d.port }
      if (!keep.token && d.token) keep.token = d.token
      if ((d.lastUsed || 0) > (keep.lastUsed || 0)) {
        keep.deviceId = d.deviceId
        keep.token = d.token || keep.token
        keep.name = d.name || keep.name
        keep.ip = d.ip || keep.ip
        keep.port = d.port || keep.port
        keep.lastUsed = d.lastUsed
      }
    }
    return out
  },

  readDevices: function () {
    var list = wx.getStorageSync(STORE_DEVICES)
    if (!Array.isArray(list) || !list.length) {
      // 兼容旧版：只有一台相机、token 和 BLE id 分开存
      var token = wx.getStorageSync('rcam.token') || ''
      var legacyId = wx.getStorageSync('rcam.device') || ''
      if (token && legacyId) {
        list = [{ deviceId: legacyId, name: 'CLK相机', token: token, ip: '', port: 0, lastUsed: Date.now() }]
        wx.setStorageSync(STORE_DEVICES, list)
      } else {
        list = []
      }
    }
    list = this.mergeDevices(list)
    list.sort(function (a, b) { return (b.lastUsed || 0) - (a.lastUsed || 0) })
    this.devices = list
    wx.setStorageSync(STORE_DEVICES, list)
    return list.map(function (d, i) {
      return {
        deviceId: d.deviceId,
        name: d.name || 'CLK相机',
        ip: d.ip || '',
        port: d.port || 0,
        primary: i === 0
      }
    })
  },

  writeDevices: function (list) {
    list = this.mergeDevices(list)
    this.devices = list
    wx.setStorageSync(STORE_DEVICES, list)
    this.setData({
      bound: list.map(function (d, i) {
        return {
          deviceId: d.deviceId,
          name: d.name || 'CLK相机',
          ip: d.ip || '',
          port: d.port || 0,
          primary: i === 0
        }
      })
    })
  },

  upsertDevice: function (dev) {
    var list = (this.devices || []).concat([dev])
    list.sort(function (a, b) { return (b.lastUsed || 0) - (a.lastUsed || 0) })
    this.writeDevices(list)
  },

  patchStoredDevice: function (deviceId, patch) {
    var list = this.devices || []
    for (var i = 0; i < list.length; i++) {
      if (list[i].deviceId === deviceId) {
        if (patch.ip) list[i].ip = patch.ip
        if (patch.port) list[i].port = patch.port
        if (patch.name) list[i].name = patch.name
        this.writeDevices(list)
        return
      }
    }
  },

  findDevice: function (deviceId) {
    var list = this.devices || []
    for (var i = 0; i < list.length; i++) {
      if (list[i].deviceId === deviceId) return list[i]
    }
    return null
  },

  // ---------- 蓝牙 ----------

  ensureAdapter: function (silent) {
    var self = this
    if (this.data.adapterReady) return Promise.resolve(true)
    if (this.adapterPromise) return this.adapterPromise
    this.adapterPromise = this.ble.openAdapter().then(function () {
      self.setData({ adapterReady: true })
      return true
    }).catch(function (err) {
      self.adapterPromise = null
      self.setData({ adapterReady: false })
      if (!silent) {
        var msg = err && err.errCode === 10001 ? '手机蓝牙没开，请先打开蓝牙' : '蓝牙初始化失败，请检查微信的蓝牙权限'
        wx.showToast({ title: msg, icon: 'none', duration: 2600 })
      }
      throw err
    })
    return this.adapterPromise
  },

  // 按服务 UUID 扫一遍，返回这段时间内发现的相机
  scanByService: function (ms) {
    var self = this
    var found = []
    var seen = {}
    return new Promise(function (resolve, reject) {
      self.ble.startScan(function (d) {
        if (seen[d.deviceId]) return
        seen[d.deviceId] = true
        found.push(d)
      }).then(function () {
        setTimeout(function () {
          self.ble.stopScan().then(function () { resolve(found) })
        }, ms)
      }).catch(reject)
    })
  },

  connectSaved: function (e) {
    var self = this
    if (this.data.connecting) return
    var id = e.currentTarget.dataset.id
    var dev = this.findDevice(id)
    if (!dev) return
    this.activeDeviceId = id
    this.setData({ connecting: true, connectingId: id, connected: false, paired: false })
    this.ensureAdapter().then(function () {
      return self.connectBle(dev)
    }).then(function () {
      self.ble.writeLine('HELLO').catch(function () {})
      self.ble.writeLine('AUTH ' + dev.token).catch(function () {})
    }).catch(function (err) {
      self.setData({ connecting: false, connectingId: '' })
      self.showConnectError(err)
      self.resetBle()
    })
  },

  // iOS 的 BLE 标识可能变，连不上时按名字重扫一次再连
  connectBle: function (dev) {
    var self = this
    return this.ble.connect(dev.deviceId).catch(function (err) {
      if (!err || (err.errCode !== 10003 && err.errCode !== 10012)) throw err
      return self.scanByService(8000).then(function (found) {
        var want = (dev.name || '').toLowerCase()
        var hit = null
        for (var i = 0; i < found.length; i++) {
          var n = (found[i].name || '').toLowerCase()
          if (want && n && (n.indexOf(want) >= 0 || want.indexOf(n) >= 0)) { hit = found[i]; break }
        }
        if (!hit) hit = found[0]
        if (!hit) throw err
        dev.deviceId = hit.deviceId
        return self.ble.connect(hit.deviceId)
      })
    })
  },

  showConnectError: function (err) {
    var msg = '连接失败，确认相机 App 在运行、蓝牙已开'
    if (err && err.errCode === 10003) msg = '连接失败：设备不在范围内'
    if (err && err.errCode === 10012) msg = '连接超时，靠近相机再试'
    if (err && err.errMsg && err.errMsg.indexOf('service') >= 0) msg = '连上了，但没找到相机服务'
    wx.showToast({ title: msg, icon: 'none', duration: 2800 })
  },

  resetBle: function () {
    if (this.ble) this.ble.close()
    this.adapterPromise = null
    this.setData({ adapterReady: false })
  },

  // ---------- 绑定新设备：扫相机二维码，不输数字 ----------

  bindNew: function () {
    var self = this
    if (this.data.connecting || this.data.binding) return
    wx.scanCode({
      onlyFromCamera: false,
      scanType: ['qrCode'],
      success: function (res) { self.startBind(res.result || '') },
      fail: function () {}
    })
  },

  parsePair: function (text) {
    if (!text || text.indexOf('rcam://pair') !== 0) return null
    var query = text.split('?')[1] || ''
    var map = {}
    query.split('&').forEach(function (kv) {
      var i = kv.indexOf('=')
      if (i > 0) map[kv.substring(0, i)] = decodeURIComponent(kv.substring(i + 1))
    })
    return map
  },

  startBind: function (text) {
    var self = this
    var map = this.parsePair(text)
    if (!map || !map.c) {
      if (text && (text.indexOf('http://') === 0 || text.indexOf('https://') === 0)) {
        wx.showToast({ title: '这是网页地址，绑定请扫相机上的配对二维码', icon: 'none', duration: 2800 })
      } else if (text && text.indexOf('WIFI:') === 0) {
        wx.showToast({ title: '这是 Wi-Fi 码，绑定请扫配对二维码', icon: 'none', duration: 2800 })
      } else {
        wx.showToast({ title: '这不是 CLK 相机的配对二维码', icon: 'none', duration: 2600 })
      }
      return
    }
    var seq = ++this.bindSeq
    this.setData({ binding: true, bindingText: '正在搜索附近的相机…' })
    this.ensureAdapter().then(function () {
      if (seq !== self.bindSeq) return null
      return self.scanByService(9000).then(function (found) {
        if (seq !== self.bindSeq) return null
        if (!found.length) throw new Error('no-device')
        var want = (map.n || '').toLowerCase()
        var hit = null
        if (want) {
          for (var i = 0; i < found.length; i++) {
            var n = (found[i].name || '').toLowerCase()
            if (n && (n.indexOf(want) >= 0 || want.indexOf(n) >= 0)) { hit = found[i]; break }
          }
        }
        if (!hit) hit = found[0]
        self.bindPending = {
          deviceId: hit.deviceId,
          name: map.n || hit.name || 'CLK相机',
          ip: map.h || '',
          port: parseInt(map.p, 10) || 0,
          pin: map.c
        }
        self.activeDeviceId = hit.deviceId
        self.setData({ bindingText: '正在配对…' })
        return self.ble.connect(hit.deviceId).then(function () {
          self.ble.writeLine('HELLO').catch(function () {})
          self.ble.writeLine('AUTH ' + map.c).catch(function () {})
        })
      })
    }).catch(function (err) {
      if (seq !== self.bindSeq) return
      self.bindPending = null
      self.setData({ binding: false, bindingText: '' })
      var msg = (err && err.message === 'no-device')
        ? '没找到相机：确认相机 App 已启动、蓝牙已开、离近一点'
        : '绑定失败，请重试'
      wx.showToast({ title: msg, icon: 'none', duration: 2800 })
      self.resetBle()
    })
  },

  cancelBind: function () {
    this.bindSeq++
    this.bindPending = null
    this.resetBle()
    this.setData({ binding: false, bindingText: '', connecting: false, connectingId: '' })
  },

  unbind: function (e) {
    var self = this
    var id = e.currentTarget.dataset.id
    var dev = this.findDevice(id)
    if (!dev) return
    wx.showModal({
      title: '解绑 ' + (dev.name || 'CLK相机'),
      content: '解绑后需要重新扫相机二维码才能连接。',
      confirmText: '解绑',
      confirmColor: '#c0269a',
      success: function (res) {
        if (!res.confirm) return
        var list = (self.devices || []).filter(function (d) { return d.deviceId !== id })
        self.writeDevices(list)
        wx.showToast({ title: '已解绑', icon: 'none' })
      }
    })
  },

  // ---------- 协议 ----------

  handleDisconnected: function () {
    this.clearTimers()
    this.adapterPromise = null
    this.setData({
      connected: false,
      paired: false,
      connecting: false,
      connectingId: '',
      adapterReady: false,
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
      var left = parseInt(line.substring(9), 10)
      if (left === -1) this.onAuthExpired()
      else wx.showToast({ title: '配对码不对', icon: 'none' })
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
    this.helloInfo = info
    var ip = info.ip || this.data.ip
    var port = info.p || this.data.port
    this.setData({
      ip: ip,
      port: port,
      webUrl: ip ? 'http://' + ip + ':' + port + '/ui' : this.data.webUrl
    })
    if (this.data.paired && this.activeDeviceId) {
      this.patchStoredDevice(this.activeDeviceId, { ip: ip, port: port })
    }
  },

  onPaired: function (token) {
    var self = this
    var info = this.helloInfo || {}
    var dev = null
    if (this.bindPending) {
      dev = {
        deviceId: this.bindPending.deviceId,
        name: this.bindPending.name || info.n || 'CLK相机',
        token: token,
        ip: this.bindPending.ip || info.ip || '',
        port: this.bindPending.port || info.p || 0,
        lastUsed: Date.now()
      }
      this.bindPending = null
    } else {
      var id = this.activeDeviceId || this.ble.deviceId
      var stored = this.findDevice(id)
      dev = stored || { deviceId: id, name: info.n || 'CLK相机', token: token, ip: '', port: 0 }
      dev.token = token
      dev.ip = info.ip || dev.ip || ''
      dev.port = info.p || dev.port || 0
      dev.lastUsed = Date.now()
      if (info.n) dev.name = info.n
    }
    this.activeDeviceId = dev.deviceId
    this.upsertDevice(dev)
    this.setData({
      binding: false,
      bindingText: '',
      connecting: false,
      connectingId: '',
      connected: true,
      paired: true,
      token: token,
      deviceLabel: dev.name,
      ip: dev.ip,
      port: dev.port,
      webUrl: dev.ip ? 'http://' + dev.ip + ':' + dev.port + '/ui' : this.data.webUrl,
      statusText: '已配对'
    })
    wx.showToast({ title: '已连接', icon: 'success' })
    this.clearTimers()
    this.ble.writeLine('STATUS').catch(function () {})
    this.statusTimer = setInterval(function () {
      self.ble.writeLine('STATUS').catch(function () {})
    }, 2500)
    this.requestMedia()
  },

  onAuthExpired: function () {
    var id = this.activeDeviceId || this.ble.deviceId
    this.clearTimers()
    this.bindPending = null
    var list = (this.devices || []).filter(function (d) { return d.deviceId !== id })
    this.writeDevices(list)
    this.resetBle()
    this.setData({
      connected: false,
      paired: false,
      connecting: false,
      connectingId: '',
      binding: false,
      bindingText: '',
      token: '',
      media: [],
      statusText: '已断开'
    })
    wx.showModal({
      title: '配对已失效',
      content: '相机端可能重置过。请点「绑定新设备」，重新扫一下相机上的二维码。',
      showCancel: false,
      confirmText: '知道了'
    })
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

  // ---------- 拍照 / 录像 / 相册 ----------

  shoot: function () {
    if (!this.data.paired) {
      wx.showToast({ title: '先连接相机', icon: 'none' })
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
      wx.showToast({ title: '先连接相机', icon: 'none' })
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
      wx.showToast({ title: '还没拿到相机地址，先连接', icon: 'none' })
      return
    }
    // 带上 token，粘贴到 Safari 就直接是控制页，不用再输配对码
    if (this.data.token && url.indexOf('t=') < 0) {
      url += (url.indexOf('?') >= 0 ? '&' : '?') + 't=' + encodeURIComponent(this.data.token)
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
    this.adapterPromise = null
    this.setData({
      connected: false,
      paired: false,
      connecting: false,
      connectingId: '',
      adapterReady: false,
      media: [],
      statusText: '已断开',
      token: ''
    })
  },

  formatSize: function (bytes) {
    if (!bytes) return ''
    if (bytes > 1048576) return (bytes / 1048576).toFixed(1) + 'M'
    return Math.max(1, Math.round(bytes / 1024)) + 'K'
  }
})
