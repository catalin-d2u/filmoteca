import Foundation
import JavaScriptCore
import HouseholdCore

/// "Pentru tine", "Lista mea", "Descoperă" and the trailers run the TV's own code (Resources/filmoteca-web.js, made by
/// tools/make-ios-js.js from core/src and webos/app/js), so the iPhone picks, ranks, keeps and shares the suggestions
/// exactly like the TV, on the same records on the stick ("recs/<profile>"). This file gives that code what the TV gives
/// it: the stick, the internet (TMDB, AniList and the cinemas' programmes only), timers, a small key-value store, and the library.
/// Every touch of the JS context happens on one serial queue; the screens call `call("forYouCompute", …)` and await.
final class JSCore: @unchecked Sendable {
    static let shared = JSCore()
    struct Failure: LocalizedError { let message: String, code: String?; var errorDescription: String? { message } }

    private let queue = DispatchQueue(label: "local.household.filmoteca.js")
    private var ctx: JSContext?
    private var pending: [Int: CheckedContinuation<Any?, Error>] = [:]
    private var nextId = 0
    // read from the JS queue, set from the main actor
    private let lock = NSLock()
    private var _store: RecordStore?, _playerOpen = false
    /// The stick's records; none on mobile data (the stick is only on the home network: no waiting for it).
    private var store: RecordStore? { if Reach.shared.away { return nil }; lock.lock(); defer { lock.unlock() }; return _store }
    var playerOpen: Bool { get { lock.lock(); defer { lock.unlock() }; return _playerOpen } set { lock.lock(); _playerOpen = newValue; lock.unlock() } }
    // the TV's localStorage: a JSON file in Application Support, written a moment after the last change
    private var ls: [String: String] = [:], lsDirty = false
    private let lsURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("filmoteca-js-v1.json")
    }()
    private static let http: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 30
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: c, delegate: SameHost(), delegateQueue: nil)
    }()
    /// A redirect to another host is not followed (the TMDB key is in the address).
    private final class SameHost: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? {
            request.url?.host == task.originalRequest?.url?.host && request.url?.scheme == "https" ? request : nil
        }
    }

    private init() {}
    /// The Keychain entry holding a copy of HouseholdPlayer/tmdb-key.txt (this device only, never in backups or logs).
    static let keyAccount = "tmdb-key"
    private static func diag(_ s: String) { Task { @MainActor in Diagnostics.shared.log(s) } }

    /// Loads the bundle the first time it is needed.
    private func ensure() -> JSContext? {
        if let c = ctx { return c }
        guard let url = Bundle.main.url(forResource: "filmoteca-web", withExtension: "js"), let src = try? String(contentsOf: url, encoding: .utf8),
              let c = JSContext() else { return nil }
        if let d = try? Data(contentsOf: lsURL), let o = try? JSONSerialization.jsonObject(with: d) as? [String: String] { ls = o }
        c.name = "Filmoteca"
        c.exceptionHandler = { _, e in Self.diag("JS error: \(e?.toString() ?? "?")") }
        c.setObject(makeNative(c), forKeyedSubscript: "__native" as NSString)
        c.evaluateScript(src, withSourceURL: url)
        ctx = c
        return c
    }

    // MARK: what the JS asks for
    private func makeNative(_ c: JSContext) -> JSValue {
        let n = JSValue(newObjectIn: c)!
        func set(_ name: String, _ block: Any) { n.setObject(block, forKeyedSubscript: name as NSString) }
        let storeGetAll: @convention(block) (String, Int) -> Void = { [unowned self] col, id in
            self.answer(id) { guard let s = self.store else { return [String: Any]() }; return try await s.getAll(col) }
        }
        let storeGet: @convention(block) (String, String, Int) -> Void = { [unowned self] col, key, id in
            self.answer(id) { try await self.store?.get(col, key) }
        }
        let storePut: @convention(block) (String, String, String, Int) -> Void = { [unowned self] col, key, body, id in
            self.answer(id) {
                guard let s = self.store else { throw Failure(message: "not connected to the stick", code: nil) }
                guard var rec = (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? Record else { throw Failure(message: "not a record", code: nil) }
                for k in ["crc", "hlc", "key", "schema", "device", "prev"] { rec[k] = nil }
                guard case .written(let saved) = try await s.put(col, key, rec) else { throw Failure(message: "not written", code: nil) }
                return saved
            }
        }
        let http: @convention(block) (String, String, String, JSValue, Int, Int) -> Void = { [unowned self] method, url, headers, body, maxBytes, id in
            let text = body.isNull || body.isUndefined ? nil : body.toString()
            self.answer(id) { try await Self.fetch(method, url, headers, text, maxBytes) }
        }
        let readKeyFile: @convention(block) (Int) -> Void = { [unowned self] id in
            self.answer(id) {
                guard let s = self.store else { throw Failure(message: "file does not exist", code: "NOT_FOUND") }
                do {
                    let text = String(decoding: try await s.adapter.read(s.root + "/tmdb-key.txt").prefix(4096), as: UTF8.self)
                    let key = text.replacingOccurrences(of: "\u{FEFF}", with: "").components(separatedBy: .whitespacesAndNewlines).joined()
                    if Keychain.get(Self.keyAccount) != key { Keychain.set(Self.keyAccount, key) }   // for when the stick can't be reached
                    return text
                } catch {
                    if RecordStore.isGone(error) { Keychain.set(Self.keyAccount, ""); throw Failure(message: "file does not exist", code: "NOT_FOUND") }
                    throw error
                }
            }
        }
        // "Cinema Craiova": IMDb's ratings file, only the films asked for: {"tt…": [8.3, 12000] or null}
        let imdbRatings: @convention(block) (String, Int) -> Void = { [unowned self] idsJson, id in
            self.answer(id) {
                let ids = ImdbRatings.ids(((try? JSONSerialization.jsonObject(with: Data(idsJson.utf8))) as? [String] ?? []).map { Optional($0) })
                guard !ids.isEmpty else { return [String: Any]() }
                var out = [String: Any]()
                for (k, r) in try await MetaProviders.imdbRatings(ids) { if let r { out[k] = [r.rating, r.votes] as [Any] } else { out[k] = NSNull() } }
                return out
            }
        }
        let setTimer: @convention(block) (Double, Int) -> Void = { [unowned self] ms, id in
            self.queue.asyncAfter(deadline: .now() + .milliseconds(Int(max(0, min(ms, 86_400_000))))) { [weak self] in
                self?.ctx?.objectForKeyedSubscript("__fire")?.call(withArguments: [id])
            }
        }
        let lsGet: @convention(block) (String) -> String? = { [unowned self] k in
            // away from home (no stick): the TMDB key kept from the last read at home, so Descoperă and Pentru tine still work
            if k == "hh.tmdbKey", self.store == nil, let key = Keychain.get(Self.keyAccount), !key.isEmpty,
               let d = try? JSONSerialization.data(withJSONObject: [key]) { return String(String(decoding: d, as: UTF8.self).dropFirst().dropLast()) }
            return self.ls[k]
        }
        let lsSet: @convention(block) (String, JSValue) -> Void = { [unowned self] k, v in
            self.ls[k] = v.isNull || v.isUndefined ? nil : v.toString()
            if !self.lsDirty { self.lsDirty = true; self.queue.asyncAfter(deadline: .now() + 1) { [weak self] in self?.writeLS() } }
        }
        let log: @convention(block) (String, String) -> Void = { level, msg in if level != "info" { Self.diag("JS \(level): \(msg)") } }
        let playerOpen: @convention(block) () -> Bool = { [unowned self] in self.playerOpen }
        let result: @convention(block) (Int, JSValue, JSValue) -> Void = { [unowned self] id, err, json in
            guard let cont = self.pending.removeValue(forKey: id) else { return }
            if !err.isNull && !err.isUndefined {
                let o = (try? JSONSerialization.jsonObject(with: Data(err.toString().utf8))) as? [String: Any]
                cont.resume(throwing: Failure(message: o?["message"] as? String ?? "error", code: o?["code"] as? String))
            } else {
                let s = json.isNull || json.isUndefined ? "null" : json.toString() ?? "null"
                cont.resume(returning: try? JSONSerialization.jsonObject(with: Data(s.utf8), options: .fragmentsAllowed))
            }
        }
        set("storeGetAll", storeGetAll); set("storeGet", storeGet); set("storePut", storePut); set("http", http)
        set("readKeyFile", readKeyFile); set("setTimeout", setTimer); set("imdbRatings", imdbRatings); set("lsGet", lsGet); set("lsSet", lsSet)
        set("log", log); set("playerOpen", playerOpen); set("result", result)
        return n
    }
    private func writeLS() {
        lsDirty = false
        if let d = try? JSONSerialization.data(withJSONObject: ls) { try? d.write(to: lsURL, options: .atomic) }
    }
    /// Runs `work` away from the JS queue and hands its answer (JSON) or its error back through __done.
    private func answer(_ id: Int, _ work: @escaping @Sendable () async throws -> Any?) {
        Task.detached { [weak self] in
            var err: String?, json: String?
            do {
                let v = try await work()
                if let v, !(v is NSNull) {
                    // wrapped in an array: JSONSerialization stops the app on a value JSON can't hold instead of throwing
                    if let d = JSON.data([v]) { json = String(String(decoding: d, as: UTF8.self).dropFirst().dropLast()) }
                    else { err = #"{"message":"answer is not JSON"}"# }
                }
            } catch {
                let f = error as? Failure
                let o: [String: Any] = ["message": f?.message ?? error.localizedDescription, "code": f?.code ?? NSNull()]
                err = (try? JSONSerialization.data(withJSONObject: o)).map { String(decoding: $0, as: UTF8.self) } ?? #"{"message":"error"}"#
            }
            self?.queue.async { [weak self] in
                self?.ctx?.objectForKeyedSubscript("__done")?.call(withArguments: [id, err as Any? ?? NSNull(), json as Any? ?? NSNull()])
            }
        }
    }
    /// TMDB, AniList and the two cinema programmes only (the JS builds the address; anything else is refused here too).
    private static func fetch(_ method: String, _ url: String, _ headers: String, _ body: String?, _ maxBytes: Int) async throws -> Any? {
        guard let u = URL(string: url), u.scheme == "https", ["api.themoviedb.org", "graphql.anilist.co", "inspirecinema.ro", "app.cineplexx.ro"].contains(u.host ?? "") else {
            throw Failure(message: "address not allowed", code: nil)
        }
        var req = URLRequest(url: u)
        req.httpMethod = method == "POST" ? "POST" : "GET"
        if let h = (try? JSONSerialization.jsonObject(with: Data(headers.utf8))) as? [String: String] { for (k, v) in h { req.setValue(v, forHTTPHeaderField: k) } }
        if let body { req.httpBody = Data(body.utf8) }
        let (data, resp) = try await http.data(for: req)
        guard data.count <= max(1024, maxBytes) else { throw Failure(message: "answer too big", code: nil) }
        return ["status": (resp as? HTTPURLResponse)?.statusCode ?? 0, "body": String(decoding: data, as: UTF8.self)] as [String: Any]
    }

    // MARK: what the screens use
    /// IOS.<fn>(args…) from tools/ios-js/after.js; the answer as plain JSON values ([String: Any], [Any], …).
    func call(_ fn: String, _ args: [Any] = []) async throws -> Any? {
        guard fn.range(of: "^[A-Za-z]+$", options: .regularExpression) != nil, let argData = JSON.data(args) else { throw Failure(message: "bad call", code: nil) }
        let argText = String(decoding: argData, as: UTF8.self)
        return try await withCheckedThrowingContinuation { cont in
            queue.async { [self] in
                guard let c = ensure(), let run = c.objectForKeyedSubscript("__run"), let f = c.evaluateScript("IOS.\(fn)"), !f.isUndefined else {
                    cont.resume(throwing: Failure(message: "the suggestions code did not load", code: nil)); return
                }
                nextId += 1; let id = nextId
                pending[id] = cont
                run.call(withArguments: [id, f, argText])
            }
        }
    }
    /// The stick (nil: not connected) and whether its records are shared (the TV's "share" setting).
    func attach(store: RecordStore?) {
        lock.lock(); _store = store; lock.unlock()
        eval("__setShare(\(store != nil))")
        // the iPhone's own id on the stick (always [a-z0-9]{1,16}): its "Statisticile tale" month records carry it
        if let d = store?.hlc.device, d.range(of: "^[a-z0-9]{1,16}$", options: .regularExpression) != nil { eval("__setDevice('\(d)')") }
    }
    /// The library as the TV's code sees it (lib.titles) and the artwork lookups that matter to it (Meta.get).
    func setLibrary(_ lib: Library, meta: [String: TitleMeta]) {
        var titles = [String: Any](), metas = [String: Any]()
        for (k, t) in lib.titles {
            let entries: [[String: Any]] = t.entries.map { e in
                var p: [String: Any] = ["kind": e.parsed.kind, "title": e.parsed.title]
                if let v = e.parsed.year { p["year"] = v }; if let v = e.parsed.season { p["season"] = v }
                if let v = e.parsed.episodes { p["episodes"] = v }; if let v = e.parsed.absolute { p["absolute"] = v }
                return ["itemId": e.id, "titleKey": e.titleKey, "kind": e.kind, "parsed": p]
            }
            titles[k] = ["key": t.key, "kind": t.kind, "title": t.title, "year": t.year ?? NSNull(), "entries": entries] as [String: Any]
            if let m = meta[k] {
                var o: [String: Any] = ["source": m.source, "isAnime": m.isAnime]
                if let v = m.sourceId { o["sourceId"] = v }; if let v = m.name { o["name"] = v }; if let v = m.year { o["year"] = v }
                if let v = m.imdbId { o["imdbId"] = v }; if let v = m.malId { o["malId"] = v }
                if !m.genres.isEmpty { o["genres"] = m.genres }   // "Statisticile tale": the favourite genre
                metas[k] = o
            }
        }
        guard let td = JSON.data(titles), let md = JSON.data(metas) else { return }
        eval("__setLib(\(String(decoding: td, as: UTF8.self))); __setMeta(\(String(decoding: md, as: UTF8.self)))")
    }
    func setLanguage(_ code: String) { eval("__setLang('\(code == "en" ? "en" : "ro")')") }
    private func eval(_ script: String) { queue.async { [self] in _ = ensure()?.evaluateScript(script) } }
}
