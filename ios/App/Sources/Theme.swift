import SwiftUI
import UIKit

/// Visual language: near-black background, warm amber accent, white primary actions (Netflix/Infuse-like).
enum Theme {
    static let accent = Color(red: 0.96, green: 0.71, blue: 0.27)
    /// An episode marked as seen (the TV's --ok, #4cc38a).
    static let seen = Color(red: 0.298, green: 0.765, blue: 0.541)
    static let bg = Color(red: 0.035, green: 0.04, blue: 0.055)
    static let card = Color.white.opacity(0.07)
    static let stroke = Color.white.opacity(0.08)
    static var isPhone: Bool { UIDevice.current.userInterfaceIdiom == .phone }
}

/// White capsule with black label, the main "Play" action.
struct PrimaryButtonStyle: ButtonStyle {
    var fullWidth = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(.black)
            .padding(.horizontal, 22).padding(.vertical, 12)
            .frame(maxWidth: fullWidth ? .infinity : nil)
            .background(Color.white.opacity(configuration.isPressed ? 0.75 : 1), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// Translucent capsule for secondary actions.
struct SecondaryButtonStyle: ButtonStyle {
    var fullWidth = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 18).padding(.vertical, 11)
            .frame(maxWidth: fullWidth ? .infinity : nil)
            .background(Color.white.opacity(configuration.isPressed ? 0.28 : 0.16), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// Cards shrink slightly while pressed.
struct CardButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .brightness(configuration.isPressed ? -0.05 : 0)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

/// Dark frosted capsule for labels that float over artwork.
struct GlassCapsule: View {
    var body: some View {
        Capsule().fill(.ultraThinMaterial).overlay(Capsule().fill(.black.opacity(0.45))).environment(\.colorScheme, .dark)
    }
}

/// Placeholder art while an image loads or when none exists: a tinted gradient with the title.
struct ArtPlaceholder: View {
    let title: String
    var seed: String = ""
    var showTitle = true
    var body: some View {
        let hue = Double(UInt(bitPattern: (seed.isEmpty ? title : seed).hashValue) % 360) / 360
        ZStack(alignment: .bottomLeading) {
            LinearGradient(colors: [Color(hue: hue, saturation: 0.45, brightness: 0.32), Color(hue: hue, saturation: 0.55, brightness: 0.10)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
            if showTitle {
                Text(title).font(.headline).foregroundStyle(.white.opacity(0.9)).lineLimit(3).padding(10)
            }
        }
    }
}

/// Supported orientations are switched for playback (landscape on iPhone) and restored afterwards.
final class AppDelegate: NSObject, UIApplicationDelegate {
    static var orientationLock: UIInterfaceOrientationMask = .allButUpsideDown
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        AppDelegate.orientationLock
    }
    /// iOS finished downloads while the app was not running (or suspended): it is woken to put them in their place.
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
        DownloadCenter.shared.wokenByDownloads(completionHandler)
    }
}

enum Orientation {
    @MainActor static func landscapeForPlayback() {
        guard Theme.isPhone else { return }
        set(.landscape, rotateTo: .landscapeRight)
    }
    @MainActor static func restore() {
        guard Theme.isPhone else { return }
        set(.allButUpsideDown, rotateTo: .portrait)
    }
    @MainActor private static func set(_ mask: UIInterfaceOrientationMask, rotateTo: UIInterfaceOrientationMask) {
        AppDelegate.orientationLock = mask
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for w in scene.windows { w.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations() }
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: rotateTo)) { _ in }
        }
    }
}

func formatClock(_ ms: Int64) -> String {
    let s = max(0, ms) / 1000
    return s >= 3600 ? String(format: "%lld:%02lld:%02lld", s / 3600, (s / 60) % 60, s % 60) : String(format: "%02lld:%02lld", s / 60, s % 60)
}

/// "2:05", "1:02:03": the player's time left and the seek bubble (no leading zero, like Netflix).
func shortClock(_ ms: Int64) -> String {
    let s = max(0, ms + 500) / 1000
    return s >= 3600 ? String(format: "%lld:%02lld:%02lld", s / 3600, (s / 60) % 60, s % 60) : String(format: "%lld:%02lld", s / 60, s % 60)
}

func formatRemaining(_ ms: Int64) -> String {
    let m = max(1, Int((max(0, ms) + 59_999) / 60_000))
    return m >= 60 ? L("\(m / 60) h \(m % 60) min rămase", "\(m / 60) h \(m % 60) min left") : L("\(m) min rămase", "\(m) min left")
}
