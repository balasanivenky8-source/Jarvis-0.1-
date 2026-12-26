# Building & Updating the JARVIS AI Android APK

This repository includes `.github/workflows/build-apk.yml`, which packages the latest web build into an installable Android APK, auto-increments `versionCode` / `versionName` on every run for clean updates, uploads it as an Actions artifact (`app-debug-apk` or `app-release-apk`), and publishes it to **GitHub Releases** as the latest release.

## Steps

1. Push/sync this project to your GitHub repository.
2. *(Recommended for live voice inside the APK)* In **Settings > Secrets and variables > Actions > Variables**, add:
   - Name: `BACKEND_URL`
   - Value: your published JARVIS AI HTTPS URL (you can also set or override it later inside the app's **APK** button).
3. Open **Actions** and run **Build and Release Android APK** (also runs automatically on pushes to `main`/`master` or `v*` tags).
4. Download the `.apk` directly from **Releases → Assets** (or from the workflow run's **Artifacts** as a backup).

## Optional Seamless In-Place Updates (Release Signing)

Without extra secrets, the workflow builds a debug-signed APK using a temporary keystore. To sign every update with the same permanent key so Android installs updates smoothly without signature conflicts, add these **Actions Secrets**:

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
