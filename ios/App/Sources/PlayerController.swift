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
    @Published var ended = false
    let player = VLCMediaPlayer()
    private(set) var session: ProgressSession?
    private var targetMs: Int64 = 0, startWall = Date(), sampled = false, closing = false, programmaticSeek = false
    private weak var model: AppModel?
    private var entry: Entry?
    /// Subtitle choice remembered per profile and title, so every new episode starts with it (else Romanian when there is one).
    private var subPrefKey: String?
    private var userPickedSub = false
    private var rememberedSub: String? { subPrefKey.flatMap { UserDefaults.standard.string(forKey: $0) } }

    func open(_ e: Entry, model m: AppModel, fromStart: Bool) async {
        model = m; entry = e; closing = false; sampled = false; ended = false; startWall = Date()
        audioTracks = []; subtitleTracks = []; timeMs = 0; lengthMs = 0; userPickedSub = false
        guard let store = m.store, let pid = m.profile?["profileId"] as? String, let adapter = m.adapter else { syncText = "Neconectat"; return }
        subPrefKey = "hh.subPref.\(pid).\(e.titleKey)"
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
        let pick = Subtitles.pickSidecar(e.file.subtitles, remembered: rememberedSub)
        for (i, t) in e.file.subtitles.enumerated() where t.kind != "bitmap" {
            let path = (t.dir.map { $0.isEmpty ? "" : $0 + "/" } ?? "") + t.name
            guard let raw = try? await adapter.read(path) else { continue }
            let utf8 = Subtitles.utf8ForPlayer(raw, format: t.format, lang: t.lang)
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("subs-\(e.id)", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let label = t.label.isEmpty ? "Extern \(i + 1)" : t.label
            let tmp = dir.appendingPathComponent("\(label.replacingOccurrences(of: "/", with: "-")).\(t.format)")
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
            ended = false
            refreshTracks()
        case .paused:
            if !closing { Task { try? await session?.pause(Int64(player.time.intValue)) } }
        case .ended:
            ended = true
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
        // VLC finds embedded and sidecar tracks a little after playback starts: keep the lists current
        if Int(player.numberOfAudioTracks) != audioTracks.count + (audioTracks.isEmpty ? 0 : 1) || Int(player.numberOfSubtitlesTracks) != subtitleTracks.count { refreshTracks() }
    }
    func refreshTracks() {
        let a = zip(player.audioTrackIndexes as? [NSNumber] ?? [], player.audioTrackNames as? [String] ?? []).map { Track(id: $0.int32Value, name: $1) }
        audioTracks = a.filter { $0.id >= 0 }   // VLC lists "Disable" as -1; muting is not a track choice here
        subtitleTracks = zip(player.videoSubTitlesIndexes as? [NSNumber] ?? [], player.videoSubTitlesNames as? [String] ?? [])
            .map { Track(id: $0.int32Value, name: $0.int32Value < 0 ? "Dezactivate" : Self.prettyTrack($1)) }
        currentAudio = player.currentAudioTrackIndex; currentSub = player.currentVideoSubTitleIndex
        applyDefaultSubtitle()
    }
    /// Embedded tracks and sidecars show up a moment after playback starts, so this runs each time the list changes,
    /// until the viewer picks a track themselves.
    private func applyDefaultSubtitle() {
        guard !userPickedSub, !subtitleTracks.isEmpty,
              let want = Subtitles.chooseTrack(subtitleTracks.map { (id: $0.id, name: $0.name) }, remembered: rememberedSub),
              want != currentSub, subtitleTracks.contains(where: { $0.id == want }) || want < 0 else { return }
        player.currentVideoSubTitleIndex = want
        currentSub = want
    }
    static func prettyTrack(_ s: String) -> String {
        // sidecar slaves can show up under their file name, which is the track label plus the format
        for ext in [".srt", ".ass", ".ssa", ".vtt", ".sub"] where s.lowercased().hasSuffix(ext) { return String(s.dropLast(ext.count)) }
        return s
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
    func setAudio(_ i: Int32) { player.currentAudioTrackIndex = i; currentAudio = i }
    func setSubtitle(_ i: Int32) {
        player.currentVideoSubTitleIndex = i; currentSub = i; userPickedSub = true
        if let k = subPrefKey { UserDefaults.standard.set(Subtitles.preference(forTrackId: i, name: subtitleTracks.first { $0.id == i }?.name ?? ""), forKey: k) }
    }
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
    func makeUIView(context: Context) -> UIView { let v = UIView(); v.backgroundColor = .black; v.isUserInteractionEnabled = false; player.drawable = v; return v }
    func updateUIView(_ uiView: UIView, context: Context) {}
}

/// Full-screen player: landscape on iPhone, controls that hide themselves, double-tap to skip 10 s,
/// and one panel for audio and subtitles (works in any orientation).
struct PlayerView: View {
    let fromStart: Bool
    @State private var entry: Entry
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var meta: MetaService
    @StateObject private var pc = PlayerController()
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var showControls = true
    @State private var showTracks = false
    @State private var scrub: Double? = nil
    @State private var hideTask: Task<Void, Never>? = nil
    @State private var skipFlash = 0

    init(entry: Entry, fromStart: Bool) { _entry = State(initialValue: entry); self.fromStart = fromStart }

    var next: Entry? { model.library.nextEpisode(after: entry.id) }
    var titleText: String { meta.meta(key: entry.titleKey)?.name ?? entry.parsed.title }
    var subtitleText: String? {
        guard entry.kind != "movie" else { return nil }
        let name = meta.episode(entry)?.name ?? entry.parsed.episodeTitle
        return Library.episodeLabel(entry) + (name.map { " · " + $0 } ?? "")
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VLCVideoView(player: pc.player).ignoresSafeArea()
            tapLayer
            if skipFlash != 0 { skipBadge.transition(.opacity) }
            if showControls { controls.transition(.opacity) }
            if pc.ended, let nx = next, !showTracks { upNext(nx).transition(.move(edge: .trailing).combined(with: .opacity)) }
            if showTracks {
                TrackPanel(pc: pc) { withAnimation(.easeInOut(duration: 0.2)) { showTracks = false }; scheduleHide() }
                    .transition(.opacity)
            }
        }
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
        .toolbar(.hidden, for: .navigationBar)
        .preferredColorScheme(.dark)
        .task {
            Orientation.landscapeForPlayback()
            await pc.open(entry, model: model, fromStart: fromStart)
            scheduleHide()
        }
        .onChange(of: phase) { _, p in if p == .background { pc.background() } else if p == .active { pc.foreground() } }
        .onChange(of: pc.isPlaying) { _, playing in if playing { scheduleHide() } else { withAnimation { showControls = true } } }
        .onDisappear { Orientation.restore(); Task { await pc.close() } }
    }

    // MARK: gestures
    var tapLayer: some View {
        HStack(spacing: 0) {
            Color.clear.contentShape(Rectangle())
                .gesture(TapGesture(count: 2).onEnded { skip(-1) }.exclusively(before: TapGesture().onEnded { toggleControls() }))
            Color.clear.contentShape(Rectangle())
                .gesture(TapGesture(count: 2).onEnded { skip(1) }.exclusively(before: TapGesture().onEnded { toggleControls() }))
        }
        .ignoresSafeArea()
    }
    func toggleControls() {
        withAnimation(.easeInOut(duration: 0.2)) { showControls.toggle() }
        if showControls { scheduleHide() }
    }
    func skip(_ dir: Int) {
        pc.seek(by: Int64(dir) * 10_000)
        withAnimation(.easeOut(duration: 0.15)) { skipFlash = dir }
        Task { try? await Task.sleep(for: .milliseconds(650)); withAnimation { skipFlash = 0 } }
    }
    func scheduleHide() {
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled, pc.isPlaying, !showTracks, scrub == nil else { return }
            withAnimation(.easeInOut(duration: 0.3)) { showControls = false }
        }
    }
    var skipBadge: some View {
        HStack {
            if skipFlash > 0 { Spacer() }
            Label(skipFlash < 0 ? "−10 s" : "+10 s", systemImage: skipFlash < 0 ? "gobackward.10" : "goforward.10")
                .font(.headline).padding(.horizontal, 18).padding(.vertical, 12)
                .background(.black.opacity(0.55), in: Capsule())
                .padding(.horizontal, 60)
            if skipFlash < 0 { Spacer() }
        }
        .allowsHitTesting(false)
    }

    // MARK: controls
    var controls: some View {
        ZStack {
            LinearGradient(stops: [.init(color: .black.opacity(0.75), location: 0), .init(color: .black.opacity(0.15), location: 0.3),
                                   .init(color: .black.opacity(0.15), location: 0.65), .init(color: .black.opacity(0.85), location: 1)],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea().allowsHitTesting(false)
            VStack(spacing: 0) {
                topBar
                Spacer()
                centerButtons
                Spacer()
                bottomBar
            }
            .padding(.horizontal, 20).padding(.vertical, 12)
        }
        .foregroundStyle(.white)
    }

    var topBar: some View {
        HStack(alignment: .center, spacing: 14) {
            Button { Task { await pc.close(); dismiss() } } label: {
                Image(systemName: "chevron.backward").font(.system(size: 18, weight: .bold))
                    .frame(width: 42, height: 42).background(.white.opacity(0.14), in: Circle())
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(titleText).font(.headline).lineLimit(1)
                if let s = subtitleText { Text(s).font(.caption).foregroundStyle(.white.opacity(0.75)).lineLimit(1) }
            }
            Spacer()
            if !pc.syncText.isEmpty {
                Label(pc.syncText, systemImage: pc.syncText.hasPrefix("✓") ? "checkmark.icloud" : "arrow.triangle.2.circlepath")
                    .labelStyle(.titleOnly).font(.caption2).padding(.horizontal, 10).padding(.vertical, 6)
                    .background(.white.opacity(0.12), in: Capsule())
            }
        }
    }

    var centerButtons: some View {
        HStack(spacing: Theme.isPhone ? 64 : 90) {
            roundButton("gobackward.10", size: 26, diameter: 60) { pc.seek(by: -10_000); scheduleHide() }
            roundButton(pc.isPlaying ? "pause.fill" : "play.fill", size: 36, diameter: 82) {
                if pc.ended { pc.startOver() }
                pc.togglePlay(); scheduleHide()
            }
            roundButton("goforward.10", size: 26, diameter: 60) { pc.seek(by: 10_000); scheduleHide() }
        }
    }
    func roundButton(_ icon: String, size: CGFloat, diameter: CGFloat, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: size, weight: .semibold))
                .frame(width: diameter, height: diameter)
                .background(.black.opacity(0.35), in: Circle())
                .overlay(Circle().stroke(.white.opacity(0.18), lineWidth: 1))
                .contentShape(Circle())
        }
        .buttonStyle(CardButtonStyle())
    }

    var bottomBar: some View {
        let length = Double(max(pc.lengthMs, 1))
        let shown = scrub ?? Double(pc.timeMs)
        return VStack(spacing: 12) {
            HStack(spacing: 12) {
                Text(formatClock(Int64(shown))).font(.caption.monospacedDigit())
                Slider(value: Binding(get: { min(shown, length) }, set: { scrub = $0 }), in: 0...length, onEditingChanged: { editing in
                    if editing { hideTask?.cancel() } else {
                        if let s = scrub { pc.seek(to: Int64(s), save: true) }
                        scrub = nil; scheduleHide()
                    }
                })
                .tint(Theme.accent)
                Text("−" + formatClock(max(0, pc.lengthMs - Int64(shown)))).font(.caption.monospacedDigit())
            }
            HStack(spacing: 10) {
                pill("captions.bubble.fill", "Audio și subtitrări") {
                    pc.refreshTracks(); hideTask?.cancel()
                    withAnimation(.easeInOut(duration: 0.2)) { showTracks = true }
                }
                pill("arrow.counterclockwise", "De la început") { pc.startOver(); scheduleHide() }
                Spacer(minLength: 0)
                if let nx = next { pill("forward.end.fill", "Episodul următor") { playNext(nx) } }
            }
        }
    }
    func pill(_ icon: String, _ text: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(text, systemImage: icon)
                .font(.subheadline.weight(.semibold)).lineLimit(1)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(.white.opacity(0.14), in: Capsule())
                .overlay(Capsule().stroke(.white.opacity(0.12)))
                .contentShape(Capsule())
        }
        .buttonStyle(CardButtonStyle())
    }

    func upNext(_ nx: Entry) -> some View {
        VStack {
            Spacer()
            HStack {
                Spacer()
                Button { playNext(nx) } label: {
                    Label("Episodul următor · \(Library.episodeLabel(nx))", systemImage: "play.fill")
                }
                .buttonStyle(PrimaryButtonStyle())
            }
        }
        .padding(28)
    }

    func playNext(_ nx: Entry) {
        Task {
            await pc.close()
            entry = nx
            await pc.open(nx, model: model, fromStart: false)
            withAnimation { showControls = true }
            scheduleHide()
        }
    }
}

/// Audio and subtitle choices in one overlay panel (no system menu, so it behaves the same in every orientation).
struct TrackPanel: View {
    @ObservedObject var pc: PlayerController
    let close: () -> Void
    var body: some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea().onTapGesture(perform: close)
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Audio și subtitrări").font(.title3.bold())
                    Spacer()
                    Button(action: close) {
                        Image(systemName: "xmark").font(.system(size: 15, weight: .bold))
                            .frame(width: 36, height: 36).background(.white.opacity(0.15), in: Circle())
                    }
                }
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .top, spacing: 28) { audioColumn; subtitleColumn }
                    VStack(alignment: .leading, spacing: 18) { audioColumn; subtitleColumn }
                }
            }
            .padding(22)
            .frame(maxWidth: 760)
            .background(Color(white: 0.11).opacity(0.97), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(.white.opacity(0.08)))
            .padding(20)
            .foregroundStyle(.white)
        }
    }
    var audioColumn: some View {
        column("Audio", icon: "speaker.wave.2.fill", tracks: pc.audioTracks, selected: pc.currentAudio, empty: "O singură pistă audio") { pc.setAudio($0) }
    }
    var subtitleColumn: some View {
        column("Subtitrări", icon: "captions.bubble.fill", tracks: pc.subtitleTracks, selected: pc.currentSub, empty: "Nicio subtitrare găsită") { pc.setSubtitle($0) }
    }
    func column(_ title: String, icon: String, tracks: [Track], selected: Int32, empty: String, pick: @escaping (Int32) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(title, systemImage: icon).font(.subheadline.weight(.bold)).foregroundStyle(Theme.accent)
            if tracks.isEmpty { Text(empty).font(.subheadline).foregroundStyle(.secondary) }
            ScrollView {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(tracks) { t in
                        Button { pick(t.id) } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "checkmark").font(.subheadline.bold()).opacity(t.id == selected ? 1 : 0)
                                Text(t.name).font(.body).lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .padding(.vertical, 9).padding(.horizontal, 10)
                            .background(t.id == selected ? Color.white.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 8))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .frame(maxHeight: 220)
        }
        .frame(minWidth: 220, maxWidth: .infinity, alignment: .leading)
    }
}
