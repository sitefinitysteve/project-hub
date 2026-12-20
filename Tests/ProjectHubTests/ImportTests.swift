import Foundation
import Testing

@testable import ProjectHub

@MainActor @Test func scriptImportAndListRemovalPreserveProjectFiles() async throws {
  let project = try Fixture()
  let settings = try Fixture()
  defer {
    project.clean()
    settings.clean()
  }
  let config = settings.folder.appending(path: "projects.json")
  let original = [
    "package.json":
      #"{"scripts":{"dev":"touch should-not-run","test":"vitest","dev:queue":"php artisan queue:listen"}}"#,
    "bun.lock": "",
    "composer.json":
      #"{"scripts":{"dev":["php artisan serve","npm run dev"],"test":"php artisan test"}}"#,
    "src/app.php": "<?php echo 1;",
    ".env": "APP_ENV=local",
  ]
  let fm = FileManager.default
  try fm.createDirectory(
    at: project.folder.appending(path: "src"), withIntermediateDirectories: true)
  for (file, body) in original { try project.write(file, body) }

  func verifyProject() throws {
    let files = try fm.subpathsOfDirectory(atPath: project.path)
    #expect(Set(files) == Set(original.keys).union(["src"]))
    for (file, body) in original {
      let data = try Data(contentsOf: project.folder.appending(path: file))
      #expect(data == Data(body.utf8))
    }
  }

  let hub = Workspace(file: config)
  hub.add([project.folder])
  try await waitFor { hub.importer != nil }
  let catalog = try #require(hub.importer?.catalog)
  #expect(hub.commands.isEmpty)
  #expect(catalog.sources.map(\.runner) == [.bun, .composer])
  let picked = catalog.sources.flatMap(\.scripts).filter { $0.name == "dev" }
  #expect(picked.last?.body == "php artisan serve  →  npm run dev")
  let ids = Set(picked.map(\.id))
  #expect(hub.importScripts(catalog, selected: ids))
  #expect(hub.commands.map(\.script) == ["bun run dev", "composer run dev"])
  #expect(hub.sessions.count == 2 && hub.active.isEmpty)
  #expect(hub.commands.allSatisfy { !$0.autoStart && !$0.autoRestart })
  #expect(!hub.importScripts(catalog, selected: ids))
  #expect(hub.commands.count == 2)
  let restored = Workspace(file: config)
  let saved = try #require(restored.current)
  #expect(saved.commands == hub.commands)
  restored.openProjects()
  #expect(restored.active.isEmpty)
  try verifyProject()
  restored.removeFromList(projectID: saved.id, commandID: saved.commands[0].id)
  #expect(restored.commands.map(\.script) == ["composer run dev"])
  #expect(restored.sessions.count == 1)
  try verifyProject()
  restored.removeFromList(projectID: saved.id)
  #expect(restored.projects.isEmpty && restored.sessions.isEmpty && restored.selection == nil)
  #expect(Workspace(file: config).projects.isEmpty)
  try verifyProject()
}

@MainActor @Test func nestedScriptsAndManagerSelection() async throws {
  let f = try Fixture()
  defer { f.clean() }
  for folder in ["apps/api", "apps/frontend", "vendor", "node_modules", "other"] {
    try FileManager.default.createDirectory(
      at: f.folder.appending(path: folder), withIntermediateDirectories: true)
    try f.write(folder + "/package.json", #"{"scripts":{"dev":"vite"}}"#)
  }
  try f.write(
    "package.json", #"{"packageManager":"pnpm@10.0.0","scripts":{"dev":"workspace dev"}}"#)
  try f.write("apps/frontend/yarn.lock", "")
  try f.write("package-lock.json", "")
  try f.write("other/package.json", "invalid")
  let id = UUID()
  let catalog = await ScriptCatalog.scan([(id, f.path)])
  #expect(catalog.sources.map(\.directory) == ["", "apps/api", "apps/frontend"])
  #expect(catalog.sources.map(\.runner) == [.pnpm, .pnpm, .yarn])
  #expect(catalog.warnings.count == 1)
  var project = Project(id: id, path: f.path)
  project.commands = [CommandSpec(name: "Dev", script: "pnpm dev")]
  for source in catalog.sources {
    let script = try #require(source.scripts.first)
    #expect(source.isSaved(script, in: project) == source.directory.isEmpty)
  }
  #expect(ScriptRunner.npm.command("dev:server") == "npm run dev:server")
  #expect(ScriptRunner.npm.command("build 'site'") == "npm run 'build '\\''site'\\'''")
}
