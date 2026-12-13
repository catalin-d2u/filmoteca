import SwiftUI
import HouseholdCore

// MARK: - "Caută" (2026-12-13, variant B: a magnifier at the top, next to the profile)
//
// The TV's own search (core/src/search.js, webos/app/js/search.js, tools/ios-js/after.js search*): the stick's titles
// as the letters are typed, what TMDB has (not on the stick) a moment after the typing stops, with the service it is on
// in Romania, the last searches and the popular titles before anything is typed.

/// The magnifier in the headers (Acasă, Pentru tine, Descoperă, Lista mea).
struct SearchButton: View {
    var body: some View {
        NavigationLink { SearchView().environmentObject(RecsModel.shared) } label: {
            Image(systemName: "magnifyingglass").font(.system(size: 16, weight: .bold)).foregroundStyle(.white)
                .frame(width: 38, height: 38).background { GlassCapsule() }
                .overlay(Circle().strokeBorder(.white.opacity(0.18), lineWidth: 1))
                .shadow(color: .black.opacity(0.45), radius: 8, y: 2)
        }
        .accessibilityLabel(RecsModel.shared.t("srTitle", L("Caută", "Search")))
    }
}

/// A title on the stick that matches, with its "Anime · 2022" line.
struct StickHit: Identifiable { let title: Title; let sub: String; var id: String { title.key } }

struct SearchView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @ObservedObject var recs = RecsModel.shared
    @Environment(\.dismiss) var dismiss
    @Environment(\.horizontalSizeClass) var hsc
    @FocusState private var typing: Bool
    var initial = ""                            // demo screenshots only: the text already typed
    @State private var query = ""
    @State private var stick: [StickHit] = []
    @State private var net: [Sugg]? = nil          // nil: TMDB not answered yet for this text
    @State private var note: String? = nil
    @State private var empty = ""
    @State private var recent: [String] = []
    @State private var popular: [Sugg] = []
    @State private var gen = 0
    private var js: JSCore { JSCore.shared }
    private var pid: String { RecsModel.pid(model) }
    private var text: String { query.trimmingCharacters(in: .whitespaces) }
    private var hasText: Bool { text.rangeOfCharacter(from: .alphanumerics) != nil }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField(recs.t("srType", L("Scrie un titlu…", "Type a title…")), text: $query)
                        .focused($typing).submitLabel(.search).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .onSubmit { Task { gen += 1; await askNet() } }   // a new number: the call waiting for the pause is dropped
                    if !query.isEmpty {
                        Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }.buttonStyle(.plain)
                            .accessibilityLabel(recs.t("srClear", L("Golește", "Clear")))
                    }
                }
                .padding(.horizontal, 12).frame(height: 40)
                .background(Color.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                Button(recs.t("cancel", L("Renunță", "Cancel"))) { dismiss() }.foregroundStyle(Theme.accent)
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 6) {
                    if hasText { results } else { start }
                }
                .padding(.bottom, 40)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Theme.bg.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .onAppear { if query.isEmpty && !initial.isEmpty { query = initial }; typing = query.isEmpty }
        .task { await loadStart() }
        .onChange(of: query) { _, _ in Task { await changed() } }
    }

    // MARK: before typing

    @ViewBuilder var start: some View {
        if !recent.isEmpty {
            section(recs.t("srRecent", L("Căutate recent", "Recent searches")))
            ForEach(recent, id: \.self) { r in
                Button { query = r; typing = false } label: {
                    HStack(spacing: 10) { Image(systemName: "clock.arrow.circlepath").foregroundStyle(.secondary); Text(r).foregroundStyle(.white); Spacer() }
                        .padding(.horizontal, 16).frame(height: 38).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        }
        if !popular.isEmpty {
            section(recs.t("srPopular", L("Populare săptămâna asta", "Popular this week")))
            ForEach(popular) { c in netRow(c) }
        }
    }

    // MARK: results

    @ViewBuilder var results: some View {
        section(recs.t("srOnStick", L("Pe stick", "On the stick")))
        if stick.isEmpty {
            Text(recs.t("srNothingStick", L("Nimic pe stick cu „{q}”.", "Nothing on the stick for “{q}”.")).replacingOccurrences(of: "{q}", with: text))
                .font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 16)
        }
        ForEach(stick) { s in
            NavigationLink { TitleDetailView(title: s.title) } label: { stickRow(s.title, s.sub) }
                .buttonStyle(.plain).simultaneousGesture(TapGesture().onEnded { remember() })
        }
        section(recs.t("srNotOnStick", L("Nu e pe stick", "Not on the stick")))
        if let net {
            if net.isEmpty { Text(note ?? empty).font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 16) }
            else if let note { Text(note).font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 16) }
            ForEach(net) { c in netRow(c) }
        } else {
            HStack(spacing: 8) { ProgressView().tint(.white); Text(recs.t("srLooking", L("Caut pe TMDB…", "Searching TMDB…"))).font(.footnote).foregroundStyle(.secondary) }
                .padding(.horizontal, 16)
        }
    }

    func section(_ t: String) -> some View {
        Text(t).font(.headline).padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 2)
    }
    func stickRow(_ t: Title, _ sub: String) -> some View {
        let m = meta.meta(t)
        return HStack(spacing: 12) {
            ArtImage(url: m?.poster) { ArtPlaceholder(title: t.title, seed: t.key, showTitle: false) }
                .frame(width: 44, height: 66).clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(m?.name ?? t.title).font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                Text(sub).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            Image(systemName: "play.fill").font(.system(size: 13, weight: .bold)).foregroundStyle(.black)
                .frame(width: 32, height: 32).background(Theme.seen, in: Circle())
        }
        .padding(.horizontal, 16).padding(.vertical, 4).contentShape(Rectangle())
    }
    func netRow(_ c: Sugg) -> some View {
        NavigationLink { RecDetailView(c: c, query: hasText ? text : nil).environmentObject(RecsModel.shared) } label: {
            HStack(spacing: 12) {
                ArtImage(url: c.poster, share: false) { ArtPlaceholder(title: c.name, seed: c.id, showTitle: false) }
                    .frame(width: 44, height: 66).clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(c.name).font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                    Text(c.sub).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    if let p = c.prov, !p.name.isEmpty {
                        HStack(spacing: 5) { Circle().fill(color(p.color ?? "#9aa3b5")).frame(width: 7, height: 7); Text(p.name) }
                            .font(.caption2.weight(.semibold)).foregroundStyle(.white.opacity(0.85))
                    }
                }
                Spacer()
                if c.inList { Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.accent).frame(width: 32, height: 32) }
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 16).padding(.vertical, 4).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .simultaneousGesture(TapGesture().onEnded { remember() })
        .contextMenu { RecMenu(c: c).environmentObject(RecsModel.shared) }
    }

    // MARK: work

    func remember() {
        guard hasText else { return }
        let q = text, p = pid
        Task { if let l = try? await js.call("searchRemember", [p, q]) as? [String] { recent = l } }
    }
    func loadStart() async {
        if let l = try? await js.call("searchRecent", [pid]) as? [String] { recent = l }
        if hasText { await changed() }
        if let l = try? await js.call("searchPopular", [pid]) as? [[String: Any]] { popular = l.map { Sugg(raw: $0) } }
        // the service of the first popular titles too (as on the TV)
        for c in popular.prefix(6) where c.prov == nil {
            guard let w = try? await js.call("searchWhere", [pid, c.id]) as? [String: Any], let i = popular.firstIndex(where: { $0.id == c.id }) else { continue }
            var r = popular[i].raw, u = popular[i].ui; u["prov"] = w; r["ui"] = u; popular[i] = Sugg(raw: r)
        }
    }
    /// The stick at once; TMDB's kept answer at once too, else asked after a pause in the typing.
    func changed() async {
        gen += 1
        let g = gen, q = text
        guard hasText else { stick = []; net = nil; note = nil; return }
        if let l = try? await js.call("searchStick", [q]) as? [[String: Any]], g == gen {
            stick = l.compactMap { o in (o["key"] as? String).flatMap { model.library.titles[$0] }.map { StickHit(title: $0, sub: o["sub"] as? String ?? "") } }
        }
        let kept = try? await js.call("searchCached", [pid, q]) as? [String: Any]
        guard g == gen else { return }
        if let kept { show(kept); await providers(g); return }
        net = nil
        try? await Task.sleep(for: .milliseconds(450))
        guard g == gen else { return }
        await askNet()
    }
    func askNet() async {
        guard hasText else { return }
        let g = gen, q = text
        if let page = try? await js.call("searchNet", [pid, q]) as? [String: Any], g == gen { show(page); await providers(g) }
    }
    func show(_ page: [String: Any]) {
        net = (page["items"] as? [[String: Any]] ?? []).map { Sugg(raw: $0) }
        note = page["note"] as? String; empty = page["empty"] as? String ?? ""
    }
    /// The service of the first titles from TMDB, put on their rows as the answers come.
    func providers(_ g: Int) async {
        guard let list = net else { return }
        for c in list.prefix(12) where c.prov == nil {
            guard g == gen else { return }
            guard let w = try? await js.call("searchWhere", [pid, c.id]) as? [String: Any], g == gen, var cur = net,
                  let i = cur.firstIndex(where: { $0.id == c.id }) else { continue }
            var r = cur[i].raw, u = cur[i].ui; u["prov"] = w; r["ui"] = u; cur[i] = Sugg(raw: r); net = cur
        }
    }
}
