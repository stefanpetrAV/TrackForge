__all__ = [
    "getProjectInfo",
    "getProjectSheetData",
    "writeSheetFile",
    "chooseFolder",
]

# Project spreadsheet support, kept apart from trackforge.py so that a
# problem here cannot stop the import, ReaperConnect and cue tools.

import json
import re


def _json_result(value):
    return json.dumps(value)


# ---------------------------------------------------------------------------
# Project spreadsheet
#
# The plugin page builds the .xlsx file; Designer only reads the project and
# writes the finished bytes to disk, because the plugin page cannot write to
# an arbitrary folder. Designer's embedded Python has no sys module, so os may
# not import: the helpers below fall back to the nt/posix C modules.
# ---------------------------------------------------------------------------

_SHEET_MAX_BYTES = 16 * 1024 * 1024


def _os_module():
    try:
        import os
        return os
    except:
        pass
    try:
        import nt
        return nt
    except:
        pass
    try:
        import posix
        return posix
    except:
        return None


def _is_dir(path):
    module = _os_module()
    if module is None:
        return False
    try:
        import stat
        return stat.S_ISDIR(module.stat(path).st_mode)
    except:
        try:
            module.listdir(path)
            return True
        except:
            return False


def _cwd():
    module = _os_module()
    if module is None:
        return u""
    try:
        return unicode(module.getcwdu())
    except:
        try:
            return unicode(module.getcwd())
        except:
            return u""


def _join(folder, name):
    folder = unicode(folder)
    if folder.endswith(u"\\") or folder.endswith(u"/"):
        return folder + name
    separator = u"\\" if u"\\" in folder or re.match(r"^[A-Za-z]:", folder) else u"/"
    return folder + separator + name


def _split_path(path):
    path = unicode(path).rstrip(u"\\/")
    parts = re.split(r"[\\/]", path)
    return path[:max(0, len(path) - len(parts[-1]) - 1)], parts[-1]


def _project_candidates():
    """Values Designer versions expose for the current project path."""
    import d3

    values = []
    for owner_name in ("state", "d3state", "session"):
        owner = getattr(d3, owner_name, None)
        if owner is None:
            continue
        for attr in ("currentProjectPath", "projectPath", "projectFolder", "currentProject", "project"):
            try:
                value = getattr(owner, attr)
                if callable(value):
                    value = value()
                if value:
                    values.append(unicode(getattr(value, "path", value)))
            except:
                pass
    for attr in ("projectPath", "projectpath", "projectFolder", "projectName"):
        try:
            value = getattr(d3, attr)
            if callable(value):
                value = value()
            if value:
                values.append(unicode(value))
        except:
            pass
    return values


def getProjectInfo():
    """Best-effort project folder and name.

    The plugin page also asks Designer's REST API for the project path, which
    is more reliable; this is the fallback and also returns the working
    folder, which Designer sets to the project folder.
    """
    folder = u""
    name = u""
    try:
        for value in _project_candidates():
            if value.lower().endswith(u".d3"):
                folder, name = _split_path(value)
                name = re.sub(r"(?i)\.d3$", u"", name)
                break
            if _is_dir(value):
                folder = value.rstrip(u"\\/")
                name = _split_path(folder)[1]
                break
    except:
        pass
    cwd = _cwd()
    if not folder and cwd:
        folder = cwd.rstrip(u"\\/")
        name = _split_path(folder)[1]
    return _json_result({
        "ok": True, "name": name, "folder": folder, "cwd": cwd,
        "defaultFolder": _default_sheet_folder(folder),
    })


def _tag_type_names():
    import d3

    names = {}
    for attr in dir(d3.Tag):
        if not attr.isupper():
            continue
        try:
            names[int(getattr(d3.Tag, attr))] = attr
        except:
            pass
    return names


def _beat_seconds(track, beat):
    for attr in ("beatToTime", "beatToSec", "beatToSeconds"):
        method = getattr(track, attr, None)
        if method is None:
            continue
        try:
            return float(method(beat))
        except:
            pass
    try:
        beats_per_second = float(track.timeToBeat(1.0)) - float(track.timeToBeat(0.0))
        if beats_per_second > 0:
            return float(beat) / beats_per_second
    except:
        pass
    return None


def _track_length_seconds(track):
    for attr in ("lengthInSec", "lengthInSeconds", "durationInSec"):
        try:
            value = getattr(track, attr)
            if callable(value):
                value = value()
            return float(value)
        except:
            pass
    for attr in ("lengthInBeats", "length", "nBeats"):
        try:
            value = getattr(track, attr)
            if callable(value):
                value = value()
            seconds = _beat_seconds(track, float(value))
            if seconds is not None:
                return seconds
        except:
            pass
    return None


def _text_of(value):
    if value is None:
        return u""
    if callable(value):
        try:
            value = value()
        except:
            return u""
    for attr in ("text", "note", "description", "value"):
        inner = getattr(value, attr, None)
        if inner is not None and not callable(inner) and not isinstance(value, basestring):
            value = inner
            break
    try:
        return unicode(value).strip()
    except:
        return u""


def _section_note(track, cue, beat):
    for attr in ("note", "notes", "getNote", "noteText"):
        if cue is None:
            break
        try:
            text = _text_of(getattr(cue, attr))
            if text:
                return text
        except:
            pass
    for attr in ("noteAtBeat", "getNoteAtBeat"):
        method = getattr(track, attr, None)
        if method is None:
            continue
        try:
            text = _text_of(method(beat))
            if text:
                return text
        except:
            pass
    return u""


def _cue_beat(cue):
    for attr in ("beat", "startBeat", "tBeat"):
        try:
            value = getattr(cue, attr)
            if callable(value):
                value = value()
            return float(value)
        except:
            pass
    return None


def _attr_value(owner, name):
    try:
        value = getattr(owner, name)
        if callable(value):
            value = value()
        return value
    except:
        return None


def _call_first(owner, names, *args):
    for name in names:
        method = getattr(owner, name, None)
        if method is None:
            continue
        try:
            return method(*args)
        except:
            pass
    return None


def _sequence_items(sequence):
    """(beat, value) pairs of a Python list or a Designer TimeSequence.

    track.cues is a TimeSequence<Cue_RP>, which has no len(); its key API is
    probed by name because it is not documented. Anything unknown yields
    nothing: the section-start and 30 s probes still find the cues.
    """
    if sequence is None:
        return []
    items = []
    try:
        for index in range(len(sequence)):
            items.append((None, sequence[index]))
        return items
    except:
        pass
    count = _call_first(sequence, ("nKeys", "numKeys", "keyCount", "size", "count"))
    try:
        count = int(count)
    except:
        count = 0
    for index in range(count):
        value = _call_first(sequence, ("getValue", "value", "keyValue", "getKey", "key", "at"), index)
        if value is None:
            continue
        beat = _call_first(sequence, ("keyTime", "getKeyTime", "timeOfKey", "beatOfKey", "time", "t"), index)
        try:
            beat = float(beat)
        except:
            beat = None
        items.append((beat, value))
    return items


def _track_cues(track, section_beats):
    """(beat, cue) pairs for every tag position Designer lets us reach.

    Tags live on cues, which are not always at a section start (the automatic
    cue sits at 30 s inside section 0), so section starts, the 30 s position
    and the track's own cue list are all probed.
    """
    probes = list(section_beats)
    try:
        probes.append(float(track.timeToBeat(30.0)))
    except:
        pass
    pairs = []
    for beat, cue in _sequence_items(_attr_value(track, "cues")):
        pairs.append((beat if beat is not None else _cue_beat(cue), cue))
    for beat in probes:
        try:
            pairs.append((beat, track.cueAtBeat(beat)))
        except:
            pass
    return pairs


def _track_sheet_entry(track, type_names):
    import d3

    tc_type = int(d3.Tag.TC)
    cue_type = int(getattr(d3.Tag, "CUE", -1))
    section_count = int(track.nSections())
    section_beats = [float(track.sectionToBeat(index)) for index in range(section_count)]

    def section_of(beat):
        if beat is None:
            return None
        result = 0
        for index in range(section_count):
            if section_beats[index] <= beat + 0.0001:
                result = index
        return result

    events = []
    seen = set()

    def add(beat, kind, value):
        section = section_of(beat)
        key = (section, kind, value)
        if key in seen:
            return
        seen.add(key)
        seconds = _beat_seconds(track, beat) if beat is not None else None
        events.append({"section": section, "seconds": seconds, "kind": kind, "value": value})

    for beat, cue in _track_cues(track, section_beats):
        if cue is None:
            continue
        own_beat = _cue_beat(cue)
        if own_beat is not None:
            beat = own_beat
        try:
            tags = cue.getTags()
        except:
            tags = []
        for tag_index in range(len(tags)):
            tag = tags[tag_index]
            try:
                tag_type = int(tag.type)
                text = unicode(tag.text)
            except:
                continue
            if tag_type == tc_type:
                kind = "TC"
            elif tag_type == cue_type:
                kind = "CUE"
            else:
                kind = type_names.get(tag_type, "TAG %d" % tag_type)
            add(beat, kind, text)
        if beat is not None:
            note = _section_note(track, cue, beat)
            if note:
                add(beat, "NOTE", note)

    # Track-level note lists, where Designer exposes them.
    for attr in ("notes", "trackNotes"):
        values = getattr(track, attr, None)
        if values is None or isinstance(values, basestring) or callable(values):
            continue
        try:
            items = [values[i] for i in range(len(values))]
        except:
            continue
        for item in items:
            text = _text_of(item)
            if not text:
                continue
            beat = getattr(item, "beat", None)
            try:
                beat = float(beat) if beat is not None else None
            except:
                beat = None
            add(beat, "NOTE", text)
        break

    events.sort(key=lambda event: (event["seconds"] is None, event["seconds"] or 0.0))
    return {
        "name": unicode(track.description),
        "path": unicode(track.path).lower(),
        "sectionCount": section_count,
        "lengthSeconds": _track_length_seconds(track),
        "events": events,
    }


def getProjectSheetData():
    import d3

    try:
        type_names = _tag_type_names()
        tracks = resourceManager.allResources(d3.Track)
        result = []
        for index in range(len(tracks)):
            track = tracks[index]
            if not unicode(track.path).lower().startswith("objects/track/"):
                continue
            try:
                result.append(_track_sheet_entry(track, type_names))
            except BaseException as error:
                result.append({
                    "name": unicode(track.description),
                    "path": unicode(track.path).lower(),
                    "sectionCount": None,
                    "lengthSeconds": None,
                    "events": [],
                    "error": u"%s: %s" % (type(error).__name__, error),
                })
    except:
        return _json_result({"ok": False, "error": "Designer could not read the project tracks."})
    return _json_result({"ok": True, "tracks": result})


def _fingerprint(content):
    return u"%d-%08x" % (len(content), binascii_crc32(content))


def binascii_crc32(content):
    import binascii
    return binascii.crc32(content) & 0xffffffff


def _read_bytes(path):
    try:
        handle = open(path, "rb")
    except:
        return None
    try:
        return handle.read(_SHEET_MAX_BYTES + 1)
    finally:
        handle.close()


def writeSheetFile(request_json):
    """Write the spreadsheet built by the plugin page to the chosen folder.

    expected is the fingerprint TrackForge returned after its last write. If
    the file on disk no longer matches it (someone edited or replaced it), the
    file is left alone and its current content is returned so the plugin page
    can show the manual changes and let the user decide. force overwrites.
    """
    import binascii

    try:
        request = json.loads(request_json)
        folder = unicode(request.get("folder", "")).strip().rstrip(u"\\/")
        filename = unicode(request.get("filename", "")).strip()
        data = request.get("data", "")
        expected = unicode(request.get("expected", "") or "")
        force = bool(request.get("force", False))
    except:
        return _json_result({"ok": False, "error": "Invalid spreadsheet request."})

    if not folder:
        return _json_result({"ok": False, "error": "Choose the folder for the spreadsheet."})
    if not re.match(r"^[^\\/:*?\"<>|]+\.xlsx$", filename):
        return _json_result({"ok": False, "error": "Invalid spreadsheet file name."})
    if not _is_dir(folder):
        return _json_result({"ok": False, "error": "The folder %s does not exist." % folder})
    try:
        content = binascii.a2b_base64(data)
    except:
        return _json_result({"ok": False, "error": "The spreadsheet data is not valid."})
    if not content or len(content) > _SHEET_MAX_BYTES:
        return _json_result({"ok": False, "error": "The spreadsheet data is empty or too large."})

    path = _join(folder, filename)
    current = _read_bytes(path)
    existed = current is not None
    if existed and not force:
        current_fingerprint = _fingerprint(current)
        if current_fingerprint == _fingerprint(content):
            return _json_result({
                "ok": True, "path": path, "created": False, "unchanged": True,
                "fingerprint": current_fingerprint,
            })
        if current_fingerprint != expected:
            too_large = len(current) > _SHEET_MAX_BYTES
            return _json_result({
                "ok": False,
                "kind": "modified",
                "path": path,
                "known": bool(expected),
                "error": "The spreadsheet was changed outside TrackForge.",
                "current": u"" if too_large else binascii.b2a_base64(current).replace(b"\n", b"").decode("ascii"),
            })

    try:
        handle = open(path, "wb")
        try:
            handle.write(content)
        finally:
            handle.close()
    except BaseException as error:
        return _json_result({
            "ok": False,
            "kind": "write",
            "error": "Could not write %s. If it is open in Excel, close it and try again." % path,
            "detail": u"%s: %s" % (type(error).__name__, error),
        })
    return _json_result({
        "ok": True, "path": path, "created": not existed, "unchanged": False,
        "fingerprint": _fingerprint(content),
    })


_DEFAULT_SHEET_FOLDER = u"D:\\"

# PowerShell script for the Windows folder dialog. The selected path is
# returned as Base64 UTF-8 so non-ASCII folder names survive the console code
# page; "CANCEL" means the user closed the dialog.
_FOLDER_DIALOG_SCRIPT = u"""
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.StartPosition = 'CenterScreen'
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'TrackForge - folder for the project spreadsheet'
$dialog.ShowNewFolderButton = $true
$dialog.SelectedPath = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('%s'))
if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
  'PATH:' + [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath))
} else {
  'CANCEL'
}
$owner.Close()
"""


def _default_sheet_folder(project_folder):
    if _is_dir(_DEFAULT_SHEET_FOLDER):
        return _DEFAULT_SHEET_FOLDER
    return project_folder


def chooseFolder(request_json):
    """Open the Windows folder dialog on the Designer machine.

    The plugin page cannot learn a folder's path from the browser, so the
    dialog runs in PowerShell, started through nt.popen because Designer's
    Python has no subprocess. Designer waits while the dialog is open.
    """
    import binascii

    try:
        request = json.loads(request_json)
        initial = unicode(request.get("initial", "") or "")
    except:
        initial = u""
    if not initial or not _is_dir(initial):
        initial = _DEFAULT_SHEET_FOLDER if _is_dir(_DEFAULT_SHEET_FOLDER) else u""

    module = _os_module()
    if module is None or not hasattr(module, "popen"):
        return _json_result({"ok": False, "error": "Designer cannot open the folder dialog on this system."})

    initial_b64 = binascii.b2a_base64(initial.encode("utf-8")).strip().decode("ascii")
    script = _FOLDER_DIALOG_SCRIPT % initial_b64
    encoded = binascii.b2a_base64(script.encode("utf-16-le")).replace(b"\n", b"").decode("ascii")
    command = "powershell.exe -NoProfile -NonInteractive -STA -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand %s" % encoded
    try:
        pipe = module.popen(command, "r")
        try:
            output = pipe.read()
        finally:
            pipe.close()
    except BaseException as error:
        return _json_result({
            "ok": False,
            "error": "Could not open the folder dialog.",
            "detail": u"%s: %s" % (type(error).__name__, error),
        })

    if isinstance(output, bytes):
        output = output.decode("ascii", "ignore")
    for line in output.splitlines():
        line = line.strip()
        if line == "CANCEL":
            return _json_result({"ok": True, "cancelled": True})
        if line.startswith("PATH:"):
            try:
                folder = binascii.a2b_base64(line[5:].encode("ascii")).decode("utf-8")
            except:
                break
            return _json_result({"ok": True, "cancelled": False, "folder": folder})
    return _json_result({"ok": False, "error": "The folder dialog did not return a folder."})
