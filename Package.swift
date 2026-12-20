// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "ProjectHub",
  platforms: [.macOS(.v14)],
  dependencies: [
    .package(url: "https://github.com/migueldeicaza/SwiftTerm.git", exact: "1.99.6")
  ],
  targets: [
    .executableTarget(
      name: "ProjectHub", dependencies: ["SwiftTerm"],
      swiftSettings: [.defaultIsolation(MainActor.self)]),
    .testTarget(name: "ProjectHubTests", dependencies: ["ProjectHub"]),
  ]
)
