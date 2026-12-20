import SwiftUI

enum HeadingStyle {
  static let height: CGFloat = 44
}

struct Heading<Tools: View>: View {
  let project: Project
  let title: String
  @ViewBuilder let tools: () -> Tools

  var body: some View {
    HStack(spacing: 10) {
      Text(project.name).foregroundStyle(Palette.muted).truncationMode(.middle).help(project.path)
      Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(
        .tertiary)
      Text(title).fontWeight(.semibold).layoutPriority(1).help(title)
      Spacer()
      tools().fixedSize().layoutPriority(2)
    }
    .lineLimit(1).padding(.horizontal, 16).frame(height: HeadingStyle.height).background(
      Palette.bar)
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
        headerAction("Edit", icon: "square.and.pencil") { hub.edit(project, command) }
          .disabled(session.state.active)
          .help(session.state.active ? "Stop the command before editing" : "Edit Command")
        headerAction("Restart", icon: "arrow.clockwise") {
          hub.run(command, in: project, restart: true)
        }
        .help("Restart (⇧⌘R)")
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

  private func headerAction(_ title: String, icon: String, action: @escaping () -> Void)
    -> some View
  {
    Button(action: action) {
      HStack(spacing: 5) {
        Image(systemName: icon)
        Text(title)
      }
      .font(.system(size: 12, weight: .medium))
      .padding(.horizontal, 9).frame(height: 26)
      .background(.white.opacity(0.065), in: RoundedRectangle(cornerRadius: 7))
      .contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
}
