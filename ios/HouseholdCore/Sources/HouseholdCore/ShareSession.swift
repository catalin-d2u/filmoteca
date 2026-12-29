import Foundation

/// One login on the router's share, used by everything that runs at the same time: a scan, posters, saves.
public final class ShareSession<Client>: @unchecked Sendable {
    private let lock = NSLock()
    private let make: () -> Client?
    private let open: (Client) async throws -> Void
    private let isAnswer: (Error) -> Bool
    private var client: Client
    private var connected = false

    public init(_ first: Client, make: @escaping () -> Client?, open: @escaping (Client) async throws -> Void, isAnswer: @escaping (Error) -> Bool) {
        client = first; self.make = make; self.open = open; self.isAnswer = isAnswer
    }
    private var current: Client { lock.withLock { client } }
    public func reset() { lock.withLock { connected = false; if let c = make() { client = c } } }
    private func ensure() async throws {
        if lock.withLock({ connected }) { return }
        try await open(current)
        lock.withLock { connected = true }
    }
    public func run<T>(_ op: (Client) async throws -> T) async throws -> T {
        try await ensure()
        do { return try await op(current) } catch {
            reset()
            try await ensure()
            return try await op(current)
        }
    }
}
