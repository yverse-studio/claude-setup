# The window title says what the build is: "<name> UNCHECKED" unless build-check.json (claude-setup
# `build-check.mjs stamp`, next to the game's .sh) names the build id in game/build-id.txt (written by the install step,
# docs/renpy.md, Build). An unstamped build still runs and says so. Copy this file into game/ unchanged.
init -1 python:
    # compare begin
    def build_check_title(name, build_id, stamp):
        checked = bool(build_id) and isinstance(stamp, dict) and stamp.get("build") == build_id
        return name if checked else name + " UNCHECKED"
    # compare end

    def build_check_read():
        import json, os
        def read(path):
            try:
                with open(path) as f:
                    return f.read()
            except Exception:
                return ""
        build_id = read(os.path.join(config.gamedir, "build-id.txt")).strip()
        try:
            stamp = json.loads(read(os.path.join(config.basedir, "build-check.json")))
        except Exception:
            stamp = None
        return build_id, stamp

init 999 python:
    config.window_title = build_check_title(config.name or "game", *build_check_read())
