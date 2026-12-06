-- Intel Yoga: native display mode and automatic scaling.
hl.monitor({ output = "", mode = "preferred", position = "auto", scale = "auto" })
hl.on("hyprland.start", function()
    hl.exec_cmd("ironbar")
    hl.exec_cmd("/usr/bin/protonvpn-app")
end)

-- remote-dev: Firefox whose localhost is the dev PC (see README, "Remote dev").
hl.bind("SUPER + B", hl.dsp.exec_cmd("~/.local/bin/remote-browser"))
