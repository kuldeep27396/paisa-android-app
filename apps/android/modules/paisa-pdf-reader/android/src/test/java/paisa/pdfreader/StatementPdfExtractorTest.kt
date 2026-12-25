package paisa.pdfreader

import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.encryption.AccessPermission
import com.tom_roush.pdfbox.pdmodel.encryption.StandardProtectionPolicy
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.file.Files

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class StatementPdfExtractorTest {
  @Before
  fun initPdfBox() {
    PDFBoxResourceLoader.init(RuntimeEnvironment.getApplication())
  }
  private fun buildPdfBytes(pages: List<String>, password: String? = null): ByteArray {
    PDDocument().use { doc ->
      for (lines in pages) {
        val page = PDPage()
        doc.addPage(page)
        if (lines.isNotEmpty()) {
          PDPageContentStream(doc, page).use { stream ->
            stream.beginText()
            stream.setFont(PDType1Font.HELVETICA, 12f)
            stream.newLineAtOffset(50f, 700f)
            for (line in lines.split("\n")) {
              stream.showText(line)
              stream.newLineAtOffset(0f, -18f)
            }
            stream.endText()
          }
        }
      }
      if (password != null) {
        val policy = StandardProtectionPolicy("owner-$password", password, AccessPermission())
        policy.encryptionKeyLength = 256
        doc.protect(policy)
      }
      val out = ByteArrayOutputStream()
      doc.save(out)
      return out.toByteArray()
    }
  }

  @Test
  fun extractsPlainMultiPagePdfAndCleansScratchDir() {
    val scratch = Files.createTempDirectory("paisa-pdf-test").toFile()
    try {
      val bytes = buildPdfBytes(
        listOf(
          "Statement Period: December 2026\nTotal Amount Due: Rs. 12400.00",
          "Minimum Amount Due: Rs. 620.00\nPayment Due Date: 15 January 2027",
        )
      )
      val result = StatementPdfExtractor.extract(
        openStream = { ByteArrayInputStream(bytes) },
        declaredSizeBytes = bytes.size.toLong(),
        password = null,
        scratchRoot = scratch,
      )
      assertTrue(result is StatementPdfResult.Success)
      val pages = (result as StatementPdfResult.Success).pages
      assertEquals(2, pages.size)
      assertTrue(pages[0].contains("12400.00"))
      assertTrue(pages[1].contains("620.00"))
      assertTrue(scratch.listFiles().isNullOrEmpty())
    } finally {
      scratch.deleteRecursively()
    }
  }

  @Test
  fun handlesAes256EncryptedPdfPasswordStates() {
    val scratch = Files.createTempDirectory("paisa-pdf-enc-test").toFile()
    try {
      val bytes = buildPdfBytes(
        listOf("Total Amount Due: Rs. 8500.00\nPayment Due Date: 2027-01-15"),
        password = "KULDEEP1996",
      )

      val missing = StatementPdfExtractor.extract(
        openStream = { ByteArrayInputStream(bytes) },
        declaredSizeBytes = bytes.size.toLong(),
        password = null,
        scratchRoot = scratch,
      )
      assertEquals(StatementPdfExtractor.ERR_PASSWORD_REQUIRED, (missing as StatementPdfResult.Failure).code)

      val wrong = StatementPdfExtractor.extract(
        openStream = { ByteArrayInputStream(bytes) },
        declaredSizeBytes = bytes.size.toLong(),
        password = "WRONG",
        scratchRoot = scratch,
      )
      assertEquals(StatementPdfExtractor.ERR_WRONG_PASSWORD, (wrong as StatementPdfResult.Failure).code)

      val ok = StatementPdfExtractor.extract(
        openStream = { ByteArrayInputStream(bytes) },
        declaredSizeBytes = bytes.size.toLong(),
        password = "KULDEEP1996",
        scratchRoot = scratch,
      )
      assertTrue(ok is StatementPdfResult.Success)
      assertTrue((ok as StatementPdfResult.Success).pages[0].contains("8500.00"))
      assertTrue(scratch.listFiles().isNullOrEmpty())
    } finally {
      scratch.deleteRecursively()
    }
  }

  @Test
  fun rejectsEmptyScannedPdfAndOversizedStream() {
    val scratch = Files.createTempDirectory("paisa-pdf-bounds-test").toFile()
    try {
      val empty = buildPdfBytes(listOf(""))
      val noText = StatementPdfExtractor.extract(
        openStream = { ByteArrayInputStream(empty) },
        declaredSizeBytes = empty.size.toLong(),
        password = null,
        scratchRoot = scratch,
      )
      assertEquals(StatementPdfExtractor.ERR_NO_TEXT, (noText as StatementPdfResult.Failure).code)

      val tooBig = StatementPdfExtractor.extract(
        openStream = { ByteArrayInputStream(ByteArray(128)) },
        declaredSizeBytes = null,
        password = null,
        scratchRoot = scratch,
        maxFileBytes = 64L,
      )
      assertEquals(StatementPdfExtractor.ERR_TOO_LARGE, (tooBig as StatementPdfResult.Failure).code)
      assertTrue(scratch.listFiles().isNullOrEmpty())
    } finally {
      scratch.deleteRecursively()
    }
  }
}
