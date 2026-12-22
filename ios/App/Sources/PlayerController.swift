import SwiftUI
import MobileVLCKit
import HouseholdCore

/// Playback with VLCKit (libVLC 3.x): direct play of MKV/MP4/AVI/TS/WebM with HEVC/AC-3/DTS/etc.,
/// ASS styling via libass, embedded and sidecar subtitles, audio track selection. Resume uses
/// the shared ProgressSession, so iPad, iPhone and the LG TVs follow the same conflict rules.
struct Track: Identifiable, Hashable { let id: Int32; let name: String }

/// See PlayerController.within.
private final class AnswerBox<T> { var value: T?, done = false }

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
    /// Playback speed ("Viteză"), kept for the next episodes of this viewing.
    @Published private(set) var rate: Float = 1
    /// The picture should move but does not (the stick or the network is slow, or the file is still opening): the
    /// player shows a loading ring. Worked out from the clock not moving, because VLC also reports "buffering" while
    /// it plays fine.
    @Published private(set) var busy = false
    private var lastAdvance = Date(), lastSeenTime: Int64 = -1, starting = false, busyWatch: Task<Void, Never>?
    /// The viewer wants the picture to move (not paused by them, not in the background): only then can it be "stuck".
    private var wantsPlay = false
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
    /// Really seen to the end (the credits, or the last seconds): only then a downloaded file may delete itself.
    private var finished: Bool { creditsReached || (lengthMs > 0 && sampled && ProgressRules.isWatched(timeMs, lengthMs)) }
    private var creditsReached = false
    private var delayKey: String { "hh.subDelay." + (entry?.titleKey ?? "") }
    /// The episode now in the player; the screen follows it when the next episode starts.
    @Published private(set) var current: Entry?
    /// This viewing runs without the stick: only downloaded episodes can follow it.
    @Published private(set) var offline = false
    /// Played from this device (a downloaded episode).
    private(set) var fromDevice = false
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
        starting = true; lastAdvance = Date(); lastSeenTime = -1; watchBusy()
        audioTracks = []; subtitleTracks = []; timeMs = 0; lengthMs = 0; userPickedSub = false
        titleMeta = meta; chapters = []; chapterTries = 0; completed = false; creditsReached = false; skipped = []
        sizeTask?.cancel(); restoreSub = nil; restoreAudio = nil; pauseAfterStart = false; applyingSize = false; sidecarFiles = []; reopenCount = 0; subPref = nil
        subDelayMs = Self.savedDelay(e.titleKey); subScale = Self.savedScale
        updateSkips()
        let local = DownloadCenter.shared.localVideo(e.id)   // downloaded: played from this device, at home too
        let stick = m.away ? nil : m.store, adapter = m.away ? nil : m.adapter
        guard let pid = m.profile?["profileId"] as? String, local != nil || (stick != nil && adapter != nil) else {
            starting = false; offline = m.offline
            syncText = m.away ? L("Filmele de pe stick pornesc doar acasă, pe Wi-Fi", "The stick's videos play only at home, on Wi-Fi") : L("Neconectat", "Not connected"); return
        }
        fromDevice = local != nil
        DownloadCenter.shared.started(e.id, fromStick: local == nil)
        subPrefKey = "hh.subPref.\(pid).\(e.titleKey)"
        subPref = localPref("hh.subPref.\(pid).\(e.titleKey)")
        // A downloaded episode never waits long for the stick: on another Wi-Fi (a hotel) the router is not there, and only
        // the time limit tells. Then the viewing is kept on this device and reaches the stick at home.
        var store = stick
        var s: ProgressSession?, resume: Int64 = 0
        let key = pid + "|" + e.id
        if let st = stick {
            let live = try? ProgressSession(store: st, profileId: pid, itemId: e.id, durationMs: Int64(e.file.durationMs ?? 0))
            if local != nil {
                // a spot from the road still waiting goes to the stick first, or it would start from the older one there
                if let r = await Self.within(3, { try await m.deliver(key); return try await live?.start().resumeMs ?? 0 }) { s = live; resume = r } else { store = nil }
            }
            if let st = store, let c = try? Subtitles.prefCollection(pid) {
                let pk = Subtitles.prefKey(e.titleKey)
                if local != nil { if let got = await Self.within(2, { try await st.get(c, pk) }), let r = got { subPref = Self.newerPref(subPref, r) } }
                else if let r = try? await st.get(c, pk) { subPref = Self.newerPref(subPref, r) }
            }
            if local == nil { s = live }
        }
        guard gen == generation, !closing else { return }   // Back while the stick answered
        offline = store == nil
        if offline {
            s = try? ProgressSession(store: m.offlineStore, profileId: pid, itemId: e.id, durationMs: Int64(e.file.durationMs ?? 0))
            s?.startOffline(observed: m.observedVersion(e.id))
            resume = ProgressRules.resumePoint(m.offlineRecord(e.id))
        } else if local == nil {
            try? await m.deliver(key)
            guard gen == generation, !closing else { return }
        }
        session = s
        let off = offline, sid = s?.sessionId ?? ""
        s?.persistQueue = { [weak m] l, obs in Task { @MainActor in m?.persistPending(key, l, obs, session: sid, offline: off) } }
        s?.onState = { [weak self] st in Task { @MainActor in self?.syncText = off ? L("Se ține minte pe acest dispozitiv", "Remembered on this device") : st.superseded ? L("Progres mai nou de pe alt dispozitiv păstrat", "Kept newer progress from another device") : st.error != nil ? L("Se așteaptă sincronizarea…", "Waiting to sync…") : st.waitingToSync ? L("Se salvează…", "Saving…") : "✓ Salvat" } }
        if local == nil {
            do { resume = try await s?.start().resumeMs ?? 0 } catch { syncText = L("Folderul partajat nu răspunde – se continuă local", "The shared folder is not answering – carrying on locally"); resume = ProgressRules.resumePoint(m.offlineRecord(e.id)) }
            guard gen == generation, !closing else { return }
        }
        if fromStart { resume = 0; if (m.progress[e.id].map { ProgressRules.int64($0["positionMs"]) } ?? 0) > 0 { _ = try? await s?.startOver() } }
        guard gen == generation, !closing else { return }
        targetMs = resume
        if let local { mediaURL = local; mediaOpts = [] } else {
            guard let pb = try? adapter?.playback(e.file.smbPath ?? e.file.path, user: m.share.username, password: m.password, domain: m.share.domain) else {
                starting = false
                syncText = L("Adresa fișierului nu e bună", "The file address is not valid"); return
            }
            mediaURL = pb.0; mediaOpts = pb.1
        }
        if playerScale != subScale { retire(player); install(Self.makePlayer(scale: subScale), scale: subScale) }
        player.media = makeMedia(startMs: resume)
        player.delegate = self
        await attachSidecars(e, adapter: offline ? nil : adapter, gen: gen)
        guard gen == generation, !closing else { return }
        wantsPlay = true
        player.play()
    }
    /// The answer of `work`, or nil when it failed or took longer than `seconds` (it then ends on its own, unheard).
    static func within<T>(_ seconds: Double, _ work: @escaping () async throws -> T) async -> T? {
        let box = AnswerBox<T>()
        Task { @MainActor in box.value = try? await work(); box.done = true }
        let end = Date().addingTimeInterval(seconds)
        while !box.done && Date() < end { try? await Task.sleep(for: .milliseconds(30)) }
        return box.done ? box.value : nil
    }
    /// CI screenshots only (-demoScreen subsize…): plays a clip from the app's Documents folder, no share needed.
    func playDemoFile(_ url: URL) {
        mediaURL = url; mediaOpts = []
        player.media = makeMedia(startMs: 0)
        player.delegate = self
        player.play()
    }
    /// `adapter` nil: only the subtitle files downloaded with the episode.
    private func attachSidecars(_ e: Entry, adapter: AppShare?, gen: Int) async {
        let pick = Subtitles.pickSidecar(e.file.subtitles, remembered: rememberedSub)
        var missed: [Int] = []
        for (i, t) in e.file.subtitles.enumerated() where t.kind != "bitmap" {
            if fromDevice, let raw = DownloadCenter.shared.localSubtitle(e.id, t) { addSidecar(e, i, t, raw, enforce: i == pick); continue }
            guard let adapter else { continue }
            // a downloaded episode does not wait for a slow stick; the file is asked for again while it plays
            let got = fromDevice ? await Self.within(2, { await Self.readSidecar(t, adapter) }) ?? .noAnswer : await Self.readSidecar(t, adapter)
            guard gen == generation, !closing else { return }
            switch got {
            case .data(let raw): addSidecar(e, i, t, raw, enforce: i == pick)
            case .gone: break   // deleted or renamed since the scan: nothing to wait for
            case .noAnswer: missed.append(i)
            }
        }
        guard !missed.isEmpty, let adapter else { return }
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
            if pauseAfterStart { pauseAfterStart = false; wantsPlay = false; player.pause() }   // was paused when the subtitle size changed
            if player.rate != rate { player.rate = rate }
            if !pauseAfterStart { wantsPlay = true }   // a new episode or a restarted player keeps the chosen speed
            applyingSize = false
            refreshTracks()
            applyDelay()
            readChapters()
        case .paused:
            if !pauseAfterStart { wantsPlay = false }   // paused from outside too (headphones, Control Centre)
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
            starting = false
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
        if timeMs != lastSeenTime { lastSeenTime = timeMs; lastAdvance = Date(); if timeMs > 0 { starting = false } }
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
        if player.isPlaying { wantsPlay = false; player.pause(); return }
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
        wantsPlay = true; lastAdvance = Date()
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
        timeMs = ms; statPos = nil; lastAdvance = Date()
        if save { Task { try? await session?.seeked(ms) } }
    }
    func startOver() { skipped = []; seek(to: 0, save: false); Task { try? await session?.startOver() } }
    func setRate(_ r: Float) { rate = r; player.rate = r }
    /// Looks four times a second whether the picture is stuck while it should move; the ring shows after a second.
    private func watchBusy() {
        guard busyWatch == nil else { return }
        busyWatch = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                guard let self, !self.left else { return }
                let st = self.player.state
                let moving = st == .opening || st == .buffering || st == .playing || st == .esAdded
                let should = !self.closing && !self.ended && !self.inBackground && (self.starting || (moving && self.wantsPlay)) && st != .paused && st != .error && st != .ended
                let now = should && Date().timeIntervalSince(self.lastAdvance) > (self.starting ? 0.6 : 1.0)
                if now != self.busy { self.busy = now }
            }
        }
    }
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
        wantsPlay = playing; lastAdvance = Date()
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
        completed = true; creditsReached = true
        statsDone()
        let s = session
        if fromDevice { _ = await Self.within(2, { try await s?.complete() }) } else { _ = try? await s?.complete() }
    }

    func background() { inBackground = true; if player.isPlaying { wantsPlay = false; player.pause() }; sendStats(flush: true); Task { try? await session?.background(Int64(player.time.intValue)) } }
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
        if fromDevice, let id = entry?.id, finished { DownloadCenter.shared.watched(id) }
        closing = true; generation &+= 1; busy = false; starting = false
        sizeTask?.cancel(); resumeToken &+= 1
        player.stop()
        isPlaying = false
        let s = session; session = nil
        return (pos, s, sampled && !completed)
    }
    /// A viewing that ended with its last spot not on the stick (a downloaded episode started at home and finished on the
    /// way): nobody retries that save any more, so it is delivered like one made without the stick.
    private static func handOver(_ s: ProgressSession?, _ m: AppModel?) {
        guard let s, let m, !s.pending.isEmpty else { return }
        m.persistPending(s.profileId + "|" + s.itemId, s.pending, s.observed, session: s.sessionId, offline: true)
    }
    func close() async {
        guard let c = shutDown() else { return }
        if fromDevice {   // nothing of a downloaded episode waits for a stick that may not be there
            if c.save { _ = await Self.within(2, { try await c.session?.stop(c.pos) }) }
            Self.handOver(c.session, model)
            let m = model
            Task { await m?.refreshProgress() }
            return
        }
        if c.save { _ = try? await c.session?.stop(c.pos) }
        Self.handOver(c.session, model)
        await model?.refreshProgress()
    }
    /// Back, or the player screen going away: everything stops now (also an episode that is still starting, or the next
    /// one about to start) and the spot is saved in the background, so Back answers at once even on a slow stick.
    func leave() {
        left = true; busyWatch?.cancel(); busyWatch = nil; busy = false
        defer { DownloadCenter.shared.playerClosed() }
        guard let c = shutDown() else { return }
        let m = model, p = player, local = fromDevice
        Task {
            if c.save {
                if local { _ = await Self.within(2, { try await c.session?.stop(c.pos) }) } else { _ = try? await c.session?.stop(c.pos) }
            }
            Self.handOver(c.session, m)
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
    // double tap: ±10 s per tap, and the seconds add up while the taps go on (a ripple on that side shows the total)
    @State private var lastTap: (side: Int, at: Date, controlsBefore: Bool)? = nil
    @State private var rippleSide = 0
    @State private var rippleSecs = 0
    @State private var streakUntil = Date.distantPast
    @State private var rippleTask: Task<Void, Never>? = nil
    /// Dragging the seek bar: where the drag started, for the "+2:31" in the bubble.
    @State private var dragFrom: Int64 = 0
    @State private var showEpisodes = false
    @State private var showSpeed = false
    /// The lock: touches do nothing until the lock button that a tap brings up is tapped.
    @State private var locked = false
    @State private var showUnlock = false
    @State private var unlockTask: Task<Void, Never>? = nil
    /// The controls a tap just brought up ignore touches for a moment, so the second tap of a double tap reaches the
    /// picture (a jump of 10 s) instead of the button that appeared under the finger.
    @State private var controlsArmed = true
    @State private var armTask: Task<Void, Never>? = nil
    // next-episode card
    @State private var upNextLeft: Int? = nil
    @State private var upNextAuto = true
    @State private var upNextDismissed = false
    /// Closed during the credits: at the end the card is offered again, without the countdown.
    @State private var upNextClosed = false
    /// "Redă acum" (or the countdown) was used and this episode is still being saved: the card must not come back meanwhile.
    @State private var startingNext = false
    /// When the last episode change finished: the new episode shows its controls with "Următorul" in the same place,
    /// so a quick second tap would skip one more episode (seen on the TV).
    @State private var switchedAt = Date.distantPast
    @State private var upNextTask: Task<Void, Never>? = nil
    @State private var demoSkip = false

    init(entry: Entry, fromStart: Bool) { _entry = State(initialValue: entry); self.fromStart = fromStart }

    var next: Entry? { model.library.nextEpisode(after: entry.id).flatMap { playable($0) ? $0 : nil } }
    var previous: Entry? { model.library.previousEpisode(before: entry.id).flatMap { playable($0) ? $0 : nil } }
    /// Without the stick only the downloaded episodes are offered.
    func playable(_ e: Entry) -> Bool { !(pc.offline || model.offline) || AppModel.isDemo || DownloadCenter.shared.localVideo(e.id) != nil }
    var titleText: String { meta.meta(key: entry.titleKey)?.name ?? entry.parsed.title }
    var subtitleText: String? {
        guard entry.kind != "movie" else { return nil }
        let name = meta.episode(entry)?.name ?? entry.parsed.episodeTitle
        return Library.episodeLabel(entry) + (name.map { " · " + $0 } ?? "")
    }
    var showSkipIntro: Bool { (demoSkip || pc.offersSkipIntro) && upNextLeft == nil && !panelOpen }
    var panelOpen: Bool { showTracks || showEpisodes || showSpeed }
    /// The episodes of this series (for "Episoade"); empty for a film or a series of one file.
    var seriesEntries: [Entry] {
        guard entry.kind != "movie", let list = model.library.titles[entry.titleKey]?.entries.filter({ $0.id == entry.id || playable($0) }), list.count > 1 else { return [] }
        return list
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VLCVideoView(pc: pc).ignoresSafeArea()
            HiddenVolumeView(levels: levels).frame(width: 1, height: 1).allowsHitTesting(false)
            tapLayer
            if let k = levels.shown { SwipeLevelBar(kind: k, level: levels.level).transition(.opacity) }
            if rippleSide != 0 { ripple.transition(.opacity) }
            if pc.busy && !showControls { BusyRing(size: 62).allowsHitTesting(false).transition(.opacity) }
            if showControls { controls.allowsHitTesting(controlsArmed).transition(.opacity) }
            if showSkipIntro { skipIntroButton.transition(.opacity) }
            if upNextLeft != nil, let nx = next, !panelOpen { upNextLayer(nx) }
            if showTracks {
                TrackPanel(pc: pc) { withAnimation(.easeInOut(duration: 0.2)) { showTracks = false }; scheduleHide() }
                    .transition(.opacity)
            }
            if showEpisodes {
                EpisodesPanel(entries: seriesEntries, current: entry, title: titleText, meta: meta, close: { withAnimation(.easeInOut(duration: 0.2)) { showEpisodes = false }; scheduleHide() },
                              startOver: { withAnimation(.easeInOut(duration: 0.2)) { showEpisodes = false }; pc.startOver(); scheduleHide() },
                              pick: { e in withAnimation(.easeInOut(duration: 0.2)) { showEpisodes = false }; if e.id != entry.id { playNext(e) } else { scheduleHide() } })
                    .transition(.opacity)
            }
            if showSpeed {
                SpeedPanel(rate: pc.rate, pick: { r in pc.setRate(r); withAnimation(.easeInOut(duration: 0.2)) { showSpeed = false }; scheduleHide() },
                           close: { withAnimation(.easeInOut(duration: 0.2)) { showSpeed = false }; scheduleHide() })
                    .transition(.opacity)
            }
            if locked { lockLayer }
        }
        .animation(.easeInOut(duration: 0.25), value: pc.busy)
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
        .onChange(of: pc.isPlaying) { _, playing in if playing { scheduleHide() } else if !locked { withAnimation { showControls = true } } }
        .onChange(of: pc.timeMs) { _, _ in evaluateUpNext() }
        .onChange(of: pc.ended) { _, ended in if ended { upNextClosed = upNextDismissed; upNextDismissed = false; evaluateUpNext(); upNextClosed = false } }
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
        if screen == "episodes" { showEpisodes = true }
        if screen == "speed" { showSpeed = true }
        if screen == "doubletap" { withAnimation { showControls = false }; rippleSide = 1; rippleSecs = 30 }
        if screen == "scrub" { dragFrom = pc.timeMs; scrub = Double(min(max(pc.lengthMs, 1), pc.timeMs + 151_000)) }
        if screen == "locked" { withAnimation { showControls = false }; locked = true; showUnlock = true }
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
    /// Tap = show/hide controls at once, double tap = ±10 s (more taps on the same side add 10 s each),
    /// vertical swipe: left half = volume, right half = brightness.
    var tapLayer: some View {
        GeometryReader { g in
            HStack(spacing: 0) {
                Color.clear.contentShape(Rectangle())
                    .onTapGesture { tapped(-1) }
                    .simultaneousGesture(levelSwipe(.volume, height: g.size.height))
                Color.clear.contentShape(Rectangle())
                    .onTapGesture { tapped(1) }
                    .simultaneousGesture(levelSwipe(.brightness, height: g.size.height))
            }
        }
        .ignoresSafeArea()
    }
    /// The controls answer the first tap at once (a double-tap recognizer used to hold every tap ~0.3 s). A second tap on
    /// the same side soon after makes it a double tap: the controls go back to how they were and the video jumps 10 s.
    func tapped(_ side: Int) {
        PlayerController.autoChain = 0
        let now = Date()
        if rippleSide == side, now < streakUntil { seekStep(side); return }
        if let t = lastTap, t.side == side, now.timeIntervalSince(t.at) < 0.3 {
            lastTap = nil
            if showControls != t.controlsBefore { withAnimation(.easeInOut(duration: 0.15)) { showControls = t.controlsBefore } }
            seekStep(side)
            return
        }
        lastTap = (side, now, showControls)
        toggleControls()
        if showControls {
            controlsArmed = false
            armTask?.cancel()
            armTask = Task { try? await Task.sleep(for: .milliseconds(350)); if !Task.isCancelled { controlsArmed = true } }
        }
    }
    func seekStep(_ side: Int) {
        pc.seek(by: Int64(side) * 10_000)
        let secs = (rippleSide == side ? rippleSecs : 0) + 10
        withAnimation(.easeOut(duration: 0.15)) { rippleSide = side; rippleSecs = secs }
        streakUntil = Date().addingTimeInterval(0.8)
        rippleTask?.cancel()
        rippleTask = Task {
            try? await Task.sleep(for: .milliseconds(800))
            if Task.isCancelled { return }
            withAnimation(.easeOut(duration: 0.25)) { rippleSide = 0 }
            rippleSecs = 0
        }
        if showControls { scheduleHide() }
    }
    var ripple: some View {
        GeometryReader { g in
            let w = g.size.width * 0.36
            HStack(spacing: 0) {
                if rippleSide > 0 { Spacer(minLength: 0) }
                ZStack {
                    Ellipse().fill(.black.opacity(0.32))
                        .frame(width: w * 2, height: g.size.height * 1.5)
                        .offset(x: rippleSide > 0 ? w : -w)
                    VStack(spacing: 8) {
                        Image(systemName: rippleSide > 0 ? "forward.fill" : "backward.fill").font(.system(size: 26, weight: .bold))
                            .symbolEffect(.pulse, options: .repeating)
                        Text(L("\(rippleSecs) secunde", "\(rippleSecs) seconds")).font(.subheadline.weight(.heavy)).monospacedDigit()
                            .contentTransition(.numericText())
                    }
                    .shadow(color: .black.opacity(0.6), radius: 4)
                }
                .frame(width: w, height: g.size.height)
                .clipped()
                if rippleSide < 0 { Spacer(minLength: 0) }
            }
        }
        .ignoresSafeArea()
        .foregroundStyle(.white)
        .allowsHitTesting(false)
    }
    /// Locked: a tap brings up the lock button for 3 s; tapping it unlocks.
    var lockLayer: some View {
        ZStack {
            Color.black.opacity(0.001).ignoresSafeArea().contentShape(Rectangle())
                .onTapGesture { flashUnlock() }
                .accessibilityElement()
                .accessibilityLabel(L("Ecran blocat", "Screen locked"))
                .accessibilityHint(L("Atinge de două ori ca să deblochezi", "Double-tap to unlock"))
                .accessibilityAction { unlock() }
            if showUnlock {
                VStack {
                    Spacer()
                    Button { unlock() } label: {
                        VStack(spacing: 8) {
                            Image(systemName: "lock.fill").font(.system(size: 22, weight: .semibold))
                                .frame(width: 54, height: 54).background(.white.opacity(0.2), in: Circle())
                            Text(L("Ecran blocat · atinge ca să deblochezi", "Screen locked · tap to unlock")).font(.footnote.weight(.semibold))
                        }
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(CardButtonStyle())
                    .accessibilityLabel(L("Deblochează ecranul", "Unlock the screen"))
                    .padding(.bottom, 28)
                }
                .foregroundStyle(.white)
                .shadow(color: .black.opacity(0.6), radius: 6)
                .transition(.opacity)
            }
        }
    }
    func unlock() {
        unlockTask?.cancel()
        withAnimation(.easeInOut(duration: 0.2)) { locked = false; showUnlock = false; showControls = true }
        scheduleHide()
    }
    func flashUnlock() {
        withAnimation(.easeInOut(duration: 0.2)) { showUnlock = true }
        unlockTask?.cancel()
        unlockTask = Task { try? await Task.sleep(for: .seconds(3)); if Task.isCancelled { return }; withAnimation(.easeInOut(duration: 0.3)) { showUnlock = false } }
    }
    func lock() {
        hideTask?.cancel()
        withAnimation(.easeInOut(duration: 0.25)) { showControls = false; locked = true }
        flashUnlock()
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
    func scheduleHide() {
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled, pc.isPlaying, !panelOpen, scrub == nil else { return }
            withAnimation(.easeInOut(duration: 0.35)) { showControls = false }
        }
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
        let auto = PlayerController.autoChain < 3 && !upNextClosed
        upNextAuto = auto
        withAnimation(.spring(duration: 0.35)) { upNextLeft = Skips.countdownSeconds }
        guard auto else { return }
        upNextTask = Task { @MainActor in
            while !Task.isCancelled, let left = upNextLeft, left > 0 {
                try? await Task.sleep(for: .seconds(1))
                if Task.isCancelled { return }
                if (!pc.isPlaying && !pc.ended) || panelOpen || scrub != nil { continue }   // paused, scrubbing, or a panel open: the countdown waits too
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
    @ViewBuilder func upNextLayer(_ nx: Entry) -> some View {
        if Theme.isPhone {
            phoneUpNextCard(nx).transition(.asymmetric(
                insertion: .offset(x: 16).combined(with: .opacity).animation(.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.18)),
                removal: .opacity.animation(.linear(duration: 0.14))))
        } else {
            upNextCard(nx).transition(.move(edge: .trailing).combined(with: .opacity))
        }
    }
    func upNextLabel(_ nx: Entry) -> String {
        let name = meta.episode(nx)?.name ?? nx.parsed.episodeTitle
        return Library.episodeLabel(nx) + (name.map { " · " + $0 } ?? "")
    }
    var upNextProgress: Double {
        let total = Double(Skips.countdownSeconds)
        return upNextAuto ? (total - Double(upNextLeft ?? Skips.countdownSeconds)) / total : 0
    }
    /// iPhone: a small card without a picture under the lock, clear of the subtitles and of the +10 s button.
    func phoneUpNextCard(_ nx: Entry) -> some View {
        GeometryReader { g in
            let short = g.size.height < 380   // smaller iPhones: the middle buttons sit higher
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(L("EPISODUL URMĂTOR", "NEXT EPISODE")).font(.system(size: 11, weight: .heavy)).tracking(0.8).foregroundStyle(Theme.accent)
                    Text(upNextLabel(nx)).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                }
                .padding(.trailing, 38)
                Spacer(minLength: 4)
                HStack(spacing: 10) {
                    Button { goNext(nx, auto: false) } label: {
                        Label(L("Redă acum", "Play now"), systemImage: "play.fill")
                            .font(.system(size: 14, weight: .semibold)).foregroundStyle(.black).lineLimit(1)
                            .frame(width: 138, height: 34)
                            .background { Rectangle().fill(Theme.accent.opacity(0.6)).scaleEffect(x: upNextProgress, anchor: .leading) }
                            .background(.white)
                            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(CardButtonStyle())
                    if upNextAuto, let left = upNextLeft {
                        Text(L("Începe în \(left) s", "Starts in \(left) s")).font(.system(size: 12)).monospacedDigit().lineLimit(1)
                            .foregroundStyle(.white.opacity(0.8))
                    }
                }
            }
            .padding(.horizontal, 12).padding(.vertical, short ? 7 : 10)
            .frame(width: 264, height: short ? 82 : 92, alignment: .topLeading)
            .background(Color(red: 27 / 255, green: 32 / 255, blue: 48 / 255))
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(alignment: .topTrailing) {
                Button { upNextDismissed = true; cancelUpNext() } label: {
                    Image(systemName: "xmark").font(.system(size: 12, weight: .bold))
                        .frame(width: 26, height: 26).background(.white.opacity(0.15), in: Circle())
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(L("Închide", "Close"))
            }
            .shadow(color: .black.opacity(0.4), radius: 10, y: 3)
            .padding(.trailing, 20)
            .padding(.top, short ? 52 : 56)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        }
        .foregroundStyle(.white)
    }
    /// iPad: the card with the picture, at the bottom right.
    func upNextCard(_ nx: Entry) -> some View {
        let m = meta.meta(key: nx.titleKey)
        let img = meta.episode(nx)?.still ?? m?.backdrop ?? m?.poster
        let label = upNextLabel(nx), progress = upNextProgress
        return VStack {
            Spacer()
            HStack {
                Spacer()
                VStack(alignment: .leading, spacing: 0) {
                    if img != nil {
                        ArtImage(url: img) { Color.white.opacity(0.06) }
                            .frame(height: 168)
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
                .frame(width: 400)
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
    /// Netflix-style (2026-12-17, the user picked the proposal in propuneri/player-animatii): a lighter gradient, plain
    /// icons in the middle, a thin bar with the time left, and a row of text buttons under it.
    var controls: some View {
        ZStack {
            LinearGradient(stops: [.init(color: .black.opacity(0.6), location: 0), .init(color: .clear, location: 0.24),
                                   .init(color: .clear, location: 0.55), .init(color: .black.opacity(0.88), location: 1)],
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
        ZStack {
            VStack(spacing: 1) {
                Text(titleText).font(.subheadline.weight(.semibold)).lineLimit(1)
                if let s = subtitleText { Text(s).font(.caption).foregroundStyle(.white.opacity(0.75)).lineLimit(1) }
            }
            .padding(.horizontal, 110)
            HStack(spacing: 12) {
                Button { pc.leave(); dismiss() } label: {   // the spot is saved in the background: Back never waits for the stick
                    Image(systemName: "chevron.backward").font(.system(size: 20, weight: .bold))
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .accessibilityLabel(L("Înapoi", "Back"))
                Spacer()
                if !pc.syncText.isEmpty {
                    Text(pc.syncText).font(.caption2).padding(.horizontal, 10).padding(.vertical, 6)
                        .background(.white.opacity(0.12), in: Capsule()).lineLimit(1)
                }
                Button { lock() } label: {
                    Image(systemName: "lock.open.fill").font(.system(size: 18, weight: .semibold))
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .accessibilityLabel(L("Blochează ecranul", "Lock the screen"))
            }
        }
        .shadow(color: .black.opacity(0.4), radius: 4)
    }

    var centerButtons: some View {
        HStack(spacing: Theme.isPhone ? 96 : 130) {
            plainButton("gobackward.10", size: 32, label: L("Înapoi 10 secunde", "Back 10 seconds")) { PlayerController.autoChain = 0; pc.seek(by: -10_000); scheduleHide() }
            ZStack {
                if pc.busy { BusyRing(size: 92).allowsHitTesting(false) }   // around the button: play / pause stays usable while it loads
                plainButton(pc.isPlaying ? "pause.fill" : "play.fill", size: pc.busy ? 34 : 50, label: pc.isPlaying ? L("Pauză", "Pause") : L("Redă", "Play")) {
                    PlayerController.autoChain = 0
                    if pc.ended { pc.startOver() }
                    pc.togglePlay(); scheduleHide()
                }
            }
            .frame(width: 92, height: 92)
            plainButton("goforward.10", size: 32, label: L("Înainte 10 secunde", "Forward 10 seconds")) { PlayerController.autoChain = 0; pc.seek(by: 10_000); scheduleHide() }
        }
    }
    func plainButton(_ icon: String, size: CGFloat, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: size, weight: .semibold))
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 70, height: 70)
                .contentShape(Rectangle())
                .shadow(color: .black.opacity(0.55), radius: 8)
        }
        .buttonStyle(CardButtonStyle())
        .accessibilityLabel(label)
    }

    var bottomBar: some View {
        let shown = scrub.map { Int64($0) } ?? pc.timeMs
        return VStack(spacing: 6) {
            HStack(spacing: 14) {
                SeekBar(position: pc.timeMs, length: pc.lengthMs, scrub: $scrub, dragFrom: dragFrom,
                        begin: { dragFrom = pc.timeMs; hideTask?.cancel() },
                        end: { ms in PlayerController.autoChain = 0; pc.scrub(to: ms); scrub = nil; scheduleHide() },
                        cancel: { scheduleHide() })
                Text(shortClock(max(0, pc.lengthMs - shown))).font(.subheadline.weight(.semibold).monospacedDigit())
                    .frame(minWidth: 46, alignment: .trailing)
            }
            ViewThatFits(in: .horizontal) {
                actionRow(labels: true)
                actionRow(labels: false)
            }
        }
    }
    func actionRow(labels: Bool) -> some View {
        HStack(spacing: 0) {
            textButton("speedometer", L("Viteză", "Speed"), extra: rateText, labels: labels) { hideTask?.cancel(); withAnimation(.easeInOut(duration: 0.2)) { showSpeed = true } }
            Spacer(minLength: 12)
            if seriesEntries.isEmpty {
                textButton("arrow.counterclockwise", L("De la început", "From the beginning"), labels: labels) { pc.startOver(); scheduleHide() }
            } else {
                textButton("rectangle.stack", L("Episoade", "Episodes"), labels: labels) { hideTask?.cancel(); withAnimation(.easeInOut(duration: 0.2)) { showEpisodes = true } }
            }
            Spacer(minLength: 12)
            textButton("captions.bubble", L("Audio și subtitrări", "Audio and subtitles"), labels: labels) {
                pc.refreshTracks(); hideTask?.cancel()
                withAnimation(.easeInOut(duration: 0.2)) { showTracks = true }
            }
            if let pv = previous {
                Spacer(minLength: 12)
                textButton("backward.end.fill", L("Anterior", "Previous"), labels: labels) { playNext(pv) }
            }
            if let nx = next {
                Spacer(minLength: 12)
                textButton("forward.end.fill", L("Următorul", "Next"), labels: labels) { playNext(nx) }
            }
        }
    }
    var rateText: String? {
        guard pc.rate != 1 else { return nil }
        return SpeedPanel.text(pc.rate)
    }
    func textButton(_ icon: String, _ text: String, extra: String? = nil, labels: Bool, action: @escaping () -> Void) -> some View {
        Button {
            PlayerController.autoChain = 0
            action()
        } label: {
            HStack(spacing: 7) {
                Image(systemName: icon).font(.system(size: 17, weight: .semibold))
                if labels { Text(text).font(.subheadline.weight(.semibold)) }
                if let extra { Text("(\(extra))").font(.subheadline).foregroundStyle(Theme.accent) }
            }
            .lineLimit(1).fixedSize()
            .padding(.vertical, 10).padding(.horizontal, 4)
            .contentShape(Rectangle())
            .shadow(color: .black.opacity(0.5), radius: 4)
        }
        .buttonStyle(CardButtonStyle())
        .accessibilityLabel(text)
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
            if !locked { withAnimation { showControls = true } }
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


/// The thin seek bar: a small amber knob that grows while it is dragged, with the time it lands on (big) and the jump
/// ("+2:31") above it. A tap jumps to that spot. VoiceOver can move it 10 s at a time.
struct SeekBar: View {
    let position: Int64
    let length: Int64
    @Binding var scrub: Double?
    let dragFrom: Int64
    let begin: () -> Void
    let end: (Int64) -> Void
    /// The drag was taken away (a call, Control Centre): the bar lets go without jumping.
    var cancel: () -> Void = {}
    @State private var dragging = false
    @GestureState private var pressing = false
    var body: some View {
        GeometryReader { g in
            let w = max(1, g.size.width), len = Double(max(length, 1))
            let shown = scrub ?? Double(position)
            let f = length > 0 ? min(1, max(0, shown / len)) : 0
            let h: CGFloat = dragging ? 8 : 4, knob: CGFloat = dragging ? 26 : 14
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.3)).frame(height: h)
                Capsule().fill(Theme.accent).frame(width: w * f, height: h)
                Circle().fill(dragging ? Color.white : Theme.accent)
                    .overlay(Circle().stroke(Theme.accent.opacity(0.55), lineWidth: dragging ? 5 : 0))
                    .frame(width: knob, height: knob)
                    .offset(x: w * f - knob / 2)
                if scrub != nil {
                    let jump = Int64(shown) - dragFrom
                    VStack(spacing: 0) {
                        Text(shortClock(Int64(shown))).font(.title3.weight(.heavy).monospacedDigit())
                        Text((jump >= 0 ? "+" : "−") + shortClock(abs(jump))).font(.caption.weight(.heavy).monospacedDigit()).foregroundStyle(Theme.accent)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 5)
                    .background(Color(white: 0.06).opacity(0.9), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).stroke(.white.opacity(0.15)))
                    .fixedSize()
                    .frame(width: 96)
                    .offset(x: min(max(0, w * f - 48), w - 96), y: -48)
                    .allowsHitTesting(false)
                    .transition(.opacity)
                }
            }
            .frame(width: w, height: g.size.height)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0)
                .updating($pressing) { _, st, _ in st = true }
                .onChanged { v in
                    if !dragging { withAnimation(.easeOut(duration: 0.15)) { dragging = true }; begin() }
                    scrub = min(1, max(0, Double(v.location.x / w))) * len
                }
                .onEnded { v in
                    let ms = Int64(min(1, max(0, Double(v.location.x / w))) * len)
                    withAnimation(.easeOut(duration: 0.15)) { dragging = false }
                    if length > 0 { end(ms) } else { scrub = nil; cancel() }
                })
            .onChange(of: pressing) { _, p in
                if !p && dragging { withAnimation(.easeOut(duration: 0.15)) { dragging = false }; scrub = nil; cancel() }   // ended without onEnded
            }
            .animation(.easeOut(duration: 0.15), value: dragging)
        }
        .frame(height: 40)
        .accessibilityElement()
        .accessibilityLabel(L("Poziția în episod", "Position"))
        .accessibilityValue(shortClock(position) + " / " + shortClock(length))
        .accessibilityAdjustableAction { dir in
            let step: Int64 = dir == .increment ? 10_000 : -10_000
            end(min(max(0, position + step), max(0, length - 1000)))
        }
    }
}

/// The loading ring (amber, like the TV's): the stick or the network is slow, or the file is still opening.
struct BusyRing: View {
    let size: CGFloat
    @State private var turn = false
    var body: some View {
        Circle().trim(from: 0, to: 0.72)
            .stroke(Theme.accent, style: StrokeStyle(lineWidth: size / 11, lineCap: .round))
            .background(Circle().stroke(.white.opacity(0.18), lineWidth: size / 11))
            .frame(width: size, height: size)
            .rotationEffect(.degrees(turn ? 360 : 0))
            .animation(.linear(duration: 0.9).repeatForever(autoreverses: false), value: turn)
            .onAppear { turn = true }
            .shadow(color: .black.opacity(0.5), radius: 6)
            .accessibilityLabel(L("Se încarcă", "Loading"))
    }
}

/// "Viteză": 0.5× to 2×, the chosen one marked.
struct SpeedPanel: View {
    let rate: Float
    let pick: (Float) -> Void
    let close: () -> Void
    static let rates: [Float] = [0.5, 0.75, 1, 1.25, 1.5, 2]
    static func text(_ r: Float) -> String {
        var s = String(format: "%.2f", r)   // 0.50 → 0.5, 1.00 → 1, 1.25 stays
        while s.hasSuffix("0") { s.removeLast() }
        if s.hasSuffix(".") { s.removeLast() }
        return (AppLanguage.isEnglish ? s : s.replacingOccurrences(of: ".", with: ",")) + "x"
    }
    var body: some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea().onTapGesture(perform: close)
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Label(L("Viteză de redare", "Playback speed"), systemImage: "speedometer").font(.title3.bold())
                    Spacer()
                    Button(action: close) {
                        Image(systemName: "xmark").font(.system(size: 15, weight: .bold))
                            .frame(width: 36, height: 36).background(.white.opacity(0.15), in: Circle())
                    }
                    .accessibilityLabel(L("Închide", "Close"))
                }
                HStack(spacing: 10) {
                    ForEach(Self.rates, id: \.self) { r in
                        Button { pick(r) } label: {
                            Text(Self.text(r) + (r == 1 ? L(" (normal)", " (normal)") : ""))
                                .font(.subheadline.weight(.bold)).lineLimit(1).fixedSize()
                                .padding(.horizontal, 14).padding(.vertical, 11)
                                .foregroundStyle(r == rate ? .black : .white)
                                .background(r == rate ? Theme.accent : Color.white.opacity(0.12), in: Capsule())
                        }
                        .buttonStyle(CardButtonStyle())
                    }
                }
            }
            .padding(22)
            .background(Color(white: 0.11).opacity(0.97), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(.white.opacity(0.08)))
            .padding(20)
            .foregroundStyle(.white)
        }
    }
}

/// "Episoade": the seasons of this series with their episodes, the one playing marked; "De la început" at the top.
struct EpisodesPanel: View {
    let entries: [Entry]
    let current: Entry
    let title: String
    let meta: MetaService
    let close: () -> Void
    let startOver: () -> Void
    let pick: (Entry) -> Void
    @State private var season: Int? = nil
    static func seasonOf(_ e: Entry) -> Int { e.parsed.season ?? (e.parsed.absolute != nil || e.parsed.episodes != nil ? 1 : 0) }
    var seasons: [Int] { Array(Set(entries.map(Self.seasonOf))).sorted() }
    var shownSeason: Int { season ?? Self.seasonOf(current) }
    var body: some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea().onTapGesture(perform: close)
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text(title).font(.title3.bold()).lineLimit(1)
                    Spacer()
                    Button(action: startOver) {
                        Label(L("De la început", "From the beginning"), systemImage: "arrow.counterclockwise")
                            .font(.subheadline.weight(.semibold)).lineLimit(1)
                            .padding(.horizontal, 12).padding(.vertical, 8)
                            .background(.white.opacity(0.14), in: Capsule())
                    }
                    .buttonStyle(CardButtonStyle())
                    Button(action: close) {
                        Image(systemName: "xmark").font(.system(size: 15, weight: .bold))
                            .frame(width: 36, height: 36).background(.white.opacity(0.15), in: Circle())
                    }
                    .accessibilityLabel(L("Închide", "Close"))
                }
                if seasons.count > 1 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(seasons, id: \.self) { s in
                                Button { withAnimation(.easeInOut(duration: 0.2)) { season = s } } label: {
                                    Text(s > 0 ? L("Sezonul \(s)", "Season \(s)") : L("Altele", "Other"))
                                        .font(.subheadline.weight(.semibold))
                                        .padding(.horizontal, 14).padding(.vertical, 8)
                                        .foregroundStyle(shownSeason == s ? .black : .white)
                                        .background(shownSeason == s ? Color.white : Color.white.opacity(0.12), in: Capsule())
                                }
                            }
                        }
                    }
                }
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 2) {
                            ForEach(entries.filter { Self.seasonOf($0) == shownSeason }) { e in
                                let isNow = e.id == current.id
                                Button { pick(e) } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: "play.fill").font(.caption).foregroundStyle(Theme.accent).opacity(isNow ? 1 : 0)
                                        Text(Library.episodeLabel(e)).font(.subheadline.weight(.heavy).monospacedDigit()).foregroundStyle(Theme.accent)
                                        Text(meta.episode(e)?.name ?? e.parsed.episodeTitle ?? "").font(.subheadline).lineLimit(1)
                                        Spacer(minLength: 6)
                                        if isNow { Text(L("Acum", "Playing")).font(.caption.weight(.semibold)).foregroundStyle(.secondary) }
                                    }
                                    .padding(.horizontal, 12).padding(.vertical, 10)
                                    .background(isNow ? Color.white.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 9))
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .id(e.id)
                            }
                        }
                    }
                    .onAppear { proxy.scrollTo(current.id, anchor: .center) }
                }
            }
            .padding(20)
            .frame(maxWidth: 720, maxHeight: 520)
            .background(Color(white: 0.11).opacity(0.97), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(.white.opacity(0.08)))
            .padding(16)
            .foregroundStyle(.white)
        }
    }
}
