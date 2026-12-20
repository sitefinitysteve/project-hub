import AppKit
import SwiftUI
import Testing

@testable import ProjectHub

@MainActor @Test func windowSmokeTest() async throws {
  _ = NSApplication.shared
  let f = try Fixture()
  defer { f.clean() }
  try await f.git("init", "-q")
  try f.write("app.ts", "const env = 'production';\n")
  try await f.git("add", "app.ts")
  try f.write("app.ts", "const env = 'development';\n")
  let hub = Workspace(file: f.folder.appending(path: "projects.json"))
  hub.add([f.folder])
  let project = try #require(hub.current)
  let dev = CommandSpec(
    name: "Dev Environment", script: "printf '\\033[32mListening on localhost\\033[0m\\n'")
  hub.store(CommandSpec(name: "Cloudflare Share", script: "scripts/share.sh"), in: project)
  hub.store(dev, in: project)
  let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 1120, height: 710),
    styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
  window.isReleasedWhenClosed = false
  defer { window.close() }
  window.titleVisibility = .hidden
  window.titlebarAppearsTransparent = true
  let hosting = NSHostingView(
    rootView: HubView(hub: hub).environment(\.colorScheme, .dark).tint(Palette.accent))
  window.contentView = hosting
  window.setContentSize(NSSize(width: 1120, height: 710))
  hub.run(dev, in: project)
  let term = try #require(hub.sessions[dev.id]?.terminal)
  try await waitFor {
    term.window != nil && term.visibleRowsText(0..<1).first == "Listening on localhost"
  }
  #expect(!term.suspendsRenderingWhenNotVisible)
  // The hidden title bar must not reserve an extra row above the header.
  let topInset = hosting.bounds.height - term.convert(term.bounds, to: nil).maxY
  #expect(topInset < 100)
  hub.rename(project, to: "Demo")
  #expect(hub.sessions[dev.id]?.terminal === term)
  hub.selection = .changes(project.id)
  try await waitFor { term.window == nil }
  #expect(term.suspendsRenderingWhenNotVisible)
  hub.selection = .console(dev.id)
  try await waitFor { term.window != nil }
  #expect(term.visibleRowsText(0..<1).first == "Listening on localhost")
}
