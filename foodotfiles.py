#!/usr/bin/env python3
"""foodotfiles — keep this repo's configs symlinked into place.

    ./foodotfiles.py install [names...] [--force]   create the symlinks
    ./foodotfiles.py rm [names...]                  remove symlinks pointing into this repo
    ./foodotfiles.py check [names...]               show what is installed

Configs that are their own git repo live here as submodules instead of copies;
run `git submodule update --init --recursive` once after cloning on a new machine.
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent
HOME = Path.home()

# name -> sources are relative to the repo, targets are absolute-ish (~ expanded)
CONFIGS: dict[str, dict] = {
    "hypr": {"links": [("hypr", "~/.config/hypr")]},
    "ironbar": {"links": [("ironbar", "~/.config/ironbar")]},
    "mako": {"links": [("mako", "~/.config/mako")]},
    "yazi": {"links": [("yazi", "~/.config/yazi")]},
    "scripts": {"links": [("scripts/start-audio.sh", "~/bin/start-audio.sh")]},
    "zsh": {"links": [("zsh/zshrc", "~/.zshrc")]},
    "hypr-login": {"links": [("zsh/hypr-login.zprofile", "~/.zprofile")]},
    "kitty": {
        "links": [("kitty", "~/.config/kitty")],
        "submodules": {"kitty/kitty-themes": "https://github.com/dexpota/kitty-themes.git"},
    },
    "ghostty": {"links": [("ghostty", "~/.config/ghostty")]},
    "qt6ct": {"links": [("qt6ct", "~/.config/qt6ct")]},
    "nvim": {"links": [("nvim", "~/.config/nvim")]},
    "tmux": {"links": [("tmux/tmux.conf", "~/.tmux.conf")]},
    "dolphin": {
        "links": [
            ("dolphin/dolphinrc", "~/.config/dolphinrc"),
            ("dolphin/kdeglobals", "~/.config/kdeglobals"),
            ("dolphin/color-schemes/Foocolors.colors", "~/.local/share/color-schemes/Foocolors.colors"),
            ("dolphin/applications/org.kde.dolphin.desktop", "~/.local/share/applications/org.kde.dolphin.desktop"),
            ("dolphin/applications/org.gnome.Nautilus.desktop", "~/.local/share/applications/org.gnome.Nautilus.desktop"),
        ]
    },
    # Laptop side of remote-dev: SSH SOCKS tunnel + a Firefox whose localhost is the dev PC.
    "remote-dev-client": {
        "links": [
            ("remote-dev/client/remote-dev-tunnel.service", "~/.config/systemd/user/remote-dev-tunnel.service"),
            ("remote-dev/client/remote-browser", "~/.local/bin/remote-browser"),
            ("remote-dev/client/remote-dev-url-router", "~/.local/bin/remote-dev-url-router"),
            ("remote-dev/client/remote-browser.desktop", "~/.local/share/applications/remote-browser.desktop"),
            ("remote-dev/client/remote-dev-url-router.desktop", "~/.local/share/applications/remote-dev-url-router.desktop"),
            ("remote-dev/client/firefox/user.js", "~/.local/share/remote-dev/firefox/user.js"),
            ("remote-dev/client/firefox/userChrome.css", "~/.local/share/remote-dev/firefox/chrome/userChrome.css"),
        ]
    },
    # Dev PC side of remote-dev: file server/dashboard on localhost:7777, devpreview, devreview, devshot.
    "remote-dev-host": {
        "links": [
            ("remote-dev/host/devfiles.py", "~/.local/bin/devfiles"),
            ("remote-dev/host/devpreview", "~/.local/bin/devpreview"),
            ("remote-dev/host/devreview", "~/.local/bin/devreview"),
            ("remote-dev/host/devshot.mjs", "~/.local/bin/devshot"),
            ("remote-dev/host/devfiles.service", "~/.config/systemd/user/devfiles.service"),
        ]
    },
    # One global instruction file for every coding agent on the dev PC.
    "agents": {
        "links": [
            ("agents/AGENTS.md", "~/.claude/CLAUDE.md"),
            ("agents/AGENTS.md", "~/.codex/AGENTS.md"),
            ("agents/AGENTS.md", "~/.gemini/GEMINI.md"),
            ("agents/AGENTS.md", "~/.pi/agent/AGENTS.md"),
            ("agents/AGENTS.md", "~/.omp/agent/AGENTS.md"),
        ]
    },
}

# Only installed/checked/removed when named explicitly.
OPT_IN = {"hypr-login", "remote-dev-client", "remote-dev-host", "agents"}

PROFILES = {
    "hypr": ("hypr/profiles/{profile}.lua", "hypr/machine.lua"),
    "ironbar": ("ironbar/profiles/{profile}.corn", "ironbar/config.corn"),
}


def configure_profiles(names: list[str], profile: str | None) -> None:
    for name in names:
        if name not in PROFILES:
            continue
        pattern, local = PROFILES[name]
        dst = REPO / local
        # Keep an existing selection unless the caller explicitly chooses one.
        if profile is None and dst.exists():
            continue
        src = REPO / pattern.format(profile=profile or "yoga")
        if not src.exists():
            sys.exit(f"missing profile: {src}")
        if dst.exists() and not dst.is_symlink():
            backup = dst.with_name(f"{dst.name}.bak-{time.time_ns()}")
            shutil.move(str(dst), str(backup))
            print(f"{name}: saved local profile as {backup.name}")
        elif dst.is_symlink():
            dst.unlink()
        dst.symlink_to(os.path.relpath(src, dst.parent))
        print(f"{name}: profile {profile or 'yoga'}")

OK, MISSING, FOREIGN, BROKEN_SOURCE = "ok", "missing", "foreign", "no-source"


def target(path: str) -> Path:
    return HOME / path[2:] if path.startswith("~/") else Path(path)


def state(src: Path, dst: Path) -> str:
    if not src.exists():
        return BROKEN_SOURCE
    if dst.is_symlink():
        return OK if dst.resolve() == src.resolve() else FOREIGN
    return MISSING if not dst.exists() else FOREIGN


def rel_link(src: Path, dst: Path) -> str:
    """Relative symlink so the repo can be moved as a unit."""
    return os.path.relpath(src, dst.parent)


def selected(names: list[str]) -> list[str]:
    if not names:
        # Login autostart and machine-role configs are explicit opt-ins.
        return [name for name in CONFIGS if name not in OPT_IN]
    unknown = [n for n in names if n not in CONFIGS]
    if unknown:
        sys.exit(f"unknown config(s): {', '.join(unknown)} (have: {', '.join(CONFIGS)})")
    return names


def submodule_lines(name: str) -> list[str]:
    out = []
    for path, url in CONFIGS[name].get("submodules", {}).items():
        d = REPO / path
        initialized = d.is_dir() and any(d.iterdir())
        if initialized:
            out.append(f"  submodule {path}: ok")
        else:
            out.append(f"  submodule {path}: MISSING — git -C {REPO} submodule update --init --recursive  ({url})")
    return out


def do_install(names: list[str], force: bool) -> int:
    failed = 0
    for name in names:
        print(f"{name}:")
        for src_rel, dst_rel in CONFIGS[name]["links"]:
            src, dst = REPO / src_rel, target(dst_rel)
            st = state(src, dst)
            if st == BROKEN_SOURCE:
                print(f"  {dst_rel}: source {src_rel} not in repo")
                failed += 1
            elif st == OK:
                print(f"  {dst_rel}: already linked")
            elif st == MISSING:
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.symlink_to(rel_link(src, dst))
                print(f"  {dst_rel}: linked")
            else:
                if not force:
                    print(f"  {dst_rel}: EXISTS (not ours) — rerun with --force to back it up")
                    failed += 1
                    continue
                backup = dst.with_name(f"{dst.name}.bak-{time.strftime('%Y%m%d-%H%M%S')}")
                shutil.move(str(dst), str(backup))
                dst.symlink_to(rel_link(src, dst))
                print(f"  {dst_rel}: linked (old one moved to {backup.name})")
        for line in submodule_lines(name):
            print(line)
    return failed


def do_rm(names: list[str]) -> int:
    for name in names:
        print(f"{name}:")
        for _, dst_rel in CONFIGS[name]["links"]:
            dst = target(dst_rel)
            if dst.is_symlink() and REPO in dst.resolve().parents:
                dst.unlink()
                print(f"  {dst_rel}: removed")
            elif dst.is_symlink():
                print(f"  {dst_rel}: skipped (points outside the repo: {os.readlink(dst)})")
            elif dst.exists():
                print(f"  {dst_rel}: skipped (real file/dir, not created by foodotfiles)")
            else:
                print(f"  {dst_rel}: not installed")
    return 0


def do_check(names: list[str]) -> int:
    pending = 0
    width = max(len(d) for n in names for _, d in CONFIGS[n]["links"])
    for name in names:
        print(f"{name}:")
        for src_rel, dst_rel in CONFIGS[name]["links"]:
            st = state(REPO / src_rel, target(dst_rel))
            if st != OK:
                pending += 1
            print(f"  {dst_rel:<{width}}  {st}")
        for line in submodule_lines(name):
            if "MISSING" in line:
                pending += 1
            print(line)
        if name in PROFILES:
            pattern, local = PROFILES[name]
            selection = REPO / local
            expected = {(REPO / pattern.format(profile=p)).resolve()
                        for p in ("desktop", "yoga")}
            if selection.is_symlink() and selection.exists() and selection.resolve() in expected:
                print(f"  profile: {selection.resolve().stem}")
            else:
                pending += 1
                print("  profile: missing or unmanaged")
    print(f"\n{'all configs installed' if not pending else f'{pending} item(s) not installed'}")
    return 1 if pending else 0


def main() -> int:
    p = argparse.ArgumentParser(prog="foodotfiles.py", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("command", choices=["install", "rm", "check"])
    p.add_argument("names", nargs="*", help=f"configs to act on (default: all — {', '.join(CONFIGS)})")
    p.add_argument("--force", action="store_true", help="install: back up existing files instead of refusing")
    p.add_argument("--profile", choices=["desktop", "yoga"],
                   help="install: select machine settings (new installs default to yoga)")
    a = p.parse_args()
    names = selected(a.names)
    if a.command == "install":
        configure_profiles(names, a.profile)
        return 1 if do_install(names, a.force) else 0
    if a.profile:
        p.error("--profile is only supported by install")
    if a.command == "rm":
        return do_rm(names)
    return do_check(names)


if __name__ == "__main__":
    sys.exit(main())
