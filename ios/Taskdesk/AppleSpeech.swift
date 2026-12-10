import AVFoundation
import Foundation
import NaturalLanguage
import Speech

/// Settings › Behavior › Speech to text (this device only): who makes the final text of a dictation.
/// - Taskdesk (default): the server or the computer (POST /api/dictate).
/// - This device: Apple's on-device speech to text (SpeechAnalyzer, iOS 26). The audio never leaves the phone; the AI
///   clean-up (POST /api/dictate/cleanup) still runs in Taskdesk. Voice messages stay with Taskdesk either way.
enum SpeechToText {
    static let key = "speechToText"
    static let taskdesk = "taskdesk"
    static let device = "device"

    /// Apple's on-device engine can run here: iOS 26, an app built with the iOS 26 SDK, and a device that has it.
    static var deviceAvailable: Bool {
        #if compiler(>=6.2)
        if #available(iOS 26, *) { return SpeechTranscriber.isAvailable }
        #endif
        return false
    }

    /// The person chose this device and it can do it.
    static var onDevice: Bool { UserDefaults.standard.string(forKey: key) == device && deviceAvailable }
}

/// Apple's on-device speech to text for the final text of a dictation (like T3 Code's AppleSpeechEngine, MIT).
enum AppleSpeech {
    enum Failure: LocalizedError {
        case unavailable, unsupported, noModel
        var errorDescription: String? {
            switch self {
            case .unavailable: return tr("Apple's speech to text needs iOS 26.")
            case .unsupported: return tr("Apple's speech to text does not support this language.")
            case .noModel: return tr("Apple's speech model could not be downloaded.")
            }
        }
    }

    /// The language to transcribe: the live text's language when one is set; for German + English the one the live
    /// text reads like, else the phone's own language (English or German).
    static func locale(chosen: Locale?, heard: String) -> Locale {
        if let chosen { return chosen }
        let de = Locale(identifier: "de-DE"), en = Locale(identifier: "en-US")
        let text = heard.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.split(separator: " ").count >= 2 {
            return DualLive.score(text, .english) > DualLive.score(text, .german) ? en : de
        }
        return Locale.preferredLanguages.first?.hasPrefix("en") == true ? en : de
    }

    /// The text of a recorded WAV file, made on this device. `downloading(true)` while Apple's model for the language
    /// downloads (once per language).
    static func transcribe(file: URL, locale: Locale, downloading: @escaping @MainActor @Sendable (Bool) -> Void) async throws -> String {
        #if compiler(>=6.2)
        if #available(iOS 26, *), SpeechTranscriber.isAvailable {
            let resolved = try await AppleSpeechEngine.prepare(locale, downloading: downloading)
            return try await AppleSpeechEngine.transcribe(resolved, file: file)
        }
        #endif
        throw Failure.unavailable
    }
}

#if compiler(>=6.2)
// SpeechAnalyzer needs the iOS 26 SDK (Xcode 26) to build; on older SDKs this part is left out.
@available(iOS 26, *)
enum AppleSpeechEngine {
    static func makeTranscriber(for locale: Locale) -> SpeechTranscriber {
        let preset = SpeechTranscriber.Preset.timeIndexedTranscriptionWithAlternatives
        return SpeechTranscriber(
            locale: locale,
            transcriptionOptions: preset.transcriptionOptions,
            reportingOptions: preset.reportingOptions.subtracting([.alternativeTranscriptions]),
            attributeOptions: preset.attributeOptions
        )
    }

    /// Downloads Apple's model for the locale when it is not on the device yet; the supported locale.
    static func prepare(_ wanted: Locale, downloading: @escaping @MainActor @Sendable (Bool) -> Void) async throws -> Locale {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: wanted) else { throw AppleSpeech.Failure.unsupported }
        let transcriber = makeTranscriber(for: locale)
        switch await AssetInventory.status(forModules: [transcriber]) {
        case .installed:
            break
        case .supported, .downloading:
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                await downloading(true)
                do {
                    try await request.downloadAndInstall()
                } catch {
                    await downloading(false)
                    throw AppleSpeech.Failure.noModel
                }
                await downloading(false)
            }
        case .unsupported:
            throw AppleSpeech.Failure.unsupported
        @unknown default:
            throw AppleSpeech.Failure.noModel
        }
        return locale
    }

    static func transcribe(_ locale: Locale, file: URL) async throws -> String {
        let audioFile = try AVAudioFile(forReading: file)
        let transcriber = makeTranscriber(for: locale)
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let collector = Task { () throws -> [String] in
            var texts: [String] = []
            for try await result in transcriber.results where result.isFinal {
                let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty { texts.append(text) }
            }
            return texts
        }
        if let last = try await analyzer.analyzeSequence(from: audioFile) {
            try await analyzer.finalizeAndFinish(through: last)
        } else {
            await analyzer.cancelAndFinishNow()
        }
        return try await collector.value.joined(separator: " ")
    }
}
#endif
