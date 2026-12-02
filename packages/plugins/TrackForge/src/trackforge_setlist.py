__all__ = [
    "getSetlistState",
    "writeSetlist",
    "assignSetlist",
]

# Setlist support, kept apart from the other modules so that a problem here
# cannot stop the import, ReaperConnect, cue and spreadsheet tools.
#
# Setlists made by hand in Designer are d3.UserSetList, whose `tracks` list
# can be set as a whole: that is how TrackForge writes them. d3.SetList is the
# base class shared with automatic setlists. On versions where the list cannot
# be set, TrackForge falls back to adding tracks one by one and, when the order
# changes, builds a new setlist and moves the old one to Designer's trash.

import json
import re


_SETLIST_FOLDER = u"objects/setlist/"


def _json_result(value):
    return json.dumps(value)


def _error_text(error):
    try:
        return u"%s: %s" % (type(error).__name__, error)
    except:
        return u"unknown error"


def _path_of(resource):
    try:
        return unicode(resource.path).replace(u"\\", u"/").lower()
    except:
        return u""


def _label_of(resource):
    for attr in ("description", "name"):
        try:
            value = getattr(resource, attr)
            if callable(value):
                value = value()
            if value:
                return unicode(value)
        except:
            pass
    path = _path_of(resource)
    return path.split(u"/")[-1].replace(u".apx", u"")


def _uid_of(resource):
    try:
        value = resource.uid
        if callable(value):
            value = value()
        return unicode(value)
    except:
        return u""


def _items(sequence):
    """Python list from a Designer list or sequence (len() is not always there)."""
    result = []
    if sequence is None:
        return result
    try:
        for index in range(len(sequence)):
            result.append(sequence[index])
        return result
    except:
        pass
    try:
        for item in sequence:
            result.append(item)
    except:
        pass
    return result


def _setlist_class():
    import d3

    return getattr(d3, "SetList", None)


def _user_setlist_class():
    """Class for new setlists: UserSetList, the editable kind, where it exists."""
    import d3

    return getattr(d3, "UserSetList", None) or getattr(d3, "SetList", None)


def _all_setlists():
    cls = _setlist_class()
    if cls is None:
        return []
    return _items(resourceManager.allResources(cls))


def _all_transports():
    import d3

    cls = getattr(d3, "TransportManager", None)
    if cls is None:
        return []
    return _items(resourceManager.allResources(cls))


def _is_automatic(setlist):
    import d3

    cls = getattr(d3, "AutomaticSetList", None)
    if cls is None:
        return False
    try:
        return isinstance(setlist, cls)
    except:
        return False


def _track_paths(setlist):
    paths = []
    try:
        for track in _items(setlist.tracks):
            paths.append(_path_of(track))
    except:
        pass
    return paths


def _find_by_path(resources, path):
    for resource in resources:
        if _path_of(resource) == path:
            return resource
    return None


def _find_track(path):
    import d3

    return _find_by_path(_items(resourceManager.allResources(d3.Track)), path)


def _transport_setlist_path(transport):
    try:
        setlist = transport.setList
        if setlist is None:
            return u""
        return _path_of(setlist)
    except:
        return u""


def _transport_entry(transport):
    entry = {
        "path": _path_of(transport),
        "name": _label_of(transport),
        "uid": _uid_of(transport),
        "setlistPath": _transport_setlist_path(transport),
        "trackPath": u"",
        "trackName": u"",
        "playing": None,
    }
    try:
        track = transport.track
        if track is not None:
            entry["trackPath"] = _path_of(track)
            entry["trackName"] = _label_of(track)
    except:
        pass
    try:
        entry["playing"] = bool(transport.player.playing)
    except:
        pass
    return entry


def _setlist_entry(setlist):
    tracks = []
    try:
        for track in _items(setlist.tracks):
            tracks.append({
                "path": _path_of(track),
                "name": _label_of(track),
                "uid": _uid_of(track),
            })
    except:
        pass
    return {
        "path": _path_of(setlist),
        "name": _label_of(setlist),
        "uid": _uid_of(setlist),
        "automatic": _is_automatic(setlist),
        "tracks": tracks,
    }


def _setlist_folder():
    """Folder of the existing setlists, or objects/setlist/."""
    for setlist in _all_setlists():
        path = _path_of(setlist)
        if u"/" in path and not _is_automatic(setlist):
            return path.rsplit(u"/", 1)[0] + u"/"
    return _SETLIST_FOLDER


def _slug(name):
    text = unicode(name)
    try:
        import unicodedata

        text = unicodedata.normalize("NFKD", text)
        text = u"".join(ch for ch in text if not unicodedata.combining(ch))
    except:
        pass
    text = text.lower()
    return re.sub(u"[^a-z0-9]+", u"-", text).strip(u"-")


def getSetlistState():
    if _setlist_class() is None:
        return _json_result({"ok": False, "error": "This Designer version has no SetList in its Python API."})
    try:
        setlists = [_setlist_entry(setlist) for setlist in _all_setlists()]
    except BaseException as error:
        return _json_result({"ok": False, "error": u"Designer could not list the setlists (%s)." % _error_text(error)})
    except:
        return _json_result({"ok": False, "error": "Designer could not list the setlists."})
    transports = []
    try:
        transports = [_transport_entry(transport) for transport in _all_transports()]
    except:
        transports = []
    current = u""
    try:
        current = _path_of(guisystem.currentSetList)
    except:
        pass
    return _json_result({
        "ok": True,
        "setlists": setlists,
        "transports": transports,
        "currentSetlistPath": current,
        "folder": _setlist_folder(),
    })


_last_assign_error = [u""]


def _try_assign(setlist, tracks, expected):
    """Sets the whole track list at once; True when Designer took it as given."""
    for value in (list(tracks), tuple(tracks)):
        try:
            setlist.tracks = value
        except BaseException as error:
            _last_assign_error[0] = _error_text(error)
            continue
        except:
            continue
        if _track_paths(setlist) == expected:
            return True
    return False


def _try_append(setlist, tracks, expected):
    """Adds tracks at the end, with whichever call this Designer version has."""
    for name in ("addTrack", "appendTrack", "add"):
        method = getattr(setlist, name, None)
        if method is None:
            continue
        try:
            for track in tracks:
                method(track)
        except:
            continue
        if _track_paths(setlist) == expected:
            return True
    # Some versions hand back the live list.
    try:
        sequence = setlist.tracks
        for track in tracks:
            sequence.append(track)
        if _track_paths(setlist) == expected:
            return True
    except:
        pass
    return False


def _api_hint(setlist):
    names = []
    try:
        for name in dir(setlist):
            lower = name.lower()
            if not name.startswith("_") and any(word in lower for word in ("track", "add", "insert", "append", "list", "item")):
                names.append(name)
    except:
        pass
    kind = u"SetList"
    try:
        kind = unicode(type(setlist).__name__)
    except:
        pass
    text = u"%s offers: %s" % (kind, u", ".join(names) or u"none")
    if _last_assign_error[0]:
        text += u"; setting tracks failed with %s" % _last_assign_error[0]
    return text


def _write_tracks(setlist, tracks, expected, current):
    """Makes the setlist hold `expected`. Returns "assigned", "appended" or None."""
    try:
        markDirty(setlist)
    except:
        pass
    if _try_assign(setlist, tracks, expected):
        return "assigned"
    if current == expected[:len(current)] and _try_append(setlist, tracks[len(current):], expected):
        return "appended"
    return None


def _assign(transport_paths, setlist):
    """Points the given transports at the setlist; returns the paths changed."""
    changed = []
    transports = _all_transports()
    for path in transport_paths:
        transport = _find_by_path(transports, path)
        if transport is None:
            continue
        if _transport_setlist_path(transport) == _path_of(setlist):
            continue
        try:
            markDirty(transport)
        except:
            pass
        transport.setList = setlist
        try:
            transport.save()
        except:
            pass
        changed.append(path)
    return changed


def _save(resource):
    try:
        resource.save()
    except:
        pass


def _create_setlist(path):
    cls = _user_setlist_class()
    setlist = resourceManager.loadOrCreate(path, cls)
    if setlist is None:
        return None
    try:
        setlist.notifyCreate()
    except:
        pass
    return setlist


def writeSetlist(request_json):
    """Creates or updates a setlist so its tracks are exactly the given list.

    Request: {"path": existing setlist path or "", "name": name for a new
    setlist, "tracks": [track paths in order], "transports": [transport paths
    to point at the setlist]}.
    """
    try:
        request = json.loads(request_json)
        path = unicode(request.get("path") or u"").strip().lower()
        name = unicode(request.get("name") or u"").strip()
        track_paths = [unicode(item).strip().lower() for item in request.get("tracks") or []]
        transport_paths = [unicode(item).strip().lower() for item in request.get("transports") or []]
    except:
        return _json_result({"ok": False, "error": "Invalid request."})

    if _setlist_class() is None:
        return _json_result({"ok": False, "error": "This Designer version has no SetList in its Python API."})
    if not track_paths:
        return _json_result({"ok": False, "error": "The setlist has no tracks."})

    step = "reading the tracks"
    try:
        tracks = []
        missing = []
        for track_path in track_paths:
            track = _find_track(track_path)
            if track is None:
                missing.append(track_path)
            else:
                tracks.append(track)
        if missing:
            return _json_result({"ok": False, "error": u"Tracks not found in Designer: %s" % u", ".join(missing)})

        setlists = _all_setlists()
        setlist = _find_by_path(setlists, path) if path else None
        created = False
        if setlist is None:
            slug = _slug(name)
            if not slug:
                return _json_result({"ok": False, "error": "Give the new setlist a name."})
            path = _setlist_folder() + slug + u".apx"
            if _find_by_path(setlists, path) is not None:
                return _json_result({"ok": False, "error": u"A setlist named %s already exists; select it to update it." % name})
            step = "creating the setlist"
            setlist = _create_setlist(path)
            if setlist is None:
                return _json_result({"ok": False, "error": "Designer could not create the setlist."})
            created = True
        if _is_automatic(setlist):
            return _json_result({"ok": False, "error": "This is an automatic setlist; Designer fills it by itself."})

        step = "checking the tracks"
        for track in tracks:
            try:
                if not setlist.isTrackValid(track) and not setlist.containsTrack(track):
                    return _json_result({"ok": False, "error": u"Designer does not accept %s in a setlist." % _label_of(track)})
            except:
                pass

        current = _track_paths(setlist)
        action = "unchanged"
        old_path = u""
        if current == track_paths:
            action = "created" if created else "unchanged"
        else:
            step = "writing the tracks"
            how = _write_tracks(setlist, tracks, track_paths, current)
            if how is not None:
                _save(setlist)
                if created:
                    action = "created"
                elif how == "appended":
                    action = "appended"
                else:
                    action = "updated"
            elif current == track_paths[:len(current)]:
                if created:
                    # Do not leave an empty setlist behind.
                    try:
                        setlist.moveToTrash()
                    except:
                        pass
                return _json_result({
                    "ok": False,
                    "error": u"This Designer version gives no way to add tracks to a setlist from Python (%s)." % _api_hint(setlist),
                    "path": _path_of(setlist),
                })
        if action == "unchanged" and current != track_paths:
            # Order changed or tracks removed and the list cannot be set as a
            # whole: build a new setlist under the same name.
            step = "rebuilding the setlist"
            old = setlist
            old_path = _path_of(old)
            pointing = [t for t in _all_transports() if _transport_setlist_path(t) == old_path]
            renamed = False
            backup = old_path.replace(u".apx", u"") + u"-old.apx"
            try:
                if _find_by_path(_all_setlists(), backup) is None:
                    old.rename(backup)
                    renamed = _find_by_path(_all_setlists(), old_path) is None
            except:
                renamed = False
            new_path = old_path
            if not renamed:
                base = old_path.replace(u".apx", u"")
                counter = 2
                while _find_by_path(_all_setlists(), u"%s-%d.apx" % (base, counter)) is not None:
                    counter += 1
                new_path = u"%s-%d.apx" % (base, counter)
            setlist = _create_setlist(new_path)
            if setlist is None:
                return _json_result({"ok": False, "error": "Designer could not create the new setlist."})
            if not (_try_assign(setlist, tracks, track_paths) or _try_append(setlist, tracks, track_paths)):
                return _json_result({
                    "ok": False,
                    "error": u"This Designer version gives no way to add tracks to a setlist from Python (%s)." % _api_hint(setlist),
                })
            _save(setlist)
            step = "moving the transports to the new setlist"
            _assign([_path_of(t) for t in pointing], setlist)
            try:
                if guisystem.currentSetList is not None and _path_of(guisystem.currentSetList) in (old_path, backup):
                    guisystem.currentSetList = setlist
            except:
                pass
            step = "moving the old setlist to the trash"
            try:
                old.moveToTrash()
            except:
                pass
            action = "rebuilt"

        step = "assigning the transports"
        assigned = _assign(transport_paths, setlist)
        written = _track_paths(setlist)
        if written != track_paths:
            return _json_result({
                "ok": False,
                "error": "The setlist in Designer does not have the expected tracks after writing.",
                "path": _path_of(setlist),
            })
    except BaseException as error:
        return _json_result({"ok": False, "error": u"Designer stopped while %s (%s)." % (step, _error_text(error))})
    except:
        return _json_result({"ok": False, "error": u"Designer stopped while %s." % step})

    return _json_result({
        "ok": True,
        "action": action,
        "path": _path_of(setlist),
        "name": _label_of(setlist),
        "replacedPath": old_path,
        "assigned": assigned,
    })


def assignSetlist(request_json):
    """Points one transport at a setlist. Request: {"setlist": path, "transport": path}."""
    try:
        request = json.loads(request_json)
        setlist_path = unicode(request.get("setlist") or u"").strip().lower()
        transport_path = unicode(request.get("transport") or u"").strip().lower()
    except:
        return _json_result({"ok": False, "error": "Invalid request."})
    try:
        setlist = _find_by_path(_all_setlists(), setlist_path)
        if setlist is None:
            return _json_result({"ok": False, "error": "Setlist not found in Designer."})
        if _find_by_path(_all_transports(), transport_path) is None:
            return _json_result({"ok": False, "error": "Transport not found in Designer."})
        changed = _assign([transport_path], setlist)
    except BaseException as error:
        return _json_result({"ok": False, "error": u"Designer could not assign the setlist (%s)." % _error_text(error)})
    except:
        return _json_result({"ok": False, "error": "Designer could not assign the setlist."})
    return _json_result({"ok": True, "changed": bool(changed)})
