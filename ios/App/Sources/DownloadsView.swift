import SwiftUI
import HouseholdCore

/// "1,1 GB", "640 MB".
func formatBytes(_ b: Int64) -> String {
    let mb = Double(max(0, b)) / 1_000_000
    if mb < 1000 { return "\(Int(mb.rounded())) MB" }
    let gb = mb / 1000
    let s = gb < 100 ? String(format: "%.1f", gb) : String(Int(gb.rounded()))
    return (AppLanguage.isEnglish ? s : s.replacingOccurrences(of: ".", with: ",")) + " GB"
}

/// A download's progress as a ring with a stop square, amber like the seek bar.
struct DownloadRing: View {
    let fraction: Double
    var size: CGFloat = 24
    var body: some View {
        ZStack {
            Circle().stroke(.white.opacity(0.2), lineWidth: 2.5)
            Circle().trim(from: 0, to: max(0.02, min(1, fraction))).stroke(Theme.accent, style: StrokeStyle(lineWidth: 2.5, lineCap: .round)).rotationEffect(.degrees(-90))
            RoundedRectangle(cornerRadius: 1.5).fill(Theme.accent).frame(width: size * 0.3, height: size * 0.3)
        }
        .frame(width: size, height: size)
        .animation(.linear(duration: 0.4), value: fraction)
    }
}

/// The small sign of an episode's download: an arrow to download it, the ring while it comes, a green mark once it is here.
struct DownloadMark: View {
    let entry: Entry
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @ObservedObject private var center = DownloadCenter.shared
    @State private var full = false
    private var blocked: Bool { model.offline && !AppModel.isDemo }
    var body: some View {
        Group {
            if let i = center.item(entry.id) { DownloadStateMenu(item: i) } else {
                Button {
                    if DownloadPlan.fits(entry.file.size, free: center.room(DownloadFiles.freeBytes())) { center.add([entry], autoDelete: DownloadSheet.savedAutoDelete, model: model, meta: meta) } else { full = true }
                } label: {
                    Image(systemName: "arrow.down.to.line").font(.system(size: 20, weight: .medium)).foregroundStyle(.white.opacity(0.6))
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(blocked).opacity(blocked ? 0.35 : 1)
                .alert(L("Nu încape pe dispozitiv", "Not enough room"), isPresented: $full) { Button("OK", role: .cancel) {} } message: { Text(L("Episodul are \(formatBytes(entry.file.size)).", "The episode is \(formatBytes(entry.file.size)).")) }
                .accessibilityLabel(L("Descarcă pe acest dispozitiv", "Download to this device"))
            }
        }
    }
}

/// The state of something already asked for; a tap offers what can be done with it.
struct DownloadStateMenu: View {
    let item: DownloadItem
    private let center = DownloadCenter.shared
    @ObservedObject private var progress = DownloadCenter.shared.progress
    var body: some View {
        Menu {
            if item.state == .failed { Button { center.retry(item.id) } label: { Label(L("Încearcă din nou", "Try again"), systemImage: "arrow.clockwise") } }
            Button(role: .destructive) { center.remove([item.id]) } label: {
                item.state == .ready ? Label(L("Șterge de pe acest dispozitiv", "Delete from this device"), systemImage: "trash")
                    : Label(L("Renunță la descărcare", "Cancel the download"), systemImage: "xmark")
            }
        } label: {
            Group {
                switch item.state {
                case .ready: Image(systemName: "arrow.down.circle.fill").font(.system(size: 25)).symbolRenderingMode(.palette).foregroundStyle(.black.opacity(0.85), Theme.seen)
                case .running: DownloadRing(fraction: center.fraction(item))
                case .waiting: Image(systemName: "clock").font(.system(size: 21)).foregroundStyle(.white.opacity(0.5))
                case .failed: Image(systemName: "exclamationmark.circle.fill").font(.system(size: 24)).foregroundStyle(.orange)
                }
            }
            .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel(item.state == .ready ? L("Descărcat", "Downloaded") : item.state == .failed ? L("Descărcarea nu a mers", "The download failed") : L("Se descarcă", "Downloading"))
    }
}

/// "Descarcă pentru drum" on a title's page; while its episodes come, how far they are.
struct DownloadButton: View {
    let title: Title
    let choose: () -> Void
    @EnvironmentObject var model: AppModel
    @ObservedObject private var center = DownloadCenter.shared
    @ObservedObject private var progress = DownloadCenter.shared.progress
    var body: some View {
        let mine = center.items.filter { $0.titleKey == title.key }
        let coming = mine.filter { $0.state == .running || $0.state == .waiting }
        let filmHere = title.kind == "movie" && mine.contains { $0.state == .ready }
        VStack(alignment: .leading, spacing: 6) {
            Button(action: choose) {
                HStack(spacing: 9) {
                    if coming.isEmpty { Image(systemName: filmHere ? "checkmark" : "arrow.down.to.line") } else {
                        DownloadRing(fraction: Double(sum(coming)) / Double(max(1, total(coming))), size: 18)
                    }
                    Text(text(coming, filmHere)).lineLimit(1).minimumScaleFactor(0.8)
                }
                .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.accent)
                .padding(.horizontal, 14).padding(.vertical, 11).frame(maxWidth: .infinity)
                .background(Theme.accent.opacity(0.14), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.accent, lineWidth: 1.5))
                .contentShape(Rectangle())
            }
            .buttonStyle(CardButtonStyle())
            .disabled(model.offline && !AppModel.isDemo || filmHere || (title.kind == "movie" && !coming.isEmpty))
            if model.offline && !AppModel.isDemo && coming.isEmpty && !filmHere {
                Text(L("Descărcarea merge doar acasă, pe Wi-Fi.", "Downloading works only at home, on Wi-Fi.")).font(.footnote).foregroundStyle(.secondary)
            } else if let c = center.copying, coming.contains(where: { $0.id == c }) {
                Text(L("Ține aplicația deschisă până se termină copierea.", "Keep the app open until the copy ends.")).font(.footnote).foregroundStyle(.secondary)
            }
        }
    }
    func sum(_ l: [DownloadItem]) -> Int64 { l.reduce(0) { $0 + center.done($1) } }
    func total(_ l: [DownloadItem]) -> Int64 { l.reduce(0) { $0 + $1.file.size } }
    func text(_ coming: [DownloadItem], _ filmHere: Bool) -> String {
        if filmHere { return L("Descărcat pe acest dispozitiv", "Downloaded to this device") }
        if coming.isEmpty { return L("Descarcă pentru drum", "Download for the road") }
        let what = coming.count == 1 ? L("Se descarcă", "Downloading") : L("Se descarcă \(coming.count) episoade", "Downloading \(coming.count) episodes")
        return what + " · " + L("\(formatBytes(sum(coming))) din \(formatBytes(total(coming)))", "\(formatBytes(sum(coming))) of \(formatBytes(total(coming)))")
    }
}

/// How many episodes to take along, from the first one not seen yet.
struct DownloadSheet: View {
    let title: Title
    let first: Entry
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var center = DownloadCenter.shared
    @State private var picked = 1
    @State private var autoDelete = DownloadSheet.savedAutoDelete
    @State private var free = DownloadFiles.freeBytes()
    static var savedAutoDelete: Bool { UserDefaults.standard.object(forKey: "hh.dlAutoDelete") as? Bool ?? true }

    struct Option { let name: String, detail: String, entries: [Entry]; var bytes: Int64 { entries.reduce(0) { $0 + $1.file.size } } }
    var options: [Option] {
        if title.kind == "movie" { return [Option(name: L("Filmul", "The film"), detail: formatBytes(first.file.size), entries: [first])] }
        func take(_ n: Int?, season: Bool = false) -> [Entry] {
            DownloadPlan.next(title.entries, from: first, count: n, sameSeason: season) { center.item($0.id).map { $0.state != .failed } ?? false || (model.progress[$0.id]?["watched"] as? Bool) == true }
        }
        func span(_ l: [Entry]) -> String { l.count == 1 ? Library.episodeLabel(l[0]) : Library.episodeLabel(l[0]) + " – " + Library.episodeLabel(l[l.count - 1]) }
        var out = [Option]()
        for n in [1, 3, 5] {
            let l = take(n)
            guard l.count == n else { continue }
            out.append(Option(name: n == 1 ? L("Următorul episod", "The next episode") : L("Următoarele \(n)", "The next \(n)"), detail: span(l) + " · " + formatBytes(l.reduce(0) { $0 + $1.file.size }), entries: l))
        }
        let rest = take(nil, season: true)
        if rest.count > 1 && !out.contains(where: { $0.entries == rest }) {
            out.append(Option(name: L("Tot restul sezonului", "The rest of the season"), detail: L("\(rest.count) episoade · ", "\(rest.count) episodes · ") + formatBytes(rest.reduce(0) { $0 + $1.file.size }), entries: rest))
        }
        return out
    }

    var body: some View {
        let all = options
        let now = all.indices.contains(picked) ? all[picked] : all.first
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(L("Descarcă pentru drum", "Download for the road")).font(.title2.weight(.heavy))
                Text(title.kind == "movie" ? (meta.meta(title)?.name ?? title.title) : (meta.meta(title)?.name ?? title.title) + L(" · de la primul episod nevăzut", " · from the first episode not seen yet"))
                    .font(.subheadline).foregroundStyle(.secondary).padding(.bottom, 6)
                if all.isEmpty { Text(L("Episoadele nevăzute sunt deja descărcate sau se descarcă.", "The episodes not seen yet are already downloaded or on their way.")).font(.callout).padding(.vertical, 12) }
                ForEach(Array(all.enumerated()), id: \.offset) { n, o in
                    let on = o.entries == now?.entries, fits = DownloadPlan.fits(o.bytes, free: center.room(free))
                    Button { picked = n } label: {
                        HStack {
                            Text(o.name).font(.body.weight(.semibold))
                            Spacer(minLength: 8)
                            Text(o.detail).font(.footnote.weight(.medium)).foregroundStyle(on ? Theme.accent : .secondary).multilineTextAlignment(.trailing)
                        }
                        .foregroundStyle(on ? Theme.accent : .white)
                        .padding(14)
                        .background((on ? Theme.accent.opacity(0.14) : .white.opacity(0.07)), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay { if on { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.accent, lineWidth: 1.5) } }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).opacity(fits ? 1 : 0.45)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
                if let o = now {
                    Toggle(title.kind == "movie" ? L("Șterge-l singur după ce îl văd", "Delete it by itself once I watched it") : L("Șterge-le singure după ce le văd", "Delete them by themselves once I watched them"), isOn: $autoDelete)
                        .font(.subheadline.weight(.semibold)).tint(Theme.seen).padding(.vertical, 6)
                    let fits = DownloadPlan.fits(o.bytes, free: center.room(free))
                    HStack {
                        Text(L("Cu tot cu subtitrări", "Subtitles included"))
                        Spacer()
                        Text(L("\(formatBytes(free)) liberi pe dispozitiv", "\(formatBytes(free)) free on this device")).foregroundStyle(fits ? Color.secondary : .orange)
                    }
                    .font(.footnote).foregroundStyle(.secondary)
                    Button {
                        UserDefaults.standard.set(autoDelete, forKey: "hh.dlAutoDelete")
                        center.add(o.entries, autoDelete: autoDelete, model: model, meta: meta)
                        dismiss()
                    } label: {
                        Label(!fits ? L("Nu încape pe dispozitiv", "Not enough room") : title.kind == "movie" ? L("Descarcă filmul", "Download the film") : o.entries.count == 1 ? L("Descarcă episodul", "Download the episode") : L("Descarcă \(o.entries.count) episoade", "Download \(o.entries.count) episodes"), systemImage: "arrow.down.to.line")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PrimaryButtonStyle(fullWidth: true)).disabled(!fits).opacity(fits ? 1 : 0.5).padding(.top, 4)
                }
            }
            .padding(.horizontal, 20).padding(.top, 26).padding(.bottom, 20)
        }
        .foregroundStyle(.white)
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
        .presentationBackground(Color(red: 0.105, green: 0.11, blue: 0.135))
        .preferredColorScheme(.dark)
    }
}

/// The "Descărcate" tab (mockup A, 2026-12-21): what plays without the stick, and the room it takes.
struct DownloadsView: View {
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @ObservedObject private var center = DownloadCenter.shared
    @ObservedObject private var progress = DownloadCenter.shared.progress
    @State private var free: Int64 = 0
    @State private var askAll = false
    var body: some View {
        let ready = sorted(center.ready), active = center.active
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    TabHeader(title: L("Descărcate", "Downloads"))
                    if center.items.isEmpty { empty } else {
                        VStack(alignment: .leading, spacing: 18) {
                            room
                            if !active.isEmpty {
                                Text(L("Se descarcă", "Downloading")).font(.title3.bold())
                                if center.copying != nil {
                                    Text(L("Ține aplicația deschisă până se termină copierea.", "Keep the app open until the copy ends.")).font(.footnote).foregroundStyle(.secondary)
                                } else if model.offline {
                                    Text(L("Descărcarea continuă acasă, pe Wi-Fi.", "The downloads go on at home, on Wi-Fi.")).font(.footnote).foregroundStyle(.secondary)
                                }
                                ForEach(active) { row($0) }
                            }
                            if !ready.isEmpty {
                                HStack {
                                    Text(L("Gata de văzut, fără internet", "Ready to watch, no internet needed")).font(.title3.bold())
                                    Spacer()
                                    Menu {
                                        Button(role: .destructive) { askAll = true } label: { Label(L("Șterge tot ce e descărcat", "Delete all downloads"), systemImage: "trash") }
                                    } label: { Image(systemName: "ellipsis").frame(width: 44, height: 30).contentShape(Rectangle()) }
                                        .foregroundStyle(.white.opacity(0.7)).accessibilityLabel(L("Mai multe", "More"))
                                }
                                ForEach(ready) { row($0) }
                            }
                        }
                        .padding(.horizontal, 18).frame(maxWidth: 900, alignment: .leading)
                    }
                }
                .padding(.bottom, 30)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .task(id: center.ready.count) { free = DownloadFiles.freeBytes() }
        .confirmationDialog(L("Ștergi toate episoadele descărcate de pe acest dispozitiv? Pe stick rămân.", "Delete all downloaded episodes from this device? They stay on the stick."), isPresented: $askAll, titleVisibility: .visible) {
            Button(L("Șterge tot", "Delete all"), role: .destructive) { center.remove(center.ready.map { $0.id }) }
        }
    }
    /// By title (the one started last first), then in episode order.
    func sorted(_ l: [DownloadItem]) -> [DownloadItem] {
        let newest = Dictionary(l.map { ($0.titleKey, $0.addedAt) }, uniquingKeysWith: max)
        let order = Dictionary(l.map { ($0.id, center.entry($0, model.library)?.sortKey ?? 0) }, uniquingKeysWith: { a, _ in a })
        return l.sorted { a, b in
            if a.titleKey != b.titleKey { let x = newest[a.titleKey]!, y = newest[b.titleKey]!; return x != y ? x > y : a.titleKey < b.titleKey }
            return (order[a.id] ?? 0, a.id) < (order[b.id] ?? 0, b.id)
        }
    }
    var empty: some View {
        VStack(spacing: 12) {
            Image(systemName: "arrow.down.to.line").font(.system(size: 40, weight: .light)).foregroundStyle(Theme.accent)
            Text(L("Nimic descărcat încă", "Nothing downloaded yet")).font(.title3.bold())
            Text(L("Acasă, pe Wi-Fi, deschide un serial sau un film și apasă „Descarcă pentru drum”. Apoi îl vezi oriunde, fără internet.",
                   "At home, on Wi-Fi, open a show or a film and tap “Download for the road”. Then watch it anywhere, without internet."))
                .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .frame(maxWidth: 420).frame(maxWidth: .infinity).padding(.horizontal, 30).padding(.top, 70)
    }
    var room: some View {
        VStack(spacing: 7) {
            GeometryReader { g in
                let used = Double(center.usedBytes), all = max(1, used + Double(free))
                ZStack(alignment: .leading) {
                    Capsule().fill(.white.opacity(0.14))
                    if used > 0 { Capsule().fill(Theme.accent).frame(width: max(8, g.size.width * used / all)) }
                }
            }
            .frame(height: 8)
            HStack {
                Text("Filmoteca \(formatBytes(center.usedBytes))")
                Spacer()
                Text(L("\(formatBytes(free)) liberi pe dispozitiv", "\(formatBytes(free)) free on this device"))
            }
            .font(.caption.weight(.medium)).foregroundStyle(.secondary)
        }
    }
    func name(_ i: DownloadItem) -> String {
        let t = meta.meta(key: i.titleKey)?.name ?? i.titleName
        return i.label.isEmpty ? t : t + ": " + i.label
    }
    func info(_ i: DownloadItem) -> (text: String, color: Color) {
        switch i.state {
        case .running: return (L("Se descarcă · \(Int(center.fraction(i) * 100))% din \(formatBytes(i.file.size))", "Downloading · \(Int(center.fraction(i) * 100))% of \(formatBytes(i.file.size))"), Theme.accent)
        case .waiting: return (L("Așteaptă", "Waiting") + " · " + formatBytes(i.file.size), .secondary)
        case .failed: return (L("Nu a mers. Atinge semnul ca să încerci din nou.", "It failed. Tap the sign to try again."), .orange)
        case .ready:
            if let r = model.progress[i.id] {
                if (r["watched"] as? Bool) == true { return (L("Văzut", "Watched") + " · " + formatBytes(i.file.size), .secondary) }
                let pos = ProgressRules.int64(r["positionMs"]), dur = ProgressRules.int64(r["durationMs"])
                if pos > 5000 && dur > pos { return (formatRemaining(dur - pos) + " · " + formatBytes(i.file.size), .secondary) }
            }
            return ((i.minutes.map { "\($0) min · " } ?? "") + formatBytes(i.file.size), .secondary)
        }
    }
    @ViewBuilder func row(_ i: DownloadItem) -> some View {
        HStack(spacing: 6) {
            if i.state == .ready, let e = center.entry(i, model.library) {
                NavigationLink { PlayerView(entry: e, fromStart: false) } label: { card(i) }.buttonStyle(CardButtonStyle())
            } else { card(i) }
            DownloadStateMenu(item: i)
        }
    }
    func card(_ i: DownloadItem) -> some View {
        let r = model.progress[i.id], watched = (r?["watched"] as? Bool) == true
        let pos = ProgressRules.int64(r?["positionMs"]), dur = ProgressRules.int64(r?["durationMs"])
        let line = info(i)
        return HStack(spacing: 12) {
            ZStack(alignment: .bottom) {
                ArtImage(url: i.still ?? i.poster) { ArtPlaceholder(title: "", seed: i.titleKey, showTitle: false) }
                if i.state == .ready {
                    Image(systemName: "play.fill").font(.callout).foregroundStyle(.white)
                        .frame(width: 32, height: 32).background(.black.opacity(0.45), in: Circle()).overlay(Circle().stroke(.white.opacity(0.7)))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                if !watched, pos > 5000, dur > 0 { ProgressBar(fraction: Double(pos) / Double(dur)).padding(.horizontal, 6).padding(.bottom, 5) }
            }
            .frame(width: 136, height: 76)
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                Text(name(i)).font(.subheadline.bold()).lineLimit(2).multilineTextAlignment(.leading)
                if let n = i.episodeName { Text(n).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                Text(line.text).font(.caption).foregroundStyle(line.color).lineLimit(2).multilineTextAlignment(.leading)
                if i.state == .ready && !center.missingSubs(i).isEmpty {
                    Text(L("Subtitrarea vine când stickul răspunde din nou", "The subtitles come when the stick answers again")).font(.caption2).foregroundStyle(.orange).multilineTextAlignment(.leading)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }
}
