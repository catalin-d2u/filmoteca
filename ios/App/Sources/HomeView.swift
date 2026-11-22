import SwiftUI
import HouseholdCore

struct HomeView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.horizontalSizeClass) var hsc
    @State var scanning = false
    @State var scanText = ""
    var posterWidth: CGFloat { hsc == .regular ? 170 : 120 }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                continueRow
                section("Filme", model.library.movies)
                section("Seriale", model.library.shows)
                section("Anime", model.library.anime)
                if model.library.byItem.isEmpty { Text("Biblioteca e goală. Apasă ⟳ pentru scanare.").foregroundStyle(.secondary).padding() }
                Text("Metadate și postere TMDB: în etapa 2.").font(.caption2).foregroundStyle(.secondary).padding(.horizontal)
            }.padding(.vertical)
        }
        .navigationTitle("Filmoteca")
        .toolbar { toolbarContent }
        .refreshable { await model.refreshProgress() }
        .task { await model.refreshProgress() }
    }
    @ViewBuilder var continueRow: some View {
        let items = continueItems
        if !items.isEmpty {
            row("Continuă vizionarea") {
                ForEach(items) { item in continuePoster(item) }
            }
        }
    }
    func continuePoster(_ item: ContinueItem) -> some View {
        let pos = ProgressRules.int64(item.record["positionMs"])
        let dur = max(1, ProgressRules.int64(item.record["durationMs"]))
        return NavigationLink { PlayerView(entry: item.entry, fromStart: false) } label: {
            Poster(title: label(item.entry), subtitle: fmt(pos), seed: item.entry.titleKey, width: posterWidth * 1.6, aspect: 16 / 9, progress: Double(pos) / Double(dur))
        }
    }
    var profileLabel: String {
        let avatar = avatarEmoji[model.profile?["avatar"] as? String ?? ""] ?? "🙂"
        return avatar + " " + (model.profile?["name"] as? String ?? "")
    }
    @ToolbarContentBuilder var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button { model.profile = nil } label: { Text(profileLabel) }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            if scanning { Text(scanText).font(.caption) }
            Button { startScan() } label: { Image(systemName: "arrow.clockwise") }
            NavigationLink { DiagnosticsView() } label: { Image(systemName: "stethoscope") }
        }
    }
    func startScan() {
        Task {
            scanning = true
            do { try await model.scan { t in Task { @MainActor in scanText = t } } } catch { scanText = error.localizedDescription }
            scanning = false
        }
    }
    func label(_ e: Entry) -> String { e.kind == "movie" ? e.parsed.title : "\(e.parsed.title) · \(Library.episodeLabel(e))" }
    func fmt(_ ms: Int64) -> String { let s = ms / 1000; return String(format: "%02lld:%02lld:%02lld", s / 3600, (s / 60) % 60, s % 60) }
    @ViewBuilder func section(_ name: String, _ titles: [Title]) -> some View {
        if !titles.isEmpty {
            row(name) { ForEach(titles) { t in NavigationLink { TitleDetailView(title: t) } label: { Poster(title: t.title, subtitle: t.year.map(String.init) ?? (t.kind == "movie" ? "" : "\(t.entries.count) ep."), seed: t.key, width: posterWidth) } } }
        }
    }
    func row<C: View>(_ name: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(name).font(.title2.bold()).padding(.horizontal)
            ScrollView(.horizontal, showsIndicators: false) { LazyHStack(spacing: 14) { content() }.padding(.horizontal) }
        }
    }
}

struct ContinueItem: Identifiable { let record: Record; let entry: Entry; var id: String { entry.id } }

extension HomeView {
    var continueItems: [ContinueItem] {
        ProgressSession.continueWatching(model.progress).compactMap { r -> ContinueItem? in
            guard let e = model.library.byItem[r["itemId"] as? String ?? ""] else { return nil }
            return ContinueItem(record: r, entry: e)
        }
    }
}

struct Poster: View {
    let title: String, subtitle: String, seed: String, width: CGFloat
    var aspect: CGFloat = 2 / 3, progress: Double? = nil
    var body: some View {
        let hue = Double(abs(seed.hashValue % 360)) / 360
        ZStack(alignment: .bottomLeading) {
            LinearGradient(colors: [Color(hue: hue, saturation: 0.45, brightness: 0.35), Color(hue: hue, saturation: 0.55, brightness: 0.12)], startPoint: .topLeading, endPoint: .bottomTrailing)
            VStack(alignment: .leading) { Text(title).font(.headline).lineLimit(3); Text(subtitle).font(.caption).foregroundStyle(.secondary) }.padding(10)
            if let p = progress { GeometryReader { g in Rectangle().fill(Color.accentColor).frame(width: g.size.width * min(1, p), height: 5).frame(maxHeight: .infinity, alignment: .bottom) } }
        }
        .frame(width: width, height: width / aspect).clipShape(RoundedRectangle(cornerRadius: 12)).foregroundStyle(.white)
    }
}

struct TitleDetailView: View {
    let title: Title
    @EnvironmentObject var model: AppModel
    @State var season = 0
    @State var correcting: Entry? = nil
    var body: some View {
        let seasons = Dictionary(grouping: title.entries) { $0.parsed.season ?? ($0.parsed.absolute != nil ? 1 : 0) }
        let keys = seasons.keys.sorted()
        let last = title.entries.compactMap { e in model.progress[e.id].map { (e, $0) } }.max { HLC.compare($0.1["hlc"] as? String, $1.1["hlc"] as? String) < 0 }
        List {
            Section {
                Text(title.title).font(.largeTitle.bold()) + Text(title.year.map { " (\($0))" } ?? "").foregroundColor(.secondary)
                if let l = last, (l.1["watched"] as? Bool) != true, ProgressRules.int64(l.1["positionMs"]) > 5000 {
                    let e = l.0, r = l.1
                    NavigationLink { PlayerView(entry: e, fromStart: false) } label: { Label("Continuă · \(title.kind == "movie" ? "" : Library.episodeLabel(e) + " · ")\(fmt(ProgressRules.int64(r["positionMs"])))", systemImage: "play.fill").bold() }
                } else if let l = last, title.kind != "movie", let nx = model.library.nextEpisode(after: l.0.id) {
                    NavigationLink { PlayerView(entry: nx, fromStart: false) } label: { Label("Episodul următor · \(Library.episodeLabel(nx))", systemImage: "forward.end.fill").bold() }
                }
                if title.kind == "movie", let e = title.entries.first {
                    NavigationLink { PlayerView(entry: e, fromStart: true) } label: { Label("De la început", systemImage: "backward.end.fill") }
                    Button("Corectează titlul") { correcting = e }
                }
            }
            if title.kind != "movie" {
                Picker("Sezon", selection: $season) { ForEach(keys, id: \.self) { Text($0 == 0 ? "Extra" : "Sezonul \($0)").tag($0) } }.pickerStyle(.segmented)
                ForEach(seasons[season] ?? []) { e in
                    NavigationLink { PlayerView(entry: e, fromStart: false) } label: {
                        HStack { Text(Library.episodeLabel(e)).bold().foregroundStyle(Color.accentColor).frame(width: 110, alignment: .leading)
                            Text(e.parsed.episodeTitle ?? e.fileName).lineLimit(1); Spacer()
                            if let r = model.progress[e.id] { Text((r["watched"] as? Bool) == true ? "✓" : fmt(ProgressRules.int64(r["positionMs"]))).font(.caption).foregroundStyle(.secondary) } }
                    }
                    .swipeActions { Button("Corectează") { correcting = e } }
                }
            }
        }
        .onAppear { season = last.map { $0.0.parsed.season ?? ($0.0.parsed.absolute != nil ? 1 : 0) } ?? keys.first ?? 0 }
        .sheet(item: $correcting) { e in CorrectionView(entry: e) }
    }
    func fmt(_ ms: Int64) -> String { let s = ms / 1000; return String(format: "%02lld:%02lld:%02lld", s / 3600, (s / 60) % 60, s % 60) }
}

struct CorrectionView: View {
    let entry: Entry
    @EnvironmentObject var model: AppModel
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
                Picker("Tip", selection: $kind) { Text("Film").tag("movie"); Text("Serial").tag("show"); Text("Anime").tag("anime") }.pickerStyle(.segmented)
                TextField("Titlu", text: $title); TextField("An", text: $year).keyboardType(.numberPad)
                TextField("Sezon", text: $season).keyboardType(.numberPad); TextField("Episod(e), ex. 3 sau 3-4", text: $episodes)
                TextField("Episod absolut (anime)", text: $absolute).keyboardType(.numberPad)
                Text("Corecția se salvează în folderul partajat și apare pe toate dispozitivele.").font(.footnote).foregroundStyle(.secondary)
            }
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Salvează") { Task {
                let parts = episodes.split(separator: "-").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
                let eps: [Int]? = parts.isEmpty ? nil : Array(parts[0]...(parts.last ?? parts[0]))
                try? await model.saveCorrection(entry.id, Correction(kind: kind, title: title, year: Int(year), season: Int(season), episodes: eps, absolute: Int(absolute))); dismiss() } } } }
            .onAppear { kind = entry.kind; title = entry.parsed.title; year = entry.parsed.year.map(String.init) ?? ""; season = entry.parsed.season.map(String.init) ?? ""
                episodes = entry.parsed.episodes.map { $0.map(String.init).joined(separator: "-") } ?? ""; absolute = entry.parsed.absolute.map(String.init) ?? "" }
        }
    }
}
