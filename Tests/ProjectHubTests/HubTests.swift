import AppKit
import SwiftUI
import Testing

@testable import ProjectHub

struct Fixture {
  let folder: URL
  var path: String { folder.path }
  init() throws {
    folder = FileManager.default.temporaryDirectory.appending(path: "project hub's \(UUID())")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }
  func clean() { try? FileManager.default.removeItem(at: folder) }
  func write(_ name: String, _ text: String) throws {
    try text.write(to: folder.appending(path: name), atomically: true, encoding: .utf8)
  }
  func git(_ args: String...) async throws { _ = try await Git.execute(path, args) }
  func commit() async throws {
    try await git(
      "-c", "user.name=Fixture", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false",
      "-c", "core.hooksPath=/dev/null", "commit", "-qm", "fixture")
  }
}

@Test func partialEditsAndRename() async throws {
  let f = try Fixture()
  defer { f.clean() }
  try await f.git("init", "-q")
  try f.write("server.php", "base\n")
  try f.write("old name", "rename this\n")
  try await f.git("add", ".")
  try await f.commit()
  try await f.git("mv", "old name", "new name")
  try f.write("server.php", "index\n")
  try await f.git("add", "server.php")
  try f.write("server.php", "working\n")
  let repo = try await Git.status(in: f.path)
  #expect(repo.files.count == 3)
  let renamed = try #require(repo.files.first { $0.status == "R" })
  #expect(renamed.original == "old name")
  #expect(try await Git.diff(renamed, in: f.path).contains("rename to new name"))
  for item in repo.files where item.path == "server.php" {
    let patch = try await Git.diff(item, in: f.path)
    #expect(patch.contains(item.staged ? "-base\n+index" : "-index\n+working"))
  }
  try await Git.toggle(renamed, in: f.path)
  let after = try await Git.status(in: f.path)
  #expect(after.files.contains { $0.path == "old name" && $0.status == "D" && !$0.staged })
  #expect(after.files.contains { $0.path == "new name" && $0.status == "U" })
}

@Test func newRepositoryAndLiteralPaths() async throws {
  let f = try Fixture()
  defer { f.clean() }
  await #expect(throws: GitFailure.self) { try await Git.status(in: f.path) }
  try await f.git("init", "-q")
  let name = "-file*\n[1].txt"
  try f.write(name, "new text\n")
  try f.write("-file1.txt", "other\n")
  let status = try await Git.status(in: f.path)
  let new = try #require(status.files.first { $0.path == name })
  #expect(new.status == "U")
  #expect(try await Git.diff(new, in: f.path).contains("+new text"))
  try await Git.toggle(new, in: f.path)
  let staged = try await Git.status(in: f.path).files.filter(\.staged)
  #expect(staged.map(\.path) == [name])
  try await Git.toggle(try #require(staged.first), in: f.path)
  #expect(try await Git.status(in: f.path) == status)
}

@MainActor @Test func persistenceAndSelection() throws {
  let f = try Fixture()
  defer { f.clean() }
  let config = f.folder.appending(path: "config.json")
  let hub = Workspace(file: config)
  hub.add([f.folder, f.folder])
  #expect(hub.projects.count == 1)
  let p = try #require(hub.current)
  var command = CommandSpec(name: "Development", script: "bun dev")
  hub.store(command, in: p)
  command.script = "php artisan dev"
  hub.store(command, in: p)
  let restored = Workspace(file: config)
  #expect(restored.commands == [command])
  #expect(restored.selection == .console(command.id))
  #expect(restored.active.isEmpty)
}

@MainActor func waitFor(_ check: () -> Bool) async throws {
  for _ in 0..<200 {
    if check() { return }
    try await Task.sleep(for: .milliseconds(50))
  }
  throw GitFailure(message: "Timed out waiting for process")
}

@MainActor @Test func interactivePTY() async throws {
  _ = NSApplication.shared
  let f = try Fixture()
  defer { f.clean() }
  let session = Session()
  defer { session.stop() }
  let result = f.folder.appending(path: "result")
  session.start(
    CommandSpec(
      script: """
        [[ -t 0 && -t 1 && -t 2 ]] || exit 9
        printf '\\033[32mReady\\033[0m'
        touch ready
        read input
        echo "$input" > result
        exit 7
        """), folder: f.path)
  try await waitFor {
    FileManager.default.fileExists(atPath: f.folder.appending(path: "ready").path)
      || !session.state.active
  }
  #expect(session.state == .running)
  session.terminal?.process.send(data: Array("interactive\r".utf8)[...])
  try await waitFor { !session.state.active }
  #expect(session.state == .exited(7))
  #expect(try String(contentsOf: result, encoding: .utf8) == "interactive\n")
  let started = f.folder.appending(path: "child")
  session.start(CommandSpec(script: "sleep 60 & echo $! > child; wait"), folder: f.path)
  try await waitFor { FileManager.default.fileExists(atPath: started.path) }
  let pid = try #require(
    Int32(
      try String(contentsOf: started, encoding: .utf8).trimmingCharacters(
        in: .whitespacesAndNewlines)))
  session.stop { session.start(CommandSpec(script: "exit 0"), folder: f.path) }
  try await waitFor { !session.state.active }
  #expect(session.state == .exited(0))
  #expect(kill(pid, 0) == -1)
}

@Test func globPatterns() {
  let pattern = FilePattern("src/**/*.ts")
  #expect(pattern.matches("src/main.ts"))
  #expect(pattern.matches("src/routes/v1/home.ts"))
  #expect(!pattern.matches("src/routes/home.js"))
  #expect(!FilePattern("src/*.ts").matches("src/api/server.ts"))
  #expect(FilePattern("**/.env").matches(".env"))
}

@MainActor @Test func automaticLifecycle() async throws {
  _ = NSApplication.shared
  let f = try Fixture()
  defer { f.clean() }
  let sub = f.folder.appending(path: "client")
  try FileManager.default.createDirectory(at: sub, withIntermediateDirectories: true)
  let config = f.folder.appending(path: "commands.json")
  let setup = Workspace(file: config)
  setup.add([f.folder])
  let command = CommandSpec(
    name: "Watch", script: "echo started >> runs; sleep 30", directory: "client", autoStart: true,
    autoRestart: true, patterns: ["src/**/*.ts"])
  setup.store(command, in: try #require(setup.current))
  let hub = Workspace(file: config)
  hub.openProjects()
  let session = try #require(hub.sessions[command.id])
  defer { session.stop() }
  let runs = sub.appending(path: "runs")
  try await waitFor { FileManager.default.fileExists(atPath: runs.path) }
  try FileManager.default.createDirectory(
    at: sub.appending(path: "src"), withIntermediateDirectories: true)
  try f.write("client/src/main.ts", "changed")
  try await waitFor { (try? String(contentsOf: runs, encoding: .utf8)) == "started\nstarted\n" }
  session.stop()
  try await waitFor { session.state == .stopped }
  session.start(
    CommandSpec(script: "echo yes >> attempts; exit 1", autoRestart: true), folder: f.path)
  try await waitFor {
    (try? String(contentsOf: f.folder.appending(path: "attempts"), encoding: .utf8)) == "yes\nyes\n"
  }
  try await waitFor { session.state == .waiting }
  session.stop()
  #expect(session.state == .stopped)
}

@Test func iconSearch() throws {
  let f = try Fixture()
  defer { f.clean() }
  let catalog = "App_Resources/iOS/Assets.xcassets/AppIcon.appiconset"
  let fm = FileManager.default
  try fm.createDirectory(at: f.folder.appending(path: catalog), withIntermediateDirectories: true)
  try f.write(catalog + "/120.png", "app icon")
  #expect(IconFinder.candidates(in: f.path).first?.lastPathComponent == "120.png")
  try fm.createDirectory(at: f.folder.appending(path: "public"), withIntermediateDirectories: true)
  try f.write("public/favicon.svg", "web icon")
  #expect(IconFinder.candidates(in: f.path).first?.lastPathComponent == "favicon.svg")
}

@MainActor @Test func projectAliasOnlyChangesDisplayName() throws {
  _ = NSApplication.shared
  let project = try Fixture()
  let settings = try Fixture()
  defer {
    project.clean()
    settings.clean()
  }
  try project.write("keep.txt", "unchanged")
  let config = settings.folder.appending(path: "projects.json")
  let hub = Workspace(file: config)
  hub.add([project.folder])
  let original = try #require(hub.current)
  let command = CommandSpec(name: "Dev", script: "bun run dev", directory: "app")
  hub.store(command, in: original)
  let session = try #require(hub.sessions[command.id])
  hub.rename(original, to: "  Storefront  ")
  #expect(hub.sessions[command.id] === session)
  #expect(hub.selection == .console(command.id))
  session.notify?("Test")
  #expect(hub.banner == "Storefront · Test")
  let restored = Workspace(file: config)
  restored.add([project.folder])
  let renamed = try #require(restored.current)
  #expect(restored.projects.count == 1)
  #expect(renamed.id == original.id && renamed.path == original.path)
  #expect(renamed.name == "Storefront")
  #expect(renamed.matches("store") && renamed.matches(original.name))
  #expect(renamed.commands == [command])
  #expect(
    try String(contentsOf: project.folder.appending(path: "keep.txt"), encoding: .utf8)
      == "unchanged")
  restored.rename(renamed, to: "  ")
  #expect(Workspace(file: config).current?.name == original.folderName)
}
