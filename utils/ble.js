// BLE 传输层：负责发现、连接、收发按行分隔的文本协议
var SERVICE_UUID = '7A1C0001-5B6E-4D2A-9F10-2C8A1B3D4E5F'
var CMD_UUID = '7A1C0002-5B6E-4D2A-9F10-2C8A1B3D4E5F'
var EVT_UUID = '7A1C0003-5B6E-4D2A-9F10-2C8A1B3D4E5F'

function encodeUtf8(str) {
  var bytes = []
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i)
    if (c < 0x80) {
      bytes.push(c)
    } else if (c < 0x800) {
      bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    } else {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    }
  }
  return new Uint8Array(bytes).buffer
}

function decodeUtf8(buffer) {
  var bytes = new Uint8Array(buffer)
  var out = ''
  var i = 0
  while (i < bytes.length) {
    var b = bytes[i]
    if (b < 0x80) {
      out += String.fromCharCode(b)
      i += 1
    } else if (b >= 0xc0 && b < 0xe0) {
      out += String.fromCharCode(((b & 31) << 6) | (bytes[i + 1] & 63))
      i += 2
    } else if (b >= 0xe0) {
      out += String.fromCharCode(((b & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63))
      i += 3
    } else {
      i += 1
    }
  }
  return out
}

function BleClient(options) {
  this.onLine = options.onLine || function () {}
  this.onState = options.onState || function () {}
  this.deviceId = ''
  this.serviceId = ''
  this.cmdId = ''
  this.evtId = ''
  this.buffer = []
  this.connected = false
  var self = this

  wx.onBLEConnectionStateChange(function (res) {
    if (res.deviceId === self.deviceId && !res.connected) {
      self.connected = false
      self.onState('disconnected')
    }
  })

  wx.onBLECharacteristicValueChange(function (res) {
    if (res.characteristicId.toUpperCase() !== EVT_UUID) return
    var bytes = new Uint8Array(res.value)
    for (var i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0x0a) {
        if (self.buffer.length) {
          var line = decodeUtf8(new Uint8Array(self.buffer).buffer).trim()
          self.buffer = []
          if (line) self.onLine(line)
        }
      } else {
        self.buffer.push(bytes[i])
        if (self.buffer.length > 8192) self.buffer = []
      }
    }
  })
}

BleClient.prototype.openAdapter = function () {
  var self = this
  return new Promise(function (resolve, reject) {
    wx.openBluetoothAdapter({
      success: function () { resolve() },
      fail: function (err) { reject(err) }
    })
  })
}

BleClient.prototype.startScan = function (onFound) {
  var self = this
  wx.onBluetoothDeviceFound(function (res) {
    (res.devices || []).forEach(function (d) {
      var name = d.name || d.localName || ''
      onFound({ deviceId: d.deviceId, name: name, RSSI: d.RSSI || 0 })
    })
  })
  return new Promise(function (resolve, reject) {
    wx.startBluetoothDevicesDiscovery({
      services: [SERVICE_UUID],
      allowDuplicatesKey: false,
      interval: 0,
      success: function () { resolve() },
      fail: function (err) { reject(err) }
    })
  })
}

BleClient.prototype.stopScan = function () {
  return new Promise(function (resolve) {
    wx.stopBluetoothDevicesDiscovery({ complete: function () { resolve() } })
  })
}

BleClient.prototype.connect = function (deviceId) {
  var self = this
  self.deviceId = deviceId
  return new Promise(function (resolve, reject) {
    wx.createBLEConnection({
      deviceId: deviceId,
      timeout: 12000,
      success: function () { resolve() },
      fail: function (err) { reject(err) }
    })
  }).then(function () {
    return self.discover()
  }).then(function () {
    return self.enableNotify()
  }).then(function () {
    self.connected = true
    self.onState('connected')
  })
}

BleClient.prototype.discover = function () {
  var self = this
  return new Promise(function (resolve, reject) {
    wx.getBLEDeviceServices({
      deviceId: self.deviceId,
      success: function (res) {
        var found = (res.services || []).filter(function (s) {
          return s.uuid.toUpperCase() === SERVICE_UUID
        })[0]
        if (!found) { reject(new Error('service not found')); return }
        self.serviceId = found.uuid
        wx.getBLEDeviceCharacteristics({
          deviceId: self.deviceId,
          serviceId: self.serviceId,
          success: function (r) {
            (r.characteristics || []).forEach(function (c) {
              var uuid = c.uuid.toUpperCase()
              if (uuid === CMD_UUID) self.cmdId = c.uuid
              if (uuid === EVT_UUID) self.evtId = c.uuid
            })
            if (!self.cmdId || !self.evtId) { reject(new Error('characteristics not found')); return }
            resolve()
          },
          fail: function (err) { reject(err) }
        })
      },
      fail: function (err) { reject(err) }
    })
  })
}

BleClient.prototype.enableNotify = function () {
  var self = this
  return new Promise(function (resolve, reject) {
    wx.notifyBLECharacteristicValueChange({
      deviceId: self.deviceId,
      serviceId: self.serviceId,
      characteristicId: self.evtId,
      state: true,
      success: function () { resolve() },
      fail: function (err) { reject(err) }
    })
  })
}

BleClient.prototype.writeLine = function (line) {
  var self = this
  if (!self.connected || !self.cmdId) return Promise.reject(new Error('not connected'))
  return new Promise(function (resolve, reject) {
    wx.writeBLECharacteristicValue({
      deviceId: self.deviceId,
      serviceId: self.serviceId,
      characteristicId: self.cmdId,
      value: encodeUtf8(line + '\n'),
      success: function () { resolve() },
      fail: function (err) { reject(err) }
    })
  })
}

BleClient.prototype.close = function () {
  var self = this
  if (self.deviceId) {
    wx.closeBLEConnection({ deviceId: self.deviceId, complete: function () {} })
  }
  wx.closeBluetoothAdapter({ complete: function () {} })
  self.connected = false
}

module.exports = {
  BleClient: BleClient,
  SERVICE_UUID: SERVICE_UUID
}