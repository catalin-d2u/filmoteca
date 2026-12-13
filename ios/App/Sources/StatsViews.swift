import SwiftUI
import HouseholdCore

// MARK: - "Statisticile tale" (2026-12-05, mockup A, in "Pentru tine" only)
// A row under the first suggestion (last month, all time, the no. 1 title, genre, time of day, binge); a tap opens the
// panel with the tabs "<last month>" and "Tot timpul". The numbers and every text come from the TV's own code
// (core/src/stats.js, webos/app/js/stats.js, tools/ios-js/after.js statsPage), so both apps say the same.

struct StatsTile: Codable, Identifiable, Hashable { let id, tab, kicker, big, sub: String; let art: String?; let wide: Bool? }
struct StatsNum: Codable, Hashable { let value, label: String }
struct StatsTop: Codable, Hashable { let key, name, line: String; let frac: Double }
struct StatsGenre: Codable, Hashable { let name, pct: String; let frac: Double }
struct StatsHour: Codable, Hashable { let range: String; let bars: [Double]; let hi: [Int] }
struct StatsBinge: Codable, Hashable { let big, line: String }
struct StatsNr1: Codable, Hashable { let key, kicker, name, line: String }
struct StatsPanel: Codable, Hashable {
    let note: String?; let empty: String?; let nr1: StatsNr1?; let nums: [StatsNum]?; let top: [StatsTop]?
    let genres: [StatsGenre]?; let genreNone: String?; let hour: StatsHour?; let binge: StatsBinge?; let weekday: String?
}
struct StatsTab: Codable, Hashable { let key, label: String }
struct StatsLabels: Codable, Hashable { let top, genre, hour, binge, title: String }
struct StatsPage: Codable, Hashable {
    let row: String; let tabs: [StatsTab]; let tiles: [StatsTile]; let labels: StatsLabels; let panels: [String: StatsPanel]
    /// From the plain JSON the TV's code answers (nil: nothing watched yet).
    init?(_ any: Any?) {
        guard let a = any, !(a is NSNull), JSONSerialization.isValidJSONObject(a), let d = try? JSONSerialization.data(withJSONObject: a),
              let p = try? JSONDecoder().decode(StatsPage.self, from: d) else { return nil }
        self = p
    }
}

/// The row in "Pentru tine".
struct StatsRowView: View {
    let page: StatsPage
    @Environment(\.horizontalSizeClass) var hsc
    var body: some View {
        RowView(name: page.row) {
            ForEach(page.tiles) { t in
                NavigationLink { StatsView(tab: t.tab) } label: { StatsTileView(t: t, regular: hsc == .regular) }
                    .buttonStyle(CardButtonStyle())
            }
        }
    }
}

struct StatsTileView: View {
    let t: StatsTile
    let regular: Bool
    @EnvironmentObject var meta: MetaService
    var body: some View {
        let w: CGFloat = (t.wide == true ? 150 : t.art != nil ? 190 : 132) * (regular ? 1.35 : 1)
        ZStack(alignment: .bottomLeading) {
            if let k = t.art {
                let m = meta.meta(key: k)
                ArtImage(url: m?.backdrop ?? m?.poster) { ArtPlaceholder(title: "", seed: k, showTitle: false) }
                LinearGradient(colors: [.clear, .black.opacity(0.9)], startPoint: .top, endPoint: .bottom)
            } else if t.wide == true {
                LinearGradient(colors: [Color(red: 0.17, green: 0.13, blue: 0.07), Color.white.opacity(0.06)], startPoint: .topLeading, endPoint: .bottomTrailing)
            } else { Theme.card }
            VStack(alignment: .leading, spacing: 3) {
                Text(t.kicker.uppercased()).font(.system(size: 10, weight: .heavy)).tracking(1.2).foregroundStyle(Theme.accent).lineLimit(1)
                Text(t.big).font(.system(size: t.art != nil ? 17 : 21, weight: .heavy)).foregroundStyle(.white).lineLimit(t.art != nil || t.id == "binge" ? 2 : 1).minimumScaleFactor(0.7)
                if !t.sub.isEmpty { Text(t.sub).font(.caption2).foregroundStyle(.white.opacity(0.65)).lineLimit(1) }
            }
            .padding(12)
        }
        .frame(width: w, height: 104 * (regular ? 1.25 : 1))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.stroke))
        .accessibilityElement(children: .combine)
    }
}

/// The whole panel, with the two tabs.
struct StatsView: View {
    @State var tab: String
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var recs: RecsModel
    @EnvironmentObject var meta: MetaService
    @Environment(\.horizontalSizeClass) var hsc
    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            if let p = recs.stats {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(p.labels.title.replacingOccurrences(of: "{name}", with: model.profile?["name"] as? String ?? ""))
                            .font(.system(size: hsc == .regular ? 36 : 28, weight: .heavy)).lineLimit(2)
                        if let n = p.panels[tab]?.note, !n.isEmpty { Text(n).font(.footnote).foregroundStyle(.secondary) }
                        Picker("", selection: $tab) { ForEach(p.tabs, id: \.key) { Text($0.label).tag($0.key) } }
                            .pickerStyle(.segmented).padding(.vertical, 4)
                        if let panel = p.panels[tab] { panelView(panel, p.labels) }
                    }
                    .padding(.horizontal, 18).padding(.bottom, 30).frame(maxWidth: 760, alignment: .leading).frame(maxWidth: .infinity)
                }
                .refreshable { await recs.openStats(model) }
            } else { ProgressView().tint(.white) }
        }
        .navigationBarTitleDisplayMode(.inline)
        .task { await recs.openStats(model) }
    }

    @ViewBuilder func panelView(_ s: StatsPanel, _ l: StatsLabels) -> some View {
        if let e = s.empty {
            Text(e).font(.callout).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.top, 50)
        } else {
            if let n = s.nr1 {
                ZStack(alignment: .bottomLeading) {
                    let m = meta.meta(key: n.key)
                    ArtImage(url: m?.backdrop ?? m?.poster) { ArtPlaceholder(title: "", seed: n.key, showTitle: false) }
                    LinearGradient(colors: [.clear, .black.opacity(0.92)], startPoint: .top, endPoint: .bottom)
                    VStack(alignment: .leading, spacing: 2) {
                        kicker(n.kicker)
                        Text(n.name).font(.title2.weight(.heavy)).lineLimit(2)
                        Text(n.line).font(.footnote).foregroundStyle(.white.opacity(0.8))
                    }.padding(14)
                }
                .frame(height: hsc == .regular ? 220 : 150).clipShape(RoundedRectangle(cornerRadius: 16))
            }
            if let nums = s.nums {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    ForEach(nums, id: \.self) { x in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(x.value).font(.title3.weight(.heavy)).lineLimit(1).minimumScaleFactor(0.7)
                            Text(x.label).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(12).background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
                    }
                }
            }
            if let top = s.top, !top.isEmpty {
                box {
                    kicker(l.top)
                    ForEach(Array(top.enumerated()), id: \.offset) { i, t in
                        HStack(spacing: 10) {
                            Text("\(i + 1)").font(.headline.weight(.black)).foregroundStyle(Theme.accent).frame(width: 18)
                            let m = meta.meta(key: t.key)
                            ArtImage(url: m?.poster) { ArtPlaceholder(title: "", seed: t.key, showTitle: false) }
                                .frame(width: 34, height: 51).clipShape(RoundedRectangle(cornerRadius: 5))
                            VStack(alignment: .leading, spacing: 3) {
                                Text(t.name).font(.subheadline.weight(.bold)).lineLimit(1)
                                Text(t.line).font(.caption2).foregroundStyle(.secondary)
                                bar(t.frac)
                            }
                        }
                    }
                }
            }
            box {
                kicker(l.genre)
                if let g = s.genres, !g.isEmpty {
                    ForEach(g, id: \.self) { x in
                        VStack(spacing: 4) {
                            HStack { Text(x.name).font(.subheadline); Spacer(); Text(x.pct).font(.subheadline.weight(.bold)).foregroundStyle(Theme.accent) }
                            bar(x.frac)
                        }
                    }
                } else { Text(s.genreNone ?? "").font(.subheadline).foregroundStyle(.secondary) }
            }
            if let h = s.hour {
                box {
                    kicker(l.hour)
                    Text(h.range).font(.title3.weight(.heavy))
                    HStack(alignment: .bottom, spacing: 2) {
                        ForEach(0..<min(24, h.bars.count), id: \.self) { i in
                            RoundedRectangle(cornerRadius: 2).fill(h.hi.contains(i) ? Theme.accent : Theme.accent.opacity(0.35))
                                .frame(height: max(3, 80 * h.bars[i]))
                        }
                    }
                    .frame(height: 80, alignment: .bottom)
                    HStack { ForEach(["0", "6", "12", "18", "23"], id: \.self) { Text($0); if $0 != "23" { Spacer() } } }.font(.caption2).foregroundStyle(.secondary)
                }
            }
            box {
                kicker(l.binge)
                if let b = s.binge {
                    Text(b.big).font(.title2.weight(.heavy))
                    Text(b.line).font(.footnote).foregroundStyle(.white.opacity(0.75))
                } else { Text("—").font(.title2.weight(.heavy)) }
                if let w = s.weekday, !w.isEmpty { Text(w).font(.footnote).foregroundStyle(.secondary).padding(.top, 4) }
            }
        }
    }
    func kicker(_ s: String) -> some View { Text(s.uppercased()).font(.system(size: 11, weight: .heavy)).tracking(1.4).foregroundStyle(Theme.accent) }
    func bar(_ f: Double) -> some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.1))
                Capsule().fill(Theme.accent).frame(width: max(4, g.size.width * min(1, max(0, f))))
            }
        }.frame(height: 5)
    }
    func box<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) { c() }.frame(maxWidth: .infinity, alignment: .leading).padding(14).background(Theme.card, in: RoundedRectangle(cornerRadius: 16))
    }
}
