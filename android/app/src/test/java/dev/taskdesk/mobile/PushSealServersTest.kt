package dev.taskdesk.mobile

import dev.taskdesk.mobile.push.PushSeal
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Every saved server gets a sealing key of its own (PushSeal.keyBase64(ctx, sid)): a blob opens only as a notification
 *  of the server whose key sealed it, so one server cannot make notifications (texts, buttons, badge, clear) of another.
 *  The same cases as the iPhone's PushSealServersTests. */
class PushSealServersTest {
    private fun key() = ByteArray(32).also { SecureRandom().nextBytes(it) }
    private val keyA = key()
    private val keyB = key()
    private val shared = key()

    private fun seal(payload: Map<String, String>, key: ByteArray): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        c.updateAAD(PushSeal.AAD.toByteArray())
        val json = JsonObject(payload.mapValues { JsonPrimitive(it.value) }).toString()
        return Base64.getEncoder().encodeToString(iv + c.doFinal(json.toByteArray()))
    }

    private fun open(sealed: String, oldServers: List<String>? = emptyList()) =
        PushSeal.open(sealed, mapOf("net:a.example.com" to keyA, "net:b.example.com" to keyB), shared, oldServers)

    @Test fun ownServersBlobOpens() {
        val p = open(seal(mapOf("sid" to "net:a.example.com", "taskId" to "t-1", "answer" to "Yes"), keyA))!!
        assertEquals("net:a.example.com", p["sid"])
        assertEquals("t-1", p["taskId"])
    }

    @Test fun aServerCannotSealForAnotherServer() {
        // A's key, B's sid: A tries to make a notification whose button answers B's task with B's token.
        assertNull(open(seal(mapOf("sid" to "net:b.example.com", "taskId" to "t-1", "answer" to "Yes"), keyA)))
    }

    @Test fun aBlobWithoutSidIsTheOpeningKeysServer() {
        // A server without `sid` (older) must not take the sid the relay put outside: the key says whose it is.
        assertEquals("net:b.example.com", open(seal(mapOf("taskId" to "t-1"), keyB))!!["sid"])
    }

    @Test fun theSharedKeyOpensOnlyForServersNotToldTheirOwnKeyYet() {
        val forB = seal(mapOf("sid" to "net:b.example.com", "taskId" to "t-1"), shared)
        assertNotNull("B was not told its own key yet", open(forB, listOf("net:b.example.com")))
        assertNull("B has its own key now: the shared one no longer speaks for it", open(forB, listOf("net:a.example.com")))
        assertNull("no sid: whose is it?", open(seal(mapOf("taskId" to "t-1"), shared), listOf("net:a.example.com", "net:b.example.com")))
        assertEquals("net:a.example.com", open(seal(mapOf("taskId" to "t-1"), shared), listOf("net:a.example.com"))!!["sid"])
    }

    @Test fun theSharedKeyBeforeTheMoveStartedOpensAsBefore() {
        assertNotNull(open(seal(mapOf("sid" to "net:b.example.com"), shared), null))
    }

    @Test fun anUnknownKeyDoesNotOpen() {
        assertNull(open(seal(mapOf("sid" to "net:a.example.com"), key())))
    }
}
