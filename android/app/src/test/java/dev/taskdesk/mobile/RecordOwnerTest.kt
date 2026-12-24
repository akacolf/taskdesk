package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A voice recording ends only by the person (RecordOwner, ui/Composer.kt `Recordings`): screens come and go. */
class RecordOwnerTest {
    @Test fun leavingTheBoxKeepsTheRecordingAndShowsThePill() {
        val o = RecordOwner()
        o.show("t1")
        o.started("t1")
        assertTrue(o.records("t1"))
        assertNull("its screen shows it", o.away)
        // A card opens and the reply box leaves the composition (or the chat moves beside a preview): hide, then show.
        o.hide("t1")
        assertTrue(o.records("t1"))
        assertEquals("t1", o.away)
        o.show("t1")
        assertNull(o.away)
        // Another task: that chat's box is not this one.
        o.hide("t1"); o.show("t2")
        assertTrue(o.records("t1"))
        assertEquals("t1", o.away)
    }

    @Test fun onlyOneBoxRecords() {
        val o = RecordOwner()
        assertTrue(o.mayStart("t1"))
        o.started("t1")
        assertTrue(o.mayStart("t1"))
        assertFalse(o.mayStart("t2"))
        assertFalse(o.mayStart(RecordOwner.NEW_TASK))
        assertFalse(o.records("t2"))
    }

    @Test fun onlyTheEndEndsIt() {
        val o = RecordOwner()
        o.started(RecordOwner.NEW_TASK)
        repeat(3) { o.show(RecordOwner.NEW_TASK); o.hide(RecordOwner.NEW_TASK) }
        assertEquals(RecordOwner.NEW_TASK, o.box)
        o.ended()
        assertNull(o.box)
        assertNull(o.away)
        assertTrue(o.mayStart("t2"))
    }

    @Test fun showAndHideCount() {
        val o = RecordOwner()
        o.show("a"); o.show("a")
        o.hide("a")
        assertEquals("two screens of one box: one left", 1, o.shownCount("a"))
        o.hide("a"); o.hide("a")
        assertEquals("never below zero", 0, o.shownCount("a"))
    }
}
