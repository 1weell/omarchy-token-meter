import QtQuick
import qs.Commons

// Token sparkline over a caller-set span. Hover shows crosshair and readout.
// `points` is [{ts, w}, ...] with unix-seconds timestamps, oldest first.
Item {
  id: root

  property var points: []
  property int spanSeconds: 7 * 86400
  property string emptyText: "No token samples in this range yet"
  property color lineColor: Color.foreground
  property color fillColor: Qt.rgba(lineColor.r, lineColor.g, lineColor.b, 0.14)
  property color crosshairColor: Color.accent
  property color hoverLabelColor: Color.background
  property real hoverLabelOpacity: 0.85
  property color dim: Qt.darker(lineColor, 1.55)
  property string fontFamily: Style.font.family
  property real strokeWidth: 1.25
  property var tokenFormatter: null

  readonly property int pad: Math.max(4, Style.space(6))
  readonly property int padTop: Style.space(20)
  readonly property int axisH: Style.space(14)
  readonly property int count: Array.isArray(points) ? points.length : 0
  readonly property real peakW: {
    var peak = 0
    var list = Array.isArray(points) ? points : []
    for (var i = 0; i < list.length; i++) {
      var w = Number(list[i] && list[i].w)
      if (isFinite(w) && w > peak) peak = w
    }
    return peak
  }
  readonly property real maxW: Math.max(1, peakW) * 1.04

  property var hover: null
  implicitHeight: Style.space(106)

  function fmt(n) {
    if (typeof root.tokenFormatter === "function") return root.tokenFormatter(n)
    var v = Number(n)
    if (!isFinite(v) || v <= 0) return "0"
    return String(Math.round(v))
  }

  function css(c, a) {
    if (!c) return "rgba(0,0,0,0)"
    var alpha = (a === undefined || a === null) ? 1 : a
    return "rgba(" + Math.round(c.r * 255) + "," + Math.round(c.g * 255) + ","
      + Math.round(c.b * 255) + "," + alpha + ")"
  }

  function tsOf(p) {
    var t = Number(p && p.ts)
    if (!isFinite(t) || t <= 0) return 0
    return t > 1e12 ? t / 1000 : t
  }

  function wOf(p) {
    var w = Number(p && p.w)
    return isFinite(w) ? Math.max(0, w) : 0
  }

  function tRange() {
    var list = Array.isArray(root.points) ? root.points : []
    if (list.length === 0) return { t0: 0, t1: 1 }
    var t1 = tsOf(list[list.length - 1])
    var first = tsOf(list[0])
    var t0 = t1 - root.spanSeconds
    if (list.length >= 2 && first > 0) {
      t0 = first
    } else if (first > 0 && first < t0) {
      t0 = first
    }
    if (!(t1 > t0)) t1 = t0 + 1
    return { t0: t0, t1: t1 }
  }

  function xForTs(ts) {
    var r = tRange()
    var span = plot.width - root.pad * 2
    if (span <= 0) return root.pad
    var x = root.pad + ((ts - r.t0) / (r.t1 - r.t0)) * span
    return Math.max(root.pad, Math.min(plot.width - root.pad, x))
  }

  function yForW(w) {
    var baseY = plot.height - pad - axisH
    var topY = root.padTop
    var span = baseY - topY
    if (span <= 0) return baseY
    var p = maxW > 0 ? Math.max(0, Math.min(1, w / maxW)) : 0
    var y = topY + (1 - p) * span
    return Math.max(topY, Math.min(baseY, y))
  }

  function nearest(mx) {
    var list = Array.isArray(root.points) ? root.points : []
    if (list.length === 0 || plot.width <= 0) return null
    var r = tRange()
    var span = plot.width - pad * 2
    var ts = r.t0 + ((mx - pad) / Math.max(1, span)) * (r.t1 - r.t0)
    var best = 0
    var bestD = Infinity
    for (var i = 0; i < list.length; i++) {
      var d = Math.abs(tsOf(list[i]) - ts)
      if (d < bestD) { bestD = d; best = i }
    }
    var p = list[best]
    var w = wOf(p)
    var t = tsOf(p)
    return { ts: t, w: w, x: xForTs(t), y: yForW(w) }
  }

  property bool intraday: true

  function formatTime(ts) {
    var d = new Date(ts * 1000)
    if (isNaN(d.getTime())) return ""
    var hh = String(d.getHours()).padStart(2, "0")
    var mm = String(d.getMinutes()).padStart(2, "0")
    if (root.intraday) return hh + ":" + mm
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    return months[d.getMonth()] + " " + d.getDate()
  }

  function syncHover() {
    if (hoverMouse.containsMouse && root.count > 0) root.hover = root.nearest(hoverMouse.mouseX)
    else root.hover = null
  }

  onPointsChanged: {
    syncHover()
    plot.requestPaint()
  }
  onSpanSecondsChanged: {
    syncHover()
    plot.requestPaint()
  }
  onLineColorChanged: plot.requestPaint()
  onHoverChanged: plot.requestPaint()
  onDimChanged: plot.requestPaint()
  onFillColorChanged: plot.requestPaint()
  onCrosshairColorChanged: plot.requestPaint()
  onStrokeWidthChanged: plot.requestPaint()
  onPadChanged: plot.requestPaint()
  onPadTopChanged: plot.requestPaint()
  onAxisHChanged: plot.requestPaint()

  Canvas {
    id: plot
    anchors.fill: parent
    visible: root.count > 0

    onWidthChanged: requestPaint()
    onHeightChanged: requestPaint()

    onPaint: {
      var ctx = getContext("2d")
      ctx.reset()
      var list = Array.isArray(root.points) ? root.points : []
      if (list.length === 0 || width <= 0 || height <= 0) return

      var baseY = height - root.pad - root.axisH
      var topY = root.padTop
      ctx.lineJoin = "round"
      ctx.lineCap = "round"

      // Subtle 1px baseline
      ctx.beginPath()
      ctx.moveTo(root.pad, baseY)
      ctx.lineTo(width - root.pad, baseY)
      ctx.strokeStyle = root.css(root.dim, 0.28)
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.save()
      ctx.beginPath()
      ctx.rect(0, Math.max(0, topY - root.strokeWidth), width, Math.max(0, baseY - topY + root.strokeWidth * 2))
      ctx.clip()

      if (list.length === 1) {
        var barW = Math.max(4, Math.min(12, (width - root.pad * 2) * 0.04))
        var spx = Math.max(root.pad + barW / 2, Math.min(width - root.pad - barW / 2, root.xForTs(root.tsOf(list[0]))))
        var spy = root.yForW(root.wOf(list[0]))
        ctx.fillStyle = root.css(root.fillColor, Math.max(root.fillColor.a, 0.25))
        ctx.fillRect(spx - barW / 2, spy, barW, Math.max(0, baseY - spy))

        ctx.beginPath()
        ctx.moveTo(spx, baseY)
        ctx.lineTo(spx, spy)
        ctx.strokeStyle = root.css(root.lineColor, 0.7)
        ctx.lineWidth = root.strokeWidth
        ctx.stroke()

        ctx.beginPath()
        ctx.arc(spx, spy, 3.5, 0, Math.PI * 2)
        ctx.fillStyle = root.css(root.lineColor, 1)
        ctx.fill()
      } else {
        ctx.beginPath()
        var firstX = root.xForTs(root.tsOf(list[0]))
        ctx.moveTo(firstX, baseY)
        for (var i = 0; i < list.length; i++) {
          ctx.lineTo(root.xForTs(root.tsOf(list[i])), root.yForW(root.wOf(list[i])))
        }
        var lastX = root.xForTs(root.tsOf(list[list.length - 1]))
        ctx.lineTo(lastX, baseY)
        ctx.closePath()
        ctx.fillStyle = root.css(root.fillColor, root.fillColor.a)
        ctx.fill()

        ctx.beginPath()
        for (var j = 0; j < list.length; j++) {
          var px = root.xForTs(root.tsOf(list[j]))
          var py = root.yForW(root.wOf(list[j]))
          if (j === 0) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
        }
        ctx.strokeStyle = root.css(root.lineColor, 1)
        ctx.lineWidth = root.strokeWidth
        ctx.stroke()
      }
      ctx.restore()

      if (root.hover) {
        ctx.beginPath()
        ctx.moveTo(root.hover.x, topY)
        ctx.lineTo(root.hover.x, baseY)
        ctx.strokeStyle = root.css(root.crosshairColor, 0.7)
        ctx.lineWidth = 1
        ctx.stroke()

        ctx.beginPath()
        ctx.arc(root.hover.x, root.hover.y, 3, 0, Math.PI * 2)
        ctx.fillStyle = root.css(root.crosshairColor, 1)
        ctx.fill()
      }
    }
  }

  Text {
    visible: root.count > 0 && root.hover === null && root.peakW > 0
    anchors.right: parent.right
    anchors.rightMargin: root.pad
    anchors.top: parent.top
    anchors.topMargin: Style.space(2)
    textFormat: Text.PlainText
    text: "Peak " + root.fmt(root.peakW)
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Math.max(9, Style.font.caption - 1)
  }

  function axisStartLabel() {
    var r = tRange()
    if (root.intraday && (r.t1 - r.t0) >= 20 * 3600) {
      return "-24h (" + formatTime(r.t0) + ")"
    }
    return formatTime(r.t0)
  }

  function axisEndLabel() {
    var r = tRange()
    if (root.intraday) {
      return "Now (" + formatTime(r.t1) + ")"
    }
    return formatTime(r.t1)
  }

  Text {
    visible: root.count > 0
    anchors.left: parent.left
    anchors.leftMargin: root.pad
    anchors.bottom: parent.bottom
    textFormat: Text.PlainText
    text: root.axisStartLabel()
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Math.max(9, Style.font.caption - 1)
  }

  Text {
    visible: root.count > 0
    anchors.right: parent.right
    anchors.rightMargin: root.pad
    anchors.bottom: parent.bottom
    textFormat: Text.PlainText
    text: root.axisEndLabel()
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Math.max(9, Style.font.caption - 1)
  }

  Rectangle {
    visible: root.hover !== null
    x: {
      if (!root.hover) return 0
      var w = hoverTxt.implicitWidth + Style.space(10)
      return Math.max(2, Math.min(root.width - w - 2, root.hover.x - w / 2))
    }
    y: Style.space(2)
    width: hoverTxt.implicitWidth + Style.space(10)
    height: hoverTxt.implicitHeight + Style.space(4)
    radius: Style.space(4)
    color: Qt.rgba(root.hoverLabelColor.r, root.hoverLabelColor.g, root.hoverLabelColor.b, root.hoverLabelOpacity)

    Text {
      id: hoverTxt
      anchors.centerIn: parent
      textFormat: Text.PlainText
      text: root.hover ? (root.fmt(root.hover.w) + " · " + root.formatTime(root.hover.ts)) : ""
      color: root.lineColor
      font.family: root.fontFamily
      font.pixelSize: Style.font.caption
    }
  }

  Text {
    anchors.centerIn: parent
    visible: root.count === 0
    textFormat: Text.PlainText
    text: root.emptyText
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Style.font.caption
  }

  MouseArea {
    id: hoverMouse
    anchors.fill: parent
    hoverEnabled: true
    onPositionChanged: function(mouse) { root.hover = root.nearest(mouse.x) }
    onExited: root.hover = null
  }
}
