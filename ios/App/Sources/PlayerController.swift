import SwiftUI
import MobileVLCKit
import HouseholdCore

/// Playback with VLCKit (libVLC 3.x): direct play of MKV/MP4/AVI/TS/WebM with HEVC/AC-3/DTS/etc.,
/// ASS styling via libass, embedded and sidecar subtitles, audio track selection. Resume uses
/// the shared ProgressSession, so iPad, iPhone and the LG TVs follow the same conflict rules.
struct Track: Identifiable, Hashable { let id: Int32; let name: String }

@MainActor
final class PlayerController: NSObject, ObservableObject, VLCMediaPlayerDelegate {
    @Published var timeMs: Int64 = 0
    @Published var lengthMs: Int64 = 0
    @Published var isPlaying = false
    @Published var syncText = ""
    @Published var firstFrameMs: Int? = nil
    @Published var audioTracks: [Track] = []
    @Published var subtitleTracks: [Track] = []
    @Published var currentAudio: Int32 = -1
    @Published var currentSub: Int32 = -1
    let player = VLCMediaPlayer()
    private(set) var session: ProgressSession?
    private var targetMs: Int64 = 0, startWall = Date(), sampled = false, closing = false, programmaticSeek = false
    private weak var model: AppModel?
    private var entry: Entry?

    func open(_ e: Entry, model m: AppModel, fromStart: Bool) async {
        model = m; entry = e; closing = false; sampled = false; startWall = Date()
        guard let store = m.store, let pid = m.profile?["profileId"] as? String, let adapter = m.adapter else { syncText = "Neconectat"; return }
        let s = try? ProgressSession(store: store, profileId: pid, itemId: e.id, durationMs: Int64(e.file.durationMs ?? 0))
        session = s
        let key = pid + "|" + e.id
        s?.persistQueue = { [weak m] l, obs in Task { @MainActor in m?.persistPending(key, l, obs) } }
        s?.onState = { [weak self] st in Task { @MainActor in self?.syncText = st.superseded ? "Progres mai nou de pe alt dispozitiv păstrat" : st.error != nil ? "Se așteaptă sincronizarea…" : st.waitingToSync ? "Se salvează…" : "✓ Salvat" } }
        var resume: Int64 = 0
        do { resume = try await s?.start().resumeMs ?? 0 } catch { syncText = "Folderul partajat nu răspunde – se continuă local"; resume = ProgressRules.resumePoint(m.progress[e.id]) }
        if fromStart { resume = 0; if (m.progress[e.id].map { ProgressRules.int64($0["positionMs"]) } ?? 0) > 0 { _ = try? await s?.startOver() } }
        targetMs = resume
        let (url, opts) = adapter.vlcURLAndOptions(e.file.smbPath ?? e.file.path, user: m.share.username, password: m.password, domain: m.share.domain)
        let media = VLCMedia(url: url)
        opts.forEach { media.addOption($0) }
        if resume > 0 { media.addOption(":start-time=\(Double(resume) / 1000)") }   // seek before the first frame is shown
        media.addOption(":network-caching=1500")
        player.media = media
        player.delegate = self
        await attachSidecars(e, adapter: adapter)
        player.play()
    }
    private func attachSidecars(_ e: Entry, adapter: SMBShareAdapter) async {
        let prefs = ["ro", "en"]
        let pick = Subtitles.pickDefault(e.file.subtitles, prefs: prefs)
        for (i, t) in e.file.subtitles.enumerated() where t.kind != "bitmap" {
            let path = (t.dir.map { $0.isEmpty ? "" : $0 + "/" } ?? "") + t.name
            guard let raw = try? await adapter.read(path) else { continue }
            let utf8 = Subtitles.utf8ForPlayer(raw, format: t.format, lang: t.lang)
            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("sub-\(e.id)-\(i).\(t.format)")
            try? utf8.data.write(to: tmp)
            player.addPlaybackSlave(tmp, type: .subtitle, enforce: i == pick)
        }
    }
    // MARK: delegate
    nonisolated func mediaPlayerStateChanged(_ n: Notification) { Task { @MainActor in self.stateChanged() } }
    nonisolated func mediaPlayerTimeChanged(_ n: Notification) { Task { @MainActor in self.timeChanged() } }
    private func stateChanged() {
        isPlaying = player.isPlaying
        switch player.state {
        case .playing:
            refreshTracks()
        case .paused:
            if !closing { Task { try? await session?.pause(Int64(player.time.intValue)) } }
        case .ended:
            Task { try? await session?.complete() }
        case .error:
            syncText = "Redarea a eșuat"
        default: break
        }
    }
    private func timeChanged() {
        timeMs = Int64(player.time.intValue); lengthMs = Int64(player.media?.length.intValue ?? 0)
        if lengthMs > 0 { session?.durationMs = lengthMs }
        if !sampled && timeMs > 0 {
            sampled = true; firstFrameMs = Int(Date().timeIntervalSince(startWall) * 1000)
            Diagnostics.shared.sample(itemId: entry?.id ?? "", targetMs: targetMs, observedMs: timeMs, firstFrameMs: firstFrameMs ?? 0)
        }
        if player.isPlaying { Task { try? await session?.tick(timeMs) } }
    }
    func refreshTracks() {
        audioTracks = zip(player.audioTrackIndexes as? [NSNumber] ?? [], player.audioTrackNames as? [String] ?? []).map { Track(id: $0.int32Value, name: $1) }
        subtitleTracks = zip(player.videoSubTitlesIndexes as? [NSNumber] ?? [], player.videoSubTitlesNames as? [String] ?? []).map { Track(id: $0.int32Value, name: $1) }
        currentAudio = player.currentAudioTrackIndex; currentSub = player.currentVideoSubTitleIndex
    }
    // MARK: controls
    func togglePlay() {
        if player.isPlaying { player.pause() } else {
            Task {   // a newer position from another device wins before resuming (refresh rule)
                if let r = try? await session?.refresh(), r.changed { seek(to: r.resumeMs, save: false) }
                player.play()
            }
        }
    }
    func seek(by deltaMs: Int64) { seek(to: max(0, timeMs + deltaMs), save: true) }
    func seek(to ms: Int64, save: Bool) {
        player.time = VLCTime(int: Int32(clamping: ms))
        timeMs = ms
        if save { Task { try? await session?.seeked(ms) } }
    }
    func startOver() { seek(to: 0, save: false); Task { try? await session?.startOver() } }
    func setAudio(_ i: Int32) { player.currentAudioTrackIndex = i; refreshTracks() }
    func setSubtitle(_ i: Int32) { player.currentVideoSubTitleIndex = i; refreshTracks() }
    func background() { if player.isPlaying { player.pause() }; Task { try? await session?.background(Int64(player.time.intValue)) } }
    func foreground() { Task { if let r = try? await session?.refresh(), r.changed, !player.isPlaying { seek(to: r.resumeMs, save: false) } } }
    func close() async {
        guard !closing else { return }; closing = true
        let pos = Int64(player.time.intValue)
        player.stop()
        if sampled { _ = try? await session?.stop(pos) }
        session = nil
        await model?.refreshProgress()
    }
}

struct VLCVideoView: UIViewRepresentable {
    let player: VLCMediaPlayer
    func makeUIView(context: Context) -> UIView { let v = UIView(); v.backgroundColor = .black; player.drawable = v; return v }
    func updateUIView(_ uiView: UIView, context: Context) {}
}

struct PlayerView: View {
    let entry: Entry; let fromStart: Bool
    @EnvironmentObject var model: AppModel
    @StateObject var pc = PlayerController()
    @Environment(\.dismiss) var dismiss
    @Environment(\.scenePhase) var phase
    @State var showControls = true

    var body: some View {
        ZStack {
            VLCVideoView(player: pc.player).ignoresSafeArea().onTapGesture { withAnimation { showControls.toggle() } }
            if showControls {
                VStack {
                    HStack {
                        Button { Task { await pc.close(); dismiss() } } label: { Image(systemName: "xmark").font(.title2).padding() }
                        Text(entry.kind == "movie" ? entry.parsed.title : "\(entry.parsed.title) · \(Library.episodeLabel(entry))").font(.headline).lineLimit(1)
                        Spacer()
                        Text(pc.syncText).font(.caption).padding(8).background(.black.opacity(0.5), in: Capsule())
                    }
                    Spacer()
                    HStack(spacing: 36) {
                        Button { pc.seek(by: -10_000) } label: { Image(systemName: "gobackward.10") }
                        Button { pc.togglePlay() } label: { Image(systemName: pc.isPlaying ? "pause.fill" : "play.fill").font(.system(size: 44)) }
                        Button { pc.seek(by: 10_000) } label: { Image(systemName: "goforward.10") }
                    }.font(.title)
                    Spacer()
                    VStack {
                        Slider(value: Binding(get: { Double(pc.timeMs) }, set: { pc.seek(to: Int64($0), save: true) }), in: 0...Double(max(pc.lengthMs, 1)))
                        HStack {
                            Text(fmt(pc.timeMs)); Spacer()
                            Menu("Audio") { ForEach(pc.audioTracks) { t in Button((t.id == pc.currentAudio ? "● " : "") + t.name) { pc.setAudio(t.id) } } }
                            Menu("Subtitrări") { ForEach(pc.subtitleTracks) { t in Button((t.id == pc.currentSub ? "● " : "") + t.name) { pc.setSubtitle(t.id) } } }
                            Button("De la început") { pc.startOver() }
                            if let nx = model.library.nextEpisode(after: entry.id) { NavigationLink("Episodul următor") { PlayerView(entry: nx, fromStart: false) } }
                            Spacer(); Text(fmt(pc.lengthMs))
                        }.font(.callout)
                    }.padding()
                }.foregroundStyle(.white).background(LinearGradient(colors: [.black.opacity(0.6), .clear, .black.opacity(0.7)], startPoint: .top, endPoint: .bottom))
            }
        }
        .background(Color.black).toolbar(.hidden, for: .navigationBar).statusBarHidden()
        .task { await pc.open(entry, model: model, fromStart: fromStart) }
        .onChange(of: phase) { _, p in if p == .background { pc.background() } else if p == .active { pc.foreground() } }
        .onDisappear { Task { await pc.close() } }
    }
    func fmt(_ ms: Int64) -> String { let s = ms / 1000; return String(format: "%02lld:%02lld:%02lld", s / 3600, (s / 60) % 60, s % 60) }
}
