import SwiftUI
import HouseholdCore

// MARK: - The tabs (iPhone: a bar at the bottom; iPad: a bar on the side), as chosen on 2026-12-01 (mockup A)

enum MainTab: String, CaseIterable, Identifiable {
    case home, forYou, discover, myList, downloads
    var id: String { rawValue }
    var icon: String { ["home": "house.fill", "forYou": "sparkles", "discover": "safari", "myList": "text.badge.plus", "downloads": "arrow.down.to.line"][rawValue]! }
    @MainActor func name(_ r: RecsModel) -> String {
        switch self {   // the TV's words once its code is loaded, the same words before
        case .home: return r.t("home", L("Acasă", "Home")); case .forYou: return r.t("forYou", L("Pentru tine", "For you"))
        case .discover: return r.t("discoverTab", L("Descoperă", "Discover")); case .myList: return r.t("myList", L("Lista mea", "My list"))
        case .downloads: return L("Descărcate", "Downloads")
        }
    }
}

struct MainTabs: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @StateObject var recs = RecsModel.shared
    @ObservedObject private var downloads = DownloadCenter.shared
    @Environment(\.horizontalSizeClass) var hsc
    @State var tab: MainTab = MainTabs.demoTab
    @State private var demoDetail = false

    var body: some View {
        Group {
            // the same bar at the bottom on iPhone and iPad, upright and sideways (the user's wish, 2026-12-01)
                TabView(selection: $tab) {
                    ForEach(MainTab.allCases) { t in
                        page(t)
                            .environment(\.horizontalSizeClass, hsc)   // the pages keep the real width class
                            .tabItem { Label(t.name(recs), systemImage: t.icon) }
                            .badge(t == .myList ? recs.listCount : t == .downloads ? downloads.ready.count : 0)
                            .tag(t)
                    }
                }
                .toolbarBackground(.visible, for: .tabBar)
                .toolbarBackground(Theme.bg.opacity(0.92), for: .tabBar)
                // iPadOS 18 puts a TabView's tabs at the top on iPad; as compact it keeps the bar at the bottom
                .environment(\.horizontalSizeClass, .compact)
        }
        .toolbar(.hidden, for: .navigationBar)
        .environmentObject(recs)
        // demo screen "recdetail": a suggestion's page pushed on the app's stack, as a tap on a card does (it needs
        // RecsModel from the app's root: the pushed page does not see what the tabs were given)
        .navigationDestination(isPresented: $demoDetail) {
            RecDetailView(c: Sugg(raw: ["id": "tm603", "src": "tmdb", "type": "movie", "tmdbId": 603, "name": "The Matrix", "year": 1999, "kind": "movie",
                                        "ui": ["sub": "SF", "meta": ["years": "1999", "rest": ["SF"]] as [String: Any]] as [String: Any]]))
        }
        .task { if AppModel.demoScreen == "recdetail" { try? await Task.sleep(for: .seconds(4)); demoDetail = true } }
        .overlay(alignment: .bottom) {
            if let t = recs.toast {
                Text(t).font(.footnote.weight(.semibold)).foregroundStyle(.white).multilineTextAlignment(.center)
                    .padding(.horizontal, 16).padding(.vertical, 11).background { GlassCapsule() }
                    .overlay(Capsule().strokeBorder(Theme.accent.opacity(0.5), lineWidth: 1))
                    .padding(.horizontal, 20).padding(.bottom, hsc == .regular ? 30 : 64)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .onTapGesture { recs.toast = nil }
            }
        }
        .animation(.easeOut(duration: 0.2), value: recs.toast)
        .task(id: "\(model.libraryVersion)|\(meta.byKey.count)|\(model.profile?["profileId"] as? String ?? "")") { await recs.sync(model, meta) }
    }

    @ViewBuilder func page(_ t: MainTab) -> some View {
        switch t {
        case .home: HomeView()
        case .forYou: ForYouView()
        case .discover: DiscoverView()
        case .myList: MyListView()
        case .downloads: DownloadsView()
        }
    }

    static var demoTab: MainTab {
        // on the road with something downloaded: straight to what plays there
        if !AppModel.isDemo, Reach.shared.away, !DownloadCenter.shared.ready.isEmpty { return .downloads }
        switch AppModel.demoScreen { case "downloads": return .downloads; case "foryou": return .forYou; case "discover", "cinema", "cinemasoon", "cinemafilm": return .discover; case "mylist": return .myList; default: return .home }
    }
}

/// The amber FILMOTECA name on its dark pill (the same as on Acasă).
struct BrandPill: View {
    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "play.rectangle.fill").font(.system(size: 14, weight: .bold))
            Text("FILMOTECA").font(.system(size: 16, weight: .black)).tracking(2.4)
        }
        .foregroundStyle(Theme.accent)
        .padding(.horizontal, 14).frame(height: 38)
        .background { GlassCapsule() }
        .overlay(Capsule().strokeBorder(Theme.accent.opacity(0.4), lineWidth: 1))
        .accessibilityAddTraits(.isHeader)
    }
}

/// The top of Pentru tine, Descoperă and Lista mea: the name, the profile, and the page's title.
struct TabHeader: View {
    let title: String
    @EnvironmentObject var model: AppModel
    @Environment(\.horizontalSizeClass) var hsc
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if true {
                HStack {
                    BrandPill()
                    Spacer()
                    SearchButton()
                    Menu {
                        Button { model.profile = nil } label: { Label(L("Schimbă profilul", "Switch profile"), systemImage: "person.2") }
                    } label: {
                        HStack(spacing: 8) {
                            AvatarSquare(face: model.profile?["avatar"] as? String, tint: color(model.profile?["color"] as? String), size: 28)
                            Text(model.profile?["name"] as? String ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                        }
                        .padding(.leading, 4).padding(.trailing, 12).frame(height: 36).background { GlassCapsule() }
                    }
                }
            }
            Text(title).font(.system(size: hsc == .regular ? 40 : 30, weight: .heavy))
        }
        .padding(.horizontal, 18).padding(.top, 6)
    }
}

/// Opens a YouTube trailer: the YouTube app when it is installed, else the browser.
@MainActor func openTrailer(_ key: String) {
    guard let u = URL(string: "https://www.youtube.com/watch?v=\(key.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? key)") else { return }
    UIApplication.shared.open(u)
}

// MARK: - Cards

struct RecCard: View {
    let c: Sugg
    let width: CGFloat
    var showSub = true
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            ArtImage(url: c.poster, share: false) { ArtPlaceholder(title: c.name, seed: c.id) }
                .frame(width: width, height: width * 1.5)
                .overlay(alignment: .topLeading) {
                    if let p = c.prov, !p.name.isEmpty {
                        HStack(spacing: 4) { Circle().fill(color(p.color ?? "#ffffff")).frame(width: 6, height: 6); Text(p.name).lineLimit(1) }
                            .font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
                            .padding(.horizontal, 6).frame(height: 18).background(.black.opacity(0.72), in: RoundedRectangle(cornerRadius: 5)).padding(5)
                    } else if let pct = c.pct {
                        Text("\(pct)%").font(.system(size: 11, weight: .heavy)).foregroundStyle(.black)
                            .padding(.horizontal, 6).frame(height: 18).background(Theme.seen, in: RoundedRectangle(cornerRadius: 5)).padding(5)
                    }
                }
                .overlay(alignment: .bottomLeading) {
                    VStack(alignment: .leading, spacing: 3) {
                        if c.inList { Label(RecsModel.shared.t("inList"), systemImage: "checkmark").font(.system(size: 10, weight: .bold)).labelStyle(.titleAndIcon) }
                        if c.stickKey != nil { Label(L("pe stick", "on the stick"), systemImage: "externaldrive.fill").font(.system(size: 10, weight: .bold)) }
                        if let d = c.date, c.cine == nil { Text(d).font(.system(size: 10, weight: .bold)) }
                        if let k = c.cine, !k.soon { CineDots(colors: k.dots, size: 7).padding(.vertical, 1) }
                    }
                    .foregroundStyle(.white).padding(5)
                    .background(c.inList || c.stickKey != nil || (c.date != nil && c.cine == nil) || c.cine?.soon == false ? Color.black.opacity(0.65) : Color.clear, in: RoundedRectangle(cornerRadius: 5)).padding(5)
                }
                .overlay(alignment: .topTrailing) {
                    if let d = c.date, c.cine != nil {   // when it comes to cinemas
                        Text(d).font(.system(size: 11, weight: .heavy)).foregroundStyle(.black)
                            .padding(.horizontal, 6).frame(height: 18).background(color("#5fb0ff"), in: RoundedRectangle(cornerRadius: 5)).padding(5)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.stroke))
            Text(c.name).font(.caption.weight(.semibold)).foregroundStyle(.white.opacity(0.9)).lineLimit(1)
            if showSub { Text(c.sub).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
        }
        .frame(width: width, alignment: .leading)
    }
}

/// The context menu of a suggestion: the list, "Nu mă interesează".
struct RecMenu: View {
    let c: Sugg
    var parent: String? = nil, via: String? = nil
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var recs: RecsModel
    var body: some View {
        Button { Task { _ = await recs.toggleList(c, model, parent: parent, via: via) } } label: {
            Label(c.inList ? recs.t("removeFromList") : recs.t("addToList"), systemImage: c.inList ? "checkmark" : "plus")
        }
        Button(role: .destructive) { Task { await recs.nope(c, model) } } label: { Label(recs.t("notInterested"), systemImage: "hand.thumbsdown") }
    }
}

/// A big picture with a title, a line, chips and the buttons (Pentru tine's first suggestion, Descoperă's cover).
struct RecCover: View {
    let c: Sugg
    var via: String? = nil
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var recs: RecsModel
    @Environment(\.horizontalSizeClass) var hsc
    @State private var trailerBusy = false
    var body: some View {
        let regular = hsc == .regular
        ZStack(alignment: .bottomLeading) {
            ArtImage(url: regular ? (c.backdrop ?? c.poster) : (c.poster ?? c.backdrop), share: false) { ArtPlaceholder(title: "", seed: c.id, showTitle: false) }
                .frame(height: regular ? 480 : 470).frame(maxWidth: .infinity).clipped()
            LinearGradient(stops: [.init(color: .clear, location: 0.3), .init(color: Theme.bg.opacity(0.85), location: 0.75), .init(color: Theme.bg, location: 1)], startPoint: .top, endPoint: .bottom)
            VStack(alignment: .leading, spacing: 9) {
                if let s = c.src {
                    HStack(spacing: 6) {
                        if s.colors.isEmpty {
                            Circle().fill(s.stick ? Theme.seen : color(s.color ?? "#f5a93a")).frame(width: 7, height: 7)
                            Text(s.text).lineLimit(1)
                        } else {
                            Text(s.text).lineLimit(1); CineDots(colors: s.colors, size: 7)
                            if !s.tail.isEmpty { Text(s.tail).lineLimit(1) }
                        }
                    }
                    .font(.caption.weight(.semibold)).foregroundStyle(s.soon ? Theme.accent : .white)
                    .padding(.horizontal, 9).frame(height: 24).background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 6))
                }
                Text(c.name).font(.system(size: regular ? 40 : 30, weight: .heavy)).lineLimit(2).shadow(radius: 8)
                if let m = c.meta.text { m.font(.footnote).foregroundStyle(.white.opacity(0.8)).lineLimit(2) }
                if !c.why.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(Array(c.why.enumerated()), id: \.offset) { _, w in
                                Text(w.text).font(.caption2.weight(.semibold)).foregroundStyle(w.main ? Theme.accent : .white.opacity(0.85))
                                    .padding(.horizontal, 8).frame(height: 22)
                                    .background(w.main ? Theme.accent.opacity(0.16) : .white.opacity(0.1), in: RoundedRectangle(cornerRadius: 6))
                                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(w.main ? Theme.accent.opacity(0.5) : .clear))
                            }
                        }
                    }
                }
                if let k = c.cine, !k.next.isEmpty {
                    Text(regular ? k.nextAll : k.next).font(.footnote.weight(.semibold)).foregroundStyle(Theme.accent).lineLimit(2)
                }
                if let k = c.cine, !k.soon { cineButtons } else {
                HStack(spacing: 10) {
                    if let k = c.stickKey, let t = model.library.titles[k] {
                        NavigationLink { TitleDetailView(title: t) } label: { Label(recs.t("openOnStick"), systemImage: "play.fill") }.buttonStyle(PrimaryButtonStyle())
                    } else {
                        Button { Task { _ = await recs.toggleList(c, model, via: via) } } label: {
                            Label(c.inList ? recs.t("inList") : recs.t("addToList"), systemImage: c.inList ? "checkmark" : "plus")
                        }.buttonStyle(PrimaryButtonStyle())
                    }
                    NavigationLink { RecDetailView(c: c, via: via) } label: { Label(recs.t("more"), systemImage: "info.circle") }.buttonStyle(SecondaryButtonStyle())
                    Button { trailer() } label: {
                        Group { if trailerBusy { ProgressView().tint(.white) } else { Image(systemName: "play.fill") } }.frame(width: 20, height: 20)
                    }
                    .buttonStyle(SecondaryButtonStyle()).accessibilityLabel(recs.t("trailer"))
                }
                .lineLimit(1).minimumScaleFactor(0.7).padding(.top, 4)
                }
            }
            .padding(.horizontal, 18).padding(.bottom, 14)
        }
        .clipped()
        .contentShape(Rectangle())   // touches only inside the cover, never on the rows around it
        .contextMenu { RecMenu(c: c, via: via) }
    }
    /// A film playing in Craiova: its hours, the trailer, the list.
    var cineButtons: some View {
        HStack(spacing: 10) {
            NavigationLink { CinemaFilmView(c: c, via: via) } label: { Label(recs.t("cineProgram"), systemImage: "ticket.fill") }.buttonStyle(PrimaryButtonStyle())
            Button { trailer() } label: {
                Group { if trailerBusy { ProgressView().tint(.white) } else { Image(systemName: "play.fill") } }.frame(width: 20, height: 20)
            }
            .buttonStyle(SecondaryButtonStyle()).accessibilityLabel(recs.t("trailer"))
            if let k = c.stickKey, let t = model.library.titles[k] {
                NavigationLink { TitleDetailView(title: t) } label: { Image(systemName: "externaldrive.fill").frame(width: 20, height: 20) }
                    .buttonStyle(SecondaryButtonStyle()).accessibilityLabel(recs.t("openOnStick"))
            } else {
                Button { Task { _ = await recs.toggleList(c, model, via: via) } } label: { Label(L("Listă", "List"), systemImage: c.inList ? "checkmark" : "plus") }
                    .buttonStyle(SecondaryButtonStyle()).accessibilityLabel(c.inList ? recs.t("removeFromList") : recs.t("addToList"))
            }
        }
        .lineLimit(1).minimumScaleFactor(0.8).padding(.top, 4)
    }
    func trailer() {
        if let k = c.cine?.trailer { openTrailer(k); return }
        guard !trailerBusy else { return }
        trailerBusy = true
        Task {
            let d = try? await recs.details(c, model)
            trailerBusy = false
            if let k = d?.trailer { openTrailer(k) } else { recs.show(L("Nu am găsit un trailer.", "No trailer found.")) }
        }
    }
}

// MARK: - Pentru tine

struct ForYouView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var recs: RecsModel
    @Environment(\.horizontalSizeClass) var hsc
    var body: some View {
        let width: CGFloat = hsc == .regular ? 150 : 112
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    TabHeader(title: MainTab.forYou.name(recs))
                    if let p = recs.forYou {
                        if let n = p.note { Text(n).font(.footnote).foregroundStyle(.orange).padding(.horizontal, 18) }
                        if let first = p.rows.first?.ids.first, let c = p.items[first] { RecCover(c: c) }
                        if let s = recs.stats { StatsRowView(page: s) }   // "Statisticile tale", under the first suggestion
                        ForEach(p.rows) { row in
                            RowView(name: row.title) {
                                ForEach(row.ids, id: \.self) { id in
                                    if let c = p.items[id] {
                                        NavigationLink { RecDetailView(c: c) } label: { RecCard(c: c, width: width) }
                                            .buttonStyle(CardButtonStyle()).contextMenu { RecMenu(c: c) }
                                    }
                                }
                            }
                        }
                        if let e = p.empty { message(e) }
                    }
                    if recs.forYou == nil, let s = recs.stats { StatsRowView(page: s) }
                    if recs.forYouBusy { busy(recs.forYou == nil ? recs.t("searchingRecs") : recs.t("refreshingRecs")) }
                }
                .padding(.bottom, 30)
            }
            .refreshable { async let s: Void = recs.openStats(model); await recs.openForYou(model, force: true); await s }
        }
        .task { await recs.openStats(model) }
        .task { await recs.openForYou(model) }
    }
    func message(_ s: String) -> some View {
        Text(s).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.horizontal, 30).padding(.top, 40)
    }
    func busy(_ s: String) -> some View {
        HStack(spacing: 10) { ProgressView().tint(.white); Text(s).font(.footnote).foregroundStyle(.secondary) }.frame(maxWidth: .infinity).padding(.top, 30)
    }
}

// MARK: - Mai multe

struct RecDetailView: View {
    let c: Sugg
    var parent: String? = nil
    var via: String? = nil
    /// Opened from "Caută": an add counts as found by this text.
    var query: String? = nil
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var recs: RecsModel
    @Environment(\.horizontalSizeClass) var hsc
    @Environment(\.dismiss) var dismiss
    @State private var d: RecDetails?
    @State private var failed: String?
    @State private var inList = false
    var body: some View {
        let regular = hsc == .regular
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ZStack(alignment: .bottom) {
                    ArtImage(url: c.backdrop ?? c.poster, share: false) { ArtPlaceholder(title: "", seed: c.id, showTitle: false) }
                        .frame(height: regular ? 420 : 280).frame(maxWidth: .infinity).clipped()
                    LinearGradient(colors: [.clear, Theme.bg], startPoint: .center, endPoint: .bottom)
                }
                VStack(alignment: .leading, spacing: 13) {
                    if let s = d?.src ?? c.src { Text(s.whole).font(.caption.weight(.semibold)).foregroundStyle(s.soon ? AnyShapeStyle(Theme.accent) : AnyShapeStyle(.secondary)) }
                    Text(d?.name.isEmpty == false ? d!.name : c.name).font(.system(size: regular ? 38 : 28, weight: .heavy))
                    if let m = (d?.meta ?? c.meta).text { m.font(.subheadline).foregroundStyle(.secondary) }
                    if let k = d?.stickKey ?? c.stickKey, let t = model.library.titles[k] {
                        NavigationLink { TitleDetailView(title: t) } label: { Label(recs.t("openOnStick"), systemImage: "play.fill").frame(maxWidth: .infinity) }
                            .buttonStyle(PrimaryButtonStyle(fullWidth: true))
                    } else {
                        Button { Task { inList = await recs.toggleList(c, model, parent: parent, via: via, query: query) } } label: {
                            Label(inList ? recs.t("removeFromList") : recs.t("addToList"), systemImage: inList ? "checkmark" : "plus").frame(maxWidth: .infinity)
                        }.buttonStyle(PrimaryButtonStyle(fullWidth: true))
                    }
                    if let k = d?.trailer {
                        Button { openTrailer(k) } label: { Label(recs.t("trailer"), systemImage: "play.rectangle").frame(maxWidth: .infinity) }
                            .buttonStyle(SecondaryButtonStyle(fullWidth: true))
                    }
                    Button { Task { await recs.nope(c, model); dismiss() } } label: { Label(recs.t("notInterested"), systemImage: "hand.thumbsdown") }
                        .font(.subheadline.weight(.semibold)).foregroundStyle(.white.opacity(0.8)).buttonStyle(.plain)
                    let blurb = d?.blurb ?? c.blurb
                    if !blurb.isEmpty { Text(blurb).font(.callout).foregroundStyle(.white.opacity(0.85)) }
                    if let d {
                        ForEach(Array(d.whereLines.enumerated()), id: \.offset) { _, w in
                            VStack(alignment: .leading, spacing: 4) {
                                if !w.label.isEmpty { Text(w.label).font(.caption.weight(.bold)).foregroundStyle(.secondary) }
                                if let t = w.text { Text(t).font(.footnote) }
                                if !w.items.isEmpty {
                                    FlowText(items: w.items)
                                }
                            }
                        }
                        ForEach(Array(d.crew.enumerated()), id: \.offset) { _, l in
                            (Text(l.label + " ").foregroundStyle(.secondary) + Text(l.text)).font(.footnote)
                        }
                        if !d.seasons.isEmpty {
                            VStack(alignment: .leading, spacing: 6) {
                                ForEach(Array(d.seasons.enumerated()), id: \.offset) { _, s in
                                    HStack { Text(s.title).font(.footnote.weight(.semibold)); Spacer(); Text(s.text).font(.footnote).foregroundStyle(.secondary) }
                                        .padding(.horizontal, 12).padding(.vertical, 8).background(Theme.card, in: RoundedRectangle(cornerRadius: 8))
                                }
                            }
                        }
                        if let a = d.attrib { Text(a).font(.caption2).foregroundStyle(.secondary) }
                    } else if let f = failed { Text(f).font(.footnote).foregroundStyle(.orange) }
                    else { ProgressView().tint(.white).frame(maxWidth: .infinity) }
                }
                .padding(.horizontal, 18).frame(maxWidth: 900, alignment: .leading)
                if let sim = d?.similar, !sim.isEmpty {
                    RowView(name: recs.t("similar")) {
                        ForEach(sim) { s in
                            NavigationLink { RecDetailView(c: s, parent: d?.name.isEmpty == false ? d!.name : c.name, via: via) } label: { RecCard(c: s, width: regular ? 140 : 108) }
                                .buttonStyle(CardButtonStyle()).contextMenu { RecMenu(c: s, parent: c.name, via: via) }
                        }
                    }
                }
                Text(L("Date de la TMDB. Acest produs folosește API-ul TMDB, dar nu este aprobat sau certificat de TMDB.", "Data from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB."))
                    .font(.caption2).foregroundStyle(.secondary).padding(.horizontal, 18).padding(.bottom, 30)
            }
        }
        .background(Theme.bg.ignoresSafeArea())
        .ignoresSafeArea(edges: .top)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbarRole(.editor)
        .task {
            inList = await recs.inList(c.id, model)
            do { d = try await recs.details(c, model); if d == nil { failed = L("Nu am găsit detalii.", "No details found.") } }
            catch { failed = Redact.redact(error.localizedDescription) }
        }
    }
}

/// Streaming services as small coloured labels, wrapped onto several lines.
struct FlowText: View {
    let items: [(name: String, color: String?)]
    var body: some View {
        items.enumerated().reduce(Text("")) { t, x in
            t + (x.offset > 0 ? Text("   ") : Text("")) + Text(Image(systemName: "circle.fill")).font(.system(size: 7)).foregroundStyle(color(x.element.color ?? "#9aa3b5"))
                + Text(" " + x.element.name).font(.footnote.weight(.semibold))
        }
    }
}

// MARK: - Lista mea

struct MyListView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var recs: RecsModel
    @Environment(\.horizontalSizeClass) var hsc
    var body: some View {
        let width: CGFloat = hsc == .regular ? 150 : 112
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    TabHeader(title: MainTab.myList.name(recs))
                    if recs.listLoaded && recs.list.isEmpty {
                        Text(recs.t("listEmpty")).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity).padding(.horizontal, 30).padding(.top, 60)
                    }
                    ForEach(["movie", "show", "anime"], id: \.self) { k in
                        let mine = recs.list.filter { $0.kind == k }
                        if !mine.isEmpty {
                            RowView(name: "\(recs.t(k == "movie" ? "movies" : k == "show" ? "shows" : "anime"))  \(mine.count)") {
                                ForEach(mine) { c in
                                    NavigationLink { RecDetailView(c: c) } label: {
                                        VStack(alignment: .leading, spacing: 2) {
                                            RecCard(c: c, width: width, showSub: false)
                                            Text(c.from.isEmpty ? c.added : c.from).font(.caption2).foregroundStyle(.secondary).lineLimit(2).frame(width: width, alignment: .leading)
                                        }
                                    }
                                    .buttonStyle(CardButtonStyle())
                                    .contextMenu {
                                        Button(role: .destructive) { Task { await recs.removeFromList(c, model) } } label: { Label(recs.t("removeFromList"), systemImage: "xmark") }
                                    }
                                }
                            }
                        }
                    }
                    if !recs.list.isEmpty {
                        Text(recs.t("listHint").replacingOccurrences(of: "{kind}", with: recs.t("movies").lowercased() + " / " + recs.t("shows").lowercased()))
                            .font(.caption).foregroundStyle(.secondary).padding(.horizontal, 18)
                    }
                }
                .padding(.bottom, 30)
            }
            .refreshable { await recs.loadList(model) }
        }
        .task { await recs.loadList(model) }
    }
}

// MARK: - Descoperă

struct DiscoverView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var recs: RecsModel
    @Environment(\.horizontalSizeClass) var hsc
    @State private var rowKey: String?
    @State private var showGenres = false
    @State private var scrolled = false
    @State private var demoFilm: Sugg?

    var body: some View {
        let regular = hsc == .regular
        let cols = Array(repeating: GridItem(.flexible(), spacing: 10), count: regular ? 6 : 3)
        ZStack(alignment: .top) {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    TabHeader(title: MainTab.discover.name(recs))
                    chipBar
                    if let p = recs.disc {
                        if let n = p.note { Text(n).font(.footnote).foregroundStyle(.orange).padding(.horizontal, 18) }
                        let row = p.row(rowKey)
                        if let row, let c = cover(row, p) {
                            RecCover(c: c, via: row.title)
                                .clipShape(RoundedRectangle(cornerRadius: regular ? 18 : 0, style: .continuous))
                                .padding(.horizontal, regular ? 18 : 0)
                                .background(GeometryReader { g in Color.clear.preference(key: CoverBottom.self, value: g.frame(in: .named("disc")).maxY) })
                        }
                        if p.rows.count > 1 { rowTabs(p) }
                        if let row, row.ids.isEmpty, !recs.discBusy, let e = p.cine?.empty { hint(e) }
                        if let row, row.key == "allOn" { allBar(row) }
                        if let row {
                            if row.groups.isEmpty { grid(row.ids, p, row.title, cols) }
                            ForEach(row.groups, id: \.title) { g in   // "În curând" in cinemas: by week
                                Text(g.title).font(.headline).padding(.horizontal, 18).padding(.top, 4)
                                grid(g.ids, p, row.title, cols)
                            }
                            if let u = p.cine?.updated, !u.isEmpty { Text(u).font(.caption).foregroundStyle(.secondary).padding(.horizontal, 18) }
                            if row.canAsk && row.pages < row.maxPages {
                                Button { Task { await recs.loadMore(row.key, model) } } label: {
                                    HStack(spacing: 8) { if recs.moreBusy == row.key { ProgressView().tint(.white) }; Text(recs.t("loadMore")) }.frame(maxWidth: .infinity)
                                }
                                .buttonStyle(SecondaryButtonStyle(fullWidth: true)).padding(.horizontal, 18).disabled(recs.moreBusy != nil)
                            }
                        }
                        if let e = p.empty, e != p.note { hint(e) }   // the note already says it
                    }
                    if recs.discBusy && recs.disc?.rows.isEmpty != false {
                        HStack(spacing: 10) { ProgressView().tint(.white); Text(recs.chip == "cine" ? recs.t("cineLoading") : L("Caut…", "Looking…")).font(.footnote).foregroundStyle(.secondary) }.frame(maxWidth: .infinity).padding(.top, 40)
                    }
                    Text(recs.t("aboutTmdbL") + ": " + recs.t("aboutTmdb")).font(.caption2).foregroundStyle(.secondary).padding(.horizontal, 18).padding(.top, 10)
                }
                .padding(.bottom, 30)
            }
            .coordinateSpace(name: "disc")
            .onPreferenceChange(CoverBottom.self) { y in let s = y < 60; if s != scrolled { withAnimation(.easeOut(duration: 0.15)) { scrolled = s } } }
            .refreshable { await recs.openDiscover(model, force: true) }
            if scrolled, let p = recs.disc { strip(p) }
        }
        .sheet(isPresented: $showGenres) { genreSheet }
        .task {
            await recs.setupDiscover()
            let demo = AppModel.isDemo ? AppModel.demoScreen ?? "" : ""   // CI screenshots: "cinema", "cinemasoon", "cinemafilm"
            await recs.openDiscover(model, chip: demo.hasPrefix("cinema") ? "cine" : nil)
            if demo == "cinemasoon" { rowKey = "cineSoon" }
            if demo == "cinemafilm", let p = recs.disc, let id = p.rows.first?.ids.first { demoFilm = p.items[id] }
        }
        .navigationDestination(isPresented: Binding(get: { demoFilm != nil }, set: { if !$0 { demoFilm = nil } })) { if let c = demoFilm { CinemaFilmView(c: c) } }
    }

    /// The first title; among the films to come, the first with a wide picture (an event's poster makes a poor cover).
    func cover(_ row: RecRow, _ p: RecPage) -> Sugg? {
        let wide = row.key == "cineSoon" ? row.ids.first { p.items[$0]?.backdrop != nil } : nil
        return (wide ?? row.ids.first).flatMap { p.items[$0] }
    }
    func hint(_ s: String) -> some View {
        Text(s).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.horizontal, 30).padding(.top, 40)
    }
    func grid(_ ids: [String], _ p: RecPage, _ via: String, _ cols: [GridItem]) -> some View {
        LazyVGrid(columns: cols, spacing: 14) {
            ForEach(ids, id: \.self) { id in
                if let c = p.items[id] {
                    NavigationLink { FilmPage(c: c, via: via) } label: {
                        GeometryReader { g in RecCard(c: c, width: g.size.width) }.aspectRatio(2 / 3.55, contentMode: .fit)
                    }
                    .buttonStyle(CardButtonStyle()).contextMenu { RecMenu(c: c, via: via) }
                }
            }
        }
        .padding(.horizontal, 18)
    }

    /// Gen ▾, then the categories and the services (a line between them).
    var chipBar: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    Button { if recs.genre != nil { Task { await recs.setGenre(nil, model) } } else { showGenres = true } } label: {
                        Text(recs.genre == nil ? L("Gen ▾", "Genre ▾") : recs.genreLabel).font(.subheadline.weight(.semibold))
                            .foregroundStyle(recs.genre == nil ? .white : .black).padding(.horizontal, 14).frame(height: 34)
                            .background(recs.genre == nil ? Color.clear : Theme.accent, in: Capsule())
                            .overlay(Capsule().strokeBorder(.white.opacity(recs.genre == nil ? 0.5 : 0), lineWidth: 1))
                    }.buttonStyle(.plain)
                    ForEach(recs.chips, id: \.key) { ch in
                        if ch.sep { Rectangle().fill(.white.opacity(0.2)).frame(width: 1, height: 22) }
                        Button { rowKey = nil; Task { await recs.openDiscover(model, chip: ch.key) } } label: {
                            HStack(spacing: 6) {
                                if ch.ticket { Image(systemName: "ticket.fill").font(.system(size: 12)) }
                                if let c = ch.color { Circle().fill(color(c)).frame(width: 7, height: 7) }
                                Text(ch.label)
                            }
                            .font(.subheadline.weight(.semibold)).foregroundStyle(recs.chip == ch.key ? .black : .white)
                            .padding(.horizontal, 14).frame(height: 34)
                            .background(recs.chip == ch.key ? Color.white : Color.white.opacity(0.12), in: Capsule())
                        }
                        .buttonStyle(.plain).id(ch.key)
                    }
                }
                .padding(.horizontal, 18)
            }
            .onAppear { proxy.scrollTo(recs.chip, anchor: .center) }
        }
    }

    func rowTabs(_ p: RecPage) -> some View {
        let cur = p.row(rowKey)?.key
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(p.rows) { r in
                    Button { withAnimation(.easeOut(duration: 0.15)) { rowKey = r.key } } label: {
                        Text(r.title).font(.footnote.weight(.semibold)).lineLimit(1)
                            .foregroundStyle(cur == r.key ? Theme.accent : .white.opacity(0.75))
                            .padding(.horizontal, 12).frame(height: 32)
                            .background(cur == r.key ? Theme.accent.opacity(0.12) : Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(cur == r.key ? Theme.accent : .clear, lineWidth: 1.5))
                    }.buttonStyle(.plain)
                }
                if let k = p.cine { cinemaMenu(k) }
            }
            .padding(.horizontal, 18)
        }
    }

    /// "Cinema Craiova": every cinema, or only one of them.
    func cinemaMenu(_ k: CineInfo) -> some View {
        let cur = k.filters.first { $0.key == k.filter }
        return Menu {
            ForEach(k.filters, id: \.key) { f in
                Button { Task { await recs.setCinema(f.key, model) } } label: { if f.key == k.filter { Label(f.name, systemImage: "checkmark") } else { Text(f.name) } }
            }
        } label: {
            HStack(spacing: 6) {
                if let c = cur?.color { Circle().fill(color(c)).frame(width: 7, height: 7) } else { CineDots(colors: k.filters.compactMap { $0.color }, size: 7) }
                Text((cur?.name ?? "") + " ▾").lineLimit(1)
            }
            .font(.footnote.weight(.semibold)).foregroundStyle(.white)
            .padding(.horizontal, 12).frame(height: 32).background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
        }
    }

    /// "Toate pe X": films and series / films / series, the order, and how many titles there are.
    func allBar(_ row: RecRow) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    HStack(spacing: 2) {
                        ForEach(recs.allTypes, id: \.key) { t in
                            Button { Task { await recs.setAll(type: t.key, model) } } label: {
                                Text(t.name).font(.footnote.weight(.semibold)).lineLimit(1)
                                    .foregroundStyle(recs.allType == t.key ? .white : .white.opacity(0.7))
                                    .padding(.horizontal, 11).frame(height: 30)
                                    .background(recs.allType == t.key ? Color.white.opacity(0.25) : .clear, in: Capsule())
                            }.buttonStyle(.plain)
                        }
                    }
                    .padding(3).background(Color.white.opacity(0.08), in: Capsule())
                    Menu {
                        ForEach(recs.allSorts, id: \.key) { o in
                            Button { Task { await recs.setAll(sort: o.key, model) } } label: {
                                if recs.allSort == o.key { Label(o.name, systemImage: "checkmark") } else { Text(o.name) }
                            }
                        }
                    } label: {
                        Text(recs.t("allOrder").replacingOccurrences(of: "{o}", with: recs.allSorts.first { $0.key == recs.allSort }?.name ?? "") + " ▾")
                            .font(.footnote.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                            .padding(.horizontal, 12).frame(height: 36).background(Color.white.opacity(0.08), in: Capsule())
                    }
                    if recs.discBusy { ProgressView().tint(.white).scaleEffect(0.8) }
                }
                .padding(.horizontal, 18)
            }
            if let n = row.count { Text(n).font(.caption).foregroundStyle(.secondary).padding(.horizontal, 18) }
        }
    }

    /// Scrolled down: a thin band with the category, the list and the genre, and "Încarcă mai multe" at the end.
    func strip(_ p: RecPage) -> some View {
        let chipName = recs.chips.first { $0.key == recs.chip }?.label ?? ""
        return HStack(spacing: 8) {
            Circle().fill(Theme.accent).frame(width: 7, height: 7)
            Text(p.row(rowKey)?.title ?? chipName).font(.footnote.weight(.semibold)).lineLimit(1)
            Spacer()
            Text(recs.genre == nil ? recs.t("genAll") : recs.genreLabel.replacingOccurrences(of: " ✕", with: "")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .padding(.horizontal, 18).frame(height: 38)
        .background(Material.ultraThinMaterial).background(Theme.bg.opacity(0.7))
        .transition(.move(edge: .top).combined(with: .opacity))
    }

    var genreSheet: some View {
        NavigationStack {
            List {
                Button { showGenres = false; Task { await recs.setGenre(nil, model) } } label: {
                    HStack { Text(recs.t("genAllLong")); Spacer(); if recs.genre == nil { Image(systemName: "checkmark").foregroundStyle(Theme.accent) } }
                }
                ForEach(recs.genres, id: \.key) { g in
                    Button { showGenres = false; Task { await recs.setGenre(g.key, model) } } label: {
                        HStack {
                            Text(g.name)
                            if g.filmsOnly { Text(recs.t("genFilmsOnly")).font(.caption).foregroundStyle(.secondary) }
                            Spacer()
                            if recs.genre == g.key { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                        }
                    }
                }
            }
            .foregroundStyle(.white)
            .navigationTitle(recs.t("genTitle")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(L("Închide", "Close")) { showGenres = false } } }
        }
        .presentationDetents([.medium, .large])
        .preferredColorScheme(.dark)
    }
}

private struct CoverBottom: PreferenceKey {
    static let defaultValue: CGFloat = 10_000
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}
