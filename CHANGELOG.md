# Changelog

Each release has a `## <version>` section matching `package.json`. When a version reaches `main`, `.github/workflows/auto-release.yml` tags it and uses that section as the GitHub Release notes; the web repo's store automation sends its first 500 characters to addons.mozilla.org as the version's release notes. Keep each section short and written for people who use the extension. If a version has no section, the notes are "Bug fixes and improvements."

## 1.0.1

- Woolworths: nutrition panels with "-" in place of a value are now read (the value is treated as not stated) instead of the whole panel being skipped.

## 1.0.0

- First public release.
