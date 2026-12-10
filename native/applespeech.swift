// Taskdesk speech helper: Apple's built-in speech to text on this Mac (SpeechTranscriber + SpeechAnalyzer, macOS 26),
// as one of the transcription engines of dictation (server/speech/apple.ts runs it). Everything stays on the computer.
// Built by scripts/install.sh into ~/.taskdesk/bin/taskdesk-applespeech and by scripts/desktop-mac.mjs into the Mac
// app; needs the macOS 26 SDK (Xcode 26) to build, and on an older macOS it only answers "unavailable" (exit 3).
//
//   available                    {"value":"de-DE,en-US,…"}  the locales Apple's model supports here (BCP 47)
//   prepare <locale>             {"value":"<locale>"}       downloads Apple's model for the locale once; the resolved locale
//   transcribe <locale> <wav>    {"value":"<text>"}         the text of a WAV file
//
// Exit codes: 0 ok, 2 the locale is not supported, 3 unavailable (older macOS, or no on-device model on this Mac),
// anything else failed (the reason on stderr). The transcription follows T3 Code's AppleSpeechEngine (MIT).
import AVFoundation
import Foundation
import Speech

#if !compiler(>=6.2)
#error("The speech helper needs the macOS 26 SDK (Xcode 26 or its command line tools).")
#endif

setvbuf(stdout, nil, _IOLBF, 0)

/// Prints {"value": …} and ends with exit code 0.
func emit(_ value: String) -> Never {
    let data = (try? JSONSerialization.data(withJSONObject: ["value": value])) ?? Data("{\"value\":\"\"}".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
    exit(0)
}

/// Writes the reason to stderr and ends with `code`.
func fail(_ code: Int32, _ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code)
}

enum HelperError: Error {
    case unsupported
    case unavailable
    case failed(String)
}

@available(macOS 26, *)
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

    static func available() async -> String {
        let ids = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
        return Array(Set(ids)).sorted().joined(separator: ",")
    }

    static func resolve(_ id: String) async throws -> Locale {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: id)) else { throw HelperError.unsupported }
        return locale
    }

    /// Downloads Apple's model for the locale when it is not installed yet; returns the resolved locale.
    static func prepare(_ id: String) async throws -> String {
        let locale = try await resolve(id)
        let transcriber = makeTranscriber(for: locale)
        switch await AssetInventory.status(forModules: [transcriber]) {
        case .installed:
            break
        case .supported, .downloading:
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                try await request.downloadAndInstall()
            }
        case .unsupported:
            throw HelperError.unsupported
        @unknown default:
            throw HelperError.failed("Unknown state of Apple's speech model.")
        }
        return locale.identifier(.bcp47)
    }

    static func transcribe(_ id: String, file: URL) async throws -> String {
        let locale = try await resolve(id)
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

    static func run(_ args: [String]) async -> Never {
        guard SpeechTranscriber.isAvailable else { fail(3, "Apple's on-device speech to text is not available on this Mac.") }
        do {
            switch (args.first ?? "", args.count) {
            case ("available", 1):
                emit(await available())
            case ("prepare", 2):
                emit(try await prepare(args[1]))
            case ("transcribe", 3):
                emit(try await transcribe(args[1], file: URL(fileURLWithPath: args[2])))
            default:
                fail(1, "usage: taskdesk-applespeech available | prepare <locale> | transcribe <locale> <wav>")
            }
        } catch HelperError.unsupported {
            fail(2, "Apple's speech to text does not support this language.")
        } catch HelperError.unavailable {
            fail(3, "Apple's on-device speech to text is not available on this Mac.")
        } catch let HelperError.failed(message) {
            fail(1, message)
        } catch {
            fail(1, error.localizedDescription)
        }
    }
}

let arguments = Array(CommandLine.arguments.dropFirst())
if #available(macOS 26, *) {
    Task { () async -> Void in await AppleSpeechEngine.run(arguments) }
    dispatchMain()
}
fail(3, "Apple's on-device speech to text needs macOS 26.")
