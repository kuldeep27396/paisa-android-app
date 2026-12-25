package paisa.pdfreader

import com.tom_roush.pdfbox.io.MemoryUsageSetting
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.encryption.InvalidPasswordException
import com.tom_roush.pdfbox.text.PDFTextStripper
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.UUID

sealed class StatementPdfResult {
  data class Success(val pages: List<String>) : StatementPdfResult()
  data class Failure(val code: String, val message: String) : StatementPdfResult()
}

/**
 * Pure local PDF decryption and text extraction helper (JVM-testable without Android Context).
 * Enforces file size, page count and per-page character bounds, keeps scratch files in an isolated
 * temp folder deleted unconditionally in `finally`, and never logs URIs, passwords or text.
 */
object StatementPdfExtractor {
  const val MAX_FILE_BYTES: Long = 20L * 1024L * 1024L
  const val MAX_PAGES: Int = 40
  const val MAX_CHARS_PER_PAGE: Int = 65_536

  const val ERR_PASSWORD_REQUIRED = "PASSWORD_REQUIRED"
  const val ERR_WRONG_PASSWORD = "WRONG_PASSWORD"
  const val ERR_TOO_LARGE = "TOO_LARGE"
  const val ERR_NO_TEXT = "NO_TEXT"
  const val ERR_CORRUPT = "CORRUPT"
  const val ERR_FAILED = "FAILED"

  fun extract(
    openStream: () -> InputStream,
    declaredSizeBytes: Long?,
    password: String?,
    scratchRoot: File,
    maxFileBytes: Long = MAX_FILE_BYTES,
    maxPages: Int = MAX_PAGES,
    maxCharsPerPage: Int = MAX_CHARS_PER_PAGE,
  ): StatementPdfResult {
    if (declaredSizeBytes != null && declaredSizeBytes > maxFileBytes) {
      return StatementPdfResult.Failure(ERR_TOO_LARGE, "That PDF is larger than 20 MB.")
    }

    val workDir = File(scratchRoot, "paisa-pdf-${UUID.randomUUID()}")
    if (!workDir.mkdirs() && !workDir.exists()) {
      return StatementPdfResult.Failure(ERR_FAILED, "Could not prepare temporary space on this phone.")
    }

    val tempPdf = File(workDir, "statement.pdf")
    val hasPassword = !password.isNullOrEmpty()
    val passwordChars = password?.toCharArray()
    var document: PDDocument? = null

    return try {
      copyBounded(openStream, tempPdf, maxFileBytes)
      val mem = MemoryUsageSetting.setupTempFileOnly().setTempDir(workDir)
      val pwd = if (passwordChars != null) String(passwordChars) else ""
      document = try {
        PDDocument.load(tempPdf, pwd, mem)
      } catch (_: InvalidPasswordException) {
        return if (hasPassword) {
          StatementPdfResult.Failure(ERR_WRONG_PASSWORD, "That password did not open this PDF.")
        } else {
          StatementPdfResult.Failure(ERR_PASSWORD_REQUIRED, "This PDF needs a password to open.")
        }
      }

      val pageCount = minOf(document.numberOfPages, maxPages)
      if (pageCount <= 0) {
        return StatementPdfResult.Failure(ERR_CORRUPT, "This PDF has no readable pages.")
      }

      val stripper = PDFTextStripper()
      stripper.sortByPosition = true
      val pages = ArrayList<String>(pageCount)
      var foundText = false
      for (pageIndex in 1..pageCount) {
        stripper.startPage = pageIndex
        stripper.endPage = pageIndex
        val rawText = stripper.getText(document) ?: ""
        val capped = if (rawText.length > maxCharsPerPage) rawText.substring(0, maxCharsPerPage) else rawText
        if (capped.isNotBlank()) foundText = true
        pages.add(capped)
      }

      if (!foundText) {
        StatementPdfResult.Failure(ERR_NO_TEXT, "No selectable text was found in this PDF.")
      } else {
        StatementPdfResult.Success(pages)
      }
    } catch (_: FileTooLargeException) {
      StatementPdfResult.Failure(ERR_TOO_LARGE, "That PDF is larger than 20 MB.")
    } catch (_: IOException) {
      StatementPdfResult.Failure(ERR_CORRUPT, "That PDF could not be read.")
    } catch (_: Exception) {
      StatementPdfResult.Failure(ERR_FAILED, "Could not read that PDF on this phone.")
    } finally {
      try {
        passwordChars?.fill('\u0000')
      } catch (_: Exception) {
      }
      try {
        document?.close()
      } catch (_: Exception) {
      }
      try {
        workDir.deleteRecursively()
      } catch (_: Exception) {
      }
    }
  }

  private class FileTooLargeException : RuntimeException()

  private fun copyBounded(openStream: () -> InputStream, target: File, maxBytes: Long) {
    val buffer = ByteArray(16 * 1024)
    var total = 0L
    openStream().use { input ->
      target.outputStream().use { output ->
        while (true) {
          val read = input.read(buffer)
          if (read <= 0) break
          total += read
          if (total > maxBytes) throw FileTooLargeException()
          output.write(buffer, 0, read)
        }
      }
    }
  }
}
