package org.leveitavotam.shomerbrowser

import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.PixelCopy
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.webkit.WebViewFeature
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeFalse
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class ReaderTest {
    private fun supportsFiltering() = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

    @Test
    fun outdatedProviderBlocksBrowsing() {
        assumeFalse(supportsFiltering())
        ActivityScenario.launch(BrowserActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val root = activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0)
                    as android.widget.LinearLayout
                assertTrue((root.getChildAt(2) as android.widget.TextView).text.contains("גלישה חסומה"))
                Log.i("AndroidFilter", "FILTER_REPORT outdated provider: browsing blocked")
            }
        }
    }

    @Test
    fun imagesAppearOnlyAfterLocalVerdict() {
        val supported = supportsFiltering()
        if (Build.VERSION.SDK_INT >= 34) assertTrue("Modern WebView required for filtering test", supported)
        assumeTrue("Old emulator WebView covered by outdatedProviderBlocksBrowsing", supported)
        val scenario = ActivityScenario.launch(BrowserActivity::class.java)
        scenario.use {
            val assets = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().context.assets
            val gray = assets.open("gray.png").use { stream -> stream.readBytes() }
            val animated = assets.open("anim.gif").use { stream -> stream.readBytes() }
            val end = SystemClock.elapsedRealtime() + 180_000
            val png = {
                val bitmap = Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888)
                bitmap.eraseColor(Color.BLUE)
                java.io.ByteArrayOutputStream().apply {
                    bitmap.compress(Bitmap.CompressFormat.PNG, 100, this)
                    bitmap.recycle()
                }.toByteArray()
            }()
            scenario.onActivity { activity ->
                activity.fixture = { url ->
                    when (url.substringAfterLast('/')) {
                        "fixture" -> """
                            <title>Filter fixture</title>
                            <style>*{background:#ff00ff!important}</style>
                            <script>document.documentElement.style.background='#ff00ff'</script>
                            <svg width="180" height="90"><rect width="180" height="90" fill="#ff00ff"/></svg>
                            <iframe srcdoc="<body bgcolor=magenta>"></iframe>
                            <span data-photo="fake" style="background:magenta">text</span>
                            <img src="/tiny.png"><img src="/anim.gif"><img src="/gray.png">
                        """.trimIndent().toByteArray()
                        "gray.png" -> gray
                        "anim.gif" -> {
                            Thread.sleep(800)
                            animated
                        }
                        "tiny.png" -> png
                        else -> error("Unexpected fixture request")
                    }
                }
                activity.browser.loadUrl(localUrl("page", "https://fixture.example/fixture"))
            }
            var frames = 0
            var result = ""
            while (SystemClock.elapsedRealtime() < end) {
                val copy = ArrayBlockingQueue<Boolean>(1)
                val evaluation = ArrayBlockingQueue<String>(1)
                scenario.onActivity { activity ->
                    val window = activity.window
                    val view = window.decorView
                    val bitmap = Bitmap.createBitmap(view.width.coerceIn(1, 270), view.height.coerceIn(1, 480), Bitmap.Config.ARGB_8888)
                    PixelCopy.request(window, bitmap, { code ->
                        val pixels = IntArray(bitmap.width * bitmap.height)
                        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
                        bitmap.recycle()
                        copy.add(code == PixelCopy.SUCCESS && pixels.none {
                            Color.red(it) > 245 && Color.blue(it) > 245 && Color.green(it) < 15
                        })
                    }, Handler(Looper.getMainLooper()))
                    activity.browser.evaluateJavascript("""
                        (() => {
                          const p = [...document.querySelectorAll('[data-photo]')];
                          return [document.querySelector('#status')?.dataset.modelMs,
                            p.map(x => x.dataset.verdict || '-').join(','),
                            p.map(x => x.querySelector('img') ? 1 : 0).join(','),
                            p.map(x => x.dataset.ms || '-').join(',')].join('|');
                        })()
                    """.trimIndent()) { evaluation.add(it) }
                }
                assertTrue("Forbidden fixture color or screenshot capture failure", copy.poll(10, TimeUnit.SECONDS) == true)
                frames++
                result = evaluation.poll(10, TimeUnit.SECONDS).orEmpty()
                if (result.contains("|tiny,animated,") &&
                    !result.contains(",-")) break
                SystemClock.sleep(50)
            }
            Log.i("AndroidFilter", "FILTER_REPORT frames=$frames modelMs|verdicts|visible|imageMs=$result")
            assertTrue(result, result.contains("|tiny,animated,"))
            assertTrue(result, result.contains("|1,0,"))
            assertFalse(result, result.contains(",-"))
            assertTrue(result, Regex("no-person|person|face|artwork").containsMatchIn(result))
        }
    }
}
