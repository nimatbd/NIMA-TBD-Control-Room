# NIMATBD Android (TWA)

This project wraps the production PWA as an Android Trusted Web Activity.

- Application ID: com.nimatbd.controlroom
- Start URL: https://nimatbd.github.io/NIMA-TBD-Control-Room/
- Build outputs: signed APK and Android App Bundle (AAB)
- Minimum Android version: Android 6.0 (API 23)

## GitHub Actions signing setup

Create an upload keystore locally and keep a secure offline backup. Never commit the keystore or passwords.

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

Then run Actions > Build NIMATBD Android > Run workflow. The workflow builds a signed APK and signed AAB and publishes them as a repository workflow artifact.

## Digital Asset Links

The build workflow derives the SHA-256 certificate fingerprint from the upload keystore and publishes /.well-known/assetlinks.json to GitHub Pages. This allows Android to verify the TWA for sideloaded builds.

After enabling Play App Signing in Play Console, add the App signing key certificate SHA-256 fingerprint shown by Play Console as a second fingerprint in assetlinks.json. Google Play re-signs delivered APKs with that certificate; the upload certificate alone is not sufficient for Play-installed TWA fullscreen verification.

## Google Play

The AAB is the Play upload artifact. Store listing, screenshots, privacy policy, Data safety form, content rating, target audience, and Play Console account verification must be completed separately. Creating an AAB does not itself publish the app.
