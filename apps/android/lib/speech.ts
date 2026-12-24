import { requireOptionalNativeModule } from "expo";
import type * as SpeechModule from "expo-speech-recognition";
import { Platform } from "react-native";

// Loaded only when this build of the app contains it, so a build without it still opens.
export const Speech: typeof SpeechModule | null = Platform.OS === "web" || requireOptionalNativeModule("ExpoSpeechRecognition") ? require("expo-speech-recognition") : null;

export const useSpeechRecognitionEvent: typeof SpeechModule.useSpeechRecognitionEvent = Speech?.useSpeechRecognitionEvent ?? (() => {});
