import SwiftUI

struct DiffView: NSViewRepresentable {
  let text: String

  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSTextView.scrollableTextView()
    scroll.drawsBackground = false
    guard let view = scroll.documentView as? NSTextView else { return scroll }
    view.isEditable = false
    view.isSelectable = true
    view.usesFindPanel = true
    view.drawsBackground = false
    view.textContainerInset = NSSize(width: 9, height: 12)
    view.isAutomaticLinkDetectionEnabled = false
    return scroll
  }

  func updateNSView(_ scroll: NSScrollView, context: Context) {
    guard let view = scroll.documentView as? NSTextView, view.string != text else { return }
    let font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
    let layout = NSMutableParagraphStyle()
    layout.lineSpacing = 3
    layout.lineBreakMode = .byCharWrapping
    layout.defaultTabInterval = font.maximumAdvancement.width * 4
    layout.tabStops = []
    let formatted = NSMutableAttributedString(
      string: text,
      attributes: [
        .font: font, .paragraphStyle: layout, .foregroundColor: NSColor(white: 0.81, alpha: 1),
      ])
    let string = text as NSString
    var index = 0
    var changes = false
    while index < string.length {
      let range = string.lineRange(for: NSRange(location: index, length: 0))
      let marker = string.character(at: index)
      let color: NSColor?
      if marker == 64 {
        changes = true
        color = .systemCyan
      } else if !changes {
        color = .secondaryLabelColor
      } else if marker == 43 {
        color = .systemMint
      } else if marker == 45 {
        color = .systemPink
      } else {
        color = nil
      }
      if let color {
        formatted.addAttribute(.foregroundColor, value: color, range: range)
        if changes {
          formatted.addAttribute(
            .backgroundColor, value: color.withAlphaComponent(0.09), range: range)
        }
      }
      index = NSMaxRange(range)
    }
    view.textStorage?.setAttributedString(formatted)
    view.scrollToBeginningOfDocument(nil)
  }
}
