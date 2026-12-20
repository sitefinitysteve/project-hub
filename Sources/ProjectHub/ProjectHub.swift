import SwiftUI

enum Palette {
  static let canvas = NSColor(srgbRed: 0.068, green: 0.075, blue: 0.09, alpha: 1)
  static let base = Color(nsColor: canvas)
  static let panel = Color(red: 0.094, green: 0.103, blue: 0.123)
  static let bar = Color(red: 0.083, green: 0.091, blue: 0.11)
  static let muted = Color(white: 0.62)
  static let accent = Color(red: 0.36, green: 0.82, blue: 0.7)
  static let folders: [Color] = [.cyan, .purple, .orange, .mint, .pink, .indigo]
}

@main struct ProjectHub: App {
  @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
  @State private var hub = Workspace.shared

  var body: some Scene {
    Window("Project Hub", id: "hub") {
      HubView(hub: hub)
        .preferredColorScheme(.dark)
        .tint(Palette.accent)
        .frame(minWidth: 860, minHeight: 510)
    }
    .windowStyle(.hiddenTitleBar)
    .defaultSize(width: 1210, height: 790)
    .commands {
      CommandGroup(replacing: .newItem) {
        Button("Add Project…") { hub.chooseFolders() }.keyboardShortcut("o")
        Button("Add Command…") {
          if let project = hub.current { hub.edit(project) }
        }.keyboardShortcut("n").disabled(hub.current == nil)
      }
      CommandMenu("Project") {
        Button("Import Scripts…") {
          if let project = hub.current { hub.showScripts(project) }
        }.keyboardShortcut("i", modifiers: [.command, .shift]).disabled(hub.current == nil)
        Button("Show Changes") {
          if let project = hub.current { hub.selection = .changes(project.id) }
        }.keyboardShortcut("g", modifiers: [.command, .shift]).disabled(hub.current == nil)
        Divider()
        ForEach(Array(hub.commands.prefix(9).enumerated()), id: \.element.id) { i, item in
          Button(item.name) { hub.jump(to: i) }
            .keyboardShortcut(KeyEquivalent(Character(String(i + 1))))
        }
      }
    }
  }
}
