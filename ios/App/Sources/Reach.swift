import Foundation
import Network

/// Whether the stick can be reached at all: it is on the home router, so only over Wi-Fi (or a cable). On mobile data
/// (or with no network) the app does not wait for it: the profiles and the library kept on this device are shown at
/// once, and Descoperă / Pentru tine use the TMDB key kept in the Keychain.
final class Reach: @unchecked Sendable {
    static let shared = Reach()
    private let monitor = NWPathMonitor(), lock = NSLock()
    private var _away = false, started = false
    /// Called on the main actor when the answer changes (true: away from home's network).
    var onChange: (@MainActor (Bool) -> Void)?

    /// True when the phone has no Wi-Fi or wired network (mobile data only, or nothing). A VPN ("other") counts as home.
    var away: Bool { lock.withLock { _away } }

    func start() {
        guard !lock.withLock({ let s = started; started = true; return s }) else { return }
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let away = !(path.status == .satisfied && (path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet) || path.usesInterfaceType(.other)))
            let changed = self.lock.withLock { () -> Bool in let c = self._away != away; self._away = away; return c }
            if changed, let f = self.onChange { Task { @MainActor in f(away) } }
        }
        // the first answer comes in a moment; until then the stick is tried as before
        monitor.start(queue: DispatchQueue(label: "filmoteca.reach"))
    }
}
