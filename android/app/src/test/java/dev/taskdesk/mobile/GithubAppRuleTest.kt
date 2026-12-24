package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.GithubAppRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** Settings › GitHub checks a self-hoster's app like kit/lib/githubapp.mjs `appProblem` (the server checks again). */
class GithubAppRuleTest {
    @Test fun aGoodAppPasses() {
        assertNull(GithubAppRule.problem("taskdesk-agents", "Iv23liCzaDW1KPAl1QFJ"))
        assertNull(GithubAppRule.problem(" my-app ", "Iv1.0123456789abcdef"))
    }

    @Test fun eachProblemHasItsOwnWords() {
        assertEquals("The app's slug is missing (the last part of github.com/apps/<slug>).", GithubAppRule.problem(" ", "Iv23liCzaDW1KPAl1QFJ"))
        assertNotNull(GithubAppRule.problem("My_App", "Iv23liCzaDW1KPAl1QFJ"))
        assertNotNull(GithubAppRule.problem("a--b", "Iv23liCzaDW1KPAl1QFJ"))
        assertEquals("The client ID is missing (the app's settings page on GitHub shows it).", GithubAppRule.problem("my-app", ""))
        assertEquals("That client ID is too short: a GitHub App's has 20 characters. Copy it again from the app's settings page on GitHub.", GithubAppRule.problem("my-app", "Iv23li"))
        assertEquals("That client ID is too long: a GitHub App's has 20 characters. Copy it again from the app's settings page on GitHub.", GithubAppRule.problem("my-app", "Iv23liCzaDW1KPAl1QFJX"))
        assertEquals("That client ID has a character a GitHub App's does not have. Copy it again from the app's settings page on GitHub.", GithubAppRule.problem("my-app", "Iv23liCzaDW1KPAl1QF!"))
        assertEquals("That is not a GitHub App client ID: it starts with Iv1. or Iv23 (the app's settings page on GitHub shows it; not the app ID number).", GithubAppRule.problem("my-app", "123456"))
    }
}
