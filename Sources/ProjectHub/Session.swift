import AppKit
import SwiftTerm
import SwiftUI

@Observable final class Session: LocalProcessTerminalViewDelegate {
  enum State: Equatable {
    case idle, running, waiting, stopping, stopped
    case exited(Int32?)
    case failed(String)

    var active: Bool { self == .running || self == .stopping || self == .waiting }
    var label: String {
      switch self {
      case .idle: "Ready"
      case .running: "Running"
      case .waiting: "Restarting…"
      case .stopping: "Stopping…"
      case .stopped: "Stopped"
      case .exited(let code): code.map { "Exited · \($0)" } ?? "Terminated"
      case .failed(let message): message
      }
    }
    var color: SwiftUI.Color {
      switch self {
      case .running: .mint
      case .waiting, .stopping: .orange
      case .exited(0): .secondary
      case .failed, .exited: .red
      default: .secondary
      }
    }
  }

  private(set) var state = State.idle
  private(set) var terminal: LocalProcessTerminalView?
  private var restart: (() -> Void)?
  private var escalation: Task<Void, Never>?

  var notify: ((String) -> Void)?
  private var command = CommandSpec()
  private var project = ""
  private var watch: FileWatch?
  private var retry: Task<Void, Never>?
  private var failures = 0
  private var started = Date.now

  private func alert(_ text: String, important: Bool = true) {
    guard command.notifications == .all || (important && command.notifications == .important) else {
      return
    }
    notify?("\(URL(filePath: project).lastPathComponent) · \(command.name) — \(text)")
  }

  func start(_ command: CommandSpec, folder project: String) {
    guard !state.active else { return }
    self.command = command
    self.project = project
    let folder = command.workingDirectory(in: project)
    guard
      (try? URL(filePath: folder).resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
    else {
      state = .failed("Working directory unavailable")
      alert(state.label)
      return
    }
    let view = LocalProcessTerminalView(
      frame: terminal?.frame ?? NSRect(x: 0, y: 0, width: 830, height: 560))
    view.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
    view.nativeBackgroundColor = Palette.canvas
    view.nativeForegroundColor = NSColor(white: 0.88, alpha: 1)
    view.changeScrollback(4000)
    view.processDelegate = self
    terminal = view
    state = .running
    started = .now
    if !command.patterns.isEmpty {
      watch = FileWatch(directory: folder, patterns: command.patterns) { [weak self] in
        guard let self, self.state == .running else { return }
        self.alert("Restarting after a file change", important: false)
        self.stop { [weak self] in self?.start(command, folder: project) }
      }
      if watch == nil { alert("Could not watch files") }
    }

    // Load login and interactive PATH configuration. Keep foreground children
    // in the PTY group and reassert the project directory after shell startup.
    let quoted = "'" + folder.replacingOccurrences(of: "'", with: "'\\''") + "'"
    let script = "unsetopt monitor\nbuiltin cd -- \(quoted) || exit 1\n" + command.script
    var env = ProcessInfo.processInfo.environment
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    env["LANG"] = env["LANG"] ?? "en_US.UTF-8"
    env["SHELL"] = "/bin/zsh"
    view.startProcess(
      executable: "/bin/zsh", args: ["-lic", script],
      environment: env.map { "\($0.key)=\($0.value)" }, currentDirectory: folder)
  }

  func stop(then: (() -> Void)? = nil) {
    watch = nil
    failures = 0
    if state == .waiting {
      retry?.cancel()
      state = .stopped
      then?()
      return
    }
    restart = then
    guard state == .running, let terminal else { return }
    state = .stopping
    signal(terminal, SIGINT)
    escalation = Task { [weak self] in
      for signal in [SIGTERM, SIGKILL] {
        try? await Task.sleep(for: .seconds(1))
        guard !Task.isCancelled, self?.state == .stopping else { return }
        self?.signal(terminal, signal)
      }
    }
  }

  private func signal(_ view: LocalProcessTerminalView, _ value: Int32) {
    let pid = view.process.shellPid
    guard pid > 1, getpgid(pid) == pid else { return }
    kill(-pid, value)
  }

  func processTerminated(source: TerminalView, exitCode: Int32?) {
    guard source === terminal else { return }
    escalation?.cancel()
    escalation = nil
    watch = nil
    if state != .stopping {
      state = .exited(exitCode)
      alert(state.label, important: exitCode != 0)
      guard command.autoRestart else { return }
      failures = Date.now.timeIntervalSince(started) > 15 ? 0 : min(5, failures + 1)
      let delay = min(30, 1 << failures)
      state = .waiting
      retry = Task { [weak self] in
        try? await Task.sleep(for: .seconds(delay))
        guard !Task.isCancelled, let self, self.state == .waiting else { return }
        self.state = .stopped
        self.start(self.command, folder: self.project)
      }
      return
    }
    state = .stopped
    let next = restart
    restart = nil
    next?()
  }

  func processFailedToStart(source: TerminalView, error: LocalProcessError) {
    watch = nil
    state = .failed("Launch failed")
    alert(state.label)
    restart = nil
  }

  func bellRang(source: LocalProcessTerminalView, style: BellStyle) {
    alert("Terminal bell", important: false)
    if command.notifications == .all && style.playsSound { source.playDefaultBell() }
  }

  func notificationPosted(source: TerminalView, title: String, body: String) {
    alert(String((title + " " + body).prefix(160)), important: false)
  }

  func sizeChanged(source: LocalProcessTerminalView, newCols: Int, newRows: Int) {}
  func setTerminalTitle(source: LocalProcessTerminalView, title: String) {}
  func hostCurrentDirectoryUpdate(source: TerminalView, directory: String?) {}
}

struct Console: NSViewRepresentable {
  let terminal: LocalProcessTerminalView

  final class Container: NSView {
    override func layout() {
      super.layout()
      guard bounds.width > 20, bounds.height > 20, let child = subviews.first,
        child.frame != bounds
      else { return }
      child.frame = bounds
    }
  }

  func makeNSView(context: Context) -> Container {
    let container = Container()
    container.addSubview(terminal)
    // SwiftUI can attach the console before the window reports visibility.
    // Keep the active pane drawing and restore suspension on detach.
    terminal.suspendsRenderingWhenNotVisible = false
    terminal.requestRedraw()
    DispatchQueue.main.async { terminal.window?.makeFirstResponder(terminal) }
    return container
  }

  static func dismantleNSView(_ view: Container, coordinator: ()) {
    (view.subviews.first as? LocalProcessTerminalView)?.suspendsRenderingWhenNotVisible = true
  }

  func updateNSView(_ view: Container, context: Context) {}
}
