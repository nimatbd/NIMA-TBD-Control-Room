from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
html = (ROOT / "index.html").read_text(encoding="utf-8")
manifest = json.loads((ROOT / "manifest.webmanifest").read_text(encoding="utf-8"))

required_files = ["index.html", "manifest.webmanifest", "icon.svg", "sw.js"]
for name in required_files:
    assert (ROOT / name).is_file(), f"Missing required PWA asset: {name}"

assert '<html lang="fa" dir="rtl">' in html, "The app must remain Persian and RTL"
for section_id in (
    "projectHub", "musicCommandCenter", "creativeStudio", "goalTracker",
    "decisionLog", "tasksSection", "calendarSection", "sharedNotesInbox",
):
    assert f'id="{section_id}"' in html, f"Missing V1 section: {section_id}"

assert 'id="notesSection"' not in html, "The generic notes page should remain removed"
assert "workspaceNotebook" not in html, "Generic bottom notebooks should remain removed"
assert 'id="entryEditor"' in html, "Unified entry notebook editor is missing"
assert "entry_notebooks" in html, "Per-entry notebook storage is missing"
assert "#projectHub .releaseForm textarea" in html, "Project Hub dark writing field fix is missing"
for token in ("jalaliFromIso", "isoFromJalali", "jalaliDateTimeFromIso", "isoDateTimeFromJalali", "initJalaliDateInputs", "data-open-entry", "folder-project", "folder-idea", "folder-asset", "folder-goal", "folder-decision"):
    assert token in html, f"Missing workspace folder or Jalali support: {token}"
for entry_type in ("project", "musicIdea", "asset", "goal", "decision", "task", "calendar", "sharedNote"):
    assert f"{entry_type}:{{label:" in html, f"Missing editable notebook type: {entry_type}"
for field_id in ("lyricTitle", "lyricBeatName", "lyricProject", "lyricType", "lyricStatus", "lyricDate", "lyricLink", "saveReleaseMeta"):
    assert f'id="{field_id}"' in html, f"Missing editable song metadata field: {field_id}"
assert manifest.get("name") == "NIMATBD — Control Room", "PWA display name must use unified NIMATBD branding"
assert manifest.get("short_name") == "NIMATBD", "PWA short name must use unified NIMATBD branding"
assert "NIMA T.B.D" not in html, "Legacy dotted brand must not appear in the visible app"
assert "NIMATBD" in html, "Unified NIMATBD brand must appear in the app"
assert "nima-tbd-control-room-v9" in (ROOT / "sw.js").read_text(encoding="utf-8"), "PWA cache must be bumped for the new release"
assert manifest.get("start_url") == "./"
assert manifest.get("scope") == "./"
assert manifest.get("display") == "standalone"
assert manifest.get("share_target", {}).get("action") == "./"
assert any(icon.get("src") == "./icon.svg" for icon in manifest.get("icons", []))
assert "control-room-assets" in html, "Private asset bucket integration missing"
assert "createSignedUrl" in html, "Private signed-download flow missing"

print("PASS: V1 sections, Persian RTL shell, PWA manifest/share target, and private asset integration")
