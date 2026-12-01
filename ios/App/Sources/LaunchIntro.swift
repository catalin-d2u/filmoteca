import SwiftUI

/// The launch screen as on the TV (variant A): iOS shows the LaunchLogo picture centred on LaunchBg (Info.plist
/// UILaunchScreen); this view draws the same picture in the same place as the app's first frame, then zooms through the
/// logo's play sign into the app behind it (1.3 s, like css/app.css #intro). No sound on iOS (the household's choice,
/// 2026-11-30). Places come from tools/make-icons.js: a 300 × 250 pt picture, the play sign's corners below.
struct LaunchIntro: View {
    var onDone: () -> Void
    @State private var go = false
    @State private var playGone = false
    static let size = CGSize(width: 300, height: 250)
    /// The triangle's centre in the picture (the zoom's centre).
    static let centre = CGPoint(x: 152.1, y: 113.75)

    var body: some View {
        GeometryReader { g in
            let w = g.size.width, h = g.size.height
            // the picture's top-left corner on screen (centred like the system launch screen)
            let ox = (w - Self.size.width) / 2, oy = (h - Self.size.height) / 2
            let anchor = UnitPoint(x: (ox + Self.centre.x) / max(1, w), y: (oy + Self.centre.y) / max(1, h))
            ZStack {
                ZStack {
                    Color("LaunchBg")
                    Image("LaunchLogo")
                }
                .mask {   // a hole through the play sign: the app shows through it as the zoom grows
                    ZStack {
                        Rectangle()
                        PlaySign(origin: CGPoint(x: ox, y: oy)).fill(.black)
                            .overlay(PlaySign(origin: CGPoint(x: ox, y: oy)).stroke(.black, style: StrokeStyle(lineWidth: 3.8, lineJoin: .round)))
                            .blendMode(.destinationOut)
                    }
                    .compositingGroup()
                }
                PlaySign(origin: CGPoint(x: ox, y: oy)).fill(Color(red: 0.96, green: 0.71, blue: 0.27))
                    .overlay(PlaySign(origin: CGPoint(x: ox, y: oy)).stroke(Color(red: 0.96, green: 0.71, blue: 0.27), style: StrokeStyle(lineWidth: 3.8, lineJoin: .round)))
                    .opacity(playGone ? 0 : 1)
            }
            .scaleEffect(go ? 64 : 1, anchor: anchor)
        }
        .ignoresSafeArea()
        .allowsHitTesting(!go)
        .accessibilityHidden(true)
        .task {
            try? await Task.sleep(for: .milliseconds(450))   // the app's first screen is drawn behind meanwhile
            withAnimation(.timingCurve(0.7, 0, 0.84, 0, duration: 1.3)) { go = true }
            try? await Task.sleep(for: .milliseconds(1200))
            withAnimation(.linear(duration: 0.15)) { playGone = true }
            try? await Task.sleep(for: .milliseconds(200))
            onDone()
        }
    }
}

/// The logo's play sign (corners from tools/make-icons.js), at the picture's place on screen.
private struct PlaySign: Shape {
    let origin: CGPoint
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: origin.x + 169.92, y: origin.y + 113.75))
        p.addLine(to: CGPoint(x: origin.x + 143.13, y: origin.y + 98.19))
        p.addLine(to: CGPoint(x: origin.x + 143.13, y: origin.y + 129.31))
        p.closeSubpath()
        return p
    }
}
