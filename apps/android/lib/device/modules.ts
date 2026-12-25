import { requireOptionalNativeModule } from "expo";
import type * as CryptoModule from "expo-crypto";
import type * as ImagePickerModule from "expo-image-picker";
import type * as PickerModule from "expo-document-picker";
import type * as LocalAuthModule from "expo-local-authentication";
import type * as NetworkModule from "expo-network";
import type * as SecureStoreModule from "expo-secure-store";
import type * as AudioModule from "expo-audio";
import type * as ClipboardModule from "expo-clipboard";
import type * as SharingModule from "expo-sharing";
import type * as TextExtractorModule from "expo-text-extractor";
import type * as LlamaModule from "llama.rn";
import { Platform, TurboModuleRegistry } from "react-native";

// Each of these is part of the phone app's shell. A shell built before they were added does not have them,
// so they are loaded only when present and the feature says so when they are not.
const web = Platform.OS === "web";

export const LocalAuth: typeof LocalAuthModule | null = !web && requireOptionalNativeModule("ExpoLocalAuthentication") ? require("expo-local-authentication") : null;
export const Crypto: typeof CryptoModule | null = web || requireOptionalNativeModule("ExpoCrypto") ? require("expo-crypto") : null;
export const Sharing: typeof SharingModule | null = !web && requireOptionalNativeModule("ExpoSharing") ? require("expo-sharing") : null;
export const Picker: typeof PickerModule | null = web || requireOptionalNativeModule("ExpoDocumentPicker") ? require("expo-document-picker") : null;
export const Network: typeof NetworkModule | null = !web && requireOptionalNativeModule("ExpoNetwork") ? require("expo-network") : null;
export const Llama: typeof LlamaModule | null = !web && TurboModuleRegistry?.get("RNLlama") ? require("llama.rn") : null;
export const ImagePicker: typeof ImagePickerModule | null = !web && requireOptionalNativeModule("ExponentImagePicker") ? require("expo-image-picker") : null;
export const SecureStore: typeof SecureStoreModule | null = !web && requireOptionalNativeModule("ExpoSecureStore") ? require("expo-secure-store") : null;
/** True when the installed app can schedule reminders on the phone. */
export const hasNotifications: boolean = !web && !!requireOptionalNativeModule("ExpoNotificationPermissionsModule");
/** Records a voice clip to send to the server. Missing in Quick view and in a build of the app from before it was added. */
export const Audio: typeof AudioModule | null = !web && requireOptionalNativeModule("ExpoAudio") ? require("expo-audio") : null;
export const Clipboard: typeof ClipboardModule | null = !web && requireOptionalNativeModule("ExpoClipboard") ? require("expo-clipboard") : null;
export const TextExtractor: typeof TextExtractorModule | null = !web && requireOptionalNativeModule("ExpoTextExtractor") ? require("expo-text-extractor") : null;

export interface PdfReaderNativeModule {
  isSupported: boolean;
  extractPages(uri: string, password: string | null): Promise<string[]>;
}

/** Optional local-only Android PDF decryption & text extraction module (never bundled on web/older shells). */
export const PdfReader: PdfReaderNativeModule | null = !web
  ? requireOptionalNativeModule<PdfReaderNativeModule>("PaisaPdfReader")
  : null;
