# Narrow rules for pdfbox-android decryption if R8 minification is enabled in release builds.
# Audit against the actual release build mapping before adding broader keeps.
-keep class com.tom_roush.pdfbox.pdmodel.encryption.StandardSecurityHandler { *; }
-keep class com.tom_roush.pdfbox.pdmodel.encryption.PublicKeySecurityHandler { *; }
-keep class org.spongycastle.jce.provider.** { *; }
-dontwarn java.awt.**
-dontwarn javax.imageio.**
# Optional JPEG2000 image decoder referenced by JPXFilter.readJPX; we only extract text.
-dontwarn com.gemalto.jp2.JP2Decoder
-dontnote sun.java2d.cmm.kcms.KcmsServiceProvider
