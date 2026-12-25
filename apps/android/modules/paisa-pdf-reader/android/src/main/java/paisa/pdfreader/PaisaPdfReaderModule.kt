package paisa.pdfreader

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileInputStream
import java.util.concurrent.Executors

/**
 * Local-only Expo module for reading password-protected credit card statement PDFs on Android.
 * Never makes network calls, never persists passwords or extracted text, and deletes its own
 * scratch directory unconditionally after every attempt.
 */
class PaisaPdfReaderModule : Module() {
  private val executor = Executors.newSingleThreadExecutor()

  @Volatile
  private var pdfBoxReady = false

  @Synchronized
  private fun ensurePdfBox(context: Context) {
    if (!pdfBoxReady) {
      PDFBoxResourceLoader.init(context.applicationContext)
      pdfBoxReady = true
    }
  }

  override fun definition() = ModuleDefinition {
    Name("PaisaPdfReader")

    Constants(
      "isSupported" to true
    )

    AsyncFunction("extractPages") { uriString: String, password: String?, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject(CodedException(StatementPdfExtractor.ERR_FAILED, "App context is unavailable.", null))
        return@AsyncFunction
      }

      executor.execute {
        try {
          ensurePdfBox(context)
          val scratchRoot = File(context.cacheDir, "paisa-pdf-scratch")
          val (openStream, sizeBytes) = resolveStream(context, uriString)
          val result = StatementPdfExtractor.extract(
            openStream = openStream,
            declaredSizeBytes = sizeBytes,
            password = password,
            scratchRoot = scratchRoot,
          )
          when (result) {
            is StatementPdfResult.Success -> promise.resolve(result.pages)
            is StatementPdfResult.Failure -> promise.reject(CodedException(result.code, result.message, null))
          }
        } catch (_: Exception) {
          promise.reject(CodedException(StatementPdfExtractor.ERR_FAILED, "Could not open that PDF on this phone.", null))
        }
      }
    }

    OnDestroy {
      executor.shutdownNow()
    }
  }

  private fun resolveStream(context: Context, uriString: String): Pair<() -> java.io.InputStream, Long?> {
    if (uriString.startsWith("content://")) {
      val uri = Uri.parse(uriString)
      val size = queryContentSize(context, uri)
      return ({
        context.contentResolver.openInputStream(uri)
          ?: throw IllegalStateException("Stream unavailable")
      }) to size
    }
    val file = if (uriString.startsWith("file://")) {
      File(Uri.parse(uriString).path ?: "")
    } else {
      File(uriString)
    }
    if (!file.exists() || !file.isFile) {
      throw IllegalStateException("File unavailable")
    }
    return ({ FileInputStream(file) }) to file.length()
  }

  private fun queryContentSize(context: Context, uri: Uri): Long? {
    return try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0) else null
      }
    } catch (_: Exception) {
      null
    }
  }
}
