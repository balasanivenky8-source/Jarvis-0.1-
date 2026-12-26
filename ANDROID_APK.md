# Building the JARVIS AI Android APK

This repository includes a ready-to-run GitHub Actions workflow at `.github/workflows/build-apk.yml` that packages the app into an installable Android APK (`JARVIS-AI.apk`), uploads it as an Actions artifact, and publishes it to **GitHub Releases**.

## Steps

1. Push/sync this project to your GitHub repository.
2. *(Recommended for live voice inside the APK)* In your GitHub repository, open **Settings > Secrets and variables > Actions > Variables** and add:
   - Name: `BACKEND_URL`
   - Value: your published JARVIS AI HTTPS URL (so the Android app connects to your live voice server over WebSockets).
3. Open the **Actions** tab and run **Build and Release Android APK** (it also runs automatically on pushes to `main`/`master` or `v*` tags).
4. Download `JARVIS-AI.apk` from either the workflow run's **Artifacts** or the repository's **Releases** page.

## Optional Signed Release APK

Without extra setup, the workflow builds an installable debug-signed APK. To produce a release-signed APK instead, add these **Actions Secrets**:

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
