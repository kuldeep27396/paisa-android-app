# Google sign-in ID for the Drive backup

Paisa signs people in to Google directly from the phone, so Google needs to know the app. This is free and takes about ten minutes at https://console.cloud.google.com.

1. **New project.** Create a project and name it "Paisa".
2. **Turn on Drive.** APIs & Services → Library → search "Google Drive API" → Enable.
3. **Describe the app.** Google Auth Platform → Branding: app name "Paisa", your support email, and the privacy policy link `https://paisa-pals-spending-circle.lovable.app/privacy`.
4. **Who can use it.** Google Auth Platform → Audience: choose **External**, then press **Publish app**. If it stays in "Testing", Google signs everyone out after 7 days.
5. **What Paisa may do.** Google Auth Platform → Data access → Add scopes → tick `.../auth/drive.file` ("See, edit, create and delete only the specific Google Drive files you use with this app").
6. **Create the ID.** Google Auth Platform → Clients → Create client:
   - Application type: **Android**
   - Package name: `app.pb4a59ab3ebd447d6b6805a593f9fb4e4`
   - SHA-1 certificate fingerprint: Google asks for the fingerprint of the key that signs your app. After your first upload to Play Console it is listed there under App integrity → App signing. I have not been able to check that screen myself.
   - Open **Advanced settings** and tick **Enable custom URI scheme**. Without it, sign-in stops with "Error 400: invalid_request".
7. **Copy the Client ID.** It ends in `.apps.googleusercontent.com`. Put it in `apps/android/lib/paisa/drive/config.ts` in the phone app and in `GOOGLE_CLIENT_IDS` on the server. It is not a secret.
