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
  var alias: String?
  var folderName: String { URL(filePath: path).lastPathComponent }
  var name: String { alias ?? folderName }

  func matches(_ filter: String) -> Bool {
    filter.isEmpty || name.localizedCaseInsensitiveContains(filter)
      || folderName.localizedCaseInsensitiveContains(filter)
  }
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
  var renaming: Project?
  var importer: ImportRequest?
  private var discovery: Task<Void, Never>?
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

  private func makeSession(for projectID: UUID) -> Session {
    let session = Session()
    session.notify = { [weak self] message in
      guard let self, let project = projects.first(where: { $0.id == projectID }) else { return }
      banner = "\(project.name) · \(message)"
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
      for project in projects {
        for command in project.commands { sessions[command.id] = makeSession(for: project.id) }
      }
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

  func rename(_ project: Project, to name: String) {
    var updated = projects
    guard let index = updated.firstIndex(where: { $0.id == project.id }) else { return }
    let alias = name.trimmingCharacters(in: .whitespacesAndNewlines)
    updated[index].alias = alias.isEmpty || alias == project.folderName ? nil : alias
    renaming = nil
    if save(updated), project.matches(filter), !updated[index].matches(filter) { filter = "" }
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
    let newProjects = updated.dropFirst(projects.count)
    guard let first, save(updated) else { return }
    filter = ""
    select(first)
    guard !newProjects.isEmpty else { return }
    discovery?.cancel()
    let targets = newProjects.map { (id: $0.id, path: $0.path) }
    discovery = Task { [weak self] in
      let catalog = await ScriptCatalog.scan(targets)
      guard !Task.isCancelled, !catalog.sources.isEmpty, let self,
        editor == nil, importer == nil, renaming == nil
      else { return }
      importer = ImportRequest(targets: targets, catalog: catalog)
    }
  }

  func showScripts(_ project: Project) {
    discovery?.cancel()
    importer = ImportRequest(project)
  }

  @discardableResult
  func importScripts(_ catalog: ScriptCatalog, selected: Set<UUID>) -> Bool {
    var updated = projects
    var added = [(project: UUID, command: UUID)]()
    for source in catalog.sources {
      guard let index = updated.firstIndex(where: { $0.id == source.projectID }) else { continue }
      for script in source.scripts where selected.contains(script.id) {
        guard !source.isSaved(script, in: updated[index]) else { continue }
        let text = source.runner.command(script.name)
        let name = source.directory.isEmpty ? text : "\(text) · \(source.directory)"
        let command = CommandSpec(name: name, script: text, directory: source.directory)
        updated[index].commands.append(command)
        added.append((source.projectID, command.id))
      }
    }
    guard let first = added.first, save(updated) else { return false }
    for item in added {
      sessions[item.command] = makeSession(for: item.project)
      collapsed.remove(item.project)
    }
    filter = ""
    selection = .console(first.command)
    return true
  }

  func edit(_ project: Project, _ command: CommandSpec = CommandSpec()) {
    discovery?.cancel()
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
    sessions[command.id] = makeSession(for: project.id)
    editor = nil
    collapsed.remove(project.id)
    filter = ""
    selection = .console(command.id)
  }

  func remove(_ project: Project, command: CommandSpec? = nil) {
    let alert = NSAlert()
    alert.messageText = "Remove “\(command?.name ?? project.name)” from Project Hub?"
    alert.informativeText =
      command == nil
      ? "Only the sidebar entry and its saved commands will be removed. Your folder and all project files will stay in place."
      : "Only the saved command and its output will be removed. Your project files and scripts will stay in place."
    alert.addButton(withTitle: "Cancel")
    alert.addButton(withTitle: "Remove from List")
    guard alert.runModal() == .alertSecondButtonReturn else { return }
    removeFromList(projectID: project.id, commandID: command?.id)
  }

  // Removal only updates Project Hub's local list. Never run a command or
  // perform filesystem operations on a project path here.
  func removeFromList(projectID: UUID, commandID: UUID? = nil) {
    var updated = projects
    guard let i = updated.firstIndex(where: { $0.id == projectID }) else { return }
    let affected = updated[i].commands.filter { commandID == nil || commandID == $0.id }
    guard !affected.contains(where: { sessions[$0.id]?.state.active == true }) else {
      error = "Stop running commands before removing them."
      return
    }
    if let commandID {
      updated[i].commands.removeAll { $0.id == commandID }
    } else {
      updated.remove(at: i)
    }
    discovery?.cancel()
    guard save(updated) else { return }
    for item in affected { sessions[item.id] = nil }
    if current == nil {
      selection = nil
      if let next = projects.first(where: { $0.id == projectID }) ?? projects.first {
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
