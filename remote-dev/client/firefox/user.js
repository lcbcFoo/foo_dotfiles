// remote-dev Firefox profile: every request, localhost included, goes through
// the SSH SOCKS tunnel (remote-dev-tunnel.service), so localhost is the dev PC.
user_pref("network.proxy.type", 1);
user_pref("network.proxy.socks", "127.0.0.1");
user_pref("network.proxy.socks_port", 1080);
user_pref("network.proxy.socks_version", 5);
user_pref("network.proxy.socks_remote_dns", true);
user_pref("network.proxy.allow_hijacking_localhost", true);
user_pref("network.proxy.no_proxies_on", "");
// Fail loudly when the tunnel is down instead of silently hitting the laptop.
user_pref("network.proxy.failover_direct", false);
// DNS over HTTPS would bypass the tunnel's remote DNS.
user_pref("network.trr.mode", 5);

// Look and startup
user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);
user_pref("browser.startup.page", 3);
user_pref("browser.startup.homepage", "http://localhost:7777/");
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);
user_pref("browser.tabs.warnOnClose", false);
