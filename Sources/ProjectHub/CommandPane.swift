import SwiftUI

struct Heading<Tools: View>: View {
  let project: Project
  let title: String
  @ViewBuilder let tools: () -> Tools

  var body: some View {
    HStack(spacing: 10) {
      Text(project.name).foregroundStyle(Palette.muted).help(project.path)
      Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(
        .tertiary)
      Text(title).fontWeight(.semibold)
      Spacer()
      tools().fixedSize()
    }
    .lineLimit(1).padding(.horizontal, 16).frame(height: 48).background(Palette.bar)
    Divider()
  }
}

struct CommandPane: View {
  let project: Project
  let command: CommandSpec
  let session: Session
  let hub: Workspace

  var body: some View {
    VStack(spacing: 0) {
      Heading(project: project, title: command.name) {
        ToolButton("pencil", "Edit Command") { hub.edit(project, command) }
          .disabled(session.state.active)
        ToolButton("arrow.clockwise", "Restart (⇧⌘R)") {
          hub.run(command, in: project, restart: true)
        }
        .keyboardShortcut("r", modifiers: [.command, .shift])
        .disabled(session.state == .stopping)
        Button {
          hub.run(command, in: project)
        } label: {
          Label(
            session.state.active ? "Stop" : "Run",
            systemImage: session.state.active ? "stop.fill" : "play.fill"
          )
          .font(.system(size: 12, weight: .semibold)).frame(width: 76, height: 26)
          .foregroundStyle(.black).background(
            session.state.active ? Color(red: 1, green: 0.44, blue: 0.43) : Palette.accent,
            in: Capsule())
        }
        .buttonStyle(.plain)
        .keyboardShortcut("r").disabled(session.state == .stopping)
      }
      HStack(spacing: 9) {
        Text("❯").foregroundStyle(Palette.accent)
        Text(command.script).lineLimit(1).textSelection(.enabled).help(command.script)
        Spacer()
        if let terminal = session.terminal {
          ToolButton("clear", "Clear Scrollback") { terminal.clearScrollback() }
            .keyboardShortcut("k")
        }
      }.font(.system(size: 12, design: .monospaced)).foregroundStyle(Palette.muted)
        .padding(.horizontal, 16).frame(height: 36)
      Divider()
      if let terminal = session.terminal {
        Console(terminal: terminal).id(ObjectIdentifier(terminal))
          .padding(.leading, 14).padding(.trailing, 4).padding(.vertical, 10)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        VStack(spacing: 12) {
          Image(systemName: "terminal").font(.system(size: 37, weight: .light)).foregroundStyle(
            .secondary)
          Text("Ready to run").font(.title3).fontWeight(.medium)
          Text("Press ⌘R to start \(command.name)").foregroundStyle(Palette.muted)
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
      }
      Divider()
      HStack(spacing: 7) {
        Circle().fill(session.state.color).frame(width: 7, height: 7)
        Text(session.state.label).fontWeight(.medium)
        Spacer()
        Text((command.workingDirectory(in: project.path) as NSString).abbreviatingWithTildeInPath)
          .lineLimit(1).truncationMode(.middle)
      }.font(.callout).foregroundStyle(Palette.muted).padding(.horizontal, 16).frame(height: 40)
        .background(Palette.bar)
    }
  }
}
