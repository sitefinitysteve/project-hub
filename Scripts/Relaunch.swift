import AppKit

// Only ask this checkout's running app to quit. Respect its normal quit dialog.
let bundle = URL(filePath: CommandLine.arguments[1]).resolvingSymlinksInPath()
let instances = NSRunningApplication.runningApplications(
  withBundleIdentifier: "com.sitefinitysteve.projecthub")
for instance in instances where instance.bundleURL?.resolvingSymlinksInPath().path == bundle.path {
  print("Waiting for Project Hub to quit…")
  let deadline = Date.now.addingTimeInterval(30)
  if instance.terminate() {
    while !instance.isTerminated && Date.now < deadline {
      RunLoop.current.run(until: Date.now.addingTimeInterval(0.1))
    }
  }
  guard instance.isTerminated else {
    print("Project Hub is still open. The updated build will be available on its next launch.")
    exit(1)
  }
}
