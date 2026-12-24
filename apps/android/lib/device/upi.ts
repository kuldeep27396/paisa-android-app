import { Linking, Platform, Share } from "react-native";

/** Hands a UPI link to the phone, which opens a UPI app on it. False when nothing could be opened (Quick view, or no UPI app installed). */
export async function openUpiApp(link: string): Promise<boolean> {
  if (Platform.OS === "web") return false;
  try {
    await Linking.openURL(link);
    return true;
  } catch {
    return false;
  }
}

/** Opens the phone's share sheet with a message. False when sharing is not possible here. */
export async function shareMessage(message: string): Promise<boolean> {
  try {
    await Share.share({ message });
    return true;
  } catch {
    return false;
  }
}
