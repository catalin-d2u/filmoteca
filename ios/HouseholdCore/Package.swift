// swift-tools-version:5.9
// Shared logic for the iOS/iPadOS app. Pure Foundation (no CryptoKit), so `swift test` also runs on Linux/CI.
// Behaviour must match /core/src (JavaScript); both run the JSON vectors in /core/vectors.
import PackageDescription

let package = Package(
    name: "HouseholdCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "HouseholdCore", targets: ["HouseholdCore"])],
    targets: [
        .target(name: "HouseholdCore"),
        .testTarget(name: "HouseholdCoreTests", dependencies: ["HouseholdCore"])
    ]
)
