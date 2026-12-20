import Foundation

nonisolated enum ScriptRunner: String, CaseIterable, Sendable {
  case npm, bun, pnpm, yarn, composer

  func command(_ name: String) -> String { "\(rawValue) run \(Self.argument(name))" }

  static func argument(_ name: String) -> String {
    // Keep the script name a single literal shell argument. The package manager
    // is responsible for interpreting the body, including Composer's arrays.
    let safe = name.utf8.allSatisfy { byte in
      (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
        || [45, 46, 58, 95, 47].contains(byte)
    }
    return safe ? name : "'" + name.replacingOccurrences(of: "'", with: "'\\''") + "'"
  }

  static func detect(_ directory: URL, declared: String?, fallback: Self = .npm) -> Self {
    if let name = declared?.components(separatedBy: "@").first,
      let runner = Self(rawValue: name), runner != .composer
    {
      return runner
    }
    let files: [(Self, String)] = [
      (.bun, "bun.lock"), (.bun, "bun.lockb"), (.pnpm, "pnpm-lock.yaml"),
      (.yarn, "yarn.lock"), (.npm, "package-lock.json"), (.npm, "npm-shrinkwrap.json"),
    ]
    return files.first {
      FileManager.default.fileExists(atPath: directory.appending(path: $0.1).path)
    }?.0 ?? fallback
  }
}

nonisolated struct ManifestScript: Identifiable, Sendable {
  let id = UUID()
  let name: String
  let body: String
}

nonisolated struct ScriptSource: Identifiable, Sendable {
  let id = UUID()
  let projectID: UUID
  let directory: String
  let filename: String
  var runner: ScriptRunner
  let scripts: [ManifestScript]

  var path: String { directory.isEmpty ? filename : directory + "/" + filename }
}

nonisolated struct ScriptCatalog: Identifiable, Sendable {
  let id = UUID()
  var sources = [ScriptSource]()
  var warnings = [String]()

  @concurrent static func scan(_ projects: [(id: UUID, path: String)]) async -> Self {
    var catalog = Self()
    for project in projects {
      let root = URL(filePath: project.path, directoryHint: .isDirectory)
      var fallback = ScriptRunner.npm
      for relative in directories(in: root) {
        if Task.isCancelled { return catalog }
        let folder = relative.isEmpty ? root : root.appending(path: relative)
        for file in ["package.json", "composer.json"] {
          let url = folder.appending(path: file)
          guard let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
            info.isRegularFile == true
          else { continue }
          guard (info.fileSize ?? 0) <= 4 * 1024 * 1024,
            let data = try? Data(contentsOf: url),
            let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
          else {
            catalog.warnings.append("Couldn’t read \(url.path)")
            continue
          }
          let composer = file == "composer.json"
          let runner: ScriptRunner =
            composer
            ? .composer
            : .detect(
              folder, declared: json["packageManager"] as? String, fallback: fallback)
          if relative.isEmpty && !composer { fallback = runner }
          guard let entries = json["scripts"] as? [String: Any] else { continue }
          let scripts = entries.compactMap { name, value -> ManifestScript? in
            guard !name.isEmpty, !name.hasPrefix("-"),
              name.rangeOfCharacter(from: .controlCharacters) == nil
            else { return nil }
            let body: String
            if let text = value as? String {
              body = text
            } else if composer, let steps = value as? [String] {
              body = steps.joined(separator: "  →  ")
            } else {
              return nil
            }
            guard !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            return ManifestScript(name: name, body: body)
          }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
          if !scripts.isEmpty {
            catalog.sources.append(
              ScriptSource(
                projectID: project.id, directory: relative,
                filename: file, runner: runner, scripts: scripts))
          }
        }
      }
    }
    return catalog
  }

  // Inspect only the root, direct children and conventional workspace folders.
  private static func directories(in root: URL) -> [String] {
    let excluded = Set([
      "node_modules", "vendor", "Pods", "dist", "build", "target", "coverage", "storage", "public",
      "DerivedData",
    ])
    func children(_ base: URL) -> [String] {
      let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey]
      let urls =
        (try? FileManager.default.contentsOfDirectory(
          at: base,
          includingPropertiesForKeys: Array(keys),
          options: [.skipsHiddenFiles, .skipsPackageDescendants])) ?? []
      return urls.compactMap { url in
        guard !excluded.contains(url.lastPathComponent),
          let info = try? url.resourceValues(forKeys: keys),
          info.isDirectory == true, info.isSymbolicLink != true
        else { return nil }
        return url.lastPathComponent
      }.sorted()
    }
    let first = children(root)
    var result = [""] + first
    for sub in ["apps", "packages", "services"] where first.contains(sub) {
      result += children(root.appending(path: sub)).map { sub + "/" + $0 }
    }
    return result
  }
}

extension ScriptSource {
  @MainActor func isSaved(_ script: ManifestScript, in project: Project) -> Bool {
    let full = runner.command(script.name)
    let arg = ScriptRunner.argument(script.name)
    var aliases = [full]
    if runner != .npm || ["start", "test", "stop", "restart"].contains(script.name) {
      aliases.append("\(runner.rawValue) \(arg)")
    }
    if runner == .composer || runner == .npm {
      aliases.append("\(runner.rawValue) run-script \(arg)")
    }
    let folder = CommandSpec(directory: directory).workingDirectory(in: project.path)
    return project.commands.contains {
      aliases.contains($0.script.trimmingCharacters(in: .whitespacesAndNewlines))
        && $0.workingDirectory(in: project.path) == folder
    }
  }
}

struct ImportRequest: Identifiable {
  let id = UUID()
  let targets: [(id: UUID, path: String)]
  let catalog: ScriptCatalog?

  init(targets: [(id: UUID, path: String)], catalog: ScriptCatalog? = nil) {
    self.targets = targets
    self.catalog = catalog
  }

  init(_ project: Project) {
    self.init(targets: [(project.id, project.path)])
  }
}
