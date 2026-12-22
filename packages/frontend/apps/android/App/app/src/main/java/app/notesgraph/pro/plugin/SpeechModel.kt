package app.notesgraph.pro.plugin

/** One file of a speech model: where it comes from, and what it must be. */
internal class ModelFile(val name: String, val url: String, val size: Long, val sha256: String)

/**
 * The speech models dictation can run on. None is in the APK: each is
 * downloaded once, file by file, and checked against its hash.
 */
internal enum class SpeechModel(
    /** What the web layer calls it. */
    val id: String,
    /** Its folder in app storage. */
    val folder: String,
    val files: List<ModelFile>,
) {
    /** Whisper small.en, behind the Silero VAD: whole utterances at a time. */
    WHISPER(
        "whisper",
        "whisper-small-en-int8",
        listOf(
            ModelFile(
                VAD_NAME,
                "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
                643_854,
                "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
            ),
            ModelFile(
                "small.en-tokens.txt",
                "$WHISPER_HF/small.en-tokens.txt",
                835_554,
                "306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930",
            ),
            ModelFile(
                "small.en-encoder.int8.onnx",
                "$WHISPER_HF/small.en-encoder.int8.onnx",
                112_442_483,
                "8bdac288f369aa94ee2194059238c465ed82ea9d47ee8fa4a8c0a891873e462f",
            ),
            ModelFile(
                "small.en-decoder.int8.onnx",
                "$WHISPER_HF/small.en-decoder.int8.onnx",
                262_223_042,
                "710ccf890e10f3faa15f51ec346081a2723c9f3adb6e4da81c6573a5a6f877fb",
            ),
        ),
    ),

    /**
     * X-ASR (Apache-2.0), a streaming Zipformer transducer that takes the
     * mic's audio in 480 ms chunks. sherpa-onnx publishes it as one archive;
     * these are the same files (same hashes) from a mirror that has them
     * singly.
     */
    STREAMING(
        "streaming",
        "x-asr-480ms-streaming-int8",
        listOf(
            ModelFile(
                "tokens.txt",
                "$X_ASR_HF/tokens.txt",
                58_806,
                "b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c",
            ),
            ModelFile(
                "joiner.int8.onnx",
                "$X_ASR_HF/joiner.int8.onnx",
                2_581_422,
                "aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3",
            ),
            ModelFile(
                "decoder.onnx",
                "$X_ASR_HF/decoder.onnx",
                11_309_084,
                "a1cbc9eac2d5e3fb6617a218c67ad6daaa7f4e0fd225f08b2c22ab0413c8c257",
            ),
            ModelFile(
                "encoder.int8.onnx",
                "$X_ASR_HF/encoder.int8.onnx",
                155_278_641,
                "908596dcc137a73b95be908ca55e88caa1b3dbbe8027c171615f4b0609c5eb1e",
            ),
        ),
    );

    val totalBytes = files.sumOf { it.size }

    companion object {
        /** The model by the web layer's name for it; Whisper unless told otherwise. */
        fun of(id: String?) = entries.find { it.id == id } ?: WHISPER
    }
}

/** The VAD's file, which sits beside the models' folders. */
internal const val VAD_NAME = "silero_vad.onnx"

private const val WHISPER_HF =
    "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small.en/resolve/d9533f69affd85061aee349af7fea5cb2996dbbe"
private const val X_ASR_HF =
    "https://huggingface.co/lorneluo/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05" +
        "/resolve/4b86b17a5b96dcf6026a73e2239271faa9d6f5df"
