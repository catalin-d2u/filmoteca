import Foundation
import AMSMB2
import HouseholdCore

/// ShareAdapter over AMSMB2 (libsmb2: SMB2/3). Paths are relative to `root` inside the share.
final class SMBShareAdapter: ShareAdapter, @unchecked Sendable {
    let host: String, shareName: String, root: String
    private var _manager: SMB2Manager
    private var connected = false
    private let lock = NSLock()
    private let cred: URLCredential, domain: String
    private var manager: SMB2Manager { lock.withLock { _manager } }

    init(host: String, share: String, root: String, user: String, password: String, domain: String) {
        self.host = host; self.shareName = share; self.root = root.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        cred = URLCredential(user: user.isEmpty ? "guest" : user, password: password, persistence: .forSession)
        self.domain = domain
        _manager = SMB2Manager(url: URL(string: "smb://\(host)")!, domain: domain, credential: cred)!
    }
    /// After the app returns from the background the router has usually dropped the session: start a fresh one.
    func reset() {
        lock.withLock {
            connected = false
            if let m = SMB2Manager(url: URL(string: "smb://\(host)")!, domain: domain, credential: cred) { _manager = m }
        }
    }
    private func full(_ p: String) -> String {
        let q = p.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return root.isEmpty ? q : (q.isEmpty ? root : root + "/" + q)
    }
    private func ensure() async throws {
        if lock.withLock({ connected }) { return }
        try await manager.connectShare(name: shareName)
        lock.withLock { connected = true }
    }
    private func run<T>(_ op: () async throws -> T) async throws -> T {
        try await ensure()
        do { return try await op() } catch {
            // reconnect once on a dropped session (router reboot, Wi-Fi change)
            reset()
            try await ensure()
            return try await op()
        }
    }
    func list(_ dir: String) async throws -> [String] {
        do { return try await run { try await manager.contentsOfDirectory(atPath: full(dir)) }.compactMap { ($0[.isDirectoryKey] as? Bool) == true ? nil : $0[.nameKey] as? String } }
        catch let e as POSIXError where e.code == .ENOENT { return [] }
    }
    struct Entry { let path: String; let size: Int64; let mtime: Int64? }
    func walk(_ dir: String, maxDepth: Int) async throws -> [Entry] {
        var out = [Entry](), queue = [(dir, 0)]
        while let (d, depth) = queue.first {
            queue.removeFirst()
            let items = try await run { try await manager.contentsOfDirectory(atPath: full(d)) }
            for it in items {
                guard let name = it[.nameKey] as? String, !name.hasPrefix("."), name != "HouseholdPlayer", name != "System Volume Information", name != "$RECYCLE.BIN" else { continue }
                let p = d.isEmpty ? name : d + "/" + name
                if (it[.isDirectoryKey] as? Bool) == true { if depth < maxDepth { queue.append((p, depth + 1)) } }
                else {
                    let ext = Naming.ext(name)
                    guard Naming.videoExtensions.contains(ext) || Subtitles.extensions.contains(ext) else { continue }
                    let size = (it[.fileSizeKey] as? NSNumber)?.int64Value ?? Int64(it[.fileSizeKey] as? Int ?? 0)
                    let mt = (it[.contentModificationDateKey] as? Date).map { Int64($0.timeIntervalSince1970 * 1000) }
                    out.append(Entry(path: p, size: size, mtime: mt))
                }
            }
        }
        return out
    }
    func read(_ path: String) async throws -> Data { try await run { try await manager.contents(atPath: full(path)) } }
    func readRange(_ path: String, start: Int64, end: Int64) async throws -> Data {
        try await run { try await manager.contents(atPath: full(path), range: start..<(end + 1)) }
    }
    func writeNew(_ path: String, _ data: Data) async throws {
        guard path.hasPrefix("HouseholdPlayer/") else { throw CoreError.invalid("writes only inside HouseholdPlayer/") }
        if (try? await run({ try await manager.attributesOfItem(atPath: full(path)) })) != nil { throw CoreError.invalid("EEXIST \(path)") }
        try await run { try await manager.write(data: data, toPath: full(path), progress: nil) }
    }
    func remove(_ path: String) async throws {
        guard path.hasPrefix("HouseholdPlayer/") else { throw CoreError.invalid("deletes only inside HouseholdPlayer/") }
        try await run { try await manager.removeFile(atPath: full(path)) }
    }
    func rename(_ a: String, _ b: String) async throws { try await run { try await manager.moveItem(atPath: full(a), toPath: full(b)) } }
    func mkdirp(_ dir: String) async throws {
        var acc = ""
        for part in dir.split(separator: "/") {
            acc = acc.isEmpty ? String(part) : acc + "/" + part
            if (try? await run({ try await manager.attributesOfItem(atPath: full(acc)) })) == nil { try? await run { try await manager.createDirectory(atPath: full(acc)) } }
        }
    }
    /// VLC media options so the password never appears in a URL that could be logged or shown.
    func vlcURLAndOptions(_ path: String, user: String, password: String, domain: String) -> (URL, [String]) {
        let enc = (shareName + "/" + full(path)).split(separator: "/").map { String($0).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String($0) }.joined(separator: "/")
        return (URL(string: "smb://\(host)/\(enc)")!, [":smb-user=\(user)", ":smb-pwd=\(password)", ":smb-domain=\(domain)"])
    }
}
