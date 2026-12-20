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

struct CommandForm: View {
  let project: Project
  @State var command: CommandSpec
  let hub: Workspace
  @Environment(\.dismiss) private var dismiss
  @State private var pattern = ""
  private var editing: Bool { project.commands.contains { $0.id == command.id } }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack {
        Text(editing ? "Edit Command" : "Add Command").font(.title2.bold())
        Spacer()
        Label(project.name, systemImage: "folder").foregroundStyle(.secondary).lineLimit(1)
      }
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          VStack(alignment: .leading, spacing: 6) {
            Text("Name").fontWeight(.medium)
            TextField("Dev Environment", text: $command.name)
          }
          VStack(alignment: .leading, spacing: 6) {
            Text("Command").fontWeight(.medium)
            TextField("php artisan dev", text: $command.script, axis: .vertical)
              .font(.system(.body, design: .monospaced)).lineLimit(2...7)
          }
          VStack(alignment: .leading, spacing: 6) {
            Text("Working directory").fontWeight(.medium)
            HStack {
              TextField(project.path, text: $command.directory)
              Button("Choose…") {
                let panel = NSOpenPanel()
                panel.directoryURL = URL(filePath: command.workingDirectory(in: project.path))
                panel.canChooseFiles = false
                panel.canChooseDirectories = true
                if panel.runModal() == .OK, let url = panel.url { command.directory = url.path }
              }
            }
          }
          Divider()
          option("Auto-start", "Run when Project Hub opens.", isOn: $command.autoStart)
          option(
            "Auto-restart", "Restart after exit unless stopped manually.",
            isOn: $command.autoRestart)
          Divider()
          HStack {
            Text("Notifications").fontWeight(.medium)
            Spacer()
            Picker("Notifications", selection: $command.notifications) {
              ForEach(NotificationLevel.allCases, id: \.self) { item in Text(item.rawValue) }
            }.labelsHidden().pickerStyle(.segmented).frame(width: 227)
          }
          Text(
            "Important shows failures. All adds normal exits, file restarts and terminal alerts."
          )
          .foregroundStyle(.secondary).font(.callout)
          Divider()
          VStack(alignment: .leading, spacing: 7) {
            Text("File watching").fontWeight(.medium)
            Text("Restart on matching changes in the working directory.").foregroundStyle(
              .secondary
            ).font(.callout)
            ForEach(command.patterns, id: \.self) { value in
              HStack {
                Text(value).monospaced()
                Spacer()
                ToolButton("minus.circle", "Remove Pattern") {
                  command.patterns.removeAll { $0 == value }
                }
              }
            }
            HStack {
              TextField("src/**/*.ts", text: $pattern).onSubmit { addPattern() }
              Button("Add") { addPattern() }.disabled(pattern.isEmpty)
            }
          }
        }.padding(3)
      }.frame(maxHeight: 520)
      Divider()
      HStack {
        Label("Stored locally", systemImage: "internaldrive").foregroundStyle(.secondary).font(
          .callout)
        Spacer()
        Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
        Button(editing ? "Save" : "Add Command") {
          addPattern()
          command.name = command.name.trimmingCharacters(in: .whitespacesAndNewlines)
          hub.store(command, in: project)
        }
        .keyboardShortcut(.defaultAction)
        .disabled(
          command.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || command.script.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }.padding(22).frame(
      width: 520, height: min(665, (NSScreen.main?.visibleFrame.height ?? 800) - 100))
  }

  private func addPattern() {
    let value = pattern.trimmingCharacters(in: .whitespacesAndNewlines)
    if !value.isEmpty && !command.patterns.contains(value) { command.patterns.append(value) }
    pattern = ""
  }

  private func option(_ title: String, _ detail: String, isOn: Binding<Bool>) -> some View {
    HStack {
      VStack(alignment: .leading, spacing: 3) {
        Text(title).fontWeight(.medium)
        Text(detail).font(.callout).foregroundStyle(.secondary)
      }
      Spacer()
      Toggle(title, isOn: isOn).toggleStyle(.switch).labelsHidden().controlSize(.small)
    }
  }
}
