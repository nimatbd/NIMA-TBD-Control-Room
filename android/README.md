# NIMATBD Android

This is a native Android WebView shell for the production NIMATBD Control Room. It provides an installable Android app identity, file selection for uploads, Android share-sheet intake, external-link handoff, and APK/AAB build outputs while keeping the existing hosted app and Supabase backend.

- Application ID: com.nimatbd.controlroom
- Start URL: https://nimatbd.github.io/NIMA-TBD-Control-Room/
- Minimum Android version: Android 6.0 (API 23)
- Build outputs: signed APK and Android App Bundle (AAB)

## Create the upload keystore

Create this once on a trusted computer and keep at least two secure offline backups. Losing the upload key can complicate future updates. Never commit the keystore or passwords.

    keytool -genkeypair -v -keystore nimatbd-upload.jks -alias nimatbd -keyalg RSA -keysize 2048 -validity 10000

In repository Settings > Secrets and variables > Actions, add:
- ANDROID_KEYSTORE_BASE64: base64 encoding of the keystore file
- ANDROID_KEYSTORE_PASSWORD: keystore password
- ANDROID_KEY_ALIAS: nimatbd (or the alias you chose)
- ANDROID_KEY_PASSWORD: key password

On macOS/Linux, encode with: base64 -w 0 nimatbd-upload.jks
On Windows PowerShell:
    [Convert]::ToBase64String([IO.File]::ReadAllBytes("nimatbd-upload.jks"))

Paste the base64 value directly into the GitHub secret. Do not send it in chat or commit it to the repository.

Then run Actions > Build NIMATBD Android > Run workflow. The workflow builds a signed APK and signed AAB and publishes them as a repository workflow artifact. Without signing secrets, it builds a debug APK only; that is for device testing, not Google Play.

## Google Play

The signed AAB is the Play upload artifact. Enable Play App Signing when creating the app in Play Console. Store listing, screenshots, privacy policy, Data safety form, content rating, target audience, and Play Console account verification must be completed separately. Creating an AAB does not itself publish the app.
