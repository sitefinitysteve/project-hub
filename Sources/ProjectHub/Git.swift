import Foundation

nonisolated struct GitFailure: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}

nonisolated struct Change: Identifiable, Hashable, Sendable {
  let path: String
  let original: String?
  let status: String
  let staged: Bool
  var id: String { (staged ? "+" : "-") + path }
  var paths: [String] { [original, path].compactMap { $0 } }

  var kind: String {
    switch status {
    case "M": "Modified"
    case "U": "Untracked"
    case "A": "Added"
    case "D": "Deleted"
    case "R": "Renamed"
    case "C": "Copied"
    case "T": "Type changed"
    case "!": "Conflict"
    default: status
    }
  }
}

nonisolated struct Repository: Equatable, Sendable {
  var root: String
  var branch = ""
  var files = [Change]()

  init(root: String, status: Data) throws {
    self.root = root
    var records = status.split(separator: 0).makeIterator()
    guard let header = records.next(), header.starts(with: "## ".utf8) else {
      throw GitFailure(message: "Git returned an unreadable status.")
    }
    branch =
      String(decoding: header.dropFirst(3), as: UTF8.self)
      .components(separatedBy: "...")[0]
    while let entry = records.next() {
      guard entry.count > 3, let path = String(data: entry.dropFirst(3), encoding: .utf8) else {
        throw GitFailure(message: "A file name is not valid UTF-8.")
      }
      let pair = String(decoding: entry.prefix(2), as: UTF8.self)
      let x = String(pair.prefix(1))
      let y = String(pair.suffix(1))
      var from: String?
      if pair.contains("R") || pair.contains("C") {
        guard let record = records.next(), let name = String(data: record, encoding: .utf8) else {
          throw GitFailure(message: "Could not read a renamed file.")
        }
        from = name
      }
      if ["DD", "AU", "UD", "UA", "DU", "AA", "UU"].contains(pair) {
        files.append(Change(path: path, original: nil, status: "!", staged: false))
        continue
      }
      if x != " " && x != "?" {
        files.append(
          Change(
            path: path, original: ["R", "C"].contains(x) ? from : nil, status: x, staged: true))
      }
      if y != " " {
        files.append(
          Change(
            path: path, original: ["R", "C"].contains(y) ? from : nil, status: y == "?" ? "U" : y,
            staged: false))
      }
    }
  }
}

nonisolated enum Git {
  // Drain even after reaching the display limit so the writer never blocks.
  @concurrent static func execute(_ directory: String, _ args: [String], diff: Bool = false)
    async throws -> Data
  {
    let process = Process()
    process.executableURL = URL(filePath: "/usr/bin/git")
    process.currentDirectoryURL = URL(filePath: directory)
    process.arguments = ["--no-pager", "--no-optional-locks", "--literal-pathspecs"] + args
    var env = ProcessInfo.processInfo.environment
    env["LC_ALL"] = "C"
    env["GIT_TERMINAL_PROMPT"] = "0"
    for key in ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_COMMON_DIR"] { env[key] = nil }
    process.environment = env
    process.standardInput = FileHandle.nullDevice
    let pipe = Pipe()
    process.standardOutput = pipe
    let errors = Pipe()
    process.standardError = errors
    async let stderr = read(errors.fileHandleForReading, limit: 8192)
    let limit = diff ? 512 * 1024 : 16 * 1024 * 1024
    async let stdout = read(pipe.fileHandleForReading, limit: limit + 1)
    try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
      process.terminationHandler = { _ in done.resume() }
      do {
        try process.run()
      } catch {
        pipe.fileHandleForWriting.closeFile()
        errors.fileHandleForWriting.closeFile()
        done.resume(throwing: error)
      }
    }
    var data = await stdout
    if process.terminationStatus != 0
      && !(diff && process.terminationStatus == 1 && args.contains("--no-index"))
    {
      let message = String(decoding: await stderr, as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)
      throw GitFailure(
        message: message.isEmpty ? "Git exited with status \(process.terminationStatus)." : message)
    }
    if data.count > limit {
      guard diff else { throw GitFailure(message: "Too many changed paths to display.") }
      data.append(Data("\n… Diff truncated at 512 KB\n".utf8))
    }
    return data
  }

  private static func read(_ handle: FileHandle, limit: Int) async -> Data {
    await withCheckedContinuation { continuation in
      DispatchQueue.global(qos: .utility).async {
        var data = Data()
        while true {
          let part = handle.availableData
          if part.isEmpty { break }
          data.append(part.prefix(limit - data.count))
        }
        continuation.resume(returning: data)
      }
    }
  }

  static func status(in folder: String) async throws -> Repository {
    let root = try await execute(folder, ["rev-parse", "--show-toplevel"])
    let directory = String(decoding: root.dropLast(), as: UTF8.self)
    let data = try await execute(
      directory, ["status", "--porcelain=v1", "-z", "--branch", "--untracked-files=all"])
    return try Repository(root: directory, status: data)
  }

  static func diff(_ file: Change, in root: String) async throws -> String {
    var args = ["diff", "--no-ext-diff", "--no-textconv", "--no-color"]
    if file.status == "U" {
      args += ["--no-index", "--", "/dev/null", file.path]
    } else {
      if file.staged { args.append("--cached") }
      args += ["--"] + file.paths
    }
    let data = try await execute(root, args, diff: true)
    if data.isEmpty { return "No text differences." }
    return String(decoding: data, as: UTF8.self)
  }

  static func toggle(_ file: Change, in root: String) async throws {
    let command = file.staged ? ["reset", "-q"] : ["add"]
    _ = try await execute(root, command + ["--"] + (file.status == "C" ? [file.path] : file.paths))
  }
}
