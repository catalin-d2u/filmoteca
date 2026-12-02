import SwiftUI
import UIKit
import MediaPlayer
import AVFoundation

/// Vertical swipes in the full-screen player (user's choice, 2026-11-26):
/// right half = screen brightness, left half = volume. Swiping up raises, down lowers.
/// A bar shows on the side being swiped (VLC-like). Taps and double taps keep working.
enum SwipeKind { case brightness, volume }

@MainActor
final class SwipeLevels: ObservableObject {
    @Published var shown: SwipeKind? = nil
    @Published var level: Double = 0          // 0...1 of the one being changed
    private var startLevel: Double = 0
    private var active: SwipeKind? = nil
    private var vertical: Bool? = nil
    private var savedBrightness: CGFloat? = nil
    private var hideTask: Task<Void, Never>? = nil
    private weak var volumeView: MPVolumeView? = nil
    /// Used only if iOS gives no volume slider: changes the player's own loudness instead.
    var fallbackVolume: ((Double) -> Void)? = nil
    private var fallbackLevel: Double = 1

    /// Height of the drag (in points) that covers the full 0...100 % range.
    static func span(_ height: CGFloat) -> CGFloat { max(200, height * 0.7) }

    func attach(_ v: MPVolumeView) { volumeView = v }

    /// The system volume slider inside MPVolumeView. iOS builds it lazily, so look it up each time, not once at start.
    private var volumeSlider: UISlider? {
        guard let v = volumeView else { return nil }
        if let s = Self.findSlider(in: v) { return s }
        v.setNeedsLayout(); v.layoutIfNeeded()
        return Self.findSlider(in: v)
    }
    private static func findSlider(in view: UIView) -> UISlider? {
        for sub in view.subviews {
            if let s = sub as? UISlider { return s }
            if let s = findSlider(in: sub) { return s }
        }
        return nil
    }

    var screen: UIScreen? {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }?.screen
            ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.screen
    }

    /// A drag counts only once it is clearly vertical; horizontal drags and edge swipes are left alone.
    func changed(_ v: DragGesture.Value, kind: SwipeKind, height: CGFloat) {
        if vertical == nil {
            let dx = abs(v.translation.width), dy = abs(v.translation.height)
            guard dx > 10 || dy > 10 else { return }
            // ignore swipes that begin at the very top/bottom edge (Notification Center, Home indicator)
            let edge = max(24, height * 0.06)
            vertical = dy > dx * 1.2 && v.startLocation.y > edge && v.startLocation.y < height - edge
            guard vertical == true else { return }
            active = kind
            startLevel = current(kind)
            hideTask?.cancel()
        }
        guard vertical == true, let k = active else { return }
        let value = min(1, max(0, startLevel - Double(v.translation.height / Self.span(height))))
        set(k, value)
        level = value
        if shown != k { withAnimation(.easeOut(duration: 0.15)) { shown = k } }
    }

    func ended() {
        vertical = nil; active = nil
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled else { return }
            withAnimation(.easeInOut(duration: 0.3)) { shown = nil }
        }
    }

    private func current(_ k: SwipeKind) -> Double {
        switch k {
        case .brightness: return Double(screen?.brightness ?? 0.5)
        case .volume: return volumeSlider != nil ? Double(AVAudioSession.sharedInstance().outputVolume) : fallbackLevel
        }
    }
    private func set(_ k: SwipeKind, _ v: Double) {
        switch k {
        case .brightness:
            guard let s = screen else { return }
            if savedBrightness == nil { savedBrightness = s.brightness }
            s.brightness = CGFloat(v)
        case .volume:
            // System volume (same as the side buttons). Only setting .value moves the knob without changing the sound on
            // recent iOS: the change must be sent as a user action. The hidden MPVolumeView also keeps iOS's own HUD away.
            if let slider = volumeSlider {
                slider.setValue(Float(v), animated: false)
                slider.sendActions(for: .valueChanged)
                slider.sendActions(for: .touchUpInside)
            } else {
                fallbackLevel = v
                fallbackVolume?(v)
            }
        }
    }

    /// Back to the brightness the phone had before the player changed it (leaving the player or the app).
    func restoreBrightness() {
        guard let b = savedBrightness else { return }
        savedBrightness = nil
        screen?.brightness = b
    }
}

/// Invisible system volume control: needed to change the volume and, while it is on screen, iOS shows no volume HUD.
struct HiddenVolumeView: UIViewRepresentable {
    let levels: SwipeLevels
    func makeUIView(context: Context) -> UIView {
        // A real size on screen (not off-screen, not hidden): iOS ignores a volume view it considers not shown.
        let box = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        box.isUserInteractionEnabled = false
        let v = MPVolumeView(frame: CGRect(x: 0, y: 0, width: 120, height: 40))
        v.alpha = 0.01
        box.addSubview(v)
        levels.attach(v)
        return box
    }
    func updateUIView(_ uiView: UIView, context: Context) {}
}

/// The bar on the side being swiped: icon, vertical amber bar, percentage.
struct SwipeLevelBar: View {
    let kind: SwipeKind
    let level: Double
    var body: some View {
        GeometryReader { g in
            let barH = max(110, g.size.height * 0.42)
            HStack {
                if kind == .brightness { Spacer() }
                VStack(spacing: 12) {
                    Image(systemName: icon).font(.system(size: 22, weight: .semibold)).frame(height: 26)
                    ZStack(alignment: .bottom) {
                        Capsule().fill(.white.opacity(0.25))
                        Capsule().fill(Color(red: 0.96, green: 0.70, blue: 0.14)).frame(height: barH * level)
                    }
                    .frame(width: 8, height: barH)
                    Text("\(Int((level * 100).rounded()))%").font(.system(size: 15, weight: .semibold)).monospacedDigit()
                        .frame(minWidth: 44)
                }
                .foregroundStyle(.white)
                .padding(.vertical, 16).padding(.horizontal, 10)
                .background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .padding(.horizontal, g.size.width * 0.07)
                if kind == .volume { Spacer() }
            }
            .frame(maxHeight: .infinity)
        }
        .allowsHitTesting(false)
    }
    var icon: String {
        switch kind {
        case .brightness: return level < 0.34 ? "sun.min.fill" : "sun.max.fill"
        case .volume: return level <= 0.001 ? "speaker.slash.fill" : level < 0.34 ? "speaker.wave.1.fill" : level < 0.67 ? "speaker.wave.2.fill" : "speaker.wave.3.fill"
        }
    }
}
