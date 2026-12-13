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
    /// Recap, intro and end credits of this episode, found by the app itself (chapters, AniSkip, TheIntroDB/IntroDB).
    @Published private(set) var skipTimes: Skips.Times? = nil
    /// "Sari peste rezumat" / "Sari peste intro" tapped ("recap", "intro"): that button stays away until the viewer seeks
    /// back themselves. VLC keeps reporting the old spot for a moment while it seeks, so a button used to come back, and
    /// each tap jumped to its end again.
    @Published private(set) var skipped = Set<String>()
    private var lastSkipAt = Date.distantPast
    /// The part a "Sari peste …" button is offered for now: "recap", "intro" or nil.
    var offeredSkip: String? {
        if !skipped.contains("recap"), Skips.inRecap(skipTimes, timeMs) { return "recap" }
        if !skipped.contains("intro"), Skips.inIntro(skipTimes, timeMs) { return "intro" }
        return nil
    }
    var offersSkipIntro: Bool { offeredSkip != nil }
    #if DEBUG
    private(set) var seeksForTest: [Int64] = []
    #endif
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
    private var mediaURL: URL?, mediaOpts: [String] = []
    private(set) var sidecarFiles: [URL] = []   // read by the self-test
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
    private var rememberedSub: String? { Subtitles.rememberedChoice(sub: subPref?["sub"] as? String, at: (subPref?["at"] as? NSNumber)?.doubleValue) }
    private var inBackground = false, reopenCount = 0
    private var titleMeta: TitleMeta?
    private var chapters: [Skips.Chapter] = [], chapterTries = 0, lastChapterTry = Date.distantPast
    private(set) var completed = false
    private var delayKey: String { "hh.subDelay." + (entry?.titleKey ?? "") }
    /// The episode now in the player; the screen follows it when the next episode starts.
    @Published private(set) var current: Entry?
    /// Bumped by every open and close: work started for an earlier episode (or before Back) sees it changed and stops,
    /// so a slow stick can never start the picture again behind a closed player.
    private(set) var generation = 0
    /// Back was pressed or the screen went away: nothing may start playing in this player any more.
    private(set) var left = false
    private var goingNext = false, resumeToken = 0
    // "Statisticile tale": the time really played (steps of the picture's clock up to 3 s; a jump or a stall adds nothing),
    // handed to the TV's code (webos/app/js/stats.js) every 15 s, and when the picture pauses, ends or closes
    private var statPos: Int64?, statMs: Int64 = 0, statItem: (pid: String, id: String)?, statSentAt = Date()
    private var statChain: Task<Void, Never>?   // reports run one after the other, in the order they were made
    private func statStep() {
        guard player.isPlaying, !closing, let e = entry, let pid = model?.profile?["profileId"] as? String else { statPos = nil; return }
        if statItem?.id != e.id || statItem?.pid != pid { sendStats(); statItem = (pid, e.id); statPos = nil }
        if let p = statPos { let d = timeMs - p; if d > 0 && d <= 3000 { statMs += d } }
        statPos = timeMs
        if statMs > 0 && Date().timeIntervalSince(statSentAt) > 15 { sendStats() }
    }
    /// One more episode or film for the file playing now (what was played of another file is reported first).
    private func statsDone() {
        if statItem?.id == entry?.id { sendStats(done: true, flush: true) }
        else if let e = entry, let pid = model?.profile?["profileId"] as? String { sendStats(); statItem = (pid, e.id); sendStats(done: true, flush: true) }
    }
    private func sendStats(done: Bool = false, flush: Bool = false) {
        let ms = statMs, it = statItem; statMs = 0; statSentAt = Date(); statPos = nil
        guard let it else { return }
        let prev = statChain
        statChain = Task {
            await prev?.value
            if ms > 0 { _ = try? await JSCore.shared.call("statsPlayed", [it.pid, it.id, ms]) }
            if done { _ = try? await JSCore.shared.call("statsDone", [it.pid, it.id]) }
            if flush { _ = try? await JSCore.shared.call("statsFlush") }
        }
    }
    /// Episodes opened by this player (the self-test counts them).
    private(set) var opens = 0
    /// Saved delay for a title, kept in the range the panel offers (a damaged value used to overflow and stop the app).
    static func savedDelay(_ titleKey: String) -> Int {
        let v = UserDefaults.standard.integer(forKey: "hh.subDelay." + titleKey)
        return max(-60_000, min(60_000, v))
    }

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
        guard !left else { return }
        generation &+= 1
        let gen = generation
        opens += 1
        model = m; entry = e; current = e; closing = false; sampled = false; ended = false; startWall = Date()
        audioTracks = []; subtitleTracks = []; timeMs = 0; lengthMs = 0; userPickedSub = false
        titleMeta = meta; chapters = []; chapterTries = 0; completed = false; skipped = []
        sizeTask?.cancel(); restoreSub = nil; restoreAudio = nil; pauseAfterStart = false; applyingSize = false; sidecarFiles = []; reopenCount = 0; subPref = nil
        subDelayMs = Self.savedDelay(e.titleKey); subScale = Self.savedScale
        updateSkips()
        guard let store = m.store, let pid = m.profile?["profileId"] as? String, let adapter = m.adapter, !m.away else {
            syncText = m.away ? L("Filmele de pe stick pornesc doar acasă, pe Wi-Fi", "The stick's videos play only at home, on Wi-Fi") : L("Neconectat", "Not connected"); return
        }
        subPrefKey = "hh.subPref.\(pid).\(e.titleKey)"
        subPref = localPref("hh.subPref.\(pid).\(e.titleKey)")
        if let c = try? Subtitles.prefCollection(pid), let r = try? await store.get(c, Subtitles.prefKey(e.titleKey)) { subPref = Self.newerPref(subPref, r) }
        guard gen == generation, !closing else { return }   // Back while the stick answered
        let s = try? ProgressSession(store: store, profileId: pid, itemId: e.id, durationMs: Int64(e.file.durationMs ?? 0))
        session = s
        let key = pid + "|" + e.id
        s?.persistQueue = { [weak m] l, obs in Task { @MainActor in m?.persistPending(key, l, obs) } }
        s?.onState = { [weak self] st in Task { @MainActor in self?.syncText = st.superseded ? L("Progres mai nou de pe alt dispozitiv păstrat", "Kept newer progress from another device") : st.error != nil ? L("Se așteaptă sincronizarea…", "Waiting to sync…") : st.waitingToSync ? L("Se salvează…", "Saving…") : "✓ Salvat" } }
        var resume: Int64 = 0
        do { resume = try await s?.start().resumeMs ?? 0 } catch { syncText = L("Folderul partajat nu răspunde – se continuă local", "The shared folder is not answering – carrying on locally"); resume = ProgressRules.resumePoint(m.progress[e.id]) }
        guard gen == generation, !closing else { return }
        if fromStart { resume = 0; if (m.progress[e.id].map { ProgressRules.int64($0["positionMs"]) } ?? 0) > 0 { _ = try? await s?.startOver() } }
        guard gen == generation, !closing else { return }
        targetMs = resume
        guard let pb = try? adapter.playback(e.file.smbPath ?? e.file.path, user: m.share.username, password: m.password, domain: m.share.domain) else {
            syncText = L("Adresa fișierului nu e bună", "The file address is not valid"); return
        }
        mediaURL = pb.0; mediaOpts = pb.1
        if playerScale != subScale { retire(player); install(Self.makePlayer(scale: subScale), scale: subScale) }
        player.media = makeMedia(startMs: resume)
        player.delegate = self
        await attachSidecars(e, adapter: adapter, gen: gen)
        guard gen == generation, !closing else { return }
        player.play()
    }
    /// CI screenshots only (-demoScreen subsize…): plays a clip from the app's Documents folder, no share needed.
    func playDemoFile(_ url: URL) {
        mediaURL = url; mediaOpts = []
        player.media = makeMedia(startMs: 0)
        player.delegate = self
        player.play()
    }
    private func attachSidecars(_ e: Entry, adapter: AppShare, gen: Int) async {
        let pick = Subtitles.pickSidecar(e.file.subtitles, remembered: rememberedSub)
        var missed: [Int] = []
        for (i, t) in e.file.subtitles.enumerated() where t.kind != "bitmap" {
            let got = await Self.readSidecar(t, adapter)
            guard gen == generation, !closing else { return }
            switch got {
            case .data(let raw): addSidecar(e, i, t, raw, enforce: i == pick)
            case .gone: break   // deleted or renamed since the scan: nothing to wait for
            case .noAnswer: missed.append(i)
            }
        }
        guard !missed.isEmpty else { return }
        // The stick answered too slowly (weak Wi-Fi): playback starts without them, and the missing files are asked for
        // again a few times (about 4 minutes of waiting in all) while the same episode is open.
        Diagnostics.shared.log("Subtitle file(s) not read yet, trying again while the episode plays: " + missed.map { e.file.subtitles[$0].name }.joined(separator: ", "))
        Task { [weak self, missed] in
            var waiting = missed
            for wait in [2, 5, 10, 20, 30, 30, 30, 30, 30, 30] as [UInt64] {
                try? await Task.sleep(nanoseconds: wait * 1_000_000_000)
                guard let self, gen == self.generation, !self.closing else { return }
                var still: [Int] = []
                for i in waiting {
                    let t = e.file.subtitles[i]
                    let got = await Self.readSidecar(t, adapter)
                    guard gen == self.generation, !self.closing else { return }
                    switch got {
                    case .data(let raw):
                        self.addSidecar(e, i, t, raw, enforce: i == pick && !self.userPickedSub)
                        Diagnostics.shared.log("Subtitle file read on a later try: " + t.name)
                    case .gone: break
                    case .noAnswer: still.append(i)
                    }
                }
                waiting = still
                if waiting.isEmpty { return }
            }
            Diagnostics.shared.log("Subtitle file(s) still not read after 4 minutes: " + waiting.map { e.file.subtitles[$0].name }.joined(separator: ", "))
        }
    }
    private enum SidecarRead { case data(Data), gone, noAnswer }
    private static func readSidecar(_ t: SubtitleTrack, _ adapter: AppShare) async -> SidecarRead {
        do { return .data(try await adapter.read(sidecarPath(t))) }
        catch let e as POSIXError where e.code == .ENOENT { return .gone }
        catch CoreError.notFound { return .gone }
        catch { return .noAnswer }
    }
    private static func sidecarPath(_ t: SubtitleTrack) -> String { (t.dir.map { $0.isEmpty ? "" : $0 + "/" } ?? "") + t.name }
    private func addSidecar(_ e: Entry, _ i: Int, _ t: SubtitleTrack, _ raw: Data, enforce: Bool) {
        let utf8 = Subtitles.utf8ForPlayer(raw, format: t.format, lang: t.lang)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("subs-\(e.id)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let label = t.lang == nil && t.label.isEmpty ? L("Extern \(i + 1)", "External \(i + 1)") : Subtitles.label(t.lang, t.flags, t.format, english: AppLanguage.isEnglish)
        let tmp = dir.appendingPathComponent("\(label.replacingOccurrences(of: "/", with: "-")).\(t.format)")
        try? utf8.data.write(to: tmp)
        sidecarFiles.append(tmp)
        player.addPlaybackSlave(tmp, type: .subtitle, enforce: enforce)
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
            sendStats(flush: true)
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
            if !completed { completed = true; sendStats(done: true, flush: true); Task { try? await session?.complete() } }
        case .error:
            if !closing, timeMs > 0, reopenCount < 2 {
                reopenCount += 1
                Diagnostics.shared.log("Eroare de redare la \(formatClock(timeMs)); fișierul se redeschide acolo")
                reopen(at: timeMs, playing: !inBackground)
                return
            }
            syncText = L("Redarea a eșuat", "Playback failed")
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
        statStep()
        // VLC finds embedded and sidecar tracks a little after playback starts: keep the lists current
        if Int(player.numberOfAudioTracks) != audioTracks.count + (audioTracks.isEmpty ? 0 : 1) || Int(player.numberOfSubtitlesTracks) != subtitleTracks.count { refreshTracks() }
    }
    func refreshTracks() {
        let a = zip(player.audioTrackIndexes as? [NSNumber] ?? [], player.audioTrackNames as? [String] ?? []).map { Track(id: $0.int32Value, name: $1) }
        audioTracks = a.filter { $0.id >= 0 }   // VLC lists "Disable" as -1; muting is not a track choice here
        subtitleTracks = zip(player.videoSubTitlesIndexes as? [NSNumber] ?? [], player.videoSubTitlesNames as? [String] ?? [])
            .map { Track(id: $0.int32Value, name: $0.int32Value < 0 ? L("Dezactivate", "Off") : Self.prettyTrack($1)) }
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
        if player.isPlaying { player.pause(); return }
        guard !closing else { return }
        resumeToken &+= 1
        let token = resumeToken, gen = generation
        // A newer position from another device wins before resuming (refresh rule), but a slow stick must not hold the
        // button: after 1.5 s playback goes on from here, and a late answer is ignored.
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            self?.resume(token, gen, at: nil)
        }
        Task { [weak self] in
            let r = try? await self?.session?.refresh()
            self?.resume(token, gen, at: r?.changed == true ? r?.resumeMs : nil)
        }
    }
    /// The first of the two answers above starts playback; the other one finds the token used.
    private func resume(_ token: Int, _ gen: Int, at ms: Int64?) {
        guard token == resumeToken, gen == generation, !closing else { return }
        resumeToken &+= 1
        if let ms { seek(to: ms, save: false) }
        player.play()
    }
    /// The viewer's own seeks (±10 s, the seek bar, from the start): going back into the intro offers the button again.
    func seek(by deltaMs: Int64) { scrub(to: max(0, timeMs + deltaMs)) }
    func scrub(to ms: Int64) { skipped = []; seek(to: ms, save: true) }
    func seek(to ms: Int64, save: Bool) {
        #if DEBUG
        seeksForTest.append(ms)
        #endif
        player.time = VLCTime(int: Int32(clamping: ms))
        timeMs = ms; statPos = nil
        if save { Task { try? await session?.seeked(ms) } }
    }
    func startOver() { skipped = []; seek(to: 0, save: false); Task { try? await session?.startOver() } }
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
        subDelayMs = max(-60_000, min(60_000, subDelayMs + max(-1, min(1, dir)) * 500))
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
    /// Skips the recap or the intro playing now. A recap that ends where the intro starts hands the button over to
    /// "Sari peste intro"; a second tap within a second (still the same press, or VLC still jumping) does nothing,
    /// so it never skips the intro too.
    func skipIntro() {
        guard let seg = offeredSkip, Date().timeIntervalSince(lastSkipAt) > 1.0 else { return }
        let part = seg == "recap" ? skipTimes?.recap : skipTimes?.intro
        guard let p = part else { return }
        skipped.insert(seg); lastSkipAt = Date()
        if seg == "intro" { skipped.insert("recap") }   // past the intro: a recap before it is behind us too
        seek(to: p.end, save: true)
    }
    #if DEBUG
    func useChaptersForTest(_ c: [Skips.Chapter]) { chapters = c; updateSkips() }
    #endif
    /// The countdown (or "Redă acum") moves on from the end credits: this episode counts as watched.
    func markCompleted() async {
        guard !completed else { return }
        completed = true
        statsDone()
        _ = try? await session?.complete()
    }

    func background() { inBackground = true; if player.isPlaying { player.pause() }; sendStats(flush: true); Task { try? await session?.background(Int64(player.time.intValue)) } }
    func foreground() {
        inBackground = false
        guard !closing else { return }
        // the connection to the stick may have dropped while in the background: open the file again at the same spot
        if !ended, timeMs > 0, player.state == .error || player.state == .stopped { reopen(at: timeMs, playing: false) }
        let gen = generation
        Task { [weak self] in
            guard let r = try? await self?.session?.refresh(), r.changed, let self, gen == self.generation, !self.closing, !self.player.isPlaying else { return }
            self.seek(to: r.resumeMs, save: false)
        }
    }
    /// Stops picture and sound at once, without waiting for the stick. Answers what is left to save, or nil when the
    /// player was already closed.
    private func shutDown() -> (pos: Int64, session: ProgressSession?, save: Bool)? {
        guard !closing else { return nil }
        let pos = Int64(player.time.intValue)
        // stopped in the last seconds (the file counts as watched): one more episode or film in the statistics too
        if sampled, !completed, !ended, ProgressRules.isWatched(pos, lengthMs) { statsDone() } else { sendStats(flush: true) }
        closing = true; generation &+= 1
        sizeTask?.cancel(); resumeToken &+= 1
        player.stop()
        isPlaying = false
        let s = session; session = nil
        return (pos, s, sampled && !completed)
    }
    func close() async {
        guard let c = shutDown() else { return }
        if c.save { _ = try? await c.session?.stop(c.pos) }
        await model?.refreshProgress()
    }
    /// Back, or the player screen going away: everything stops now (also an episode that is still starting, or the next
    /// one about to start) and the spot is saved in the background, so Back answers at once even on a slow stick.
    func leave() {
        left = true
        guard let c = shutDown() else { return }
        let m = model, p = player
        Task {
            if c.save { _ = try? await c.session?.stop(c.pos) }
            await m?.refreshProgress()
            try? await Task.sleep(nanoseconds: 3_000_000_000)   // libVLC finishes stopping before the player is freed (see retire)
            withExtendedLifetime(p) {}
        }
    }
    /// Next episode (countdown, "Redă acum" or the button). Ignored while one is already starting; Back meanwhile
    /// cancels it. Answers whether the next episode was opened.
    @discardableResult func playNext(_ nx: Entry, meta: TitleMeta?, markWatched: Bool) async -> Bool {
        guard !goingNext, !closing, !left, let m = model else { return false }
        goingNext = true
        defer { goingNext = false }
        let gen = generation
        if markWatched { await markCompleted() }   // the end credits count as watched
        guard gen == generation, !closing, !left else { return false }
        await close()
        guard !left else { return false }
        await open(nx, model: m, meta: meta, fromStart: false)
        return !left && current?.id == nx.id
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
    @StateObject private var levels = SwipeLevels()
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var showControls = true
    @State private var showTracks = false
    @State private var scrub: Double? = nil
    @State private var hideTask: Task<Void, Never>? = nil
    @State private var skipFlash = 0
    // next-episode card
    @State private var upNextLeft: Int? = nil
    @State private var upNextAuto = true
    @State private var upNextDismissed = false
    /// "Redă acum" (or the countdown) was used and this episode is still being saved: the card must not come back meanwhile.
    @State private var startingNext = false
    /// When the last episode change finished: the new episode shows its controls with "Următorul" in the same place,
    /// so a quick second tap would skip one more episode (seen on the TV).
    @State private var switchedAt = Date.distantPast
    @State private var upNextTask: Task<Void, Never>? = nil
    @State private var demoSkip = false

    init(entry: Entry, fromStart: Bool) { _entry = State(initialValue: entry); self.fromStart = fromStart }

    var next: Entry? { model.library.nextEpisode(after: entry.id) }
    var previous: Entry? { model.library.previousEpisode(before: entry.id) }
    var titleText: String { meta.meta(key: entry.titleKey)?.name ?? entry.parsed.title }
    var subtitleText: String? {
        guard entry.kind != "movie" else { return nil }
        let name = meta.episode(entry)?.name ?? entry.parsed.episodeTitle
        return Library.episodeLabel(entry) + (name.map { " · " + $0 } ?? "")
    }
    var showSkipIntro: Bool { (demoSkip || pc.offersSkipIntro) && upNextLeft == nil && !showTracks }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VLCVideoView(pc: pc).ignoresSafeArea()
            HiddenVolumeView(levels: levels).frame(width: 1, height: 1).allowsHitTesting(false)
            tapLayer
            if let k = levels.shown { SwipeLevelBar(kind: k, level: levels.level).transition(.opacity) }
            if skipFlash != 0 { skipBadge.transition(.opacity) }
            if showControls { controls.transition(.opacity) }
            if showSkipIntro { skipIntroButton.transition(.opacity) }
            if upNextLeft != nil, let nx = next, !showTracks { upNextCard(nx).transition(.move(edge: .trailing).combined(with: .opacity)) }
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
            levels.fallbackVolume = { [weak pc] v in pc?.player.audio?.volume = Int32((v * 100).rounded()) }
            await pc.open(entry, model: model, meta: meta.meta(key: entry.titleKey), fromStart: fromStart)
            scheduleHide()
            await demo()
        }
        .onChange(of: phase) { _, p in if p == .background { levels.restoreBrightness(); pc.background() } else if p == .active { pc.foreground() } }
        .onChange(of: pc.isPlaying) { _, playing in if playing { scheduleHide() } else { withAnimation { showControls = true } } }
        .onChange(of: pc.timeMs) { _, _ in evaluateUpNext() }
        .onChange(of: pc.ended) { _, ended in if ended { upNextDismissed = false; evaluateUpNext() } }
        .onChange(of: pc.current) { _, c in if let c, c.id != entry.id { entry = c; upNextDismissed = false } }
        .onAppear { JSCore.shared.playerOpen = true }   // suggestions work stops while a video plays, as on the TV
        .onDisappear { JSCore.shared.playerOpen = false; upNextTask?.cancel(); levels.restoreBrightness(); Orientation.restore(); pc.leave() }
    }

    /// Screens for the CI screenshots (launch arguments -demoLibrary -demoScreen tracks|upnext).
    func demo() async {
        guard AppModel.isDemo, let screen = AppModel.demoScreen else { return }
        try? await Task.sleep(for: .seconds(2))
        if screen == "tracks" { showTracks = true }
        if screen == "upnext", next != nil { demoSkip = false; upNextAuto = true; upNextLeft = 7 }
        if screen == "player" { demoSkip = true }
        if screen == "swipe" { withAnimation { showControls = false }; levels.level = 0.7; levels.shown = .brightness }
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
    /// Tap = show/hide controls, double tap = ±10 s, vertical swipe: left half = volume, right half = brightness.
    var tapLayer: some View {
        GeometryReader { g in
            HStack(spacing: 0) {
                Color.clear.contentShape(Rectangle())
                    .gesture(TapGesture(count: 2).onEnded { skip(-1) }.exclusively(before: TapGesture().onEnded { toggleControls() }))
                    .simultaneousGesture(levelSwipe(.volume, height: g.size.height))
                Color.clear.contentShape(Rectangle())
                    .gesture(TapGesture(count: 2).onEnded { skip(1) }.exclusively(before: TapGesture().onEnded { toggleControls() }))
                    .simultaneousGesture(levelSwipe(.brightness, height: g.size.height))
            }
        }
        .ignoresSafeArea()
    }
    func levelSwipe(_ kind: SwipeKind, height: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 10)
            .onChanged { levels.changed($0, kind: kind, height: height) }
            .onEnded { _ in levels.ended() }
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
                    // amber with a thick white ring, as on the TV (0.3.26, variant A): stands out from the other buttons
                    Label(pc.offeredSkip == "recap" ? L("Sari peste rezumat", "Skip recap") : L("Sari peste intro", "Skip intro"), systemImage: "forward.fill")
                        .font(.headline).foregroundStyle(.black)
                        .padding(.horizontal, 20).padding(.vertical, 13)
                        .background(Theme.accent, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(.white, lineWidth: 3))
                        .shadow(color: Theme.accent.opacity(0.55), radius: 14)
                        .shadow(color: .black.opacity(0.5), radius: 12, y: 4)
                        .contentTransition(.opacity)
                        .animation(.easeInOut(duration: 0.2), value: pc.offeredSkip)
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
        guard !AppModel.isDemo, !startingNext, let nx = next else { return }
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
        playNext(nx, markWatched: true)   // the end credits count as watched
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
                            Text(L("EPISODUL URMĂTOR", "NEXT EPISODE")).font(.caption.weight(.heavy)).tracking(1).foregroundStyle(Theme.accent)
                            Spacer()
                            Button { upNextDismissed = true; cancelUpNext() } label: {
                                Image(systemName: "xmark").font(.system(size: 12, weight: .bold))
                                    .frame(width: 26, height: 26).background(.white.opacity(0.15), in: Circle())
                            }
                            .accessibilityLabel(L("Închide", "Close"))
                        }
                        Text(label).font(.headline).lineLimit(2)
                        Button { goNext(nx, auto: false) } label: {
                            Label(L("Redă acum", "Play now"), systemImage: "play.fill")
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
                            Text(L("Începe în \(left) s", "Starts in \(left) s")).font(.caption).foregroundStyle(.white.opacity(0.75))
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
            Button { pc.leave(); dismiss() } label: {   // the spot is saved in the background: Back never waits for the stick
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
                        if let s = scrub { pc.scrub(to: Int64(s)) }
                        scrub = nil; scheduleHide()
                    }
                })
                .tint(Theme.accent)
                Text("−" + formatClock(max(0, pc.lengthMs - Int64(shown)))).font(.caption.monospacedDigit())
            }
            HStack(spacing: 10) {
                pill("captions.bubble.fill", L("Audio și subtitrări", "Audio and subtitles")) {
                    pc.refreshTracks(); hideTask?.cancel()
                    withAnimation(.easeInOut(duration: 0.2)) { showTracks = true }
                }
                pill("arrow.counterclockwise", L("De la început", "From the beginning")) { pc.startOver(); scheduleHide() }
                Spacer(minLength: 0)
                if let pv = previous { pill("backward.end.fill", Theme.isPhone ? L("Anterior", "Previous") : L("Episodul anterior", "Previous episode")) { playNext(pv) } }
                if let nx = next { pill("forward.end.fill", Theme.isPhone ? L("Următorul", "Next") : L("Episodul următor", "Next episode")) { playNext(nx) } }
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

    /// The player saves this episode, opens the next one and the screen follows it (see pc.current). A second tap while
    /// it starts, or Back meanwhile, never opens a second episode or one behind a closed screen.
    /// The card used to come back a moment after "Redă acum": the credits kept playing while the stick saved this
    /// episode, and the next time update showed it again with a fresh countdown.
    func playNext(_ nx: Entry, markWatched: Bool = false) {
        guard !startingNext, Date().timeIntervalSince(switchedAt) > 1.5 else { return }
        cancelUpNext()
        startingNext = true
        Task {
            let ok = await pc.playNext(nx, meta: meta.meta(key: nx.titleKey), markWatched: markWatched)
            startingNext = false
            guard ok else { return }
            switchedAt = Date()
            upNextDismissed = false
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
                    Text(L("Audio și subtitrări", "Audio and subtitles")).font(.title3.bold())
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
        column("Audio", icon: "speaker.wave.2.fill", tracks: pc.audioTracks, selected: pc.currentAudio, empty: L("O singură pistă audio", "Only one audio track")) { pc.setAudio($0) }
    }
    var subtitleColumn: some View {
        column(L("Subtitrări", "Subtitles"), icon: "captions.bubble.fill", tracks: pc.subtitleTracks, selected: pc.currentSub, empty: L("Nicio subtitrare găsită", "No subtitles found")) { pc.setSubtitle($0) }
    }
    var delayText: String {
        let s = String(format: "%.1f", Double(pc.subDelayMs) / 1000).replacingOccurrences(of: ".", with: AppLanguage.isEnglish ? "." : ",").replacingOccurrences(of: "-", with: "−")
        return (pc.subDelayMs > 0 ? "+" : "") + s + " s"
    }
    var adjustments: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(L("Reglaje subtitrare", "Subtitle settings"), systemImage: "slider.horizontal.3").font(.subheadline.weight(.bold)).foregroundStyle(Theme.accent)
            stepper(L("Mărime", "Size"), icon: "textformat.size", value: "\(Int((pc.subScale * 100).rounded()))%", minus: "A−", plus: "A+",
                    canMinus: pc.subScale > PlayerController.sizes.first!, canPlus: pc.subScale < PlayerController.sizes.last!) { pc.changeSize($0) }
            stepper(L("Decalaj", "Delay"), icon: "clock", value: delayText, minus: L("−0,5", "−0.5"), plus: L("+0,5", "+0.5"), canMinus: pc.subDelayMs > -60_000, canPlus: pc.subDelayMs < 60_000) { pc.changeDelay($0) }
            Text(pc.applyingSize ? L("Se aplică noua mărime…", "Applying the new size…") : L("+ înseamnă că subtitrarea apare mai târziu, − mai devreme. Decalajul se ține minte pentru acest serial. Subtitrările cu stil (ASS) își păstrează mărimea lor.", "+ means the subtitles appear later, − earlier. The delay is remembered for this show. Styled (ASS) subtitles keep their own size."))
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

