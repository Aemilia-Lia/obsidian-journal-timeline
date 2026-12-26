package com.journalchime.app.audio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import com.journalchime.app.model.ChimeStyle
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/**
 * Generates clean harmonic bell chimes in memory using PCM AudioTrack,
 * so the app needs zero bundled MP3 assets and works completely offline.
 */
object ChimePlayer {

    private const val SAMPLE_RATE = 44100

    fun playBlocking(
        style: ChimeStyle,
        useAlarmStream: Boolean,
        volumeGain: Float = 1.0f,
        isCancelled: () -> Boolean = { false }
    ) {
        val samples = when (style) {
            ChimeStyle.SOFT_BELL -> buildSequence(
                listOf(
                    Note(523.25, 0.34, 0.42), // C5
                    Note(659.25, 0.56, 0.36)  // E5
                ),
                gapSeconds = 0.04
            )
            ChimeStyle.CRISP -> buildSequence(
                listOf(
                    Note(587.33, 0.16, 0.38), // D5
                    Note(783.99, 0.16, 0.38), // G5
                    Note(1046.50, 0.36, 0.32) // C6
                ),
                gapSeconds = 0.03
            )
            ChimeStyle.MINIMAL -> buildSequence(
                listOf(
                    Note(698.46, 0.28, 0.36) // F5
                ),
                gapSeconds = 0.0
            )
        }

        if (isCancelled() || samples.isEmpty()) return

        val byteSize = samples.size * 2
        val attrs = AudioAttributes.Builder()
            .setUsage(if (useAlarmStream) AudioAttributes.USAGE_ALARM else AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()

        val track = runCatching {
            AudioTrack.Builder()
                .setAudioAttributes(attrs)
                .setAudioFormat(format)
                .setBufferSizeInBytes(byteSize.coerceAtLeast(AudioTrack.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_OUT_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                )))
                .setTransferMode(AudioTrack.MODE_STATIC)
                .build()
        }.getOrNull() ?: return

        try {
            track.write(samples, 0, samples.size)
            track.setVolume(volumeGain.coerceIn(0.05f, 1.0f))
            track.play()
            val durationMs = (samples.size * 1000L) / SAMPLE_RATE + 60L
            val end = System.currentTimeMillis() + durationMs
            while (System.currentTimeMillis() < end && !isCancelled()) {
                Thread.sleep(25L)
            }
        } catch (_: Throwable) {
            // Best-effort chime
        } finally {
            runCatching {
                track.stop()
                track.release()
            }
        }
    }

    private data class Note(val freqHz: Double, val durationSec: Double, val amplitude: Double)

    private fun buildSequence(notes: List<Note>, gapSeconds: Double): ShortArray {
        val gapSamples = (gapSeconds * SAMPLE_RATE).toInt()
        val total = notes.sumOf { (it.durationSec * SAMPLE_RATE).toInt() } +
            gapSamples * (notes.size - 1).coerceAtLeast(0)
        val out = ShortArray(total)
        var offset = 0
        notes.forEachIndexed { idx, note ->
            val count = (note.durationSec * SAMPLE_RATE).toInt()
            for (i in 0 until count) {
                val t = i.toDouble() / SAMPLE_RATE
                val attack = (t / 0.012).coerceIn(0.0, 1.0)
                val decay = exp(-t * 4.5)
                val fundamental = sin(2.0 * PI * note.freqHz * t)
                val overtone = 0.25 * sin(2.0 * PI * note.freqHz * 2.0 * t)
                val value = (fundamental + overtone) * attack * decay * note.amplitude
                out[offset + i] = (value.coerceIn(-0.98, 0.98) * Short.MAX_VALUE).toInt().toShort()
            }
            offset += count
            if (idx < notes.lastIndex) offset += gapSamples
        }
        return out
    }
}
