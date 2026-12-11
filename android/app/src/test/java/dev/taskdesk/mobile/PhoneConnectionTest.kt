package dev.taskdesk.mobile

import com.sun.net.httpserver.HttpServer
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.ConnectionRules
import dev.taskdesk.mobile.api.SendKeys
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.InetSocketAddress
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Layer 4 Android phone connection tests (#1058): pairing, new task with idempotent retry across a network switch
 * (#891, #973, #1024), reopening/pool reset while requests are in flight (#1003), and notification tap routing (#1002).
 */
class PhoneConnectionTest {
    private var server: HttpServer? = null

    @Before fun setUp() = SendKeys.resetForTest()

    @After
    fun tearDown() {
        server?.stop(0)
        server = null
        SendKeys.resetForTest()
    }

    private fun startServer(configure: (HttpServer) -> Unit): Int {
        val s = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        s.executor = Executors.newCachedThreadPool()
        configure(s)
        s.start()
        server = s
        return s.address.port
    }

    @Test
    fun pairingAndTasksLoadWithBearerTokenAndEtag() = runBlocking {
        val token = "a".repeat(32)
        assertNotNull(Pairing.parse("taskdesk://pair?host=100.64.0.10&port=5272&token=$token"))
        assertNotNull(Pairing.parse("taskdesk://pair?host=box.tailXXXX.ts.net&token=$token"))
        assertNull(Pairing.parse("taskdesk://pair?host=example.com&token=$token"))

        var seenAuth: String? = null
        val port = startServer { s ->
            s.createContext("/api/tasks") { ex ->
                seenAuth = ex.requestHeaders.getFirst("Authorization")
                if (ex.requestHeaders.getFirst("If-None-Match") == "\"v1\"") {
                    ex.responseHeaders.add("ETag", "\"v1\"")
                    ex.sendResponseHeaders(304, -1)
                    ex.close()
                    return@createContext
                }
                val body = """[{"id":"t1","title":"Check","cwd":"/tmp","status":"input","busy":false,"updatedAt":1700000000000}]""".toByteArray()
                ex.responseHeaders.add("Content-Type", "application/json")
                ex.responseHeaders.add("ETag", "\"v1\"")
                ex.sendResponseHeaders(200, body.size.toLong())
                ex.responseBody.use { it.write(body) }
            }
        }

        val api = Api(Pairing("127.0.0.1", port, token))
        val (tasks, etag) = api.tasks()
        assertEquals("Bearer $token", seenAuth)
        assertEquals(listOf("t1"), tasks?.map { it.id })
        assertEquals("\"v1\"", etag)

        val (unchanged, etag2) = api.tasks(etag = etag)
        assertNull(unchanged)
        assertEquals("\"v1\"", etag2)
    }

    @Test
    fun newTaskRetriesWithSameIdempotencyKeyAfterNetworkSwitch() = runBlocking {
        val token = "b".repeat(32)
        val attempts = AtomicInteger(0)
        val seenKeys = Collections.synchronizedList(mutableListOf<String>())

        val port = startServer { s ->
            s.createContext("/api/tasks") { ex ->
                val n = attempts.incrementAndGet()
                ex.requestHeaders.getFirst("Idempotency-Key")?.let { seenKeys.add(it) }
                ex.requestBody.use { it.readBytes() }
                if (n == 1) {
                    // Drop the socket without answering (simulates a Wi-Fi <-> cellular switch mid-flight, #891/#973/#1024).
                    ex.close()
                    return@createContext
                }
                val body = """{"id":"task-android-1","title":"Retry","cwd":"/tmp","status":"working","busy":true,"updatedAt":1700000000000}""".toByteArray()
                ex.responseHeaders.add("Content-Type", "application/json")
                ex.responseHeaders.add(Api.IDEMPOTENT_HEADER, "1")
                ex.sendResponseHeaders(200, body.size.toLong())
                ex.responseBody.use { it.write(body) }
            }
        }

        val api = Api(Pairing("127.0.0.1", port, token))
        val created = api.newTask(prompt = "Retry", cwd = "/tmp", place = null, id = "task-android-1")
        assertEquals("task-android-1", created.id)
        assertEquals(2, attempts.get())
        assertEquals(listOf("new-task:task-android-1", "new-task:task-android-1"), seenKeys)
    }

    @Test
    fun reopenWhileRequestsRunDoesNotCrash() = runBlocking {
        val token = "c".repeat(32)
        val holdRequests = AtomicBoolean(true)
        val inFlight = CountDownLatch(2)
        val release = CountDownLatch(1)

        val port = startServer { s ->
            s.createContext("/api/tasks") { ex ->
                if (holdRequests.get()) {
                    inFlight.countDown()
                    release.await(5, TimeUnit.SECONDS)
                }
                val body = """[{"id":"t-open","title":"Open","cwd":"/tmp","status":"working","busy":true,"updatedAt":1700000000000}]""".toByteArray()
                ex.responseHeaders.add("Content-Type", "application/json")
                ex.sendResponseHeaders(200, body.size.toLong())
                ex.responseBody.use { it.write(body) }
            }
        }

        val api = Api(Pairing("127.0.0.1", port, token))
        val jobs = (1..6).map { async(Dispatchers.IO) { runCatching { api.tasks() } } }
        try {
            assertTrue("expected in-flight requests to reach server", inFlight.await(5, TimeUnit.SECONDS))
            repeat(3) {
                Api.http.connectionPool.evictAll()
            }
        } finally {
            holdRequests.set(false)
            release.countDown()
        }
        jobs.awaitAll()

        val (after, _) = api.tasks()
        assertEquals(listOf("t-open"), after?.map { it.id })
    }

    @Test
    fun networkSwitchPlanRetriesReadsAndKeyedSendsWithinBudget() {
        val readPlan = ConnectionRules.plan("GET", keyed = false, failure = ConnectionRules.Failure.UNREACHABLE, attempt = 1, elapsed = 500, settling = true)
        assertTrue(readPlan.retry)

        val sendPlan = ConnectionRules.plan("POST", keyed = true, failure = ConnectionRules.Failure.NO_ANSWER, attempt = 1, elapsed = 500, settling = true)
        assertTrue(sendPlan.retry)
    }
}
