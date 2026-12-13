import Foundation
import Network

/// Whether the stick can be reached at all: it is on the home router, so only over Wi-Fi (or a cable). On mobile data
/// (or with no network) the app does not wait for it: the profiles and the library kept on this device are shown at
/// once, and Descoperă / Pentru tine use the TMDB key kept in the Keychain.
final class Reach: @unchecked Sendable {
    static let shared = Reach()
    private let monitor = NWPathMonitor(), lock = NSLock()
    private var _away = false, _known = false, started = false
    /// Called on the main actor when the answer changes (true: away from home's network).
    var onChange: (@MainActor (Bool) -> Void)?

    /// True when the phone has no Wi-Fi or wired network (mobile data only, or nothing). A VPN ("other") counts as home,
    /// unless it runs over mobile data (an ad blocker or a work VPN on 4G is still away from home).
    var away: Bool { lock.withLock { _away } }
    /// True once the network answered at least once.
    var known: Bool { lock.withLock { _known } }

    /// The rule, apart so the self-test can check it.
    static func isAway(satisfied: Bool, wifi: Bool, wired: Bool, other: Bool, cellular: Bool) -> Bool {
        !(satisfied && (wifi || wired || (other && !cellular)))
    }

    func start() {
        guard !lock.withLock({ let s = started; started = true; return s }) else { return }
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let away = Self.isAway(satisfied: path.status == .satisfied, wifi: path.usesInterfaceType(.wifi),
                                   wired: path.usesInterfaceType(.wiredEthernet), other: path.usesInterfaceType(.other),
                                   cellular: path.usesInterfaceType(.cellular))
            let changed = self.lock.withLock { () -> Bool in let c = self._away != away || !self._known; self._away = away; self._known = true; return c }
            if changed, let f = self.onChange { Task { @MainActor in f(away) } }
        }
        monitor.start(queue: DispatchQueue(label: "filmoteca.reach"))
    }

    /// Waits for the network's first answer (it comes within milliseconds; at most `timeout`). On a cold start away from
    /// home the stick must not be tried before this is known: the attempt to reach the router used to keep the profile
    /// screen on "Se conectează la stick…".
    func ready(timeout: TimeInterval = 1.5) async {
        guard lock.withLock({ started }) else { return }
        let end = Date().addingTimeInterval(timeout)
        while !known && Date() < end { try? await Task.sleep(for: .milliseconds(30)) }
    }
    #if DEBUG
    /// Self-test only: as if the network answered `away` (no monitor runs in the self-test).
    func simulate(away: Bool?) {
        lock.withLock { _away = away ?? false; _known = away != nil }
    }
    #endif
}
