// swift-tools-version:5.9
// No package dependencies: Foundation, Dispatch and Glibc come with the toolchain.
import PackageDescription

let package = Package(
    name: "bunjobs-executor",
    targets: [
        .executableTarget(
            name: "bunjobs-executor",
            path: "Sources",
            swiftSettings: [.unsafeFlags(["-warnings-as-errors"])]
        )
    ]
)
