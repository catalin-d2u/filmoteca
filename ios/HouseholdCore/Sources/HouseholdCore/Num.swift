import Foundation

/// Numbers read from records, files and the network, made safe for Int64 arithmetic. A value written by another device
/// or found in a damaged answer can be huge, fractional, infinite or of the wrong type, and an Int64 overflow or a
/// conversion of an out-of-range Double stops the app (JavaScript, on the TV, just carries on with a big number).
public enum Num {
    /// Largest integer JavaScript keeps exactly; every value the apps write is far below it, and sums or differences of
    /// two such values still fit in an Int64.
    public static let maxSafe: Int64 = 9_007_199_254_740_991

    /// A Double as a whole number inside ±maxSafe (towards zero), or nil when it is NaN or infinite.
    public static func clamp(_ d: Double) -> Int64? {
        guard d.isFinite else { return nil }
        let t = d.rounded(.towardZero)
        if t >= Double(maxSafe) { return maxSafe }
        if t <= -Double(maxSafe) { return -maxSafe }
        return Int64(t)
    }
    public static func clamp(_ i: Int64) -> Int64 { max(-maxSafe, min(maxSafe, i)) }

    /// Whole number from a JSON value (NSNumber, Int, Int64, Double), clamped; nil for anything else.
    public static func int64(_ v: Any?) -> Int64? {
        guard let v else { return nil }
        if let i = v as? Int { return clamp(Int64(i)) }
        if let i = v as? Int64 { return clamp(i) }
        if let i = v as? Int32 { return Int64(i) }
        if let d = v as? Double { return clamp(d) }
        if let n = v as? NSNumber {
            let d = n.doubleValue
            guard d.isFinite else { return nil }
            return abs(d) < Double(maxSafe) ? n.int64Value : clamp(d)
        }
        return nil
    }
    /// Milliseconds from seconds (AniSkip, DLNA), nil when the value is not a usable number.
    public static func ms(fromSeconds s: Double) -> Int64? { clamp((s * 1000).rounded()) }
    /// Two-digit (at least) episode and season numbers without String(format:), which reads 32-bit ints.
    public static func pad2(_ n: Int) -> String { n >= 0 && n < 10 ? "0\(n)" : String(n) }
}

/// Lets one async operation at a time through (first come, first served). ProgressSession uses it so that a tick, a
/// pause and a seek started from different tasks do not change its queue at the same moment from different threads.
public final class SerialGate: @unchecked Sendable {
    private let lock = NSLock()
    private var busy = false
    private var waiters: [CheckedContinuation<Void, Never>] = []
    public init() {}
    public func enter() async {
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            lock.lock()
            if busy { waiters.append(c); lock.unlock() } else { busy = true; lock.unlock(); c.resume() }
        }
    }
    public func leave() {
        lock.lock()
        if waiters.isEmpty { busy = false; lock.unlock() } else { let c = waiters.removeFirst(); lock.unlock(); c.resume() }
    }
}
