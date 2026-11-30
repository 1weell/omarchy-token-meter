import QtQuick
import qs.Commons
import qs.Ui

// One token bucket row: label, proportional bar, primary value, secondary value.
Item {
  id: root

  property string label: ""
  property real ratio: 0
  property string valueText: ""
  property string secondaryText: ""
  property bool partial: false
  property string tooltipText: ""
  property bool clickable: false
  signal clicked()
  property color foreground: Color.foreground
  property color accent: Color.accent
  property color dim: Qt.darker(foreground, 1.55)
  property color track: Style.selectedFillFor(foreground, Color.accent)
  property string fontFamily: Style.font.family
  property int labelWidth: Style.space(165)
  property int valueWidth: Style.space(62)
  property int secondaryWidth: Style.space(72)

  readonly property color labelColor: root.foreground

  implicitHeight: Math.max(nameLabel.implicitHeight, valLabel.implicitHeight, secLabel.visible ? secLabel.implicitHeight : 0) + Style.spacing.sm

  Rectangle {
    id: liveDot
    visible: root.partial
    width: Style.space(6)
    height: Style.space(6)
    radius: width / 2
    color: root.accent
    anchors.left: parent.left
    anchors.verticalCenter: parent.verticalCenter
  }

  Text {
    id: nameLabel
    textFormat: Text.PlainText
    text: root.label
    color: root.labelColor
    font.family: root.fontFamily
    font.pixelSize: Style.font.caption
    font.bold: true
    elide: Text.ElideRight
    anchors.left: liveDot.visible ? liveDot.right : parent.left
    anchors.leftMargin: liveDot.visible ? Style.space(5) : 0
    anchors.verticalCenter: parent.verticalCenter
    width: Math.min(
      Math.max(0, root.labelWidth - (liveDot.visible ? liveDot.width + Style.space(5) : 0)),
      Math.max(0, root.width - valLabel.width - (secLabel.visible ? secLabel.width + Style.space(8) : 0) - (liveDot.visible ? liveDot.width + Style.space(5) : 0) - Style.space(8))
    )
  }

  Rectangle {
    id: barTrack
    anchors.left: nameLabel.right
    anchors.leftMargin: Style.space(8)
    anchors.verticalCenter: parent.verticalCenter
    width: Math.max(0, root.width - root.labelWidth - Style.space(18) - valLabel.width - (secLabel.visible ? secLabel.width + Style.space(8) : 0))
    visible: width > 0
    height: Math.max(Style.space(4), Math.round(Style.spacing.controlHeight * 0.14))
    radius: height / 2
    color: root.track

    Rectangle {
      anchors.left: parent.left
      anchors.verticalCenter: parent.verticalCenter
      height: parent.height
      radius: parent.radius
      width: parent.width * Math.max(0, Math.min(1, root.ratio))
      color: root.partial ? root.accent : root.foreground

      Behavior on width {
        NumberAnimation { duration: Style.duration(160); easing.type: Easing.OutCubic }
      }
    }
  }

  Text {
    id: valLabel
    textFormat: Text.PlainText
    text: root.valueText
    color: root.labelColor
    font.family: root.fontFamily
    font.pixelSize: Style.font.caption
    font.bold: true
    horizontalAlignment: Text.AlignRight
    elide: Text.ElideRight
    anchors.right: secLabel.visible ? secLabel.left : parent.right
    anchors.rightMargin: secLabel.visible ? Style.space(8) : 0
    anchors.verticalCenter: parent.verticalCenter
    width: root.valueWidth
  }

  Text {
    id: secLabel
    visible: root.secondaryText !== ""
    textFormat: Text.PlainText
    text: root.secondaryText
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Style.font.caption
    horizontalAlignment: Text.AlignRight
    elide: Text.ElideRight
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    width: root.secondaryWidth
  }

  MouseArea {
    id: hover
    anchors.fill: parent
    hoverEnabled: true
    acceptedButtons: root.clickable ? Qt.LeftButton : Qt.NoButton
    cursorShape: root.clickable ? Qt.PointingHandCursor : Qt.ArrowCursor
    onClicked: root.clicked()
  }

  PanelToolTip {
    visible: hover.containsMouse && root.tooltipText !== ""
    text: root.tooltipText
    fontFamily: root.fontFamily
  }
}
