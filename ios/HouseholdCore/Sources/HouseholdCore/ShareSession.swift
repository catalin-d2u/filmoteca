import Foundation

/// One login on the router's share, used by everything that runs at the same time: a scan, posters, saves.
///
/// Every error used to throw the login away and start another one, also "this file does not exist", which a poster not
/// on the stick yet or a new save gets all the time. Whatever was being read at that moment failed with it, so a scan
/// running meanwhile left out whole folders (2026-12-29). So: an answer of the router, even a refusal, keeps the login;
/// a lost one is replaced once for everybody, and nobody throws away a login that somebody else already renewed.
public final class ShareSession<Client>: @unchecked Sendable {
    private struct Login { let id: Int; let client: Client; var opening: Task<Void, Error>? }
    private let lock = NSLock()
    private let make: () -> Client?
    private let open: (Client) async throws -> Void
    private let isAnswer: (Error) -> Bool
    private var login: Login

    /// `isAnswer`: this error is what the router said about the file; the connection itself works.
    public init(_ first: Client, make: @escaping () -> Client?, open: @escaping (Client) async throws -> Void, isAnswer: @escaping (Error) -> Bool) {
        login = Login(id: 0, client: first); self.make = make; self.open = open; self.isAnswer = isAnswer
    }
    /// The next call logs in again (after the app was in the background).
    public func reset() { lock.withLock { renew() } }
    private func renew() { login = Login(id: login.id + 1, client: make() ?? login.client) }
    private func drop(_ id: Int) { lock.withLock { if login.id == id { renew() } } }
    private func isCurrent(_ id: Int) -> Bool { lock.withLock { login.id == id } }

    /// The current login; the first caller opens it and the others wait for it.
    private func current() -> (Int, Client, Task<Void, Error>) {
        lock.withLock {
            if let t = login.opening { return (login.id, login.client, t) }
            let c = login.client, open = self.open
            let t = Task { try await open(c) }
            login.opening = t
            return (login.id, c, t)
        }
    }
    /// Runs `op`; after a lost connection once more on a new login. A login renewed by somebody else meanwhile
    /// (or by `reset`) does not count as this call's own failure.
    public func run<T>(_ op: (Client) async throws -> T) async throws -> T {
        var failures = 0, tries = 0
        while true {
            let (id, client, opening) = current()
            tries += 1
            var opened = false
            do {
                try await opening.value
                opened = true
                return try await op(client)
            } catch {
                if opened && isAnswer(error) { throw error }   // a refused login is never kept
                if isCurrent(id) { failures += 1 }
                drop(id)
                if failures >= 2 || tries >= 5 { throw error }
            }
        }
    }
}
