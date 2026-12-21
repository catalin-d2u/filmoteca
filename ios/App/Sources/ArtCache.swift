import SwiftUI
import UIKit
import HouseholdCore

/// Image cache for posters, backdrops and episode stills.
/// Order: memory → this device's cache → HouseholdPlayer/art on the stick → internet.
/// Anything downloaded is also written to the stick, so the other devices (and offline use) get it without the internet.
actor ArtCache {
    static let shared = ArtCache()
    nonisolated let memory: NSCache<NSString, UIImage> = { let c = NSCache<NSString, UIImage>(); c.countLimit = 400; return c }()
    private var share: ShareAdapter?
    private var shareDirReady = false
    private var inflight: [String: Task<UIImage?, Never>] = [:]
    private let dir: URL
    /// Pictures of the downloaded episodes: iOS may empty the cache folder when the phone is full, never this one.
    private let pinned = DownloadFiles.root.appendingPathComponent("art", isDirectory: true)

    init() {
        dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("art", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    func setShare(_ adapter: ShareAdapter?) { share = adapter; shareDirReady = false }

    nonisolated func cached(_ url: String) -> UIImage? { memory.object(forKey: url as NSString) }

    /// share false: this device only (suggestions from TMDB/AniList: many, and not the household's own titles).
    func image(_ url: String, share useShare: Bool = true) async -> UIImage? {
        if let i = memory.object(forKey: url as NSString) { return i }
        if let t = inflight[url] { return await t.value }
        let t = Task<UIImage?, Never> { await self.load(url, useShare: useShare) }
        inflight[url] = t
        let img = await t.value
        inflight[url] = nil
        if let img { memory.setObject(img, forKey: url as NSString) }
        return img
    }

    private func load(_ url: String, useShare: Bool) async -> UIImage? {
        let share = useShare ? self.share : nil
        let name = String(SHA256Hasher.hex(url).prefix(32)) + ".jpg"
        let file = dir.appendingPathComponent(name)
        if let d = try? Data(contentsOf: file), let i = Self.decode(d) { return i }
        if let d = try? Data(contentsOf: pinned.appendingPathComponent(name)), let i = Self.decode(d) { return i }
        if let s = share, let d = try? await s.read("HouseholdPlayer/art/" + name), let i = Self.decode(d) {
            try? d.write(to: file)
            return i
        }
        let made = url.contains("image.tmdb.org") || url.contains("anilistcdn/media/anime/cover/large/bx") && !url.contains("-") ? "http://127.0.0.1:8799/img/" + (url.contains("anilist") ? "cover/large/" : "") + (url.split(separator: "/").last.map(String.init) ?? "") : url
        guard let u = URL(string: made), let res = try? await URLSession.shared.data(from: u),
              (res.1 as? HTTPURLResponse)?.statusCode == 200, let i = Self.decode(res.0) else { return nil }
        try? res.0.write(to: file)
        if let s = share {
            if !shareDirReady { try? await s.mkdirp("HouseholdPlayer/art"); shareDirReady = true }
            try? await s.writeNew("HouseholdPlayer/art/" + name, res.0)
        }
        return i
    }

    /// Keeps a picture on this device for the road. False when it could not be had now.
    @discardableResult func pin(_ url: String) async -> Bool {
        let name = String(SHA256Hasher.hex(url).prefix(32)) + ".jpg"
        let from = dir.appendingPathComponent(name), to = pinned.appendingPathComponent(name)
        let fm = FileManager.default
        if fm.fileExists(atPath: to.path) { return true }
        if !fm.fileExists(atPath: from.path) { _ = await load(url, useShare: true) }
        try? fm.createDirectory(at: pinned, withIntermediateDirectories: true)
        return (try? fm.copyItem(at: from, to: to)) != nil
    }
    /// Nothing downloaded any more: its pictures go too.
    func unpinAll() { try? FileManager.default.removeItem(at: pinned) }

    private static func decode(_ d: Data) -> UIImage? { UIImage(data: d)?.preparingForDisplay() }
}

/// Async image backed by ArtCache, with a fade-in and a placeholder.
struct ArtImage<Placeholder: View>: View {
    let url: String?
    var share = true
    @ViewBuilder var placeholder: () -> Placeholder
    @State private var image: UIImage?

    init(url: String?, share: Bool = true, @ViewBuilder placeholder: @escaping () -> Placeholder) {
        self.url = url; self.share = share; self.placeholder = placeholder
        _image = State(initialValue: url.flatMap { ArtCache.shared.cached($0) })
    }

    var body: some View {
        // Color.clear takes exactly the space offered; the picture fills it as an overlay and is clipped,
        // so a wide backdrop can never make the screen wider than the device (it used to push text off-screen).
        Color.clear
            .overlay { placeholder() }
            .overlay {
                // a picture wider or taller than its frame is clipped when drawn, but would still take touches outside
                // the frame (the Descoperă cover took the swipes meant for the row of services above it)
                if let image { Image(uiImage: image).resizable().aspectRatio(contentMode: .fill).transition(.opacity).allowsHitTesting(false) }
            }
            .clipped()
            .contentShape(Rectangle())
        .task(id: url) {
            guard let url else { image = nil; return }
            if image != nil, ArtCache.shared.cached(url) === image { return }
            let img = await ArtCache.shared.image(url, share: share)
            withAnimation(.easeOut(duration: 0.25)) { image = img }
        }
    }
}
