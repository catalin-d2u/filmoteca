import SwiftUI
import HouseholdCore

struct ContinueItem: Identifiable {
    let record: Record; let entry: Entry; var id: String { entry.id }
    /// The next episode after a finished one, not started yet (shown as "Episodul următor", not as a spot to resume).
    var isUpNext: Bool { (record["upNext"] as? Bool) == true && ProgressRules.int64(record["positionMs"]) < 5000 }
}

// MARK: - Home

struct HomeView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @Environment(\.horizontalSizeClass) var hsc
    @Environment(\.scenePhase) var phase
    @State private var scanning = false
    @State private var scanText = ""
    /// A short line in the pill after a quiet scan found something, or after a mark could not be saved.
    @State private var notice: String? = nil
    @State private var expiryClosed = false
    @State private var awayClosed = false
    @State private var showSettings = false
    @State private var showDiagnostics = false
    @State private var openDetail: Title? = nil
    @State private var demoPlayer: Entry? = nil
    @State private var demoSearch = false

    var regular: Bool { hsc == .regular }
    @ObservedObject private var downloads = DownloadCenter.shared
    var posterWidth: CGFloat { regular ? 160 : 112 }

    @State private var cache = HomeRows()
    var continueItems: [ContinueItem] { cache.update(model, meta); return cache.continueItems }
    typealias Row = HomeRows.Row
    var rows: [Row] { cache.update(model, meta); return cache.rows }
    var featured: Title? { cache.update(model, meta); return cache.featured }

    var body: some View {
        ZStack(alignment: .top) {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    if let f = featured { HeroView(title: f, resume: continueItems.first { $0.entry.titleKey == f.key }) }
                    else { emptyState }
                    if !continueItems.isEmpty {
                        RowView(name: L("Continuă vizionarea", "Continue watching")) {
                            ForEach(continueItems) { item in
                                NavigationLink { PlayerView(entry: item.entry, fromStart: false) } label: { ContinueCard(item: item, width: regular ? 320 : 250) }
                                    .buttonStyle(CardButtonStyle())
                                    .contextMenu {   // a long press: the same choices as on the TV's title page
                                        Button { mark(item.entry, "hide") } label: { Label(L("Scoate din Continuă", "Remove from Continue watching"), systemImage: "eye.slash") }
                                        Button { mark(item.entry, "markWatched") } label: { Label(L("Marchează ca văzut", "Mark as watched"), systemImage: "checkmark.circle") }
                                        if let t = model.library.titles[item.entry.titleKey] {
                                            Button { openDetail = t } label: { Label(L("Detalii", "Details"), systemImage: "info.circle") }
                                        }
                                    }
                            }
                        }
                    }
                    ForEach(rows) { row in
                        RowView(name: row.name) {
                            ForEach(row.titles) { t in
                                NavigationLink { TitleDetailView(title: t) } label: { PosterCard(title: t, width: posterWidth) }
                                    .buttonStyle(CardButtonStyle())
                            }
                        }
                    }
                    footer
                }
                .padding(.bottom, 30)
            }
            .ignoresSafeArea(edges: .top)
            .refreshable { await model.refreshProgress() }
            VStack(spacing: 0) {
                header
                if let n = model.expiryNotice, !expiryClosed { expiryBanner(n) }
                if model.away && !awayClosed { awayBanner }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(isPresented: $showSettings) {
            SetupView(onDone: { Task { try? await model.connect(); await model.loadProfiles(); showSettings = false } })
        }
        .navigationDestination(isPresented: $showDiagnostics) { DiagnosticsView() }
        .task {
            if !AppModel.isDemo { await model.refreshProgress() }
            try? await Task.sleep(for: .seconds(1.5))   // the screen is drawn first, as on the TV
            startAutoScan()
        }
        .onChange(of: phase) { _, p in
            if p == .active { Task { try? await Task.sleep(for: .seconds(3)); startAutoScan() } }   // back after a while: the stick session is renewed first
        }
        .task(id: model.library.titles.count) { await meta.ensure(model: model) }
        .task {
            guard AppModel.isDemo, let screen = AppModel.demoScreen else { return }
            try? await Task.sleep(for: .seconds(6))
            if screen == "settings" { showSettings = true }
            if screen == "search" { demoSearch = true }
            if ["detail", "downloadsheet", "downloading"].contains(screen) { openDetail = model.library.titles.values.first { $0.title == "Bleach" } }
            if screen == "autoscan" { scanning = true; scanText = L("Caut episoade noi…", "Looking for new episodes…") }
            if ["player", "tracks", "upnext", "swipe", "episodes", "speed", "doubletap", "scrub", "locked"].contains(screen) || screen.hasPrefix("subsize") { demoPlayer = model.library.byItem["f1_demo0"] }
        }
        .navigationDestination(item: $openDetail) { t in TitleDetailView(title: t) }
        .navigationDestination(item: $demoPlayer) { e in PlayerView(entry: e, fromStart: false) }
        .navigationDestination(isPresented: $demoSearch) { SearchView(initial: "b").environmentObject(RecsModel.shared) }
    }

    var header: some View {
        HStack(spacing: 14) {
            brand
            Spacer()
            if let n = notice, !scanning {
                Text(n).font(.caption).lineLimit(1).minimumScaleFactor(0.7).padding(.horizontal, 12).frame(height: 32).background { GlassCapsule() }
                    .transition(.opacity)
            } else if scanning || meta.busy {
                HStack(spacing: 6) { ProgressView().tint(.white); Text(scanning ? scanText : L("Imagini…", "Pictures…")).font(.caption).lineLimit(1) }
                    .padding(.horizontal, 12).frame(height: 32).background { GlassCapsule() }
            }
            SearchButton()   // "Caută" (2026-12-13, variant B): next to the profile
            Menu {
                Button { model.profile = nil } label: { Label(L("Schimbă profilul", "Switch profile"), systemImage: "person.2") }
                Button { startScan() } label: { Label(L("Rescanează biblioteca", "Rescan library"), systemImage: "arrow.clockwise") }
                Button { Task { await meta.ensure(model: model, force: true) } } label: { Label(L("Reîncarcă imaginile", "Reload pictures"), systemImage: "photo.on.rectangle") }
                Button { showSettings = true } label: { Label(L("Setări", "Settings"), systemImage: "gearshape") }
                Button { showDiagnostics = true } label: { Label(L("Diagnostic", "Diagnostics"), systemImage: "stethoscope") }
            } label: {
                // the face and the name, so it is clear whose list this is
                HStack(spacing: 8) {
                    AvatarSquare(face: model.profile?["avatar"] as? String, tint: color(model.profile?["color"] as? String), size: 30)
                    Text(model.profile?["name"] as? String ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                        .lineLimit(1).frame(maxWidth: 130, alignment: .leading).fixedSize(horizontal: true, vertical: false)
                }
                .padding(.leading, 4).padding(.trailing, 12).frame(height: 38)
                .background {
                    RoundedRectangle(cornerRadius: 10, style: .continuous).fill(.ultraThinMaterial)
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(.black.opacity(0.45))).environment(\.colorScheme, .dark)
                }
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(.white.opacity(0.18), lineWidth: 1))
                .shadow(color: .black.opacity(0.45), radius: 8, y: 2)
                .accessibilityLabel(L("Profil: \(model.profile?["name"] as? String ?? "")", "Profile: \(model.profile?["name"] as? String ?? "")"))
            }
        }
        .padding(.horizontal, 18).padding(.top, 4).padding(.bottom, 14)
        .background(LinearGradient(stops: [.init(color: .black.opacity(0.85), location: 0), .init(color: .black.opacity(0.45), location: 0.6), .init(color: .clear, location: 1)],
                                   startPoint: .top, endPoint: .bottom).ignoresSafeArea(edges: .top))
    }

    /// The name sits on a dark frosted pill with a thin amber edge, so it stays readable over any artwork.
    var brand: some View {
        HStack(spacing: 7) {
            Image(systemName: "play.rectangle.fill").font(.system(size: 14, weight: .bold))
            Text("FILMOTECA").font(.system(size: 16, weight: .black)).tracking(2.4)
        }
        .foregroundStyle(Theme.accent)
        .padding(.horizontal, 14).frame(height: 38)
        .background { GlassCapsule() }
        .overlay(Capsule().strokeBorder(Theme.accent.opacity(0.4), lineWidth: 1))
        .shadow(color: .black.opacity(0.5), radius: 10, y: 3)
        .accessibilityAddTraits(.isHeader)
    }

    var emptyState: some View {
        VStack(spacing: 16) {
            Image(systemName: "film.stack").font(.system(size: 54)).foregroundStyle(Theme.accent)
            Text(L("Biblioteca e goală", "The library is empty")).font(.title2.bold())
            Text(L("Scanează stick-ul ca să apară filmele și serialele.", "Scan the stick so the films and shows appear.")).foregroundStyle(.secondary)
            Button { startScan() } label: { Label(L("Scanează biblioteca", "Scan the library"), systemImage: "arrow.clockwise") }.buttonStyle(PrimaryButtonStyle())
        }
        .frame(maxWidth: .infinity).padding(.top, 160)
    }

    var footer: some View {
        Text(L("Postere și descrieri: TVmaze, AniList, Apple iTunes, Wikipedia, Wikidata. Note IMDb: \(ImdbRatings.notice) Pe internet se trimit doar titlurile; filmele și istoricul rămân acasă.", "Posters and descriptions: TVmaze, AniList, Apple iTunes, Wikipedia, Wikidata. IMDb ratings: \(ImdbRatings.notice) Only titles are sent to the internet; the films and the history stay at home."))
            .font(.caption2).foregroundStyle(.secondary).padding(.horizontal, 18)
    }

    /// Away from home: the library is the one kept on this device; its videos play only on the home Wi-Fi.
    var awayBanner: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "house.slash").font(.body.weight(.semibold)).foregroundStyle(Theme.accent)
            Text(downloads.ready.isEmpty ? L("Departe de casă: filmele de pe stick pornesc doar pe Wi-Fi-ul de acasă.", "Away from home: the stick's videos play only on the home Wi-Fi.")
                 : L("Departe de casă: pornesc doar episoadele din „Descărcate”.", "Away from home: only the episodes in “Downloads” play."))
                .font(.footnote).foregroundStyle(.white).frame(maxWidth: .infinity, alignment: .leading)
            Button { withAnimation { awayClosed = true } } label: { Image(systemName: "xmark").font(.caption.weight(.bold)).foregroundStyle(.white.opacity(0.7)).frame(width: 28, height: 28) }
                .accessibilityLabel(L("Închide", "Close"))
        }
        .padding(12)
        .background { RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.ultraThinMaterial).overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.black.opacity(0.55))).environment(\.colorScheme, .dark) }
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.accent.opacity(0.55), lineWidth: 1))
        .frame(maxWidth: 620)
        .padding(.horizontal, 18).padding(.top, 8)
    }

    /// The signature's last day: when the app stops starting, and how to renew it.
    func expiryBanner(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "clock.badge.exclamationmark").font(.body.weight(.semibold)).foregroundStyle(Theme.accent)
            Text(text).font(.footnote).foregroundStyle(.white).frame(maxWidth: .infinity, alignment: .leading)
            Button { withAnimation { expiryClosed = true } } label: { Image(systemName: "xmark").font(.caption.weight(.bold)).foregroundStyle(.white.opacity(0.7)).frame(width: 28, height: 28) }
                .accessibilityLabel(L("Închide", "Close"))
        }
        .padding(12)
        .background { RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.ultraThinMaterial).overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.black.opacity(0.55))).environment(\.colorScheme, .dark) }
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.accent.opacity(0.55), lineWidth: 1))
        .frame(maxWidth: 620)
        .padding(.horizontal, 18)
    }

    /// Looks for new episodes by itself when the last scan here is over 6 hours old (AppModel.autoScanDue). It runs on
    /// its own, so opening a title meanwhile does not stop it.
    func startAutoScan() {
        guard !scanning, model.autoScanDue() else { return }
        scanning = true; scanText = L("Caut episoade noi…", "Looking for new episodes…")
        Task {
            let added = await model.autoScan()
            scanning = false
            if let n = added, n > 0 {
                show(n == 1 ? L("Am găsit un episod nou.", "Found 1 new episode.") : L("Am găsit \(n) episoade noi.", "Found \(n) new episodes."))
                await meta.ensure(model: model)
            }
        }
    }
    func show(_ text: String, seconds: Double = 5) {
        withAnimation { notice = text }
        Task { try? await Task.sleep(for: .seconds(seconds)); if notice == text { withAnimation { notice = nil } } }
    }
    func mark(_ e: Entry, _ event: String) {
        Task { do { try await model.mark(e, event) } catch { show(L("Nu s-a salvat: stick-ul nu răspunde", "Not saved: the stick is not answering")) } }
    }

    func startScan() {
        guard !scanning else { return }
        guard !model.scanning else { show(L("Scanarea e deja în curs", "A scan is already running")); return }
        Task {
            scanning = true; scanText = L("Se citește structura folderelor…", "Reading the folders…")
            var result = ""   // stays on the screen after the scan: an error used to disappear at once
            do {
                if !(await model.ensureConnected()) { throw CoreError.offline(model.status.isEmpty ? L("Neconectat la stick", "Not connected to the stick") : model.status) }
                let before = Set(model.library.byItem.keys)
                let missed = try await model.scan { t in Task { @MainActor in scanText = t } }
                let new = Set(model.library.byItem.keys).subtracting(before).count, all = model.library.byItem.count
                result = missed > 0 ? L("\(missed) nu au răspuns, vezi Diagnostic", "\(missed) did not answer, see Diagnostics")
                    : new > 0 ? L("✓ \(all) fișiere, \(new) noi", "✓ \(all) files, \(new) new") : L("✓ \(all) fișiere, nimic nou", "✓ \(all) files, nothing new")
            } catch { result = L("Scanarea nu a mers: ", "The scan failed: ") + Redact.redact(error.localizedDescription); model.defaults.set([Redact.redact(error.localizedDescription)], forKey: "hh.scanMissed") }
            scanning = false
            show(result, seconds: 8)
            await meta.ensure(model: model)
        }
    }
}

struct RowView<Content: View>: View {
    let name: String
    @ViewBuilder var content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(name).font(.title3.bold()).padding(.horizontal, 18)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 10) { content() }.padding(.horizontal, 18)
            }
        }
    }
}

// MARK: - Hero

struct HeroView: View {
    let title: Title
    let resume: ContinueItem?
    @EnvironmentObject var meta: MetaService
    @Environment(\.horizontalSizeClass) var hsc

    var body: some View {
        let m = meta.meta(title)
        let regular = hsc == .regular
        let art = regular ? (m?.backdrop ?? m?.poster) : (m?.poster ?? m?.backdrop)
        ZStack(alignment: .bottom) {
            ArtImage(url: art) { ArtPlaceholder(title: "", seed: title.key, showTitle: false) }
                .frame(height: regular ? 560 : 540)
                .frame(maxWidth: .infinity)
                .clipped()
            LinearGradient(stops: [.init(color: .clear, location: 0.35), .init(color: Theme.bg.opacity(0.85), location: 0.78), .init(color: Theme.bg, location: 1)],
                           startPoint: .top, endPoint: .bottom)
            VStack(spacing: 12) {
                Text(m?.name ?? title.title).font(.system(size: regular ? 44 : 34, weight: .heavy)).multilineTextAlignment(.center).lineLimit(2).shadow(radius: 8)
                let info = infoText(years: meta.years(title), rating: meta.rating(title), rest: Array((m?.genres ?? []).prefix(2)))
                if let info { info.font(.subheadline).foregroundStyle(.white.opacity(0.8)).multilineTextAlignment(.center) }
                HStack(spacing: 12) {
                    NavigationLink { PlayerView(entry: playEntry, fromStart: false) } label: {
                        Label(resume.map { $0.isUpNext ? L("Episodul următor", "Next episode") : L("Continuă", "Resume") } ?? L("Redă", "Play"), systemImage: "play.fill")
                    }.buttonStyle(PrimaryButtonStyle())
                    NavigationLink { TitleDetailView(title: title) } label: {
                        Label(L("Detalii", "Details"), systemImage: "info.circle")
                    }.buttonStyle(SecondaryButtonStyle())
                }
                if let r = resume, !r.isUpNext {
                    ProgressBar(fraction: fraction(r.record)).frame(width: 180)
                }
            }
            .padding(.horizontal, 24).padding(.bottom, 18)
        }
    }

    var playEntry: Entry { resume?.entry ?? title.entries.first! }
}

/// "2004–2012 • ★ 8,2 IMDb • Action • Anime": years, IMDb rating, then the rest; nil when there is nothing to show.
func infoText(years: String, rating: String, rest: [String]) -> Text? {
    var parts = [Text]()
    if !years.isEmpty { parts.append(Text(years)) }
    if !rating.isEmpty {
        parts.append(Text(Image(systemName: "star.fill")).foregroundStyle(Theme.accent) + Text(" \(rating) ").bold().foregroundStyle(.white)
                     + Text("IMDb").font(.caption2.weight(.semibold)))
    }
    parts += rest.filter { !$0.isEmpty }.map { Text($0) }
    guard var t = parts.first else { return nil }
    for p in parts.dropFirst() { t = t + Text(" • ") + p }
    return t
}

func fraction(_ r: Record) -> Double {
    Double(ProgressRules.int64(r["positionMs"])) / Double(max(1, ProgressRules.int64(r["durationMs"])))
}

struct ProgressBar: View {
    let fraction: Double
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.25))
                Capsule().fill(Theme.accent).frame(width: g.size.width * min(1, max(0, fraction)))
            }
        }.frame(height: 4)
    }
}

// MARK: - Cards

struct PosterCard: View {
    let title: Title
    let width: CGFloat
    @EnvironmentObject var meta: MetaService
    var body: some View {
        let m = meta.meta(title)
        VStack(alignment: .leading, spacing: 6) {
            ArtImage(url: m?.poster) { ArtPlaceholder(title: title.title, seed: title.key) }
                .frame(width: width, height: width * 1.5)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.stroke))
            Text(m?.name ?? title.title).font(.caption.weight(.medium)).foregroundStyle(.white.opacity(0.85)).lineLimit(1).frame(width: width, alignment: .leading)
        }
    }
}

struct ContinueCard: View {
    let item: ContinueItem
    let width: CGFloat
    @EnvironmentObject var meta: MetaService
    var body: some View {
        let e = item.entry
        let m = meta.meta(key: e.titleKey)
        let ep = meta.episode(e)
        let pos = ProgressRules.int64(item.record["positionMs"]), dur = ProgressRules.int64(item.record["durationMs"])
        VStack(alignment: .leading, spacing: 7) {
            ZStack(alignment: .bottomLeading) {
                ArtImage(url: ep?.still ?? m?.backdrop ?? m?.poster) { ArtPlaceholder(title: "", seed: e.titleKey, showTitle: false) }
                    .frame(width: width, height: width * 9 / 16).clipped()
                LinearGradient(colors: [.clear, .black.opacity(0.7)], startPoint: .center, endPoint: .bottom)
                Image(systemName: "play.fill").font(.title3).foregroundStyle(.white)
                    .frame(width: 46, height: 46).background(.black.opacity(0.45), in: Circle()).overlay(Circle().stroke(.white.opacity(0.7), lineWidth: 1.5))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                ProgressBar(fraction: Double(pos) / Double(max(1, dur))).padding(.horizontal, 10).padding(.bottom, 9)
            }
            .frame(width: width, height: width * 9 / 16)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.stroke))
            Text(m?.name ?? e.parsed.title).font(.subheadline.bold()).lineLimit(1)
            Text((e.kind == "movie" ? "" : Library.episodeLabel(e) + " · ") + (item.isUpNext ? L("Episodul următor", "Next episode") : dur > 0 ? formatRemaining(dur - pos) : formatClock(pos)))
                .font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(width: width, alignment: .leading)
    }
}

// MARK: - Detail

struct TitleDetailView: View {
    let title: Title
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @Environment(\.horizontalSizeClass) var hsc
    @State private var season = -1
    @State private var correcting: Entry? = nil
    @State private var expanded = false
    /// Episodes whose mark is being saved (a second tap meanwhile does nothing).
    @State private var marking = Set<String>()
    @State private var markError: String? = nil
    @State private var trailerBusy = false
    @State private var trailerNote: String? = nil
    @State private var choosingDownloads = false
    func trailer() {
        trailerBusy = true; trailerNote = nil
        Task {
            await RecsModel.shared.sync(model, meta)
            do {
                if let k = try await RecsModel.shared.stickTrailer(title.key) { openTrailer(k) }
                else { trailerNote = L("Nu am găsit un trailer pentru acest titlu.", "No trailer found for this title.") }
            } catch {
                trailerNote = (error as? JSCore.Failure)?.code == "HH_TMDB_KEY" ? L("Trailerul are nevoie de cheia TMDB din tmdb-key.txt de pe stick.", "The trailer needs the TMDB key in tmdb-key.txt on the stick.")
                    : L("Trailerul nu a putut fi căutat acum.", "The trailer could not be looked up now.")
            }
            trailerBusy = false
        }
    }

    var seasons: [Int: [Entry]] { Dictionary(grouping: title.entries) { $0.parsed.season ?? ($0.parsed.absolute != nil || $0.parsed.episodes != nil ? 1 : 0) } }
    var last: (Entry, Record)? {
        title.entries.compactMap { e in model.progress[e.id].map { (e, $0) } }.max { ProgressRules.playedBefore($0.1, $1.1) }   // played last
    }
    /// The episode this title has in "Continuă vizionarea", if it is there (the same rule as the row, on this title only).
    var inRow: Entry? {
        var mine = [String: Record]()
        for e in title.entries { if let r = model.progress[e.id] { mine[e.id] = r } }
        return AppModel.continueRow(mine, model.library, limit: 1).first.flatMap { model.library.byItem[$0["itemId"] as? String ?? ""] }
    }
    func isWatched(_ e: Entry) -> Bool { (model.progress[e.id]?["watched"] as? Bool) == true }
    func mark(_ e: Entry, _ event: String) {
        guard !marking.contains(e.id) else { return }
        marking.insert(e.id); markError = nil
        Task {
            do { try await model.mark(e, event) } catch { markError = L("Nu s-a salvat pe stick: \(Redact.redact(error.localizedDescription))", "Not saved on the stick: \(Redact.redact(error.localizedDescription))") }
            marking.remove(e.id)
        }
    }
    func toggle(_ e: Entry) { mark(e, isWatched(e) ? "markUnwatched" : "markWatched") }

    /// Main action: resume, next episode, or play from the first entry.
    var primary: (entry: Entry, label: String, icon: String) {
        if let l = last, (l.1["watched"] as? Bool) != true, ProgressRules.int64(l.1["positionMs"]) > 5000 {
            let lbl = title.kind == "movie" ? L("Continuă", "Resume") : L("Continuă \(Library.episodeLabel(l.0))", "Resume \(Library.episodeLabel(l.0))")
            return (l.0, lbl, "play.fill")
        }
        if title.kind != "movie", let nx = inRow {   // after a finished episode: the next one not watched yet (as in the row)
            return (nx, L("Redă \(Library.episodeLabel(nx))", "Play \(Library.episodeLabel(nx))"), "play.fill")
        }
        if let l = last, title.kind != "movie", (l.1["watched"] as? Bool) != true, let nx = model.library.nextEpisode(after: l.0.id) {
            return (nx, L("Redă \(Library.episodeLabel(nx))", "Play \(Library.episodeLabel(nx))"), "play.fill")
        }
        let first = title.entries.first!
        return (first, title.kind == "movie" ? L("Redă", "Play") : L("Redă \(Library.episodeLabel(first))", "Play \(Library.episodeLabel(first))"), "play.fill")
    }

    var body: some View {
        let m = meta.meta(title)
        let regular = hsc == .regular
        let keys = seasons.keys.sorted()
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ZStack(alignment: .bottom) {
                    ArtImage(url: m?.backdrop ?? m?.poster) { ArtPlaceholder(title: "", seed: title.key, showTitle: false) }
                        .frame(height: regular ? 420 : 300).frame(maxWidth: .infinity).clipped()
                    LinearGradient(colors: [.clear, Theme.bg], startPoint: .center, endPoint: .bottom)
                }
                VStack(alignment: .leading, spacing: 14) {
                    Text(m?.name ?? title.title).font(.system(size: regular ? 38 : 30, weight: .heavy))
                    if let info = infoText(years: meta.years(title), rating: meta.rating(title), rest: infoRest(m)) {
                        info.font(.subheadline).foregroundStyle(.secondary)
                    }
                    let p = primary
                    NavigationLink { PlayerView(entry: p.entry, fromStart: false) } label: {
                        Label(p.label, systemImage: p.icon).frame(maxWidth: .infinity)
                    }.buttonStyle(PrimaryButtonStyle(fullWidth: true))
                    DownloadButton(title: title) { choosingDownloads = true }
                    NavigationLink { PlayerView(entry: p.entry, fromStart: true) } label: {
                        Label(L("De la început", "From the beginning"), systemImage: "arrow.counterclockwise").frame(maxWidth: .infinity)
                    }.buttonStyle(SecondaryButtonStyle(fullWidth: true))
                    Button { trailer() } label: {   // as on the TV: the official trailer from TMDB (AniList for anime), in YouTube
                        HStack(spacing: 8) {
                            if trailerBusy { ProgressView().tint(.white) } else { Image(systemName: "play.rectangle") }
                            Text("Trailer")
                        }.frame(maxWidth: .infinity)
                    }.buttonStyle(SecondaryButtonStyle(fullWidth: true)).disabled(trailerBusy)
                    if let n = trailerNote { Text(n).font(.footnote).foregroundStyle(.secondary) }
                    let hideable = inRow
                    if title.kind == "movie" || hideable != nil {
                        HStack(spacing: 22) {
                            if title.kind == "movie", let e = title.entries.first {
                                let w = isWatched(e)
                                Button { toggle(e) } label: { Label(w ? L("Marchează ca nevăzut", "Mark as unwatched") : L("Marchează ca văzut", "Mark as watched"), systemImage: w ? "checkmark.circle.fill" : "checkmark.circle") }
                                    .disabled(marking.contains(e.id))
                            }
                            if let h = hideable {
                                Button { mark(h, "hide") } label: { Label(L("Scoate din Continuă", "Remove from Continue watching"), systemImage: "eye.slash") }
                                    .disabled(marking.contains(h.id))
                            }
                        }
                        .font(.subheadline.weight(.semibold)).foregroundStyle(.white.opacity(0.85)).buttonStyle(.plain).padding(.top, 2)
                    }
                    if let e = markError { Text(e).font(.footnote).foregroundStyle(.orange) }
                    if let o = m?.overview {
                        Text(o).font(.callout).foregroundStyle(.white.opacity(0.85)).lineLimit(expanded ? nil : 4)
                            .onTapGesture { withAnimation { expanded.toggle() } }
                    }
                    if title.kind != "movie" {
                        if keys.count > 1 {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 8) {
                                    ForEach(keys, id: \.self) { k in
                                        Button { withAnimation(.easeInOut(duration: 0.2)) { season = k } } label: {
                                            Text(k == 0 ? "Extra" : L("Sezonul \(k)", "Season \(k)")).font(.subheadline.weight(.semibold))
                                                .padding(.horizontal, 14).padding(.vertical, 8)
                                                .foregroundStyle(season == k ? .black : .white)
                                                .background(season == k ? Color.white : Color.white.opacity(0.12), in: Capsule())
                                        }.buttonStyle(.plain)
                                    }
                                }
                            }
                        }
                        LazyVStack(alignment: .leading, spacing: 16) {
                            ForEach(seasons[season] ?? []) { e in episodeRow(e) }
                        }
                    }
                    let a = meta.attribution(title)
                    if !a.isEmpty { Text(a).font(.caption2).foregroundStyle(.secondary).padding(.top, 8) }
                }
                .padding(.horizontal, 18)
                .frame(maxWidth: 900, alignment: .leading)
            }
            .padding(.bottom, 30)
        }
        .background(Theme.bg.ignoresSafeArea())
        .ignoresSafeArea(edges: .top)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbarRole(.editor)          // back button shows only the chevron
        .toolbar {
            // "Corectează titlul" is rarely needed: a small pencil at the top instead of a big button next to "De la început"
            ToolbarItem(placement: .topBarTrailing) {
                Button { correcting = primary.entry } label: {
                    Image(systemName: "pencil").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                        .frame(width: 34, height: 34).background(.black.opacity(0.45), in: Circle())
                }
                .accessibilityLabel(L("Corectează titlul", "Fix title"))
            }
        }
        .onAppear {
            if season == -1 { season = last.map { $0.0.parsed.season ?? 1 } ?? keys.first(where: { $0 > 0 }) ?? keys.first ?? 0 }
            if seasons[season] == nil { season = keys.first ?? 0 }
        }
        .sheet(item: $correcting) { e in CorrectionView(entry: e).environmentObject(model).environmentObject(meta) }
        .sheet(isPresented: $choosingDownloads) { DownloadSheet(title: title, first: primary.entry).environmentObject(model).environmentObject(meta) }
        .task { if AppModel.isDemo, AppModel.demoScreen == "downloadsheet" { try? await Task.sleep(for: .seconds(2)); choosingDownloads = true } }
    }

    /// Episode count (series), then up to three genres.
    func infoRest(_ m: TitleMeta?) -> [String] {
        var rest = [String]()
        if title.kind != "movie" { rest.append(L("\(title.entries.count) episoade", "\(title.entries.count) episodes")) }
        rest.append(contentsOf: (m?.genres ?? []).prefix(3))
        return rest
    }

    /// Split out of episodeRow: as one expression it was too much for the Swift type checker.
    func episodeTitle(_ e: Entry) -> String {
        if let name = meta.episode(e)?.name { return name }
        if let t = e.parsed.episodeTitle { return t }
        if let n = e.parsed.episodes?.first ?? e.parsed.absolute { return L("Episodul \(n)", "Episode \(n)") }
        return e.fileName
    }
    func stoppedAt(_ r: [String: Any]?) -> String? {
        guard let r else { return nil }
        let pos = ProgressRules.int64(r["positionMs"])
        guard pos > 5000 else { return nil }
        let clock = formatClock(pos)
        return L("· oprit la \(clock)", "· stopped at \(clock)")
    }

    @ViewBuilder func episodeRow(_ e: Entry) -> some View {
        let ep = meta.episode(e)
        let m = meta.meta(title)
        let r = model.progress[e.id]
        let watched = (r?["watched"] as? Bool) == true
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                NavigationLink { PlayerView(entry: e, fromStart: false) } label: {
                    HStack(spacing: 12) {
                        ZStack(alignment: .bottom) {
                            ArtImage(url: ep?.still ?? m?.backdrop ?? m?.poster) { ArtPlaceholder(title: "", seed: e.titleKey, showTitle: false) }
                                .frame(width: 150, height: 84).clipped()
                            Image(systemName: "play.fill").font(.callout).foregroundStyle(.white)
                                .frame(width: 32, height: 32).background(.black.opacity(0.45), in: Circle()).overlay(Circle().stroke(.white.opacity(0.7)))
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                            if let r, !watched, ProgressRules.int64(r["positionMs"]) > 5000 { ProgressBar(fraction: fraction(r)).padding(.horizontal, 6).padding(.bottom, 5) }
                        }
                        .frame(width: 150, height: 84)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        VStack(alignment: .leading, spacing: 4) {
                            Text(episodeTitle(e)).font(.subheadline.bold()).lineLimit(2).multilineTextAlignment(.leading)
                            HStack(spacing: 6) {
                                Text(Library.episodeLabel(e))
                                if let rt = ep?.runtime { Text("· \(rt) min") }
                                if !watched, let stopped = stoppedAt(r) { Text(stopped) }
                            }.font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(CardButtonStyle())
                .contextMenu {
                    Button { toggle(e) } label: { Label(watched ? L("Marchează ca nevăzut", "Mark as unwatched") : L("Marchează ca văzut", "Mark as watched"), systemImage: watched ? "checkmark.circle.fill" : "checkmark.circle") }
                    Button { correcting = e } label: { Label(L("Corectează", "Fix"), systemImage: "pencil") }
                }
                VStack(spacing: 0) {
                    // the round mark, as on the TV: green once seen, a tap marks it seen or not seen
                    Button { toggle(e) } label: {
                        ZStack {
                            if marking.contains(e.id) { ProgressView().tint(.white) } else {
                                Image(systemName: watched ? "checkmark.circle.fill" : "checkmark.circle").font(.system(size: 26))
                                    .foregroundStyle(watched ? Theme.seen : Color.white.opacity(0.5))
                            }
                        }
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(watched ? L("Marchează ca nevăzut", "Mark as unwatched") : L("Marchează ca văzut", "Mark as watched"))
                    DownloadMark(entry: e)
                }
            }
            if let o = ep?.overview { Text(o).font(.caption).foregroundStyle(.secondary).lineLimit(3) }
        }
    }
}

// MARK: - Correction

struct CorrectionView: View {
    let entry: Entry
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @Environment(\.dismiss) var dismiss
    @State var kind = ""
    @State var title = ""
    @State var year = ""
    @State var season = ""
    @State var episodes = ""
    @State var absolute = ""
    var body: some View {
        NavigationStack {
            Form {
                Text(entry.fileName).font(.footnote)
                Picker(L("Tip", "Type"), selection: $kind) { Text(L("Film", "Movie")).tag("movie"); Text(L("Serial", "Show")).tag("show"); Text("Anime").tag("anime") }.pickerStyle(.segmented)
                TextField(L("Titlu", "Title"), text: $title)
                TextField(L("An", "Year"), text: $year).keyboardType(.numberPad)
                TextField(L("Sezon", "Season"), text: $season).keyboardType(.numberPad)
                TextField(L("Episod(e), ex. 3 sau 3-4", "Episode(s), e.g. 3 or 3-4"), text: $episodes)
                TextField(L("Episod absolut (anime)", "Absolute episode (anime)"), text: $absolute).keyboardType(.numberPad)
                Text(L("Corecția se salvează în folderul partajat și apare pe toate dispozitivele.", "The fix is saved in the shared folder and shows on every device.")).font(.footnote).foregroundStyle(.secondary)
            }
            .navigationTitle(L("Corectează", "Fix"))
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(L("Salvează", "Save")) { save() } }
                ToolbarItem(placement: .cancellationAction) { Button(L("Renunță", "Cancel")) { dismiss() } }
            }
            .onAppear {
                kind = entry.kind; title = entry.parsed.title; year = entry.parsed.year.map(String.init) ?? ""; season = entry.parsed.season.map(String.init) ?? ""
                episodes = entry.parsed.episodes.map { $0.map(String.init).joined(separator: "-") } ?? ""; absolute = entry.parsed.absolute.map(String.init) ?? ""
            }
        }
    }
    func save() {
        Task {
            let eps = HomeRows.episodeList(episodes)
            try? await model.saveCorrection(entry.id, Correction(kind: kind, title: title, year: Int(year), season: Int(season), episodes: eps, absolute: Int(absolute)))
            await meta.ensure(model: model)
            dismiss()
        }
    }
}

/// The home screen's rows, sorted again only when the library, the progress or the anime list changed: sorting 1500
/// titles with Romanian collation on every redraw (each scan counter tick, each poster that arrived) made it stutter.
final class HomeRows {
    struct Row: Identifiable { let id: String; let name: String; let titles: [Title] }
    private(set) var rows: [Row] = [], continueItems: [ContinueItem] = [], featured: Title?
    private var rowsKey = [-1], continueKey = [-1], featuredKey = [-1]
    private var sortedByKey: [Title] = []
    /// How many times the rows were really sorted (the self-test checks that redraws reuse them).
    private(set) var builds = 0

    @MainActor func update(_ model: AppModel, _ meta: MetaService) {
        let rk = [model.libraryVersion, meta.kindsVersion]
        if rk != rowsKey {
            rowsKey = rk; builds += 1
            let all = Array(model.library.titles.values)
            rows = Self.rows(all) { meta.displayKind($0) }
            sortedByKey = all.sorted { $0.key < $1.key }
        }
        let ck = [model.libraryVersion, model.progressVersion]
        if ck != continueKey {
            continueKey = ck
            let lib = model.library
            continueItems = AppModel.continueRow(model.progress, lib).compactMap { r -> ContinueItem? in   // one card per series
                guard let e = model.library.byItem[r["itemId"] as? String ?? ""] else { return nil }
                return ContinueItem(record: r, entry: e)
            }
        }
        let fk = [model.libraryVersion, model.progressVersion, meta.version]
        if fk != featuredKey {
            featuredKey = fk
            if let c = continueItems.first, let t = model.library.titles[c.entry.titleKey] { featured = t } else {
                featured = sortedByKey.first { meta.meta($0)?.backdrop != nil } ?? sortedByKey.first { meta.meta($0)?.poster != nil } ?? sortedByKey.first
            }
        }
    }
    static func rows(_ all: [Title], kind: (Title) -> String) -> [Row] {
        let ro = Locale(identifier: AppLanguage.code)
        var shows = [Title](), anime = [Title](), movies = [Title]()
        for t in all.sorted(by: { $0.title.compare($1.title, locale: ro) == .orderedAscending }) {
            switch kind(t) { case "movie": movies.append(t); case "anime": anime.append(t); default: shows.append(t) }
        }
        let recent = all.map { (t: $0, n: newest($0)) }.sorted { $0.n > $1.n }.prefix(15).map { $0.t }
        var out = [Row]()
        if all.count > 6 { out.append(Row(id: "recent", name: L("Adăugate recent", "Recently added"), titles: recent)) }
        if !shows.isEmpty { out.append(Row(id: "shows", name: L("Seriale", "TV shows"), titles: shows)) }
        if !anime.isEmpty { out.append(Row(id: "anime", name: "Anime", titles: anime)) }
        if !movies.isEmpty { out.append(Row(id: "movies", name: L("Filme", "Movies"), titles: movies)) }
        return out
    }
    static func newest(_ t: Title) -> Int64 { t.entries.compactMap { $0.file.mtime }.max() ?? 0 }
    /// "3" or "3-4" from the correction form. A typo such as "1-99999999" used to build a list of millions of episodes
    /// and stop the app; a range is kept to at most 50 episodes, numbers to 0…100000.
    static func episodeList(_ text: String) -> [Int]? {
        let parts = text.split(separator: "-").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }.map { min(max($0, 0), 100_000) }
        guard let a = parts.first else { return nil }
        let b = max(a, parts.last ?? a)
        return Array(a...min(b, a + 49))
    }
}
