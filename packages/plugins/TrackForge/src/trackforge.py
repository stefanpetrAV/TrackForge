__all__ = [
    "getExistingTracks",
    "syncTrack",
    "setCueTag",
    "reaperRequest",
]

import json
import re


def _json_result(value):
    return json.dumps(value)


_CUE_SECONDS = 30.0
_TC_SECONDS = 60.0
_BEAT_TOLERANCE = 0.0001


def _tc_section_beat(track):
    """Beat of the section that holds the TC tag, or None.

    TrackForge puts the TC tag on the section that starts at 60 s. Writing a CUE
    tag at 30 s may add a section break there, so the TC section is not always
    section 1: look for the 60 s section first, then the first later section
    that is not the 30 s cue position.
    """
    count = int(track.nSections())
    if count < 2:
        return None
    minute = float(track.timeToBeat(_TC_SECONDS))
    cue_beat = float(track.timeToBeat(_CUE_SECONDS))
    first_other = None
    for index in range(1, count):
        beat = float(track.sectionToBeat(index))
        if abs(beat - minute) <= _BEAT_TOLERANCE:
            return beat
        if first_other is None and abs(beat - cue_beat) > _BEAT_TOLERANCE:
            first_other = beat
    if first_other is not None:
        return first_other
    return float(track.sectionToBeat(1))


def _active_tracks():
    import d3

    tracks = resourceManager.allResources(d3.Track)
    result = []
    for index in range(len(tracks)):
        track = tracks[index]
        path = unicode(track.path).lower()
        if path.startswith("objects/track/"):
            section_count = int(track.nSections())
            second_section_beat = None
            timecode = ""
            if section_count > 1:
                second_section_beat = _tc_section_beat(track)
                cue = track.cueAtBeat(second_section_beat)
                tags = cue.getTags()
                for tag_index in range(len(tags)):
                    tag = tags[tag_index]
                    if int(tag.type) == d3.Tag.TC:
                        timecode = unicode(tag.text)
                        break
            entry = {
                "name": unicode(track.description),
                "path": path,
                "sectionCount": section_count,
                "secondSectionBeat": second_section_beat,
                "timecode": timecode,
            }
            entry.update(_cue_info(track))
            result.append(entry)
    return result


def _cue_tag_type():
    import d3

    return getattr(d3.Tag, "CUE", None)


def _tags_of_type(cue, tag_type):
    found = []
    if cue is None or tag_type is None:
        return found
    tags = cue.getTags()
    for tag_index in range(len(tags)):
        tag = tags[tag_index]
        if int(tag.type) == int(tag_type):
            found.append(unicode(tag.text))
    return found


def _cue_info(track):
    """CUE tag details used by the Auto cues tab.

    Every read is best effort: a failure here must not hide the track from the
    other tabs, so missing values are reported as empty or None.
    """
    info = {
        "cueTag": "",
        "cueTags": [],
        "lengthSeconds": None,
        "secondSectionSeconds": None,
    }
    cue_type = _cue_tag_type()
    try:
        info["lengthSeconds"] = float(track.beatToTime(track.lengthInBeats))
    except:
        pass
    try:
        # First section break after the start: the cue at 30 s must not come after it.
        if int(track.nSections()) > 1:
            info["secondSectionSeconds"] = float(track.beatToTime(track.sectionToBeat(1)))
    except:
        pass
    if cue_type is None:
        return info
    try:
        tags = _tags_of_type(track.cueAtBeat(track.timeToBeat(_CUE_SECONDS)), cue_type)
        if tags:
            info["cueTag"] = tags[0]
    except:
        pass
    try:
        all_tags = []
        cues = track.cues
        for cue_index in range(len(cues)):
            all_tags.extend(_tags_of_type(cues[cue_index], cue_type))
        info["cueTags"] = all_tags
    except:
        if info["cueTag"]:
            info["cueTags"] = [info["cueTag"]]
    return info


def _find_active_track(path):
    import d3

    tracks = resourceManager.allResources(d3.Track)
    for index in range(len(tracks)):
        track = tracks[index]
        if unicode(track.path).lower() == path:
            return track
    return None


def getExistingTracks():
    try:
        result = _active_tracks()
    except:
        return _json_result({
            "ok": False,
            "error": "Designer could not return the list of tracks.",
        })
    return _json_result({"ok": True, "tracks": result})


def syncTrack(request_json):
    import d3

    try:
        request = json.loads(request_json)
    except:
        return _json_result({"ok": False, "error": "Invalid request."})

    try:
        title = unicode(request.get("title", "")).strip()
        slug = unicode(request.get("slug", "")).strip().lower()
        timecode = unicode(request.get("timecode", "")).strip()
    except:
        return _json_result({"ok": False, "error": "Invalid title, track identifier, or timecode."})

    if not title or not re.match(r"^[a-z0-9]+(?:-[a-z0-9]+)*$", slug):
        return _json_result({"ok": False, "error": "Invalid track name."})
    if timecode and not re.match(r"^\d+:[0-5]\d:[0-5]\d:\d{2}$", timecode):
        return _json_result({"ok": False, "error": "Invalid timecode; use H:MM:SS:FF."})

    path = "objects/track/%s.apx" % slug
    try:
        track = _find_active_track(path)
        created = track is None
        if not created and not timecode:
            return _json_result({
                "ok": True,
                "action": "unchanged",
                "repaired": False,
                "name": title,
                "path": path,
                "timecode": "",
            })
        if created:
            track = resourceManager.loadOrCreate(path, d3.Track)
        if track is None:
            return _json_result({
                "ok": False,
                "error": "Designer could not create the track.",
            })

        if created:
            track.notifyCreate()

        structure_changed = False
        section_count = int(track.nSections())
        repaired = created or section_count < 2
        if repaired:
            has_start_section = False
            has_minute_section = False
            for index in range(section_count):
                section_beat = float(track.sectionToBeat(index))
                if abs(section_beat) <= 0.0001:
                    has_start_section = True
                if abs(section_beat - float(track.timeToBeat(60.0))) <= 0.0001:
                    has_minute_section = True

            if not has_start_section:
                markDirty(track)
                track.splitSectionAtBeat(track.timeToBeat(0.0))
                structure_changed = True
            if not has_minute_section:
                markDirty(track)
                track.splitSectionAtBeat(track.timeToBeat(60.0))
                structure_changed = True

            section_count = int(track.nSections())
            if section_count < 2:
                return _json_result({
                    "ok": False,
                    "error": "Designer did not create the required sections.",
                })
            second_section_beat = _tc_section_beat(track)
        else:
            second_section_beat = _tc_section_beat(track)

        if not timecode:
            if created or structure_changed:
                track.save()
                track = _find_active_track(path)
                if track is None:
                    return _json_result({
                        "ok": False,
                        "error": "The track is no longer available after saving.",
                    })

            section_count = int(track.nSections())
            if section_count < 2 or abs(float(_tc_section_beat(track)) - float(second_section_beat)) > 0.0001:
                return _json_result({
                    "ok": False,
                    "error": "The second section was not saved correctly.",
                })

            return _json_result({
                "ok": True,
                "action": "created",
                "repaired": repaired,
                "name": title,
                "path": path,
                "timecode": "",
            })

        cue = track.cueAtBeat(second_section_beat)
        tags = cue.getTags()
        current_timecode = ""
        for index in range(len(tags)):
            tag = tags[index]
            if int(tag.type) == d3.Tag.TC:
                current_timecode = unicode(tag.text)
                break
        updated = current_timecode != timecode
        if updated:
            markDirty(track)
            track.setTagAtBeat(second_section_beat, d3.Tag(d3.Tag.TC, timecode))
        if updated or structure_changed:
            track.save()
            track = _find_active_track(path)
            if track is None:
                return _json_result({
                    "ok": False,
                    "error": "The track is no longer available after saving.",
                })

        section_count = int(track.nSections())
        if section_count < 2 or abs(float(_tc_section_beat(track)) - float(second_section_beat)) > 0.0001:
            return _json_result({
                "ok": False,
                "error": "The second section was not saved correctly.",
            })

        cue = track.cueAtBeat(second_section_beat)
        tags = cue.getTags()
        timecode_tags = []
        for index in range(len(tags)):
            tag = tags[index]
            if int(tag.type) == d3.Tag.TC:
                timecode_tags.append(unicode(tag.text))
        if timecode_tags != [timecode]:
            return _json_result({
                "ok": False,
                "error": "The TC tag was not correctly updated in the second section.",
            })
    except:
        return _json_result({
            "ok": False,
            "error": "Designer did not complete the track operation.",
        })

    return _json_result({
        "ok": True,
        "action": "created" if created else ("updated" if updated else "unchanged"),
        "repaired": repaired,
        "name": title,
        "path": path,
        "timecode": timecode,
    })


def setCueTag(request_json):
    """Write one CUE tag at 30 s, in section 0, before the TC tag at 60 s."""
    import d3

    try:
        request = json.loads(request_json)
        path = unicode(request.get("path", "")).strip().lower()
        number = unicode(request.get("cue", "")).strip()
    except:
        return _json_result({"ok": False, "error": "Invalid request."})

    if not re.match(r"^objects/track/[^/]+\.apx$", path):
        return _json_result({"ok": False, "error": "Invalid track."})
    if not re.match(r"^\d+(?:\.\d+){0,2}$", number):
        return _json_result({"ok": False, "error": "Invalid cue number; use X, X.Y or X.Y.Z."})

    cue_type = _cue_tag_type()
    if cue_type is None:
        return _json_result({"ok": False, "error": "This Designer version has no CUE tag type."})

    try:
        track = _find_active_track(path)
        if track is None:
            return _json_result({"ok": False, "error": "The track no longer exists in Designer."})

        cue_beat = float(track.timeToBeat(_CUE_SECONDS))
        if float(track.lengthInBeats) <= cue_beat:
            return _json_result({"ok": False, "error": "Track is shorter than 30 s."})
        section_count = int(track.nSections())
        if section_count > 1 and float(track.sectionToBeat(1)) < cue_beat - _BEAT_TOLERANCE:
            return _json_result({
                "ok": False,
                "error": "Section 1 starts before 30 s, so 30 s is not in section 0.",
            })

        second_section_beat = _tc_section_beat(track)
        timecode_before = []
        if second_section_beat is not None:
            timecode_before = _tags_of_type(track.cueAtBeat(second_section_beat), d3.Tag.TC)

        current = _tags_of_type(track.cueAtBeat(cue_beat), cue_type)
        if current == [number]:
            return _json_result({"ok": True, "action": "unchanged", "path": path, "cue": number})

        markDirty(track)
        track.setTagAtBeat(cue_beat, d3.Tag(cue_type, number))
        track.save()
        track = _find_active_track(path)
        if track is None:
            return _json_result({"ok": False, "error": "The track is no longer available after saving."})

        if _tags_of_type(track.cueAtBeat(cue_beat), cue_type) != [number]:
            return _json_result({"ok": False, "error": "Designer did not confirm the CUE tag at 30 s."})
        if second_section_beat is not None:
            after_beat = _tc_section_beat(track)
            if after_beat is None or abs(float(after_beat) - second_section_beat) > _BEAT_TOLERANCE:
                return _json_result({"ok": False, "error": "The TC section changed while writing the cue."})
            if _tags_of_type(track.cueAtBeat(second_section_beat), d3.Tag.TC) != timecode_before:
                return _json_result({"ok": False, "error": "The TC tag changed while writing the cue."})
    except:
        return _json_result({"ok": False, "error": "Designer did not complete the cue operation."})

    return _json_result({
        "ok": True,
        "action": "updated" if current else "created",
        "path": path,
        "cue": number,
    })


_REAPER_COMMANDS = ("TRANSPORT", "REGION")
_REAPER_TIMEOUT_SECONDS = 1.5
_REAPER_MAX_RESPONSE_BYTES = 4 * 1024 * 1024


def _reaper_error(kind, error, status=None, elapsed_ms=None, detail=None):
    return _json_result({
        "ok": False,
        "kind": kind,
        "status": status,
        "error": error,
        "detail": detail,
        "elapsedMs": elapsed_ms,
    })


def _dechunk(body):
    result = []
    while body:
        line, _, rest = body.partition(b"\r\n")
        try:
            size = int(line.split(b";")[0].strip() or b"0", 16)
        except ValueError:
            break
        if size == 0:
            break
        result.append(rest[:size])
        body = rest[size + 2:]
    return b"".join(result)


def _http_get(host, port, path, authorization, timeout):
    """Minimal HTTP GET over the low-level _socket module.

    Designer's embedded Python has no sys module, so urllib2, httplib and the
    socket wrapper module cannot be imported. _socket is the C module they
    build on and does not need sys.
    """
    import _socket

    address = _socket.getaddrinfo(host, port, _socket.AF_INET, _socket.SOCK_STREAM)[0]
    connection = _socket.socket(address[0], address[1], address[2])
    connection.settimeout(timeout)
    try:
        connection.connect(address[4])
        lines = [
            "GET %s HTTP/1.0" % path,
            "Host: %s:%d" % (host, port),
            "Connection: close",
            "Accept: text/plain, */*",
        ]
        if authorization:
            lines.append("Authorization: %s" % authorization)
        connection.sendall(("\r\n".join(lines) + "\r\n\r\n").encode("utf-8"))
        chunks = []
        total = 0
        while total < _REAPER_MAX_RESPONSE_BYTES:
            data = connection.recv(65536)
            if not data:
                break
            chunks.append(data)
            total += len(data)
    finally:
        connection.close()

    raw = b"".join(chunks)
    head, _, body = raw.partition(b"\r\n\r\n")
    head_lines = head.split(b"\r\n")
    status_parts = head_lines[0].split(b" ")
    if len(status_parts) < 2 or not status_parts[0].startswith(b"HTTP/"):
        raise ValueError("not an HTTP response")
    status = int(status_parts[1])
    for header in head_lines[1:]:
        name, _, value = header.partition(b":")
        if name.strip().lower() == b"transfer-encoding" and b"chunked" in value.lower():
            body = _dechunk(body)
    return status, body


def reaperRequest(request_json):
    """Send one read-only command to the REAPER web interface.

    The request runs inside Designer, so the plugin browser does not need
    cross-origin access to the REAPER computer. The timeout is short because
    Designer pauses while this call waits.
    """
    import time

    try:
        request = json.loads(request_json)
        host = unicode(request.get("host", "")).strip()
        port = int(request.get("port", 0))
        command = unicode(request.get("command", "")).strip().upper()
        username = unicode(request.get("username", "") or "")
        password = unicode(request.get("password", "") or "")
    except:
        return _reaper_error("invalid", "Invalid REAPER connection settings.")

    if not re.match(r"^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,252})$", host):
        return _reaper_error("invalid", "Enter a valid REAPER host name or IP address.")
    if port < 1 or port > 65535:
        return _reaper_error("invalid", "Enter a REAPER port between 1 and 65535.")
    if command not in _REAPER_COMMANDS:
        return _reaper_error("invalid", "Unsupported REAPER command.")

    authorization = ""
    if username or password:
        import binascii
        token = binascii.b2a_base64(("%s:%s" % (username, password)).encode("utf-8")).strip()
        authorization = "Basic %s" % token.decode("ascii")

    try:
        import _socket
        timeout_error = _socket.timeout
    except Exception as error:
        return _reaper_error(
            "unsupported",
            "Designer's Python cannot open network connections.",
            detail=u"%s: %s" % (type(error).__name__, error),
        )

    started = time.time()
    try:
        status, raw = _http_get(host, port, "/_/%s" % command, authorization, _REAPER_TIMEOUT_SECONDS)
    except timeout_error:
        elapsed_ms = int((time.time() - started) * 1000)
        return _reaper_error(
            "timeout",
            "REAPER did not respond within %.1f s." % _REAPER_TIMEOUT_SECONDS,
            elapsed_ms=elapsed_ms,
        )
    except Exception as error:
        elapsed_ms = int((time.time() - started) * 1000)
        return _reaper_error(
            "unreachable",
            "Could not connect to REAPER.",
            elapsed_ms=elapsed_ms,
            detail=u"%s: %s" % (type(error).__name__, error),
        )

    elapsed_ms = int((time.time() - started) * 1000)
    if status == 401:
        return _reaper_error("auth", "REAPER rejected the username or password.", status, elapsed_ms)
    if status == 404:
        return _reaper_error(
            "notFound",
            "REAPER answered, but the web interface command was not found on this port.",
            status,
            elapsed_ms,
        )
    if status < 200 or status >= 300:
        return _reaper_error("http", "REAPER answered with HTTP %d." % status, status, elapsed_ms)

    try:
        body = raw.decode("utf-8")
    except:
        body = raw.decode("latin-1")
    return _json_result({
        "ok": True,
        "status": status,
        "body": body,
        "elapsedMs": elapsed_ms,
        "via": "designer",
    })
