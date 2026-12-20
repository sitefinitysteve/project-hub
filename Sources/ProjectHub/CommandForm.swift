import SwiftUI

struct SheetTitle: View {
  let title: String
  let icon: String
  let project: String

  var body: some View {
    HStack(spacing: 11) {
      Image(systemName: icon)
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(Palette.accent)
        .frame(width: 32, height: 32)
        .background(Palette.accent.opacity(0.11), in: RoundedRectangle(cornerRadius: 9))
      Text(title).font(.system(size: 18, weight: .semibold))
      Spacer()
      Label(project, systemImage: "folder").lineLimit(1).truncationMode(.middle)
        .font(.system(size: 12, weight: .medium)).foregroundStyle(Palette.muted)
    }.padding(.horizontal, 24).frame(height: 70)
  }
}

struct FieldBox<Content: View>: View {
  var active: Bool
  @ViewBuilder var content: () -> Content

  var body: some View {
    HStack(spacing: 10, content: content)
      .textFieldStyle(.plain)
      .padding(.horizontal, 12).frame(minHeight: 38)
      .background(Palette.base, in: RoundedRectangle(cornerRadius: 8))
      .overlay {
        RoundedRectangle(cornerRadius: 8)
          .strokeBorder(active ? Palette.accent : .white.opacity(0.13), lineWidth: 1)
          .allowsHitTesting(false)
      }
      .shadow(color: Palette.accent.opacity(active ? 0.10 : 0), radius: 3)
  }
}

struct SheetButton: ButtonStyle {
  var primary = false
  @Environment(\.isEnabled) private var enabled
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 13, weight: .semibold))
      .padding(.horizontal, 15).frame(height: 34)
      .foregroundStyle(primary ? Palette.base : .white)
      .background(
        primary ? Palette.accent : Color.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 8)
      )
      .overlay {
        RoundedRectangle(cornerRadius: 8)
          .strokeBorder(.white.opacity(primary ? 0 : 0.10))
      }
      .contentShape(Rectangle())
      .opacity(enabled ? (configuration.isPressed ? 0.76 : 1) : 0.44)
  }
}

struct CommandForm: View {
  let project: Project
  @State var command: CommandSpec
  let hub: Workspace
  @Environment(\.dismiss) private var dismiss
  @State private var pattern = ""
  @State private var importing = false
  private enum Field { case name, script, directory, pattern }
  @FocusState private var focus: Field?
  private var editing: Bool { project.commands.contains { $0.id == command.id } }
  private var canSave: Bool {
    !command.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && !command.script.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  var body: some View {
    VStack(spacing: 0) {
      SheetTitle(
        title: editing ? "Edit Command" : "Add Command", icon: "terminal", project: project.name)
      Divider()
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          fields
          Divider()
          VStack(spacing: 14) {
            option("Auto-start", "Run when Project Hub opens.", isOn: $command.autoStart)
            option(
              "Auto-restart", "Restart after exit unless stopped manually.",
              isOn: $command.autoRestart)
          }
          Divider()
          notifications
          watching
        }.padding(.horizontal, 24).padding(.vertical, 18)
      }.scrollBounceBehavior(.basedOnSize)
      Divider()
      HStack(spacing: 9) {
        if !editing {
          Button {
            importing = true
          } label: {
            Label("Import Scripts…", systemImage: "square.and.arrow.down")
              .fontWeight(.medium).foregroundStyle(Palette.accent)
          }.buttonStyle(.plain)
        } else {
          Label("Stored locally", systemImage: "internaldrive").foregroundStyle(Palette.muted)
        }
        Spacer()
        Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(SheetButton())
        Button(editing ? "Save Changes" : "Add Command") {
          addPattern()
          command.name = command.name.trimmingCharacters(in: .whitespacesAndNewlines)
          hub.store(command, in: project)
        }.keyboardShortcut(.defaultAction).buttonStyle(SheetButton(primary: true)).disabled(
          !canSave)
      }.padding(.horizontal, 24).frame(height: 68).background(Palette.bar)
    }
    .frame(width: 580, height: min(706, (NSScreen.main?.visibleFrame.height ?? 800) - 100))
    .background(Palette.panel)
    .onAppear { focus = .name }
    .sheet(isPresented: $importing) {
      ScriptPicker(hub: hub, request: ImportRequest(project), onImport: { hub.editor = nil })
    }
  }

  @ViewBuilder private var fields: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Name").fontWeight(.medium)
      FieldBox(active: focus == .name) {
        TextField("Dev Environment", text: $command.name)
          .focused($focus, equals: .name).accessibilityLabel("Name")
      }
    }
    VStack(alignment: .leading, spacing: 8) {
      Text("Command").fontWeight(.medium)
      FieldBox(active: focus == .script) {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
          Text("❯").foregroundStyle(Palette.accent)
          TextField("php artisan dev", text: $command.script, axis: .vertical)
            .focused($focus, equals: .script).lineLimit(2...6).accessibilityLabel("Command")
        }.font(.system(size: 13, design: .monospaced)).padding(.vertical, 11)
      }
    }
    VStack(alignment: .leading, spacing: 8) {
      Text("Working directory").fontWeight(.medium)
      FieldBox(active: focus == .directory) {
        Image(systemName: "folder").foregroundStyle(Palette.muted)
        TextField(project.path, text: $command.directory)
          .focused($focus, equals: .directory).accessibilityLabel("Working directory")
        Divider().frame(height: 17)
        Button("Browse…") {
          let panel = NSOpenPanel()
          panel.directoryURL = URL(filePath: command.workingDirectory(in: project.path))
          panel.canChooseFiles = false
          panel.canChooseDirectories = true
          if panel.runModal() == .OK, let url = panel.url { command.directory = url.path }
        }.buttonStyle(.plain).foregroundStyle(Palette.accent).fontWeight(.medium)
      }
    }
  }

  private var notifications: some View {
    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 4) {
        Text("Notifications").fontWeight(.medium)
        Text(notificationDetail).font(.callout).foregroundStyle(Palette.muted)
      }
      Spacer()
      HStack(spacing: 2) {
        ForEach(NotificationLevel.allCases, id: \.self) { level in
          let selected = command.notifications == level
          Button {
            command.notifications = level
          } label: {
            Text(level.rawValue).font(.system(size: 12, weight: .medium))
              .foregroundStyle(selected ? .white : Palette.muted)
              .padding(.horizontal, 11).frame(height: 26)
              .background(
                selected ? .white.opacity(0.14) : .clear, in: RoundedRectangle(cornerRadius: 6)
              )
              .contentShape(Rectangle())
          }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
        }
      }.padding(3).background(Palette.base, in: RoundedRectangle(cornerRadius: 8))
    }
  }

  private var notificationDetail: String {
    switch command.notifications {
    case .important: "Show failures only."
    case .all: "Show exits, restarts and terminal alerts."
    case .none: "Silence alerts for this command."
    }
  }

  private var watching: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("File watching").fontWeight(.medium)
      Text("Restart when matching files change in the working directory.")
        .font(.callout).foregroundStyle(Palette.muted)
      ForEach(command.patterns, id: \.self) { value in
        HStack {
          Text(value).monospaced()
          Spacer()
          ToolButton("xmark", "Remove Pattern") { command.patterns.removeAll { $0 == value } }
        }
      }
      FieldBox(active: focus == .pattern) {
        TextField("src/**/*.ts", text: $pattern)
          .font(.system(.body, design: .monospaced))
          .focused($focus, equals: .pattern).accessibilityLabel("File pattern")
          .onSubmit { addPattern() }
        Divider().frame(height: 17)
        Button {
          addPattern()
        } label: {
          Label("Add", systemImage: "plus")
        }
        .buttonStyle(.plain).foregroundStyle(Palette.accent).fontWeight(.medium)
        .disabled(pattern.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }
  }

  private func addPattern() {
    let value = pattern.trimmingCharacters(in: .whitespacesAndNewlines)
    if !value.isEmpty && !command.patterns.contains(value) { command.patterns.append(value) }
    pattern = ""
  }

  private func option(_ title: String, _ detail: String, isOn: Binding<Bool>) -> some View {
    HStack {
      VStack(alignment: .leading, spacing: 4) {
        Text(title).fontWeight(.medium)
        Text(detail).font(.callout).foregroundStyle(Palette.muted)
      }
      Spacer()
      Toggle(title, isOn: isOn).toggleStyle(.switch).labelsHidden().controlSize(.small)
        .tint(Palette.accent)
    }
  }
}
