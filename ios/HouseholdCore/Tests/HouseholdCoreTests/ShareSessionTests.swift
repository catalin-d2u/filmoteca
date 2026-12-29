import XCTest
@testable import HouseholdCore

/// The iPhone's scan left out a whole folder (2026-12-29): every "this file does not exist" of a poster or a save made
/// the app log in again, and the folder being listed at that moment was lost.
final class ShareSessionTests: XCTestCase {
    enum Fake: Error { case notFound, lost }
    final class Client: @unchecked Sendable {
        private let lock = NSLock(); private var _open = false, _dead = false
        var open: Bool { get { lock.withLock { _open } } set { lock.withLock { _open = newValue } } }
        var dead: Bool { get { lock.withLock { _dead } } set { lock.withLock { _dead = newValue } } }
        func use() async throws { try await Task.sleep(nanoseconds: 300_000); guard open, !dead else { throw Fake.lost } }
    }
    final class Router: @unchecked Sendable {
        private let lock = NSLock(); private var _clients = [Client](), _opens = 0; var refuse = false
        var opens: Int { lock.withLock { _opens } }
        var last: Client { lock.withLock { _clients.last! } }
        func client() -> Client { let c = Client(); lock.withLock { _clients.append(c) }; return c }
        func session() -> ShareSession<Client> {
            ShareSession(client(), make: { self.client() }, open: { c in
                self.lock.withLock { self._opens += 1 }
                try await Task.sleep(nanoseconds: 5_000_000)   // a login takes longer than a read
                if self.refuse { throw Fake.lost }
                c.open = true
            }, isAnswer: { ($0 as? Fake) == .notFound })
        }
    }

    func testMissingFilesDoNotBreakAScanRunningMeanwhile() async throws {
        let r = Router(), s = r.session()
        let lost = await withTaskGroup(of: Int.self) { g -> Int in
            g.addTask {   // the scan: one folder after another
                var lost = 0
                for _ in 0..<300 { do { try await s.run { try await $0.use() } } catch { lost += 1 } }
                return lost
            }
            for _ in 0..<8 {   // posters that are not on the stick yet
                g.addTask { for _ in 0..<150 { do { try await s.run { try await $0.use(); throw Fake.notFound } } catch {} }; return 0 }
            }
            var n = 0; for await x in g { n += x }; return n
        }
        XCTAssertEqual(lost, 0, "folders lost by the scan")
        XCTAssertEqual(r.opens, 1, "one login is enough: a missing file is an answer, not a broken connection")
    }
    func testManyAtOnceShareOneLogin() async throws {
        let r = Router(), s = r.session()
        try await withThrowingTaskGroup(of: Void.self) { g in for _ in 0..<20 { g.addTask { try await s.run { try await $0.use() } } }; try await g.waitForAll() }
        XCTAssertEqual(r.opens, 1)
    }
    func testDroppedConnectionIsOpenedAgainOnceForEveryone() async throws {
        let r = Router(), s = r.session()
        try await s.run { try await $0.use() }
        r.last.dead = true
        try await withThrowingTaskGroup(of: Void.self) { g in for _ in 0..<20 { g.addTask { try await s.run { try await $0.use() } } }; try await g.waitForAll() }
        XCTAssertEqual(r.opens, 2)
    }
    func testRefusedLoginIsTriedAgainLater() async throws {   // the wrong share name also says "not found"
        var no = true
        let s = ShareSession(1, make: { 2 }, open: { _ in if no { throw Fake.notFound } }, isAnswer: { ($0 as? Fake) == .notFound })
        do { _ = try await s.run { $0 }; XCTFail("no error") } catch {}
        no = false
        _ = try await s.run { $0 }
    }
    func testRouterOffFailsAndLaterWorksAgain() async throws {
        let r = Router(), s = r.session()
        r.refuse = true
        do { try await s.run { try await $0.use() }; XCTFail("no error") } catch {}
        r.refuse = false
        try await s.run { try await $0.use() }
    }
    func testResetDuringUseDoesNotFailOthers() async throws {
        let r = Router(), s = r.session()
        try await withThrowingTaskGroup(of: Void.self) { g in
            for _ in 0..<4 { g.addTask { for _ in 0..<50 { try await s.run { try await $0.use() } } } }
            g.addTask { for _ in 0..<10 { try await Task.sleep(nanoseconds: 2_000_000); s.reset() } }   // back from the background
            try await g.waitForAll()
        }
    }
}
