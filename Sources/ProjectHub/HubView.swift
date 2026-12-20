import SwiftUI

struct HubView: View {
  @Bindable var hub: Workspace
  @State private var targeted = false

  var body: some View {
    HSplitView {
      Sidebar(hub: hub)
        .frame(minWidth: 218, idealWidth: 284, maxWidth: 328)
        .ignoresSafeArea(.container, edges: .top)
      VStack(spacing: 0) {
        if let project = hub.current {
          if case .console(let id) = hub.selection,
            let command = project.commands.first(where: { $0.id == id }),
            let session = hub.sessions[id]
          {
            CommandPane(project: project, command: command, session: session, hub: hub)
          } else {
            ChangesPane(project: project, hub: hub).id(project.id)
          }
        } else {
          Welcome { hub.chooseFolders() }
        }
      }
      .frame(minWidth: 610, maxWidth: .infinity, maxHeight: .infinity)
      .background(Palette.base)
      .ignoresSafeArea(.container, edges: .top)
    }
    .ignoresSafeArea(.container, edges: .top)
    .onAppear { hub.openProjects() }
    .overlay(alignment: .bottomTrailing) {
      if let message = hub.banner {
        HStack {
          Text(message).lineLimit(3)
          ToolButton("xmark", "Dismiss") { hub.banner = nil }
        }
        .padding(12).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
        .shadow(radius: 8).padding(18).padding(.bottom, 30)
      }
    }
    .sheet(item: $hub.importer) { request in
      ScriptPicker(hub: hub, request: request)
    }
    .sheet(item: $hub.editor) { draft in
      CommandForm(project: draft.project, command: draft.command, hub: hub)
    }
    .sheet(item: $hub.renaming) { project in
      RenameProject(hub: hub, project: project, name: project.name)
    }
    .alert(
      "Project Hub", isPresented: Binding(get: { hub.error != nil }, set: { _ in hub.error = nil })
    ) {
      Button("OK") { hub.error = nil }
    } message: {
      Text(hub.error ?? "")
    }
    .dropDestination(for: URL.self) { urls, _ in
      hub.add(urls)
      return true
    } isTargeted: {
      targeted = $0
    }
    .overlay {
      if targeted {
        RoundedRectangle(cornerRadius: 18).strokeBorder(Palette.accent, lineWidth: 3)
          .allowsHitTesting(false)
      }
    }
  }
}

struct Welcome: View {
  let add: () -> Void
  var body: some View {
    VStack(spacing: 0) {
      Image(nsImage: NSApplication.shared.applicationIconImage)
        .resizable().frame(width: 102, height: 102)
      Text("Project Hub").font(.system(size: 26, weight: .semibold)).padding(.top, 10)
      Text("Run commands and review Git changes in one place.")
        .foregroundStyle(Palette.muted).padding(.top, 8)
      Button(action: add) {
        Label("Add Project", systemImage: "folder.badge.plus")
          .fontWeight(.semibold).foregroundStyle(.black).padding(.horizontal, 19).padding(
            .vertical, 9
          )
          .background(Palette.accent, in: Capsule())
      }
      .buttonStyle(.plain).padding(.top, 24)
      Text("or drop a folder here").font(.callout).foregroundStyle(.secondary).padding(.top, 12)
    }.padding(.bottom, 35)
  }
}

struct Sidebar: View {
  @Bindable var hub: Workspace

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Spacer(minLength: 72)
        Text("Project Hub").fontWeight(.semibold)
        Spacer(minLength: 12)
      }.frame(height: HeadingStyle.height)
      HStack(spacing: 7) {
        Image(systemName: "magnifyingglass")
        TextField("Filter projects and commands", text: $hub.filter)
          .textFieldStyle(.plain).foregroundStyle(.primary)
        if !hub.filter.isEmpty {
          Button {
            hub.filter = ""
          } label: {
            Image(systemName: "xmark.circle.fill")
          }
        }
      }.font(.system(size: 12)).foregroundStyle(Palette.muted)
        .padding(.horizontal, 9).frame(height: 29)
        .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))
        .padding(.horizontal, 12).padding(.bottom, 12)
      Divider()
      ScrollView {
        VStack(spacing: 0) {
          ForEach(Array(hub.projects.enumerated()), id: \.element.id) { index, project in
            ProjectRows(
              hub: hub, project: project, color: Palette.folders[index % Palette.folders.count])
          }
        }
      }
      Divider()
      HStack {
        Button {
          hub.chooseFolders()
        } label: {
          Label("Add Project", systemImage: "folder.badge.plus")
        }
        .help("Add project folders (⌘O)")
        Spacer()
        if !hub.active.isEmpty {
          HStack(spacing: 5) {
            Circle().fill(Palette.accent).frame(width: 6)
            Text("\(hub.active.count) running")
          }.font(.caption).foregroundStyle(Palette.muted)
        }
      }.padding(.horizontal, 16).frame(height: 40)
    }
    .buttonStyle(.plain).background(Palette.panel)
  }
}

struct ProjectRows: View {
  let hub: Workspace
  let project: Project
  let color: Color
  private var expanded: Bool { !hub.collapsed.contains(project.id) || !hub.filter.isEmpty }
  private var matching: [CommandSpec] {
    if project.matches(hub.filter) {
      return project.commands
    }
    return project.commands.filter {
      $0.name.localizedCaseInsensitiveContains(hub.filter)
        || $0.script.localizedCaseInsensitiveContains(hub.filter)
    }
  }

  var body: some View {
    if project.matches(hub.filter) || !matching.isEmpty {
      VStack(spacing: 1) {
        HStack(spacing: 7) {
          Button {
            if expanded {
              hub.collapsed.insert(project.id)
            } else {
              hub.collapsed.remove(project.id)
            }
          } label: {
            HStack(spacing: 8) {
              Image(systemName: expanded ? "chevron.down" : "chevron.right")
                .font(.system(size: 10, weight: .bold)).foregroundStyle(.secondary).frame(width: 11)
              ProjectIcon(project: project, color: color)
              Text(project.name).fontWeight(.semibold).lineLimit(1)
              Spacer(minLength: 0)
            }.contentShape(Rectangle())
          }.help(project.path)
          ToolButton("plus", "Add Command") { hub.edit(project) }
          Menu {
            Button("Add Command…") { hub.edit(project) }
            Button("Import Scripts…") { hub.showScripts(project) }
            Divider()
            Button("Rename Project…") { hub.renaming = project }
            Button("Choose Icon…") { hub.chooseIcon(project) }
            if project.iconPath != nil {
              Button("Use Automatic Icon") { hub.chooseIcon(project, reset: true) }
            }
            Button("Show in Finder") { NSWorkspace.shared.open(URL(filePath: project.path)) }
            Divider()
            Button("Remove Project from List…") { hub.remove(project) }
          } label: {
            Image(systemName: "ellipsis").frame(width: 20, height: 22)
          }
          .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        }.padding(.horizontal, 6).frame(height: 33)
        if expanded {
          ForEach(matching) { command in
            if let session = hub.sessions[command.id] {
              CommandRow(hub: hub, project: project, command: command, session: session)
            }
          }
          if project.commands.isEmpty {
            Button {
              hub.showScripts(project)
            } label: {
              Label("Import Scripts…", systemImage: "square.and.arrow.down").foregroundStyle(
                Palette.accent
              )
              .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 26)
              .frame(height: 30).contentShape(Rectangle())
            }
            Button {
              hub.edit(project)
            } label: {
              Label("Add Command…", systemImage: "plus").foregroundStyle(Palette.muted)
                .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 26)
                .frame(height: 30).contentShape(Rectangle())
            }
          }
          Button {
            hub.selection = .changes(project.id)
          } label: {
            HStack(spacing: 9) {
              Image(systemName: "arrow.triangle.branch").frame(width: 13)
              Text("Changes")
              Spacer()
            }.foregroundStyle(hub.selection == .changes(project.id) ? .white : Palette.muted)
              .padding(.leading, 25).frame(height: 30).contentShape(Rectangle())
              .rowBackground(hub.selection == .changes(project.id))
          }
        }
      }.padding(.horizontal, 8).padding(.vertical, 8)
      Divider()
    }
  }
}

extension View {
  func rowBackground(_ selected: Bool) -> some View {
    background(
      selected ? Palette.accent.opacity(0.15) : Color.clear, in: RoundedRectangle(cornerRadius: 6)
    )
    .overlay(alignment: .leading) {
      if selected { Capsule().fill(Palette.accent).frame(width: 3, height: 17) }
    }
  }
}

struct CommandRow: View {
  let hub: Workspace
  let project: Project
  let command: CommandSpec
  let session: Session
  @State private var hovering = false
  private var selected: Bool { hub.selection == .console(command.id) }

  var body: some View {
    HStack(spacing: 4) {
      Button {
        hub.selection = .console(command.id)
      } label: {
        HStack(spacing: 9) {
          Circle().fill(session.state.color).frame(width: 7, height: 7).frame(width: 13)
          Text(command.name).fontWeight(.medium).lineLimit(1)
          Spacer(minLength: 0)
        }.padding(.leading, 25).frame(height: 31).contentShape(Rectangle())
      }
      if hovering || session.state.active {
        ToolButton(
          session.state.active ? "stop.fill" : "play.fill", session.state.active ? "Stop" : "Run"
        ) {
          hub.run(command, in: project)
        }.disabled(session.state == .stopping)
      } else if let i = hub.commands.firstIndex(of: command), i < 9 {
        Text("⌘\(i + 1)").font(.system(size: 11)).foregroundStyle(.tertiary)
      }
    }
    .padding(.trailing, 10)
    .foregroundStyle(selected ? Color.white : Color(white: 0.8))
    .background(
      .white.opacity(hovering && !selected ? 0.04 : 0), in: RoundedRectangle(cornerRadius: 6)
    )
    .rowBackground(selected).onHover { hovering = $0 }.help(command.script)
    .contextMenu {
      Button(session.state.active ? "Stop" : "Run") { hub.run(command, in: project) }
      Button("Edit Command…") { hub.edit(project, command) }.disabled(session.state.active)
      Divider()
      Button("Remove Command from List…") { hub.remove(project, command: command) }
        .disabled(session.state.active)
    }
  }
}

struct ToolButton: View {
  let icon: String
  let label: String
  let action: () -> Void
  @State private var hover = false

  init(_ icon: String, _ label: String, action: @escaping () -> Void) {
    self.icon = icon
    self.label = label
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      Image(systemName: icon).font(.system(size: 12, weight: .medium))
        .foregroundStyle(hover ? .white : Palette.muted)
        .frame(width: 23, height: 23).contentShape(Rectangle())
        .background(.white.opacity(hover ? 0.09 : 0), in: RoundedRectangle(cornerRadius: 5))
    }.buttonStyle(.plain).onHover { hover = $0 }.help(label).accessibilityLabel(label)
  }
}

private struct RenameProject: View {
  let hub: Workspace
  let project: Project
  @State var name: String
  @FocusState private var focused: Bool
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    VStack(spacing: 0) {
      SheetTitle(title: "Rename Project", icon: "pencil", project: project.folderName)
      Divider()
      VStack(alignment: .leading, spacing: 9) {
        Text("Display name").fontWeight(.medium)
        FieldBox(active: focused) {
          TextField(project.folderName, text: $name)
            .focused($focused).accessibilityLabel("Display name")
        }
        Text("Only the name in Project Hub changes. Your folder stays in place.")
          .font(.callout).foregroundStyle(Palette.muted)
      }.padding(.horizontal, 24).padding(.vertical, 18)
      Divider()
      HStack(spacing: 9) {
        Button("Use Folder Name") {
          name = project.folderName
          focused = true
        }.buttonStyle(.plain).foregroundStyle(Palette.accent)
        Spacer()
        Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(SheetButton())
        Button("Save") { hub.rename(project, to: name) }
          .keyboardShortcut(.defaultAction).buttonStyle(SheetButton(primary: true))
      }.padding(.horizontal, 24).frame(height: 66).background(Palette.bar)
    }.frame(width: 470).background(Palette.panel).onAppear { focused = true }
  }
}
