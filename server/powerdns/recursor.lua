-- ============================================================
-- PowerDNS Recursor Lua RPZ Loader
-- Place at: /etc/powerdns/recursor.lua
-- ============================================================

rpzFile("/etc/powerdns/blocked.rpz", {
  policyName = "parental-control-rpz",
  defpol = Policy.NoAction
})
