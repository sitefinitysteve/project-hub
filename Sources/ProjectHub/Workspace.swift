import AppKit
import SwiftUI

enum NotificationLevel: String, Codable, CaseIterable {
  case all = "All"
  case important = "Important"
  case none = "None"
}

struct CommandSpec: Identifiable, Codable, Equatable {
  var id = UUID()
  var name = ""
  var script = ""
  var directory = ""
  var autoStart = false
  var autoRestart = false
  var notifications: NotificationLevel = .important
  var patterns = [String]()

  func workingDirectory(in project: String) -> String {
    guard !directory.isEmpty else { return project }
    return URL(
      filePath: (directory as NSString).expandingTildeInPath,
      relativeTo: URL(filePath: project, directoryHint: .isDirectory)
    ).standardizedFileURL.path
  }
}

struct Project: Identifiable, Codable, Equatable {
  var id = UUID()
  let path: String
  var commands = [CommandSpec]()
  var iconPath: String?
  var name: String { URL(filePath: path).lastPathComponent }
}

struct Editor: Identifiable {
  let project: Project
  var command: CommandSpec
  var id: UUID { command.id }
}

enum Selection: Hashable {
  case console(UUID)
  case changes(UUID)
}

@Observable final class Workspace {
  static let shared = Workspace()
  private let file: URL
  private(set) var projects = [Project]()
  private(set) var sessions = [UUID: Session]()
  var selection: Selection?
  var collapsed = Set<UUID>()
  var editor: Editor?
  var error: String?
  var filter = ""
  var banner: String?
  private var dismissBanner: Task<Void, Never>?
  private var opened = false

  func openProjects() {
    guard !opened else { return }
    opened = true
    for project in projects {
      for command in project.commands where command.autoStart {
        sessions[command.id]?.start(command, folder: project.path)
      }
    }
  }

  private func makeSession() -> Session {
    let session = Session()
    session.notify = { [weak self] message in
      guard let self else { return }
      banner = message
      if !NSApp.isActive { NSApp.requestUserAttention(.informationalRequest) }
      dismissBanner?.cancel()
      dismissBanner = Task { [weak self] in
        try? await Task.sleep(for: .seconds(5))
        if !Task.isCancelled { self?.banner = nil }
      }
    }
    return session
  }
  var commands: [CommandSpec] { projects.flatMap(\.commands) }
  var active: [Session] { sessions.values.filter { $0.state.active } }
  var current: Project? {
    projects.first { project in
      selection == .changes(project.id)
        || project.commands.contains { selection == .console($0.id) }
    }
  }

  init(file: URL = URL.applicationSupportDirectory.appending(path: "Project Hub/projects.json")) {
    self.file = file
    guard FileManager.default.fileExists(atPath: file.path) else { return }
    do {
      projects = try JSONDecoder().decode([Project].self, from: Data(contentsOf: file))
      for command in commands { sessions[command.id] = makeSession() }
      if let first = projects.first { select(first) }
    } catch {
      self.error = "Could not load projects. \(error.localizedDescription)"
      loadFailed = true
    }
  }
  private var loadFailed = false

  private func save(_ updated: [Project]) -> Bool {
    guard !loadFailed else {
      error = "Repair or move \(file.path) and relaunch before saving projects."
      return false
    }
    do {
      try FileManager.default.createDirectory(
        at: file.deletingLastPathComponent(), withIntermediateDirectories: true,
        attributes: [.posixPermissions: 0o700])
      try JSONEncoder().encode(updated).write(to: file, options: .atomic)
      projects = updated
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }

  func select(_ project: Project) {
    collapsed.remove(project.id)
    selection = project.commands.first.map { .console($0.id) } ?? .changes(project.id)
  }

  func chooseIcon(_ project: Project, reset: Bool = false) {
    var updated = projects
    guard let index = updated.firstIndex(where: { $0.id == project.id }) else { return }
    if reset {
      updated[index].iconPath = nil
    } else {
      let panel = NSOpenPanel()
      panel.allowedContentTypes = [.image]
      panel.directoryURL = URL(filePath: project.path)
      panel.prompt = "Choose Icon"
      guard panel.runModal() == .OK, let url = panel.url else { return }
      updated[index].iconPath = url.path
    }
    _ = save(updated)
  }

  func chooseFolders() {
    let panel = NSOpenPanel()
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.allowsMultipleSelection = true
    panel.prompt = "Add Project"
    if panel.runModal() == .OK { add(panel.urls) }
  }

  func add(_ urls: [URL]) {
    var updated = projects
    var first: Project?
    for url in urls
    where url.isFileURL && (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
    {
      let path = url.standardizedFileURL.path
      let project = updated.first { $0.path == path } ?? Project(path: path)
      if !updated.contains(project) { updated.append(project) }
      first = first ?? project
    }
    guard let first, save(updated) else { return }
    filter = ""
    select(first)
  }

  func edit(_ project: Project, _ command: CommandSpec = CommandSpec()) {
    editor = Editor(project: project, command: command)
  }

  func store(_ command: CommandSpec, in project: Project) {
    var updated = projects
    guard let i = updated.firstIndex(where: { $0.id == project.id }),
      sessions[command.id]?.state.active != true
    else { return }
    if let j = updated[i].commands.firstIndex(where: { $0.id == command.id }) {
      updated[i].commands[j] = command
    } else {
      updated[i].commands.append(command)
    }
    guard save(updated) else { return }
    sessions[command.id] = makeSession()
    editor = nil
    collapsed.remove(project.id)
    filter = ""
    selection = .console(command.id)
  }

  func remove(_ project: Project, command: CommandSpec? = nil) {
    let affected = command.map { [$0] } ?? project.commands
    guard !affected.contains(where: { sessions[$0.id]?.state.active == true }) else {
      error = "Stop running commands before removing them."
      return
    }
    let alert = NSAlert()
    alert.messageText = "Remove “\(command?.name ?? project.name)”?"
    alert.informativeText =
      command == nil
      ? "This removes the project and its saved commands from Project Hub. Files on disk stay in place."
      : "This removes the saved command and its terminal output."
    alert.addButton(withTitle: "Remove").hasDestructiveAction = true
    alert.addButton(withTitle: "Cancel")
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    var updated = projects
    if let command, let i = updated.firstIndex(where: { $0.id == project.id }) {
      updated[i].commands.removeAll { $0.id == command.id }
    } else {
      updated.removeAll { $0.id == project.id }
    }
    guard save(updated) else { return }
    for item in affected { sessions[item.id] = nil }
    if current == nil {
      selection = nil
      if let next = projects.first(where: { $0.id == project.id }) ?? projects.first {
        select(next)
      }
    }
  }

  func jump(to index: Int) {
    guard commands.indices.contains(index) else { return }
    filter = ""
    selection = .console(commands[index].id)
    if let current { collapsed.remove(current.id) }
  }

  func run(_ command: CommandSpec, in project: Project, restart: Bool = false) {
    guard let session = sessions[command.id] else { return }
    selection = .console(command.id)
    if session.state.active {
      if restart {
        session.stop { [weak session] in session?.start(command, folder: project.path) }
      } else {
        session.stop()
      }
    } else {
      session.start(command, folder: project.path)
    }
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    let active = Workspace.shared.active
    guard !active.isEmpty else { return .terminateNow }
    let alert = NSAlert()
    alert.messageText = "Stop running commands and quit?"
    alert.informativeText = "Project Hub has \(active.count) active terminal session(s)."
    alert.addButton(withTitle: "Stop and Quit")
    alert.addButton(withTitle: "Cancel")
    guard alert.runModal() == .alertFirstButtonReturn else { return .terminateCancel }
    for session in active { session.stop() }
    Task {
      while !Workspace.shared.active.isEmpty { try? await Task.sleep(for: .milliseconds(60)) }
      sender.reply(toApplicationShouldTerminate: true)
    }
    return .terminateLater
  }
}
