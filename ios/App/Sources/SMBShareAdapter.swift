import Foundation
import AMSMB2
import HouseholdCore

/// One file found by a folder walk (videos and subtitles only).
struct WalkEntry { let path: String; let size: Int64; let mtime: Int64? }
/// A folder walk: the files found, and the folders that did not answer (their old files are kept by the scan).
struct WalkResult { var entries: [WalkEntry] = []; var failedDirs: [String] = [] }

/// What the app needs from the share besides the record store. SMBShareAdapter is the real one; the DEBUG self-test
/// uses a share in memory with a local clip.
protocol AppShare: ShareAdapter {
    /// Drops the current session so the next call starts a fresh one (after the app was in the background).
    func reset()
    /// Every video and subtitle under `dir`. Throws only when `dir` itself can't be listed.
    func walk(_ dir: String, maxDepth: Int) async throws -> WalkResult
    func readRange(_ path: String, start: Int64, end: Int64) async throws -> Data
    /// Address and options for VLC, so the password never appears in a URL that could be logged or shown.
    func playback(_ path: String, user: String, password: String, domain: String) throws -> (URL, [String])
}

/// ShareAdapter over AMSMB2 (libsmb2: SMB2/3). Paths are relative to `root` inside the share.
final class SMBShareAdapter: AppShare, @unchecked Sendable {
    let host: String, shareName: String, root: String
    private let session: ShareSession<SMB2Manager>

    /// Throws for an address that is not a plain host name or IP address (a typo in the settings used to stop the app).
    init(host: String, share: String, root: String, user: String, password: String, domain: String) throws {
        let h = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard SMBShareAdapter.isHost(h), let u = URL(string: "smb://\(h)"), u.host != nil else {
            throw CoreError.invalid(L("Adresa routerului nu e bună: scrie doar adresa, de exemplu 192.168.0.1", "The router address is not valid: type only the address, for example 192.168.0.1"))
        }
        self.host = h; self.shareName = share; self.root = root.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let cred = URLCredential(user: user.isEmpty ? "guest" : user, password: password, persistence: .forSession)
        let make = { () -> SMB2Manager? in
            let m = SMB2Manager(url: u, domain: domain, credential: cred)
            m?.timeout = Self.timeout
            return m
        }
        guard let m = make() else { throw CoreError.invalid(L("Adresa routerului nu e bună", "The router address is not valid")) }
        session = ShareSession(m, make: make, open: { try await $0.connectShare(name: share) }, isAnswer: Self.isAnswer)
    }
    /// What the router says about a file or folder (missing, already there, refused, in use): the connection is fine.
    /// Not EPERM: that is how a connection closed by the router arrives (libsmb2 gives -1); a refusal is EACCES.
    static func isAnswer(_ e: Error) -> Bool {
        guard let e = e as? POSIXError else { return false }
        return [.ENOENT, .EEXIST, .ENOTDIR, .EISDIR, .EACCES, .ENOTEMPTY, .ETXTBSY, .EROFS, .ENOSPC, .ENAMETOOLONG].contains(e.code)
    }
    /// Seconds an answer of the router may take (AMSMB2 waits 60 by default: away from home that was minutes of waiting).
    static let timeout: TimeInterval = 12
    /// A host name, an IPv4 address or a bracketed IPv6 address, optionally with a port; nothing else.
    static func isHost(_ h: String) -> Bool {
        h.range(of: #"^([A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:.]{2,45}\])(:[0-9]{1,5})?$"#, options: .regularExpression) != nil
    }
    /// After the app returns from the background the router has usually dropped the session: start a fresh one.
    func reset() { session.reset() }
    private func full(_ p: String) -> String {
        let q = p.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return root.isEmpty ? q : (q.isEmpty ? root : root + "/" + q)
    }
    func list(_ dir: String) async throws -> [String] {
        do { return try await session.run { try await $0.contentsOfDirectory(atPath: full(dir)) }.compactMap { ($0[.isDirectoryKey] as? Bool) == true ? nil : $0[.nameKey] as? String } }
        catch let e as POSIXError where e.code == .ENOENT { return [] }
    }
    func walk(_ dir: String, maxDepth: Int) async throws -> WalkResult {
        var out = WalkResult(), queue = [(dir, 0)], failed = [(String, Int)](), again = false, silent = 0
        while true {
            if queue.isEmpty {   // the folders that did not answer are asked once more at the end
                if again || failed.isEmpty { break }
                again = true; queue = failed; failed = []
                try? await Task.sleep(for: .seconds(1))
            }
            let (d, depth) = queue.removeFirst()
            do {
              let items = try await session.run { try await $0.contentsOfDirectory(atPath: full(d)) }
              silent = 0
              for it in items {
                guard let name = it[.nameKey] as? String, !name.hasPrefix("."), name != "HouseholdPlayer", name != "System Volume Information", name != "$RECYCLE.BIN" else { continue }
                let p = d.isEmpty ? name : d + "/" + name
                if (it[.isDirectoryKey] as? Bool) == true { if depth < maxDepth { queue.append((p, depth + 1)) } }
                else {
                    let ext = Naming.ext(name)
                    guard Naming.videoExtensions.contains(ext) || Subtitles.extensions.contains(ext) else { continue }
                    let size = max(0, Num.int64(it[.fileSizeKey]) ?? 0)
                    let mt = (it[.contentModificationDateKey] as? Date).flatMap { Num.clamp($0.timeIntervalSince1970 * 1000) }
                    out.entries.append(WalkEntry(path: p, size: size, mtime: mt))
                }
              }
            } catch {
                // the top folder must answer; a subfolder that doesn't (damaged, no permission) is skipped and reported
                if d == dir { throw error }
                if !Self.isAnswer(error) { silent += 1; if silent >= 4 { throw error } }   // several in a row: the router is gone, the old library stays
                failed.append((d, depth))
            }
        }
        out.failedDirs = failed.map { $0.0 }
        return out
    }
    func read(_ path: String) async throws -> Data { try await session.run { try await $0.contents(atPath: full(path)) } }
    func readRange(_ path: String, start: Int64, end: Int64) async throws -> Data {
        guard start >= 0, end >= start else { throw CoreError.invalid("bad range") }
        return try await session.run { try await $0.contents(atPath: full(path), range: start..<(end + 1)) }
    }
    func writeNew(_ path: String, _ data: Data) async throws {
        guard path.hasPrefix("HouseholdPlayer/") else { throw CoreError.invalid("writes only inside HouseholdPlayer/") }
        if (try? await session.run({ try await $0.attributesOfItem(atPath: full(path)) })) != nil { throw CoreError.invalid("EEXIST \(path)") }
        try await session.run { try await $0.write(data: data, toPath: full(path), progress: nil) }
    }
    func remove(_ path: String) async throws {
        guard path.hasPrefix("HouseholdPlayer/") else { throw CoreError.invalid("deletes only inside HouseholdPlayer/") }
        try await session.run { try await $0.removeFile(atPath: full(path)) }
    }
    func rename(_ a: String, _ b: String) async throws { try await session.run { try await $0.moveItem(atPath: full(a), toPath: full(b)) } }
    func mkdirp(_ dir: String) async throws {
        var acc = ""
        for part in dir.split(separator: "/") {
            acc = acc.isEmpty ? String(part) : acc + "/" + part
            if (try? await session.run({ try await $0.attributesOfItem(atPath: full(acc)) })) == nil { try? await session.run { try await $0.createDirectory(atPath: full(acc)) } }
        }
    }
    func playback(_ path: String, user: String, password: String, domain: String) throws -> (URL, [String]) {
        let enc = (shareName + "/" + full(path)).split(separator: "/").map { String($0).addingPercentEncoding(withAllowedCharacters: Self.segment) ?? "" }.joined(separator: "/")
        guard let u = URL(string: "smb://\(host)/\(enc)") else { throw CoreError.invalid(L("Adresa fișierului nu e bună", "The file address is not valid")) }
        return (u, [":smb-user=\(user)", ":smb-pwd=\(password)", ":smb-domain=\(domain)"])
    }
    /// Characters left as they are inside one path segment; everything else (also ?, # and %) is percent-encoded.
    static let segment: CharacterSet = { var c = CharacterSet.urlPathAllowed; c.remove(charactersIn: "/?#%"); return c }()
}
