import SwiftUI
import HouseholdCore

/// One suggestion as the TV's code gives it (tools/ios-js/after.js `dress`): TMDB/AniList fields, plus `ui` with every
/// text the card shows, made by the TV's own rules.
struct Sugg: Identifiable {
    let raw: [String: Any]
    var id: String { raw["id"] as? String ?? "" }
    var name: String { raw["name"] as? String ?? "" }
    var poster: String? { raw["poster"] as? String }
    var backdrop: String? { raw["backdrop"] as? String }
    var kind: String { raw["kind"] as? String ?? "movie" }
    var pct: Int? { (raw["pct"] as? NSNumber)?.intValue }
    var ui: [String: Any] { raw["ui"] as? [String: Any] ?? [:] }
    /// What goes back to the TV's code (add, Nu mă interesează, Mai multe): the suggestion without the texts.
    var bare: [String: Any] { var r = raw; r["ui"] = nil; return r }
    var inList: Bool { ui["inList"] as? Bool == true }
    var stickKey: String? { ui["stickKey"] as? String }
    var sub: String { ui["sub"] as? String ?? "" }
    var meta: MetaParts { MetaParts(ui["meta"]) }
    var why: [(text: String, main: Bool)] { (ui["why"] as? [[String: Any]] ?? []).map { ($0["text"] as? String ?? "", $0["main"] as? Bool == true) } }
    var blurb: String { ui["blurb"] as? String ?? "" }
    var src: SrcLine? { SrcLine(ui["src"]) }
    var prov: (name: String, color: String?)? { (ui["prov"] as? [String: Any]).map { ($0["name"] as? String ?? "", $0["color"] as? String) } }
    var date: String? { ui["date"] as? String }
    var added: String { ui["added"] as? String ?? "" }
    var from: String { ui["from"] as? String ?? "" }
    func with(inList on: Bool) -> Sugg { var r = raw, u = ui; u["inList"] = on; r["ui"] = u; return Sugg(raw: r) }
}

/// "95% pe gustul tău · 2023–prezent · ★ 8,9 TMDB · Dramă · 2 sezoane".
struct MetaParts {
    var match: String?, years: String?, vote: (text: String, src: String)?, rest: [String]
    init(_ any: Any?) {
        let o = any as? [String: Any] ?? [:]
        match = o["match"] as? String; years = o["years"] as? String; rest = o["rest"] as? [String] ?? []
        vote = (o["vote"] as? [String: Any]).map { ($0["text"] as? String ?? "", $0["src"] as? String ?? "") }
    }
    var text: Text? {
        var parts = [Text]()
        if let m = match { parts.append(Text(m).bold().foregroundStyle(Theme.seen)) }
        if let y = years { parts.append(Text(y)) }
        if let v = vote { parts.append(Text(Image(systemName: "star.fill")).foregroundStyle(Theme.accent) + Text(" \(v.text) ").bold().foregroundStyle(.white) + Text(v.src).font(.caption2.weight(.semibold))) }
        parts += rest.filter { !$0.isEmpty }.map { Text($0) }
        guard var t = parts.first else { return nil }
        for p in parts.dropFirst() { t = t + Text(" · ") + p }
        return t
    }
}

/// "Nou pe Netflix", "Sezonul 2 pe 4 dec.", "Îl ai deja pe stick": the line over a Descoperă cover.
struct SrcLine {
    var text: String, color: String?, soon: Bool, stick: Bool
    init?(_ any: Any?) {
        guard let o = any as? [String: Any], let t = o["text"] as? String, !t.isEmpty else { return nil }
        text = t; color = o["color"] as? String; soon = o["soon"] as? Bool == true; stick = o["stick"] as? Bool == true
    }
}

struct RecRow: Identifiable {
    var id: String { key }
    let key: String, title: String, ids: [String]
    var canAsk = false, pages = 1, maxPages = 10
    /// "Toate pe X": how many titles TMDB has in it ("6.842 titluri"), else nil.
    var count: String? = nil
}
struct RecPage {
    var items: [String: Sugg] = [:], rows: [RecRow] = []
    var note: String?, empty: String?
    var refreshing = false, stale = false, troubled = false, maxPages = 3
    init?(_ any: Any?) {
        guard let o = any as? [String: Any], o["loading"] as? Bool != true else { return nil }
        for (k, v) in o["items"] as? [String: Any] ?? [:] { if let r = v as? [String: Any] { items[k] = Sugg(raw: r) } }
        rows = (o["rows"] as? [[String: Any]] ?? []).enumerated().map { i, r in
            RecRow(key: r["name"] as? String ?? "\(i)", title: r["title"] as? String ?? r["name"] as? String ?? "", ids: (r["ids"] as? [String] ?? []).filter { items[$0] != nil },
                   canAsk: r["canAsk"] as? Bool == true, pages: (r["pages"] as? NSNumber)?.intValue ?? 1,
                   maxPages: (r["maxPages"] as? NSNumber)?.intValue ?? (o["maxPages"] as? NSNumber)?.intValue ?? 10, count: r["count"] as? String)
        }
        note = (o["note"] as? String).flatMap { $0.isEmpty ? nil : $0 }; empty = (o["empty"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        refreshing = o["refreshing"] as? Bool == true; stale = o["stale"] as? Bool == true; troubled = o["troubled"] as? Bool == true
        maxPages = (o["maxPages"] as? NSNumber)?.intValue ?? 3
    }
    func row(_ k: String?) -> RecRow? { rows.first { $0.key == k } ?? rows.first }
}

/// "Mai multe": the details and their texts.
struct RecDetails {
    var d: [String: Any], meta: MetaParts, why: [(text: String, main: Bool)], blurb: String, name: String
    var whereLines: [(label: String, text: String?, items: [(name: String, color: String?)])], crew: [(label: String, text: String)], seasons: [(title: String, text: String)]
    var trailer: String?, stickKey: String?, src: SrcLine?, attrib: String?, similar: [Sugg]
    init?(_ any: Any?) {
        guard let o = any as? [String: Any], let ui = o["ui"] as? [String: Any] else { return nil }
        d = o["d"] as? [String: Any] ?? [:]
        meta = MetaParts(ui["meta"]); blurb = ui["blurb"] as? String ?? ""; name = ui["name"] as? String ?? ""
        why = (ui["why"] as? [[String: Any]] ?? []).map { ($0["text"] as? String ?? "", $0["main"] as? Bool == true) }
        whereLines = (ui["where"] as? [[String: Any]] ?? []).map { w in
            (w["label"] as? String ?? "", w["text"] as? String, (w["items"] as? [[String: Any]] ?? []).map { ($0["name"] as? String ?? "", $0["color"] as? String) })
        }
        crew = (ui["crew"] as? [[String: Any]] ?? []).map { ($0["label"] as? String ?? "", $0["text"] as? String ?? "") }
        seasons = (ui["seasons"] as? [[String: Any]] ?? []).map { ($0["title"] as? String ?? "", $0["text"] as? String ?? "") }
        trailer = ui["trailer"] as? String; stickKey = ui["stickKey"] as? String; src = SrcLine(ui["src"]); attrib = ui["attrib"] as? String
        similar = (o["similar"] as? [[String: Any]] ?? []).map { Sugg(raw: $0) }
    }
}

/// A string for the TV's code, or its null.
func orNull(_ s: String?) -> Any { if let s { return s }; return NSNull() }

/// The state of "Pentru tine", "Lista mea" and "Descoperă" for the profile on screen; the work is the TV's code
/// (JSCore). Kept while the app runs, so going back to a page shows it at once.
@MainActor
final class RecsModel: ObservableObject {
    static let shared = RecsModel()
    @Published private(set) var strings: [String: String] = [:]
    @Published private(set) var listCount = 0
    @Published var forYou: RecPage?
    /// "Statisticile tale" of the profile on screen (nil: nothing watched yet, or not read yet).
    @Published private(set) var stats: StatsPage?
    private var statsFor = ""
    @Published private(set) var forYouBusy = false
    @Published var list: [Sugg] = []
    @Published var listLoaded = false
    // Descoperă
    @Published private(set) var chips: [(key: String, label: String, color: String?, sep: Bool)] = []
    @Published private(set) var genres: [(key: String, name: String, filmsOnly: Bool)] = []
    @Published private(set) var genre: String?
    @Published private(set) var genreLabel = ""
    @Published var chip = "new"
    /// "Toate pe X": films and/or series, the order (labels from the TV's texts).
    @Published private(set) var allTypes: [(key: String, name: String)] = []
    @Published private(set) var allSorts: [(key: String, name: String)] = []
    @Published private(set) var allType = "all"
    @Published private(set) var allSort = "pop"
    @Published var disc: RecPage?
    @Published private(set) var discBusy = false
    @Published private(set) var moreBusy: String?
    @Published var toast: String?
    private var discGen = 0
    private var syncedLib = -1, syncedMeta = -1, syncedLang = "", forPid = ""

    /// A text of the TV's (webos/app/js/i18n.js) in the app's language.
    func t(_ k: String) -> String { strings[k] ?? k }
    func t(_ k: String, _ before: String) -> String { strings[k] ?? before }
    private var js: JSCore { JSCore.shared }

    /// Sends the library, the artwork lookups and the language to the TV's code when they changed.
    func sync(_ model: AppModel, _ meta: MetaService) async {
        let lang = AppLanguage.code
        if syncedLib != model.libraryVersion || syncedMeta != meta.byKey.count {
            syncedLib = model.libraryVersion; syncedMeta = meta.byKey.count
            var m = [String: TitleMeta](); for k in model.library.titles.keys { if let x = meta.meta(key: k) { m[k] = x } }
            js.setLibrary(model.library, meta: m)
        }
        if syncedLang != lang || strings.isEmpty {
            syncedLang = lang
            _ = try? await js.call("setLang", [lang])
            if let all = try? await js.call("strings") as? [String: Any], let s = all[lang] as? [String: Any] {
                strings = s.compactMapValues { $0 as? String }
            }
        }
        let pid = Self.pid(model)
        if pid != forPid { forPid = pid; forYou = nil; list = []; listLoaded = false; disc = nil; _ = try? await js.call("cancel") }   // another profile: its own pages
        await refreshCount(model)
    }
    static func pid(_ model: AppModel) -> String { model.profile?["profileId"] as? String ?? "" }
    private static func progress(_ model: AppModel) -> [String: Any] { JSON.data(model.progress) != nil ? model.progress : [:] }
    func refreshCount(_ model: AppModel) async {
        if let n = try? await js.call("listCount", [Self.pid(model)]) as? NSNumber { listCount = n.intValue }
    }
    private static func cancelled(_ e: Error) -> Bool { (e as? JSCore.Failure)?.code == "HH_CANCELLED" }

    // MARK: Pentru tine
    /// Shows the kept page, and works it out again when it is old (or when pulled down). An answer for a profile that is
    /// no longer on screen is dropped.
    func openForYou(_ model: AppModel, force: Bool = false) async {
        let pid = Self.pid(model), pr = Self.progress(model)
        guard !pid.isEmpty else { return }
        var stale = true
        if let r = try? await js.call("forYouCached", [pid, pr]) as? [String: Any], Self.pid(model) == pid {
            if let p = RecPage(r["page"]) { forYou = p }
            stale = r["stale"] as? Bool ?? true
        }
        guard force || stale || forYou == nil, busyFor != pid else { return }
        busyFor = pid; forYouBusy = true
        defer { if busyFor == pid { busyFor = nil; forYouBusy = false } }
        do { if let p = RecPage(try await js.call("forYouCompute", [pid, pr])), Self.pid(model) == pid { forYou = p } }
        catch { if !Self.cancelled(error) && forYou == nil && Self.pid(model) == pid { var p = RecPage(["items": [String: Any](), "rows": [Any]()] as [String: Any])!; p.empty = Redact.redact(error.localizedDescription); forYou = p } }
        await refreshCount(model)
    }
    private var busyFor: String?

    // MARK: Statisticile tale
    /// What was read last time at once, then the stick again (what this iPhone played and did not write yet goes first).
    func openStats(_ model: AppModel) async {
        let pid = Self.pid(model), pr = Self.progress(model)
        guard !pid.isEmpty else { return }
        if statsFor != pid { stats = nil; statsFor = pid }
        if let p = StatsPage(try? await js.call("statsCached", [pid, pr])), Self.pid(model) == pid { stats = p }
        if let p = StatsPage(try? await js.call("statsFresh", [pid, pr])), Self.pid(model) == pid { stats = p }
    }

    // MARK: the list
    func loadList(_ model: AppModel, refresh: Bool = true) async {
        let pid = Self.pid(model)
        if let names = try? await js.call("arrived", [pid]) as? [String], !names.isEmpty {
            toast = t("arrivedOnStick").replacingOccurrences(of: "{name}", with: names.joined(separator: ", "))
        }
        do {
            let l = try await js.call("myList", [pid]) as? [[String: Any]] ?? []
            if Self.pid(model) == pid { list = l.map { Sugg(raw: $0) } }
        } catch { Diagnostics.shared.log("Lista mea: \(error.localizedDescription)") }
        listLoaded = true
        await refreshCount(model)
        guard refresh else { return }
        _ = try? await js.call("myListRefresh", [pid])   // the stick's list (the TV's adds) and English names
        if let l = try? await js.call("myList", [pid]) as? [[String: Any]], Self.pid(model) == pid { list = l.map { Sugg(raw: $0) } }
        await refreshCount(model)
    }
    /// Adaugă în listă / Scoate din listă. from: where the add counts as made (the TV's fromFor).
    func toggleList(_ c: Sugg, _ model: AppModel, parent: String? = nil, via: String? = nil, query: String? = nil) async -> Bool {
        let pid = Self.pid(model)
        if (try? await js.call("inList", [pid, c.id]) as? Bool) == true {
            if let n = try? await js.call("remove", [pid, c.id]) as? NSNumber { listCount = n.intValue }
            show(t("removedFromList").replacingOccurrences(of: "{name}", with: c.name)); mark(c.id, false); return false
        }
        let from = try? await js.call("fromFor", [c.bare, orNull(parent), orNull(via), orNull(query)])
        if let n = try? await js.call("add", [pid, c.bare, from ?? NSNull()]) as? NSNumber { listCount = n.intValue }
        show(t("addedToList").replacingOccurrences(of: "{name}", with: c.name)); mark(c.id, true); return true
    }
    func inList(_ id: String, _ model: AppModel) async -> Bool { (try? await js.call("inList", [Self.pid(model), id]) as? Bool) == true }
    func nope(_ c: Sugg, _ model: AppModel) async {
        if let n = try? await js.call("nope", [Self.pid(model), c.bare]) as? NSNumber { listCount = n.intValue }
        func drop(_ p: inout RecPage?) {
            guard var x = p else { return }
            x.items[c.id] = nil
            x.rows = x.rows.map { RecRow(key: $0.key, title: $0.title, ids: $0.ids.filter { $0 != c.id }, canAsk: $0.canAsk, pages: $0.pages, maxPages: $0.maxPages, count: $0.count) }.filter { !$0.ids.isEmpty }
            p = x
        }
        withAnimation { drop(&forYou); drop(&disc); list.removeAll { $0.id == c.id } }
    }
    func removeFromList(_ c: Sugg, _ model: AppModel) async {
        if let n = try? await js.call("remove", [Self.pid(model), c.id]) as? NSNumber { listCount = n.intValue }
        withAnimation { list.removeAll { $0.id == c.id } }; mark(c.id, false)
    }
    /// The "în listă" mark on every page that shows this title.
    private func mark(_ id: String, _ on: Bool) {
        if let c = forYou?.items[id] { forYou?.items[id] = c.with(inList: on) }
        if let c = disc?.items[id] { disc?.items[id] = c.with(inList: on) }
        if !on { list.removeAll { $0.id == id } }
    }
    func show(_ s: String) {
        toast = s
        Task { try? await Task.sleep(for: .seconds(3)); if toast == s { toast = nil } }
    }
    func details(_ c: Sugg, _ model: AppModel) async throws -> RecDetails? { RecDetails(try await js.call("details", [Self.pid(model), c.bare])) }
    /// The trailer of a title on the stick (TMDB, or AniList for anime); nil when none was found.
    func stickTrailer(_ titleKey: String) async throws -> String? {
        let token = UUID().uuidString
        return try await withTaskCancellationHandler {
            try await js.call("stickTrailer", [titleKey, token]) as? String
        } onCancel: { Task { _ = try? await JSCore.shared.call("cancelToken", [token]) } }
    }

    // MARK: Descoperă
    func setupDiscover() async {
        guard let o = try? await js.call("discSetup") as? [String: Any] else { return }
        chips = (o["chips"] as? [[String: Any]] ?? []).map { ($0["key"] as? String ?? "", $0["label"] as? String ?? "", $0["color"] as? String, $0["sep"] as? Bool == true) }
        genres = (o["genres"] as? [[String: Any]] ?? []).map { ($0["key"] as? String ?? "", $0["name"] as? String ?? "", $0["filmsOnly"] as? Bool == true) }
        genre = o["genre"] as? String; genreLabel = o["genreLabel"] as? String ?? ""
        if let c = o["chip"] as? String, !c.isEmpty, disc == nil { chip = c }
        allTypes = (o["allTypes"] as? [[String: Any]] ?? []).map { ($0["key"] as? String ?? "", $0["name"] as? String ?? "") }
        allSorts = (o["allSorts"] as? [[String: Any]] ?? []).map { ($0["key"] as? String ?? "", $0["name"] as? String ?? "") }
        allType = o["allType"] as? String ?? "all"; allSort = o["allSort"] as? String ?? "pop"
    }
    /// keep: the page on screen stays while the new one is asked for ("Toate": another order or type).
    func openDiscover(_ model: AppModel, chip k: String? = nil, force: Bool = false, keep: Bool = false) async {
        if let k { chip = k }
        let pid = Self.pid(model), want = chip
        discGen += 1; let gen = discGen
        func current() -> Bool { gen == discGen && Self.pid(model) == pid }
        let cached = RecPage(try? await js.call("discCached", [pid, want]))
        if current(), cached != nil || !keep { disc = cached }
        guard current(), force || cached == nil || cached!.stale || cached!.troubled else { if gen == discGen { discBusy = false }; return }
        discBusy = true
        defer { if gen == discGen { discBusy = false } }   // the newest call decides the spinner
        do { let p = RecPage(try await js.call("discLoad", [pid, want])); if current(), let p { disc = p } }
        catch { if !Self.cancelled(error), current(), disc == nil { var p = RecPage(["items": [String: Any](), "rows": [Any]()] as [String: Any])!; p.empty = Redact.redact(error.localizedDescription); disc = p } }
    }
    func setGenre(_ k: String?, _ model: AppModel) async {
        _ = try? await js.call("setGenre", [orNull(k)])
        await setupDiscover()
        await openDiscover(model, force: true)
    }
    /// "Toate pe X": another type (all|movie|tv) or order (pop|new|top|az); nil keeps that one.
    func setAll(type: String? = nil, sort: String? = nil, _ model: AppModel) async {
        if let o = try? await js.call("setAll", [orNull(type), orNull(sort)]) as? [String: Any] {
            allType = o["type"] as? String ?? allType; allSort = o["sort"] as? String ?? allSort
        }
        await openDiscover(model, keep: true)
    }
    func loadMore(_ row: String, _ model: AppModel) async {
        guard moreBusy == nil else { return }
        moreBusy = row
        defer { moreBusy = nil }
        let want = chip
        if let v = try? await js.call("discMore", [Self.pid(model), want, row]), let p = RecPage(v), want == chip { disc = p }
    }
}
