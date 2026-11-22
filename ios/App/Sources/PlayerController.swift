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
    /// Intro and end credits of this episode (chapters, AniSkip or the household's marks).
    @Published private(set) var skipTimes: Skips.Times? = nil
    @Published private(set) var subScale: Double = 1
    @Published private(set) var subDelayMs = 0
    /// Episodes started by the countdown with nobody touching the screen; after 3 the countdown waits for someone.
    static var autoChain = 0
    static let sizes: [Double] = [0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2]
    /// Each device keeps its own size. Until someone changes it: smaller than VLC's own size (1 = 1/16 of the picture
    /// height) on the phone, and smaller still on the tablet, whose picture is much taller.
    static var defaultScale: Double { UIDevice.current.userInterfaceIdiom == .pad ? 0.7 : 0.8 }
    static var savedScale: Double { let x = UserDefaults.standard.double(forKey: "hh.subScale"); return sizes.contains(x) ? x : defaultScale }
    /// Replaced when the subtitle size changes: libVLC reads the text size only when its instance starts.
    private(set) var player: VLCMediaPlayer
    /// Shown in the subtitle panel while the player restarts with a new subtitle size.
    @Published private(set) var applyingSize = false
    private var playerScale: Double
    private weak var videoView: UIView?
    private var mediaURL: URL?, mediaOpts: [String] = [], sidecarFiles: [URL] = []
    /// Track names to pick again after a restart (ids can differ between player instances); "off" = no subtitles.
    private var restoreSub: String?, restoreAudio: String?, restoreUntil = Date.distantPast, pauseAfterStart = false
    private var sizeTask: Task<Void, Never>?
    private(set) var session: ProgressSession?
    private var targetMs: Int64 = 0, startWall = Date(), sampled = false, closing = false, programmaticSeek = false
    private weak var model: AppModel?
    private var entry: Entry?
    /// Subtitle choice remembered per profile and title, so every new episode starts with it (else Romanian when there is one).
    private var subPrefKey: String?
    private var userPickedSub = false
    /// The subtitle choice for this title ({sub, at}): shared on the stick by every device of this profile, newest wins,
    /// with a copy on this device for when the stick can't be reached.
    private var subPref: [String: Any]?
    private var rememberedSub: String? { subPref?["sub"] as? String }
    private var inBackground = false, reopenCount = 0
    private var titleMeta: TitleMeta?
    private var chapters: [Skips.Chapter] = [], chapterTries = 0, lastChapterTry = Date.distantPast
    private(set) var completed = false
    private var delayKey: String { "hh.subDelay." + (entry?.titleKey ?? "") }

    override init() {
        let scale = Self.savedScale
        player = Self.makePlayer(scale: scale); playerScale = scale
        super.init()
    }
    /// Subtitle size for text subtitles (SRT, VTT, plain embedded tracks) as a libVLC instance option:
    /// font height = video height / value, 16 = VLC's normal size. ASS subtitles keep their own styling.
    static func makePlayer(scale: Double) -> VLCMediaPlayer {
        VLCMediaPlayer(options: ["--freetype-rel-fontsize=\(max(6, Int((16 / scale).rounded())))"])
    }
    /// Called by the video view once it exists; the current player (and any later one) draws into it.
    func attachView(_ v: UIView) { videoView = v; player.drawable = v }
    private func install(_ p: VLCMediaPlayer, scale: Double) {
        player = p; playerScale = scale
        p.delegate = self
        if let v = videoView { p.drawable = v }
    }
    /// Stops a player that is being replaced and keeps it alive a moment so libVLC can finish stopping.
    private func retire(_ old: VLCMediaPlayer) {
        old.delegate = nil
        old.stop()
        Task { try? await Task.sleep(nanoseconds: 3_000_000_000); withExtendedLifetime(old) {} }
    }
    private func makeMedia(startMs: Int64) -> VLCMedia? {
        guard let url = mediaURL else { return nil }
        let media = VLCMedia(url: url)
        mediaOpts.forEach { media.addOption($0) }
        if startMs > 0 { media.addOption(":start-time=\(Double(startMs) / 1000)") }   // seek before the first frame is shown
        media.addOption(":network-caching=1500")
        return media
    }

    func open(_ e: Entry, model m: AppModel, meta: TitleMeta?, fromStart: Bool) async {
        model = m; entry = e; closing = false; sampled = false; ended = false; startWall = Date()
        audioTracks = []; subtitleTracks = []; timeMs = 0; lengthMs = 0; userPickedSub = false
        titleMeta = meta; chapters = []; chapterTries = 0; completed = false
        sizeTask?.cancel(); restoreSub = nil; restoreAudio = nil; pauseAfterStart = false; applyingSize = false; sidecarFiles = []; reopenCount = 0; subPref = nil
        subDelayMs = UserDefaults.standard.integer(forKey: "hh.subDelay." + e.titleKey); subScale = Self.savedScale
        updateSkips()
        if !AppModel.isDemo { await SkipService.shared.refresh(e, model: m); updateSkips() }
        guard let store = m.store, let pid = m.profile?["profileId"] as? String, let adapter = m.adapter else { syncText = "Neconectat"; return }
        subPrefKey = "hh.subPref.\(pid).\(e.titleKey)"
        subPref = localPref("hh.subPref.\(pid).\(e.titleKey)")
        if let c = try? Subtitles.prefCollection(pid), let r = try? await store.get(c, Subtitles.prefKey(e.titleKey)) { subPref = Self.newerPref(subPref, r) }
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
        mediaURL = url; mediaOpts = opts
        if playerScale != subScale { retire(player); install(Self.makePlayer(scale: subScale), scale: subScale) }
        player.media = makeMedia(startMs: resume)
        player.delegate = self
        await attachSidecars(e, adapter: adapter)
        player.play()
    }
    /// CI screenshots only (-demoScreen subsize…): plays a clip from the app's Documents folder, no share needed.
    func playDemoFile(_ url: URL) {
        mediaURL = url; mediaOpts = []
        player.media = makeMedia(startMs: 0)
        player.delegate = self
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
            sidecarFiles.append(tmp)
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
            if pauseAfterStart { pauseAfterStart = false; player.pause() }   // was paused when the subtitle size changed
            applyingSize = false
            refreshTracks()
            applyDelay()
            readChapters()
        case .paused:
            if !closing { Task { try? await session?.pause(Int64(player.time.intValue)) } }
        case .ended:
            if !closing, lengthMs > 0, timeMs > 0, lengthMs - timeMs > 30_000, reopenCount < 2 {
                // Not the real end: the stream stopped early (the connection to the stick dropped, often while the app
                // was in the background). Keep the spot and open the file again there instead of counting it as watched.
                reopenCount += 1
                Diagnostics.shared.log("Redarea s-a oprit la \(formatClock(timeMs)) din \(formatClock(lengthMs)); fișierul se redeschide acolo")
                reopen(at: timeMs, playing: !inBackground)
                return
            }
            ended = true
            if !completed { completed = true; Task { try? await session?.complete() } }
        case .error:
            if !closing, timeMs > 0, reopenCount < 2 {
                reopenCount += 1
                Diagnostics.shared.log("Eroare de redare la \(formatClock(timeMs)); fișierul se redeschide acolo")
                reopen(at: timeMs, playing: !inBackground)
                return
            }
            syncText = "Redarea a eșuat"
        default: break
        }
    }
    private func timeChanged() {
        let knewLength = lengthMs > 0
        timeMs = Int64(player.time.intValue); lengthMs = Int64(player.media?.length.intValue ?? 0)
        if lengthMs > 0 { session?.durationMs = lengthMs }
        if lengthMs > 0, !knewLength { updateSkips() }
        if chapters.isEmpty, chapterTries < 4, Date().timeIntervalSince(lastChapterTry) > 2 { readChapters() }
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
        if restoreSub != nil || restoreAudio != nil { restoreChoices() } else { applyDefaultSubtitle() }
    }
    /// After a restart for a new subtitle size, pick the same audio and subtitle tracks again. Tracks appear over a few
    /// seconds (sidecars last), so this keeps trying for a while.
    private func restoreChoices() {
        if let a = restoreAudio, let t = audioTracks.first(where: { $0.name == a }), t.id != player.currentAudioTrackIndex { player.currentAudioTrackIndex = t.id }
        if let s = restoreSub {
            let want: Int32? = s == "off" ? -1 : subtitleTracks.first(where: { $0.name == s })?.id
            if let w = want, w != player.currentVideoSubTitleIndex { player.currentVideoSubTitleIndex = w }
        }
        currentAudio = player.currentAudioTrackIndex; currentSub = player.currentVideoSubTitleIndex
        if Date() > restoreUntil { restoreSub = nil; restoreAudio = nil }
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
        let pref: [String: Any] = ["titleKey": entry?.titleKey ?? "", "sub": Subtitles.preference(forTrackId: i, name: subtitleTracks.first { $0.id == i }?.name ?? ""),
                                   "at": Int(Date().timeIntervalSince1970 * 1000)]
        subPref = pref
        if let k = subPrefKey { UserDefaults.standard.set(pref, forKey: k) }
        // shared so the tablet, the other phone and the TVs start the next episode with the same subtitles
        if let store = model?.store, let pid = model?.profile?["profileId"] as? String, let c = try? Subtitles.prefCollection(pid), let t = entry?.titleKey {
            Task { _ = try? await store.put(c, Subtitles.prefKey(t), pref) }
        }
    }
    private func localPref(_ k: String) -> [String: Any]? {
        if let d = UserDefaults.standard.dictionary(forKey: k), d["sub"] is String { return d }
        if let s = UserDefaults.standard.string(forKey: k) { return ["sub": s, "at": 0] }   // saved by 0.3.0 and earlier
        return nil
    }
    /// Same rule as subtitles.newerPref in the JS core.
    static func newerPref(_ a: [String: Any]?, _ b: [String: Any]?) -> [String: Any]? {
        guard let a, a["sub"] is String else { return b?["sub"] is String ? b : nil }
        guard let b, b["sub"] is String else { return a }
        return ProgressRules.int64(b["at"]) > ProgressRules.int64(a["at"]) ? b : a
    }
    // MARK: subtitle size and delay
    func changeSize(_ dir: Int) {
        guard let i = Self.sizes.firstIndex(of: subScale), Self.sizes.indices.contains(i + dir) else { return }
        subScale = Self.sizes[i + dir]
        UserDefaults.standard.set(subScale, forKey: "hh.subScale")
        sizeTask?.cancel()   // several taps in a row restart the player once
        sizeTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 700_000_000)
            guard !Task.isCancelled else { return }
            self?.restartForSize()
        }
    }
    /// libVLC 3 reads the subtitle text size only when its instance starts, so a new size means a new player that
    /// continues from the same spot with the same tracks and delay (about a second of black picture).
    private func restartForSize() {
        guard !closing, !ended, playerScale != subScale, player.media != nil else { return }
        let pos = Int64(player.time.intValue)
        applyingSize = true
        Diagnostics.shared.log("Mărime subtitrare \(Int((subScale * 100).rounded()))%: player repornit la \(formatClock(pos))")
        reopen(at: pos, playing: player.isPlaying)
    }
    /// Opens the same file again in a new player at `pos`, with the same audio and subtitle tracks and delay.
    private func reopen(at pos: Int64, playing: Bool) {
        guard !closing, mediaURL != nil else { return }
        restoreSub = currentSub < 0 ? "off" : subtitleTracks.first { $0.id == currentSub }?.name
        restoreAudio = audioTracks.first { $0.id == currentAudio }?.name
        restoreUntil = Date().addingTimeInterval(10)
        retire(player)
        install(Self.makePlayer(scale: subScale), scale: subScale)
        player.media = makeMedia(startMs: pos)
        for f in sidecarFiles { player.addPlaybackSlave(f, type: .subtitle, enforce: false) }
        pauseAfterStart = !playing
        audioTracks = []; subtitleTracks = []
        ended = false; timeMs = pos
        player.play()
    }
    func changeDelay(_ dir: Int) {
        subDelayMs = max(-60_000, min(60_000, subDelayMs + dir * 500))
        if subDelayMs == 0 { UserDefaults.standard.removeObject(forKey: delayKey) } else { UserDefaults.standard.set(subDelayMs, forKey: delayKey) }
        applyDelay()
    }
    /// Positive = subtitles later (libVLC spu-delay, in microseconds).
    private func applyDelay() {
        if player.responds(to: NSSelectorFromString("setCurrentVideoSubTitleDelay:")) { player.setValue(subDelayMs * 1000, forKey: "currentVideoSubTitleDelay") }
    }

    // MARK: intro and credits
    private func updateSkips() {
        guard let e = entry else { return }
        skipTimes = SkipService.shared.times(for: e, chapters: chapters, durationMs: lengthMs > 0 ? lengthMs : Int64(e.file.durationMs ?? 0), meta: titleMeta)
    }
    /// Chapters VLC found in the file ("Opening", "Ending", ...). Called a few times, since VLC lists them once the file is open.
    private func readChapters() {
        guard chapters.isEmpty, chapterTries < 4 else { return }
        chapterTries += 1; lastChapterTry = Date()
        let sel = NSSelectorFromString("chapterDescriptionsOfTitle:")
        guard player.responds(to: sel), let imp = player.method(for: sel) else { return }
        typealias Fn = @convention(c) (AnyObject, Selector, Int32) -> Unmanaged<AnyObject>?
        var title: Int32 = 0
        if player.responds(to: NSSelectorFromString("currentTitleIndex")) { title = max(0, (player.value(forKey: "currentTitleIndex") as? NSNumber)?.int32Value ?? 0) }
        guard let arr = (unsafeBitCast(imp, to: Fn.self)(player, sel, title)?.takeUnretainedValue() as? NSArray) as? [[String: Any]] else { return }
        let list: [Skips.Chapter] = arr.compactMap { d in
            var name = "", start: Int64? = nil, dur: Int64? = nil
            for (k, v) in d {
                if k.hasSuffix("Name") { name = v as? String ?? "" }
                else if k.hasSuffix("TimeOffset") { start = (v as? NSNumber)?.int64Value }
                else if k.hasSuffix("Duration") { dur = (v as? NSNumber)?.int64Value }
            }
            guard let s = start else { return nil }
            return Skips.Chapter(start: s, end: dur.map { s + $0 }, name: name)
        }
        guard !list.isEmpty else { return }
        chapters = list
        Diagnostics.shared.log("Capitole: " + list.map { "\($0.name) \(formatClock($0.start))" }.joined(separator: ", "))
        updateSkips()
    }
    func skipIntro() {
        guard let i = skipTimes?.intro else { return }
        seek(to: i.end, save: true)
    }
    /// The countdown (or "Redă acum") moves on from the end credits: this episode counts as watched.
    func markCompleted() async {
        guard !completed else { return }
        completed = true
        _ = try? await session?.complete()
    }
    func mark(_ m: Skips.Mark) async {
        guard let e = entry else { return }
        await SkipService.shared.mark(e, m, durationMs: lengthMs, model: model)
        updateSkips()
    }

    func background() { inBackground = true; if player.isPlaying { player.pause() }; Task { try? await session?.background(Int64(player.time.intValue)) } }
    func foreground() {
        inBackground = false
        // the connection to the stick may have dropped while in the background: open the file again at the same spot
        if !ended, !closing, timeMs > 0, player.state == .error || player.state == .stopped { reopen(at: timeMs, playing: false) }
        Task { if let r = try? await session?.refresh(), r.changed, !player.isPlaying { seek(to: r.resumeMs, save: false) } }
    }
    func close() async {
        guard !closing else { return }; closing = true
        sizeTask?.cancel()
        let pos = Int64(player.time.intValue)
        player.stop()
        if sampled, !completed { _ = try? await session?.stop(pos) }
        session = nil
        await model?.refreshProgress()
    }
}

struct VLCVideoView: UIViewRepresentable {
    let pc: PlayerController
    func makeUIView(context: Context) -> UIView { let v = UIView(); v.backgroundColor = .black; v.isUserInteractionEnabled = false; pc.attachView(v); return v }
    func updateUIView(_ uiView: UIView, context: Context) {}
}


/// Full-screen player: landscape on iPhone, controls that hide themselves, double-tap to skip 10 s,
/// one panel for audio and subtitles (works in any orientation), "Sari peste intro" while the intro plays and
/// a Netflix-style next-episode card whose countdown starts the next episode by itself.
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
    @State private var showMarks = false
    @State private var markStart: Int64? = nil
    @State private var scrub: Double? = nil
    @State private var hideTask: Task<Void, Never>? = nil
    @State private var skipFlash = 0
    // next-episode card
    @State private var upNextLeft: Int? = nil
    @State private var upNextAuto = true
    @State private var upNextDismissed = false
    @State private var upNextTask: Task<Void, Never>? = nil
    @State private var demoSkip = false

    init(entry: Entry, fromStart: Bool) { _entry = State(initialValue: entry); self.fromStart = fromStart }

    var next: Entry? { model.library.nextEpisode(after: entry.id) }
    var titleText: String { meta.meta(key: entry.titleKey)?.name ?? entry.parsed.title }
    var subtitleText: String? {
        guard entry.kind != "movie" else { return nil }
        let name = meta.episode(entry)?.name ?? entry.parsed.episodeTitle
        return Library.episodeLabel(entry) + (name.map { " · " + $0 } ?? "")
    }
    var showSkipIntro: Bool { (demoSkip || Skips.inIntro(pc.skipTimes, pc.timeMs)) && upNextLeft == nil && !showTracks && !showMarks }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VLCVideoView(pc: pc).ignoresSafeArea()
            tapLayer
            if skipFlash != 0 { skipBadge.transition(.opacity) }
            if showControls { controls.transition(.opacity) }
            if showSkipIntro { skipIntroButton.transition(.opacity) }
            if upNextLeft != nil, let nx = next, !showTracks, !showMarks { upNextCard(nx).transition(.move(edge: .trailing).combined(with: .opacity)) }
            if showTracks {
                TrackPanel(pc: pc) { withAnimation(.easeInOut(duration: 0.2)) { showTracks = false }; scheduleHide() }
                    .transition(.opacity)
            }
            if showMarks {
                MarksPanel(pc: pc, entry: entry, markStart: $markStart) { withAnimation(.easeInOut(duration: 0.2)) { showMarks = false }; scheduleHide() }
                    .transition(.opacity)
            }
        }
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
        .toolbar(.hidden, for: .navigationBar)
        .preferredColorScheme(.dark)
        .task {
            Orientation.landscapeForPlayback()
            await pc.open(entry, model: model, meta: meta.meta(key: entry.titleKey), fromStart: fromStart)
            scheduleHide()
            await demo()
        }
        .onChange(of: phase) { _, p in if p == .background { pc.background() } else if p == .active { pc.foreground() } }
        .onChange(of: pc.isPlaying) { _, playing in if playing { scheduleHide() } else { withAnimation { showControls = true } } }
        .onChange(of: pc.timeMs) { _, _ in evaluateUpNext() }
        .onChange(of: pc.ended) { _, ended in if ended { upNextDismissed = false; evaluateUpNext() } }
        .onDisappear { upNextTask?.cancel(); Orientation.restore(); Task { await pc.close() } }
    }

    /// Screens for the CI screenshots (launch arguments -demoLibrary -demoScreen tracks|upnext).
    func demo() async {
        guard AppModel.isDemo, let screen = AppModel.demoScreen else { return }
        try? await Task.sleep(for: .seconds(2))
        if screen == "tracks" { showTracks = true }
        if screen == "upnext", next != nil { demoSkip = false; upNextAuto = true; upNextLeft = 7 }
        if screen == "player" { demoSkip = true }
        // subtitle size check on a real clip: "subsize" plays at the saved size, "subsize2" goes to 200% while playing
        if screen.hasPrefix("subsize"), let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?.appendingPathComponent("subsize.mkv"),
           FileManager.default.fileExists(atPath: url.path) {
            pc.playDemoFile(url)
            try? await Task.sleep(for: .seconds(3))
            if screen == "subsize2" { for _ in 0..<5 { pc.changeSize(1) } }
            try? await Task.sleep(for: .seconds(6))
            withAnimation { showControls = false }
        }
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
        PlayerController.autoChain = 0
        withAnimation(.easeInOut(duration: 0.2)) { showControls.toggle() }
        if showControls { scheduleHide() }
    }
    func skip(_ dir: Int) {
        PlayerController.autoChain = 0
        pc.seek(by: Int64(dir) * 10_000)
        withAnimation(.easeOut(duration: 0.15)) { skipFlash = dir }
        Task { try? await Task.sleep(for: .milliseconds(650)); withAnimation { skipFlash = 0 } }
    }
    func scheduleHide() {
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled, pc.isPlaying, !showTracks, !showMarks, scrub == nil else { return }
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

    // MARK: skip intro
    var skipIntroButton: some View {
        VStack {
            Spacer()
            HStack {
                Spacer()
                Button {
                    PlayerController.autoChain = 0
                    demoSkip = false
                    pc.skipIntro()
                } label: {
                    Label("Sari peste intro", systemImage: "forward.fill")
                        .font(.headline).foregroundStyle(.black)
                        .padding(.horizontal, 20).padding(.vertical, 13)
                        .background(.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .shadow(color: .black.opacity(0.5), radius: 12, y: 4)
                }
                .buttonStyle(CardButtonStyle())
            }
        }
        .padding(.trailing, 26)
        .padding(.bottom, showControls ? 120 : 34)
        .animation(.easeInOut(duration: 0.2), value: showControls)
    }

    // MARK: next-episode card
    func evaluateUpNext() {
        guard !AppModel.isDemo, let nx = next else { return }
        let t = pc.timeMs, at = Skips.upNextAt(pc.skipTimes, durationMs: pc.lengthMs)
        if !pc.ended, let at, t < at - 2000 {   // before the credits (or seeked back): no card
            if upNextLeft != nil { cancelUpNext() }
            upNextDismissed = false
            return
        }
        guard upNextLeft == nil, !upNextDismissed else { return }
        if pc.ended || (at.map { t >= $0 } ?? false) { startUpNext(nx) }
    }
    func startUpNext(_ nx: Entry) {
        upNextTask?.cancel()
        let auto = PlayerController.autoChain < 3
        upNextAuto = auto
        withAnimation(.spring(duration: 0.35)) { upNextLeft = Skips.countdownSeconds }
        guard auto else { return }
        upNextTask = Task { @MainActor in
            while !Task.isCancelled, let left = upNextLeft, left > 0 {
                try? await Task.sleep(for: .seconds(1))
                if Task.isCancelled { return }
                if !pc.isPlaying && !pc.ended { continue }   // paused: the countdown waits too
                withAnimation(.linear(duration: 1)) { upNextLeft = left - 1 }
            }
            if !Task.isCancelled, upNextLeft == 0 { goNext(nx, auto: true) }
        }
    }
    func cancelUpNext() {
        upNextTask?.cancel(); upNextTask = nil
        withAnimation(.easeInOut(duration: 0.2)) { upNextLeft = nil }
    }
    func goNext(_ nx: Entry, auto: Bool) {
        PlayerController.autoChain = auto ? PlayerController.autoChain + 1 : 0
        cancelUpNext()
        Task { await pc.markCompleted(); playNext(nx) }   // the end credits count as watched
    }
    func upNextCard(_ nx: Entry) -> some View {
        let m = meta.meta(key: nx.titleKey)
        let img = meta.episode(nx)?.still ?? m?.backdrop ?? m?.poster
        let name = meta.episode(nx)?.name ?? nx.parsed.episodeTitle
        let label = Library.episodeLabel(nx) + (name.map { " · " + $0 } ?? "")
        let total = Double(Skips.countdownSeconds)
        let progress = upNextAuto ? (total - Double(upNextLeft ?? Skips.countdownSeconds)) / total : 0
        return VStack {
            Spacer()
            HStack {
                Spacer()
                VStack(alignment: .leading, spacing: 0) {
                    if img != nil {
                        ArtImage(url: img) { Color.white.opacity(0.06) }
                            .frame(height: Theme.isPhone ? 112 : 168)
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .top) {
                            Text("EPISODUL URMĂTOR").font(.caption.weight(.heavy)).tracking(1).foregroundStyle(Theme.accent)
                            Spacer()
                            Button { upNextDismissed = true; cancelUpNext() } label: {
                                Image(systemName: "xmark").font(.system(size: 12, weight: .bold))
                                    .frame(width: 26, height: 26).background(.white.opacity(0.15), in: Circle())
                            }
                            .accessibilityLabel("Închide")
                        }
                        Text(label).font(.headline).lineLimit(2)
                        Button { goNext(nx, auto: false) } label: {
                            Label("Redă acum", systemImage: "play.fill")
                                .font(.headline).foregroundStyle(.black)
                                .frame(maxWidth: .infinity).padding(.vertical, 11)
                                .background(alignment: .leading) {
                                    GeometryReader { g in Rectangle().fill(Theme.accent.opacity(0.6)).frame(width: g.size.width * progress) }
                                }
                                .background(.white)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                        .buttonStyle(CardButtonStyle())
                        if upNextAuto, let left = upNextLeft {
                            Text("Începe în \(left) s").font(.caption).foregroundStyle(.white.opacity(0.75))
                        }
                    }
                    .padding(14)
                }
                .frame(width: Theme.isPhone ? 300 : 400)
                .background(Color(white: 0.11).opacity(0.97))
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(.white.opacity(0.1)))
                .shadow(color: .black.opacity(0.5), radius: 18, y: 6)
            }
        }
        .padding(.trailing, 24)
        .padding(.bottom, showControls ? 118 : 26)
        .foregroundStyle(.white)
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
            roundButton("gobackward.10", size: 26, diameter: 60) { PlayerController.autoChain = 0; pc.seek(by: -10_000); scheduleHide() }
            roundButton(pc.isPlaying ? "pause.fill" : "play.fill", size: 36, diameter: 82) {
                PlayerController.autoChain = 0
                if pc.ended { pc.startOver() }
                pc.togglePlay(); scheduleHide()
            }
            roundButton("goforward.10", size: 26, diameter: 60) { PlayerController.autoChain = 0; pc.seek(by: 10_000); scheduleHide() }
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
                pill("flag.fill", "Intro") { hideTask?.cancel(); withAnimation(.easeInOut(duration: 0.2)) { showMarks = true } }
                Spacer(minLength: 0)
                if let nx = next { pill("forward.end.fill", Theme.isPhone ? "Următorul" : "Episodul următor") { playNext(nx) } }
            }
        }
    }
    func pill(_ icon: String, _ text: String, action: @escaping () -> Void) -> some View {
        Button {
            PlayerController.autoChain = 0
            action()
        } label: {
            Label(text, systemImage: icon)
                .font(.subheadline.weight(.semibold)).lineLimit(1)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(.white.opacity(0.14), in: Capsule())
                .overlay(Capsule().stroke(.white.opacity(0.12)))
                .contentShape(Capsule())
        }
        .buttonStyle(CardButtonStyle())
    }

    func playNext(_ nx: Entry) {
        cancelUpNext()
        Task {
            await pc.close()
            entry = nx
            upNextDismissed = false; markStart = nil
            await pc.open(nx, model: model, meta: meta.meta(key: nx.titleKey), fromStart: false)
            withAnimation { showControls = true }
            scheduleHide()
        }
    }
}

/// Audio and subtitle choices in one overlay panel (no system menu, so it behaves the same in every orientation),
/// with the subtitle size and delay.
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
                ViewThatFits(in: .vertical) {
                    content
                    ScrollView { content }
                }
            }
            .padding(22)
            .frame(maxWidth: 980)
            .background(Color(white: 0.11).opacity(0.97), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(.white.opacity(0.08)))
            .padding(20)
            .foregroundStyle(.white)
        }
    }
    var content: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: 22) { audioColumn; subtitleColumn; adjustments.frame(width: 280) }
            VStack(alignment: .leading, spacing: 18) { HStack(alignment: .top, spacing: 22) { audioColumn; subtitleColumn }; adjustments.frame(width: 440, alignment: .leading) }
            VStack(alignment: .leading, spacing: 18) { audioColumn; subtitleColumn; adjustments }
        }
    }
    var audioColumn: some View {
        column("Audio", icon: "speaker.wave.2.fill", tracks: pc.audioTracks, selected: pc.currentAudio, empty: "O singură pistă audio") { pc.setAudio($0) }
    }
    var subtitleColumn: some View {
        column("Subtitrări", icon: "captions.bubble.fill", tracks: pc.subtitleTracks, selected: pc.currentSub, empty: "Nicio subtitrare găsită") { pc.setSubtitle($0) }
    }
    var delayText: String {
        let s = String(format: "%.1f", Double(pc.subDelayMs) / 1000).replacingOccurrences(of: ".", with: ",").replacingOccurrences(of: "-", with: "−")
        return (pc.subDelayMs > 0 ? "+" : "") + s + " s"
    }
    var adjustments: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Reglaje subtitrare", systemImage: "slider.horizontal.3").font(.subheadline.weight(.bold)).foregroundStyle(Theme.accent)
            stepper("Mărime", icon: "textformat.size", value: "\(Int((pc.subScale * 100).rounded()))%", minus: "A−", plus: "A+",
                    canMinus: pc.subScale > PlayerController.sizes.first!, canPlus: pc.subScale < PlayerController.sizes.last!) { pc.changeSize($0) }
            stepper("Decalaj", icon: "clock", value: delayText, minus: "−0,5", plus: "+0,5", canMinus: pc.subDelayMs > -60_000, canPlus: pc.subDelayMs < 60_000) { pc.changeDelay($0) }
            Text(pc.applyingSize ? "Se aplică noua mărime…" : "+ înseamnă că subtitrarea apare mai târziu, − mai devreme. Decalajul se ține minte pentru acest serial. Subtitrările cu stil (ASS) își păstrează mărimea lor.")
                .font(.caption).foregroundStyle(pc.applyingSize ? Theme.accent : .secondary).fixedSize(horizontal: false, vertical: true)
        }
    }
    func stepper(_ title: String, icon: String, value: String, minus: String, plus: String, canMinus: Bool, canPlus: Bool, change: @escaping (Int) -> Void) -> some View {
        HStack(spacing: 8) {
            Label(title, systemImage: icon).font(.subheadline.weight(.semibold)).frame(width: 86, alignment: .leading)
            stepButton(minus, enabled: canMinus) { change(-1) }
            Text(value).font(.body.monospacedDigit().bold()).frame(minWidth: 58)
            stepButton(plus, enabled: canPlus) { change(1) }
        }
    }
    func stepButton(_ text: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(text).font(.subheadline.weight(.heavy)).frame(minWidth: 44).padding(.vertical, 8).padding(.horizontal, 6)
                .background(.white.opacity(0.14), in: Capsule()).overlay(Capsule().stroke(.white.opacity(0.16)))
        }
        .buttonStyle(.plain)
        .disabled(!enabled).opacity(enabled ? 1 : 0.4)
    }
    func column(_ title: String, icon: String, tracks: [Track], selected: Int32, empty: String, pick: @escaping (Int32) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(title, systemImage: icon).font(.subheadline.weight(.bold)).foregroundStyle(Theme.accent)
            if tracks.isEmpty { Text(empty).font(.subheadline).foregroundStyle(.secondary) } else {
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
            .frame(height: min(200, CGFloat(tracks.count) * 44))   // only as tall as the list, scrolls past 4–5 tracks
            }
        }
        .frame(minWidth: 180, maxWidth: .infinity, alignment: .leading)
    }
}

/// "Intro și generic": mark where the intro starts and ends and where the end credits start. One mark serves the whole
/// season on every device (saved on the stick); files with chapters or anime known to AniSkip need no marks.
struct MarksPanel: View {
    @ObservedObject var pc: PlayerController
    let entry: Entry
    @Binding var markStart: Int64?
    let close: () -> Void

    var info: String {
        let src = ["mark": "marcat pe acest episod", "chapters": "din capitolele fișierului", "aniskip": "din AniSkip", "season": "marcat pe alt episod din sezon"]
        let intro = pc.skipTimes?.intro.map { "Intro: \(formatClock($0.start)) – \(formatClock($0.end)) (\(src[$0.source] ?? ""))" } ?? "Intro: necunoscut"
        let credits = pc.skipTimes?.credits.map { "Generic de final: \(formatClock($0.start)) (\(src[$0.source] ?? ""))" }
            ?? "Generic de final: necunoscut (cardul apare cu 20 s înainte de final)"
        return intro + "\n" + credits
    }

    var body: some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea().onTapGesture(perform: close)
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Label("Intro și generic", systemImage: "flag.fill").font(.title3.bold())
                    Spacer()
                    Button(action: close) {
                        Image(systemName: "xmark").font(.system(size: 15, weight: .bold))
                            .frame(width: 36, height: 36).background(.white.opacity(0.15), in: Circle())
                    }
                }
                Text(info).font(.footnote).foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 4) {
                    row("Introul începe acum · \(formatClock(pc.timeMs))", icon: "flag") { markStart = pc.timeMs; close() }
                    if let s = markStart, pc.timeMs > s + 5000 {
                        row("Introul se termină acum · \(formatClock(pc.timeMs)) (început \(formatClock(s)))", icon: "flag.checkered") {
                            let end = pc.timeMs
                            Task { await pc.mark(.intro(s, end)) }
                            markStart = nil; close()
                        }
                    }
                    row("Genericul de final începe acum · \(formatClock(pc.timeMs))", icon: "forward.end") {
                        let t = pc.timeMs
                        Task { await pc.mark(.credits(t)) }
                        close()
                    }
                    if SkipService.shared.hasOwnMarks(entry) {
                        row("Șterge marcajele acestui episod", icon: "trash") { Task { await pc.mark(.clear) }; markStart = nil; close() }
                    }
                }
                Text(markStart != nil ? "Început marcat la \(formatClock(markStart!)). Lasă introul să ruleze și apasă din nou „Intro” când se termină."
                     : "Marchezi o dată și se folosește pentru tot sezonul, pe toate dispozitivele. Unde fișierul are capitole sau AniSkip știe timpii, nu trebuie să marchezi nimic.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            .padding(22)
            .frame(maxWidth: 620)
            .background(Color(white: 0.11).opacity(0.97), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(.white.opacity(0.08)))
            .padding(20)
            .foregroundStyle(.white)
        }
    }
    func row(_ text: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.subheadline.bold()).foregroundStyle(Theme.accent).frame(width: 22)
                Text(text).font(.body).lineLimit(2)
                Spacer(minLength: 0)
            }
            .padding(.vertical, 10).padding(.horizontal, 10)
            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
